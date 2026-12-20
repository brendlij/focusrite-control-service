import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { MqttBridge, testMqttConnection } from '../src/integrations/mqtt-bridge.js';

/**
 * Minimal real MQTT 3.1.1 TCP broker for testing the actual `mqtt` npm client
 * over loopback TCP (CONNECT + LWT, SUBSCRIBE/SUBACK, PUBLISH/PUBACK, PINGREQ/PINGRESP,
 * disconnect & automatic reconnect).
 */
function createMiniMqttBroker() {
  const receivedPublishes = [];
  const connectPackets = [];
  const sockets = new Set();

  function encodeRemainingLength(len) {
    const out = [];
    let x = len;
    do {
      let byte = x % 128;
      x = Math.floor(x / 128);
      if (x > 0) byte |= 0x80;
      out.push(byte);
    } while (x > 0);
    return Buffer.from(out);
  }

  function decodeRemainingLength(buf, offset) {
    let mult = 1;
    let val = 0;
    let i = offset;
    while (i < buf.length) {
      const b = buf[i++];
      val += (b & 127) * mult;
      if ((b & 128) === 0) return { length: val, nextOffset: i };
      mult *= 128;
    }
    return null;
  }

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let acc = Buffer.alloc(0);

    socket.on('data', (chunk) => {
      acc = Buffer.concat([acc, chunk]);
      while (acc.length >= 2) {
        const headerByte = acc[0];
        const packetType = headerByte >> 4;
        const rl = decodeRemainingLength(acc, 1);
        if (!rl || acc.length < rl.nextOffset + rl.length) break;

        const payload = acc.subarray(rl.nextOffset, rl.nextOffset + rl.length);
        acc = acc.subarray(rl.nextOffset + rl.length);

        if (packetType === 1) { // CONNECT
          // Parse protocol name, version, flags, keepalive, clientId, willTopic, willMsg
          let p = 0;
          const protoLen = payload.readUInt16BE(p); p += 2 + protoLen;
          p += 1; // proto level
          const flags = payload[p++];
          p += 2; // keepalive
          const clientIdLen = payload.readUInt16BE(p); p += 2;
          const clientId = payload.subarray(p, p + clientIdLen).toString('utf8'); p += clientIdLen;
          let will = null;
          if (flags & 0x04) {
            const wtLen = payload.readUInt16BE(p); p += 2;
            const willTopic = payload.subarray(p, p + wtLen).toString('utf8'); p += wtLen;
            const wmLen = payload.readUInt16BE(p); p += 2;
            const willMessage = payload.subarray(p, p + wmLen).toString('utf8'); p += wmLen;
            will = { topic: willTopic, message: willMessage, retain: Boolean(flags & 0x20), qos: (flags >> 3) & 0x03 };
          }
          connectPackets.push({ clientId, will });
          // CONNACK: 0x20 0x02 0x00 0x00
          socket.write(Buffer.from([0x20, 0x02, 0x00, 0x00]));
        } else if (packetType === 8) { // SUBSCRIBE
          const msgId = payload.readUInt16BE(0);
          let p = 2;
          const granted = [];
          while (p < payload.length) {
            const tLen = payload.readUInt16BE(p); p += 2 + tLen;
            const qos = payload[p++];
            granted.push(qos);
          }
          const body = Buffer.concat([Buffer.from([msgId >> 8, msgId & 0xff]), Buffer.from(granted)]);
          socket.write(Buffer.concat([Buffer.from([0x90]), encodeRemainingLength(body.length), body]));
        } else if (packetType === 3) { // PUBLISH
          const qos = (headerByte >> 1) & 0x03;
          const retain = Boolean(headerByte & 0x01);
          const tLen = payload.readUInt16BE(0);
          const topic = payload.subarray(2, 2 + tLen).toString('utf8');
          let pos = 2 + tLen;
          let msgId = null;
          if (qos > 0) {
            msgId = payload.readUInt16BE(pos);
            pos += 2;
          }
          const message = payload.subarray(pos).toString('utf8');
          receivedPublishes.push({ topic, message, retain, qos });
          if (qos === 1 && msgId !== null) {
            socket.write(Buffer.from([0x40, 0x02, msgId >> 8, msgId & 0xff]));
          }
        } else if (packetType === 12) { // PINGREQ
          socket.write(Buffer.from([0xd0, 0x00]));
        }
      }
    });
  });

  function sendPublishToClients(topic, message) {
    const tBuf = Buffer.from(topic, 'utf8');
    const mBuf = Buffer.from(message, 'utf8');
    const lenBuf = Buffer.alloc(2);
    lenBuf.writeUInt16BE(tBuf.length, 0);
    const body = Buffer.concat([lenBuf, tBuf, mBuf]);
    const packet = Buffer.concat([Buffer.from([0x30]), encodeRemainingLength(body.length), body]);
    for (const s of sockets) s.write(packet);
  }

  function dropAllClients() {
    for (const s of sockets) s.destroy();
  }

  return { server, receivedPublishes, connectPackets, sendPublishToClients, dropAllClients };
}

test('real mqtt npm client verifies LWT availability, retained state, HA discovery, inbound command, and reconnect', async () => {
  const broker = createMiniMqttBroker();
  await new Promise((resolve) => broker.server.listen(0, '127.0.0.1', resolve));
  const { port } = broker.server.address();

  let altState = false;
  const getSnapshot = () => ({
    connected: true,
    device: { productName: 'Scarlett 18i20 4th Gen', serialNumber: 'S0TEST00000001', firmwareVersion: '4.0.2827' },
    monitor: {
      alt: altState,
      position: altState ? 1 : 0,
      profile: altState ? 'Desktop 2.0' : 'Desktop 2.1',
      gain: -25,
      gainRange: { min: -127, max: 0 },
      mute: false,
      dim: false,
    },
  });

  const bridge = new MqttBridge({
    config: {
      enabled: true,
      host: '127.0.0.1',
      port,
      tls: false,
      clientId: 'focusrite-test-real-mqtt',
      baseTopic: 'focusrite/scarlett',
      discoveryEnabled: true,
      discoveryPrefix: 'homeassistant',
      qos: 1,
      retain: true,
    },
    handlers: {
      getSnapshot,
      setMonitorAlt: async (v) => {
        altState = v;
        bridge.publishState(getSnapshot());
      },
      toggleMonitorAlt: async () => {
        altState = !altState;
        bridge.publishState(getSnapshot());
      },
      setMonitorGain: async () => {},
      setMonitorMute: async () => {},
      toggleMonitorMute: async () => {},
      setMonitorDim: async () => {},
      toggleMonitorDim: async () => {},
    },
  });

  try {
    await bridge.start();
    // Make reconnect fast for test
    bridge.client.options.reconnectPeriod = 200;

    for (let i = 0; i < 40 && !bridge.connected; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(bridge.connected, true);
    await new Promise((r) => setTimeout(r, 150));

    // 1. Verify LWT configured on CONNECT
    assert.equal(broker.connectPackets.length >= 1, true);
    assert.deepEqual(broker.connectPackets[0].will, {
      topic: 'focusrite/scarlett/availability',
      message: 'offline',
      retain: true,
      qos: 1,
    });

    // 2. Verify retained online availability, state, and HA discovery
    assert.ok(broker.receivedPublishes.some((p) => p.topic === 'focusrite/scarlett/availability' && p.message === 'online' && p.retain));
    assert.ok(broker.receivedPublishes.some((p) => p.topic === 'focusrite/scarlett/monitor/alt/state' && p.message === 'OFF' && p.retain));
    assert.ok(broker.receivedPublishes.some((p) => p.topic === 'focusrite/scarlett/monitor/profile/state' && p.message === 'Desktop 2.1' && p.retain));
    assert.ok(broker.receivedPublishes.some((p) => p.topic === 'homeassistant/switch/focusrite_s0test00000001/monitor_alt/config' && p.retain));

    // 3. Verify live inbound MQTT command triggers verified write + retained state update
    broker.receivedPublishes.length = 0;
    broker.sendPublishToClients('focusrite/scarlett/monitor/alt/set', 'ON');
    for (let i = 0; i < 30 && !altState; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(altState, true);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(broker.receivedPublishes.some((p) => p.topic === 'focusrite/scarlett/monitor/alt/state' && p.message === 'ON' && p.retain));

    // 4. Verify disconnect & automatic reconnect republishes availability & retained state
    broker.receivedPublishes.length = 0;
    const prevConnects = broker.connectPackets.length;
    broker.dropAllClients();
    for (let i = 0; i < 40 && broker.connectPackets.length <= prevConnects; i += 1) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(broker.connectPackets.length > prevConnects, 'MQTT client must automatically reconnect');
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(broker.receivedPublishes.some((p) => p.topic === 'focusrite/scarlett/availability' && p.message === 'online' && p.retain));
    assert.ok(broker.receivedPublishes.some((p) => p.topic === 'focusrite/scarlett/monitor/alt/state' && p.message === 'ON' && p.retain));

    // 5. Verify live testMqttConnection succeeds against running broker and fails cleanly on closed port
    const okTest = await testMqttConnection({ host: '127.0.0.1', port, tls: false });
    assert.equal(okTest.ok, true);
    assert.equal(okTest.connected, true);
    assert.equal(typeof okTest.latencyMs, 'number');

    const badTest = await testMqttConnection({ host: '127.0.0.1', port: 1, tls: false }, { timeoutMs: 800 });
    assert.equal(badTest.ok, false);
    assert.equal(badTest.connected, false);
  } finally {
    await bridge.stop();
    await new Promise((resolve) => broker.server.close(() => resolve()));
  }
});
