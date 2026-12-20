import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  MqttBridge,
  buildHomeAssistantDiscoveryPayloads,
  buildMqttTopics,
  parseBooleanCommand,
} from '../src/integrations/mqtt-bridge.js';

function createFakeMqttBroker() {
  const client = new EventEmitter();
  client.published = [];
  client.subscribed = [];
  client.ended = false;
  client.subscribe = (topics, _opts, cb) => {
    client.subscribed.push(...topics);
    cb?.(null);
  };
  client.publish = (topic, payload, opts) => {
    client.published.push({ topic, payload, opts });
  };
  client.end = (_force, _opts, cb) => {
    client.ended = true;
    cb?.();
  };
  return client;
}

test('generates Home Assistant MQTT Discovery entities including ALT switch for HomeKit Bridge and profile sensor', () => {
  const payloads = buildHomeAssistantDiscoveryPayloads({
    discoveryPrefix: 'homeassistant',
    baseTopic: 'focusrite/scarlett',
    deviceInfo: { productName: 'Scarlett 18i20 4th Gen', serialNumber: 'S0TEST00000001', firmwareVersion: '4.0.2827' },
    gainRange: { min: -127, max: 0 },
    safetyConfig: { enabled: true, applyToMqtt: true, maxMonitorGainDb: -12 },
  });

  const altSwitch = payloads.find((p) => p.topic.includes('/switch/') && p.topic.includes('monitor_alt'));
  const profileSensor = payloads.find((p) => p.topic.includes('/sensor/') && p.topic.includes('monitor_profile'));
  const volumeNumber = payloads.find((p) => p.topic.includes('/number/') && p.topic.includes('monitor_volume'));

  assert.ok(altSwitch);
  assert.equal(altSwitch.payload.state_topic, 'focusrite/scarlett/monitor/alt/state');
  assert.equal(altSwitch.payload.command_topic, 'focusrite/scarlett/monitor/alt/set');
  assert.equal(altSwitch.payload.availability_topic, 'focusrite/scarlett/availability');

  assert.ok(profileSensor);
  assert.equal(profileSensor.payload.state_topic, 'focusrite/scarlett/monitor/profile/state');

  assert.ok(volumeNumber);
  assert.equal(volumeNumber.payload.min, -127);
  assert.equal(volumeNumber.payload.max, -12);
});

test('MQTT bridge only publishes confirmed hardware state and rejects failed hardware writes', async () => {
  const fakeClient = createFakeMqttBroker();
  let hwAlt = false;
  let shouldFailHardware = false;

  const snapshot = () => ({
    connected: true,
    device: { productName: 'Scarlett 18i20 4th Gen', serialNumber: 'S0TEST00000001', firmwareVersion: '4.0.2827' },
    monitor: {
      alt: hwAlt,
      position: hwAlt ? 1 : 0,
      profile: hwAlt ? 'Desktop 2.0' : 'Desktop 2.1',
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
      port: 1883,
      baseTopic: 'focusrite/scarlett',
      discoveryEnabled: true,
      discoveryPrefix: 'homeassistant',
      qos: 1,
      retain: true,
    },
    mqttConnectFn: () => fakeClient,
    handlers: {
      getSnapshot: snapshot,
      setMonitorAlt: async (enabled) => {
        if (shouldFailHardware) throw new Error('Hardware write failed');
        hwAlt = enabled;
        bridge.publishState(snapshot());
      },
      toggleMonitorAlt: async () => {
        hwAlt = !hwAlt;
        bridge.publishState(snapshot());
      },
      setMonitorGain: async () => {},
      setMonitorMute: async () => {},
      toggleMonitorMute: async () => {},
      setMonitorDim: async () => {},
      toggleMonitorDim: async () => {},
    },
  });

  await bridge.start();
  fakeClient.emit('connect');

  const topics = buildMqttTopics('focusrite/scarlett');
  assert.ok(fakeClient.subscribed.includes(topics.altSet));
  assert.ok(fakeClient.published.some((p) => p.topic === topics.availability && p.payload === 'online'));
  assert.ok(fakeClient.published.some((p) => p.topic === topics.altState && p.payload === 'OFF'));

  // Successful command updates hardware and publishes confirmed ON state
  fakeClient.published.length = 0;
  await bridge.handleMessage(topics.altSet, 'ON');
  assert.equal(hwAlt, true);
  assert.ok(fakeClient.published.some((p) => p.topic === topics.altState && p.payload === 'ON'));
  assert.ok(fakeClient.published.some((p) => p.topic === topics.profileState && p.payload === 'Desktop 2.0'));

  // Failed hardware write must NOT publish any false state change
  fakeClient.published.length = 0;
  shouldFailHardware = true;
  await assert.rejects(() => bridge.handleMessage(topics.altSet, 'OFF'), /Hardware write failed/);
  assert.equal(fakeClient.published.length, 0);
  assert.equal(hwAlt, true);

  assert.equal(parseBooleanCommand('TOGGLE'), 'toggle');
  await bridge.stop();
  assert.equal(fakeClient.ended, true);
});
