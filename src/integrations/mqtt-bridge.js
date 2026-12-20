export function buildMqttTopics(baseTopic = 'focusrite/scarlett') {
  const base = String(baseTopic).replace(/\/+$/, '');
  return Object.freeze({
    base,
    availability: `${base}/availability`,
    altState: `${base}/monitor/alt/state`,
    altSet: `${base}/monitor/alt/set`,
    profileState: `${base}/monitor/profile/state`,
    volumeState: `${base}/monitor/volume/state`,
    volumeSet: `${base}/monitor/volume/set`,
    muteState: `${base}/monitor/mute/state`,
    muteSet: `${base}/monitor/mute/set`,
    dimState: `${base}/monitor/dim/state`,
    dimSet: `${base}/monitor/dim/set`,
  });
}

export function buildHomeAssistantDiscoveryPayloads({
  discoveryPrefix = 'homeassistant',
  baseTopic = 'focusrite/scarlett',
  deviceInfo = {},
  gainRange = { min: -127, max: 0 },
  safetyConfig = null,
} = {}) {
  const topics = buildMqttTopics(baseTopic);
  const serial = (deviceInfo.serialNumber || 'scarlett_default').toLowerCase().replace(/[^a-z0-9_-]/g, '_');
  const nodeId = `focusrite_${serial}`;
  const hwMin = gainRange.min ?? -127;
  const hwMax = gainRange.max ?? 0;
  const effectiveMax = (safetyConfig?.enabled && safetyConfig?.applyToMqtt !== false && Number.isFinite(Number(safetyConfig.maxMonitorGainDb)))
    ? Math.max(hwMin, Math.min(hwMax, Number(safetyConfig.maxMonitorGainDb)))
    : hwMax;
  const device = {
    identifiers: [nodeId],
    name: deviceInfo.productName || 'Focusrite Scarlett',
    manufacturer: 'Focusrite',
    model: deviceInfo.productName || 'Scarlett 18i20 4th Gen',
    ...(deviceInfo.firmwareVersion ? { sw_version: deviceInfo.firmwareVersion } : {}),
  };

  return [
    {
      // Switch for ALT monitor group — exposes cleanly through Home Assistant HomeKit Bridge for Siri
      topic: `${discoveryPrefix}/switch/${nodeId}/monitor_alt/config`,
      payload: {
        name: 'ALT Monitor Group',
        unique_id: `${nodeId}_monitor_alt`,
        default_entity_id: `switch.${nodeId}_monitor_alt`,
        state_topic: topics.altState,
        command_topic: topics.altSet,
        availability_topic: topics.availability,
        payload_on: 'ON',
        payload_off: 'OFF',
        state_on: 'ON',
        state_off: 'OFF',
        icon: 'mdi:speaker-multiple',
        device,
      },
    },
    {
      topic: `${discoveryPrefix}/sensor/${nodeId}/monitor_profile/config`,
      payload: {
        name: 'Active Monitor Profile',
        unique_id: `${nodeId}_monitor_profile`,
        default_entity_id: `sensor.${nodeId}_monitor_profile`,
        state_topic: topics.profileState,
        availability_topic: topics.availability,
        icon: 'mdi:audio-video',
        device,
      },
    },
    {
      topic: `${discoveryPrefix}/number/${nodeId}/monitor_volume/config`,
      payload: {
        name: 'Monitor Volume',
        unique_id: `${nodeId}_monitor_volume`,
        default_entity_id: `number.${nodeId}_monitor_volume`,
        state_topic: topics.volumeState,
        command_topic: topics.volumeSet,
        availability_topic: topics.availability,
        min: hwMin,
        max: effectiveMax,
        step: 1,
        unit_of_measurement: 'dB',
        mode: 'slider',
        icon: 'mdi:volume-high',
        device,
      },
    },
    {
      topic: `${discoveryPrefix}/switch/${nodeId}/monitor_mute/config`,
      payload: {
        name: 'Monitor Mute',
        unique_id: `${nodeId}_monitor_mute`,
        default_entity_id: `switch.${nodeId}_monitor_mute`,
        state_topic: topics.muteState,
        command_topic: topics.muteSet,
        availability_topic: topics.availability,
        payload_on: 'ON',
        payload_off: 'OFF',
        state_on: 'ON',
        state_off: 'OFF',
        icon: 'mdi:volume-mute',
        device,
      },
    },
    {
      topic: `${discoveryPrefix}/switch/${nodeId}/monitor_dim/config`,
      payload: {
        name: 'Monitor Dim',
        unique_id: `${nodeId}_monitor_dim`,
        default_entity_id: `switch.${nodeId}_monitor_dim`,
        state_topic: topics.dimState,
        command_topic: topics.dimSet,
        availability_topic: topics.availability,
        payload_on: 'ON',
        payload_off: 'OFF',
        state_on: 'ON',
        state_off: 'OFF',
        icon: 'mdi:volume-low',
        device,
      },
    },
  ];
}

export function parseBooleanCommand(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  if (['on', 'true', '1', 'yes'].includes(value)) return 'on';
  if (['off', 'false', '0', 'no'].includes(value)) return 'off';
  if (value === 'toggle') return 'toggle';
  return null;
}

export async function testMqttConnection(mqttConfig, { timeoutMs = 5000, mqttConnectFn = null } = {}) {
  if (!mqttConfig?.host || !String(mqttConfig.host).trim()) {
    return { ok: false, connected: false, error: 'Broker host is required.' };
  }
  const port = Number(mqttConfig.port ?? 1883);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, connected: false, error: 'Port must be between 1 and 65535.' };
  }

  let connectFn = mqttConnectFn;
  if (!connectFn) {
    try {
      const mod = await import('mqtt');
      connectFn = mod.connect || mod.default?.connect;
    } catch (error) {
      return { ok: false, connected: false, error: `Optional "mqtt" package not installed: ${error.message}` };
    }
  }

  const protocol = mqttConfig.tls ? 'mqtts' : 'mqtt';
  const url = `${protocol}://${String(mqttConfig.host).trim()}:${port}`;
  const startedAt = Date.now();

  return new Promise((resolve) => {
    let settled = false;
    let client = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { client?.end(true); } catch {}
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, connected: false, broker: url, error: `Connection timed out after ${timeoutMs} ms.` });
    }, timeoutMs);
    timer.unref?.();

    try {
      client = connectFn(url, {
        clientId: `${mqttConfig.clientId || 'focusrite-control-service'}-test-${Math.floor(Math.random() * 10000)}`,
        username: mqttConfig.username || undefined,
        password: mqttConfig.password || undefined,
        rejectUnauthorized: mqttConfig.rejectUnauthorized !== false,
        reconnectPeriod: 0,
        connectTimeout: timeoutMs,
      });

      client.once('connect', () => {
        finish({
          ok: true,
          connected: true,
          broker: url,
          latencyMs: Date.now() - startedAt,
        });
      });

      client.once('error', (err) => {
        finish({
          ok: false,
          connected: false,
          broker: url,
          error: err?.message || 'MQTT connection failed.',
        });
      });
    } catch (err) {
      finish({ ok: false, connected: false, broker: url, error: err?.message || 'MQTT connection failed.' });
    }
  });
}

export class MqttBridge {
  constructor({ config, safetyConfig = null, handlers, logger = null, mqttConnectFn = null } = {}) {
    this.config = config;
    this.safetyConfig = safetyConfig;
    this.handlers = handlers;
    this.logger = logger;
    this.mqttConnectFn = mqttConnectFn;
    this.client = null;
    this.connected = false;
    this.lastError = null;
    this.discoveryPublished = false;
    this.topics = buildMqttTopics(config.baseTopic);
  }

  setSafetyConfig(safetyConfig) {
    this.safetyConfig = safetyConfig;
  }

  getStatus() {
    return {
      enabled: Boolean(this.config.enabled),
      connected: this.connected,
      broker: this.config.enabled ? `${this.config.tls ? 'mqtts' : 'mqtt'}://${this.config.host}:${this.config.port}` : null,
      baseTopic: this.topics.base,
      discoveryEnabled: Boolean(this.config.discoveryEnabled),
      lastError: this.lastError,
    };
  }

  async start() {
    if (!this.config.enabled) {
      this.logger?.info('MQTT bridge disabled by configuration.');
      return;
    }

    let connectFn = this.mqttConnectFn;
    if (!connectFn) {
      try {
        const mod = await import('mqtt');
        connectFn = mod.connect || mod.default?.connect;
      } catch (error) {
        this.lastError = `Optional "mqtt" package is not installed: ${error.message}`;
        this.logger?.warn(this.lastError);
        return;
      }
    }

    const protocol = this.config.tls ? 'mqtts' : 'mqtt';
    const url = `${protocol}://${this.config.host}:${this.config.port}`;

    this.client = connectFn(url, {
      clientId: this.config.clientId || 'focusrite-control-service',
      username: this.config.username || undefined,
      password: this.config.password || undefined,
      rejectUnauthorized: this.config.rejectUnauthorized !== false,
      reconnectPeriod: 5000,
      connectTimeout: 10000,
      will: {
        topic: this.topics.availability,
        payload: 'offline',
        qos: this.config.qos ?? 1,
        retain: true,
      },
    });

    this.client.on('connect', () => {
      this.connected = true;
      this.lastError = null;
      this.logger?.info('Connected to MQTT broker', { url });

      const commandTopics = [
        this.topics.altSet,
        this.topics.volumeSet,
        this.topics.muteSet,
        this.topics.dimSet,
      ];
      this.client.subscribe(commandTopics, { qos: this.config.qos ?? 1 }, (err) => {
        if (err) this.logger?.warn('MQTT subscribe failed', { error: err.message });
      });

      const snapshot = this.handlers.getSnapshot?.();
      if (snapshot) {
        this.publishState(snapshot, { includeDiscovery: true });
      }
    });

    this.client.on('close', () => {
      this.connected = false;
    });

    this.client.on('error', (error) => {
      this.lastError = error.message;
      this.logger?.warn('MQTT error', { error: error.message });
    });

    this.client.on('message', (topic, payloadBuffer) => {
      this.handleMessage(topic, payloadBuffer.toString('utf8')).catch((error) => {
        this.logger?.warn('MQTT command failed (state not reported as changed)', {
          topic,
          error: error.message,
        });
      });
    });
  }

  async stop() {
    if (!this.client) return;
    try {
      if (this.connected) {
        this.#publish(this.topics.availability, 'offline');
      }
      await new Promise((resolve) => this.client.end(false, {}, () => resolve()));
    } catch {}
    this.client = null;
    this.connected = false;
  }

  #publish(topic, payload, { retain = this.config.retain !== false } = {}) {
    if (!this.client || !this.connected) return;
    this.client.publish(topic, String(payload), { qos: this.config.qos ?? 1, retain });
  }

  publishDiscovery(snapshot) {
    if (!this.config.discoveryEnabled || !this.connected) return;
    const payloads = buildHomeAssistantDiscoveryPayloads({
      discoveryPrefix: this.config.discoveryPrefix || 'homeassistant',
      baseTopic: this.topics.base,
      deviceInfo: snapshot?.device || {},
      gainRange: snapshot?.monitor?.gainRange || { min: -127, max: 0 },
      safetyConfig: this.safetyConfig,
    });
    for (const item of payloads) {
      this.#publish(item.topic, JSON.stringify(item.payload), { retain: true });
    }
    this.discoveryPublished = true;
  }

  publishState(snapshot, { includeDiscovery = false } = {}) {
    if (!this.client || !this.connected || !snapshot) return;

    if (includeDiscovery || (!this.discoveryPublished && snapshot.connected)) {
      this.publishDiscovery(snapshot);
    }

    this.#publish(this.topics.availability, snapshot.connected ? 'online' : 'offline');

    if (!snapshot.connected) return;

    const m = snapshot.monitor || {};
    if (typeof m.alt === 'boolean') {
      this.#publish(this.topics.altState, m.alt ? 'ON' : 'OFF');
    }
    if (typeof m.profile === 'string' && m.profile) {
      this.#publish(this.topics.profileState, m.profile);
    }
    if (typeof m.gain === 'number' && Number.isFinite(m.gain)) {
      this.#publish(this.topics.volumeState, String(m.gain));
    }
    if (typeof m.mute === 'boolean') {
      this.#publish(this.topics.muteState, m.mute ? 'ON' : 'OFF');
    }
    if (typeof m.dim === 'boolean') {
      this.#publish(this.topics.dimState, m.dim ? 'ON' : 'OFF');
    }
  }

  async handleMessage(topic, rawPayload) {
    // Hardware-verified write: handlers perform AES70 write + readback verification.
    // Only AFTER hardware verification succeeds do we publish the confirmed state.
    if (topic === this.topics.altSet) {
      const cmd = parseBooleanCommand(rawPayload);
      if (!cmd) throw new TypeError(`Invalid ALT command: ${rawPayload}`);
      if (cmd === 'toggle') await this.handlers.toggleMonitorAlt();
      else await this.handlers.setMonitorAlt(cmd === 'on');
      return;
    }

    if (topic === this.topics.muteSet) {
      const cmd = parseBooleanCommand(rawPayload);
      if (!cmd) throw new TypeError(`Invalid mute command: ${rawPayload}`);
      if (cmd === 'toggle') await this.handlers.toggleMonitorMute();
      else await this.handlers.setMonitorMute(cmd === 'on');
      return;
    }

    if (topic === this.topics.dimSet) {
      const cmd = parseBooleanCommand(rawPayload);
      if (!cmd) throw new TypeError(`Invalid dim command: ${rawPayload}`);
      if (cmd === 'toggle') await this.handlers.toggleMonitorDim();
      else await this.handlers.setMonitorDim(cmd === 'on');
      return;
    }

    if (topic === this.topics.volumeSet) {
      const num = Number(rawPayload);
      if (!Number.isFinite(num)) throw new TypeError(`Invalid monitor volume: ${rawPayload}`);
      await this.handlers.setMonitorGain(num);
    }
  }
}
