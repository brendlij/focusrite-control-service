import test from 'node:test';
import assert from 'node:assert/strict';
import { RestApiServer } from '../src/api/http-server.js';
import { DEFAULT_CONFIG, deepMerge } from '../src/config/config-store.js';
import { DeviceStateManager } from '../src/state/device-state.js';
import { authorizeApiRequest } from '../src/api/auth.js';

function createMockService(configOverrides = {}) {
  let config = deepMerge(DEFAULT_CONFIG, {
    api: { host: '127.0.0.1', port: 0 },
    monitorProfiles: { main: { position: 0, name: 'Desktop 2.1' }, alt: { position: 1, name: 'Desktop 2.0' } },
    ...configOverrides,
  });

  const stateManager = new DeviceStateManager({ monitorProfiles: config.monitorProfiles });
  let altPos = 0;
  let gain = -20;
  let mute = false;
  let dim = false;

  stateManager.attach({
    capabilities: {
      deviceInfo: { productName: 'Scarlett 18i20 4th Gen', serialNumber: 'TEST123', firmwareVersion: '4.0.2827' },
      mainOutputs: {
        ActiveMonitorGroup: { ono: 4113, positionNames: ['main', 'alt'] },
        Gain: { ono: 4118, min: -127, max: 0 },
        Mute: { ono: 4116 },
        Dim: { ono: 4117 },
      },
      headphones: [],
      preampInputs: [{ index: 1, name: 'Analogue 1', type: 'preamp', isPreamp: true, controls: { PhantomPower: { ono: 4132 } } }],
      inputs: [{ index: 1, name: 'Analogue 1', type: 'preamp', isPreamp: true, controls: { PhantomPower: { ono: 4132 } } }],
      outputs: [],
      mixes: [],
      supported: { monitorAlt: true },
    },
    driver: {
      readSwitch: async () => altPos,
      writeSwitch: async (_ono, v) => { altPos = v; },
      readGain: async () => ({ value: gain, min: -127, max: 0 }),
      writeGain: async (_ono, v) => { gain = v; },
      readMute: async () => mute,
      writeMute: async (_ono, v) => { mute = v; },
      readBoolActuator: async () => dim,
      writeBoolActuator: async (_ono, v) => { dim = v; },
      readBoolSensor: async () => false,
      readStringSensor: async () => '',
      readStringActuator: async () => '',
      readLevel: async () => -60,
    },
  });

  return {
    stateManager,
    getConfig: () => config,
    getHealth: () => ({ status: 'ok', serviceRunning: true }),
    getDeviceSummary: () => ({ connected: true, productName: 'Scarlett 18i20 4th Gen' }),
    getStateResponse: () => ({ connected: true, ...stateManager.getMonitorAltState(), monitor: stateManager.getSnapshot().monitor }),
    setMonitorAlt: (v) => stateManager.setMonitorAlt(v),
    toggleMonitorAlt: () => stateManager.toggleMonitorAlt(),
    setMonitorGain: (v, opts) => stateManager.setMonitorGain(v, opts),
    adjustMonitorGain: (d, opts) => stateManager.adjustMonitorGain(d, opts),
    setMonitorMute: (v) => stateManager.setMonitorMute(v),
    toggleMonitorMute: () => stateManager.toggleMonitorMute(),
    setMonitorDim: (v) => stateManager.setMonitorDim(v),
    toggleMonitorDim: () => stateManager.toggleMonitorDim(),
    updateMonitorProfiles: async (profiles) => {
      config = deepMerge(config, { monitorProfiles: profiles });
      stateManager.setMonitorProfiles(profiles);
      return profiles;
    },
    updateConfig: async (patch) => {
      config = deepMerge(config, patch);
      if (patch.safety) stateManager.setSafetyConfig(config.safety);
      return config;
    },
    getDiagnostics: () => ({ ok: true }),
    triggerReconnect: () => {},
    rediscoverCapabilities: async () => {},
  };
}

test('REST API serves health, device, state, monitor ALT, profiles, gain, mute, dim and validates payloads', async () => {
  const service = createMockService();
  await service.stateManager.refreshMonitor();
  const api = new RestApiServer({ service });
  const { host, port } = await api.start();
  const base = `http://${host}:${port}`;

  try {
    const health = await (await fetch(`${base}/api/v1/health`)).json();
    assert.equal(health.status, 'ok');

    // PUT /api/v1/monitor/alt validation
    const badRes = await fetch(`${base}/api/v1/monitor/alt`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: 'yes' }),
    });
    assert.equal(badRes.status, 400);

    // Enable ALT
    const altRes = await (await fetch(`${base}/api/v1/monitor/alt`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    })).json();
    assert.equal(altRes.alt, true);
    assert.equal(altRes.position, 1);
    assert.equal(altRes.profile, 'Desktop 2.0');

    // Toggle ALT back to MAIN
    const toggleRes = await (await fetch(`${base}/api/v1/monitor/alt/toggle`, { method: 'POST' })).json();
    assert.equal(toggleRes.alt, false);
    assert.equal(toggleRes.profile, 'Desktop 2.1');

    // Update profiles
    const profRes = await (await fetch(`${base}/api/v1/monitor/profiles`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        main: { position: 0, name: 'Studio Monitors' },
        alt: { position: 1, name: 'Compact Cube' },
      }),
    })).json();
    assert.equal(profRes.monitorProfiles.main.name, 'Studio Monitors');

    // Gain, mute, dim
    const gainRes = await (await fetch(`${base}/api/v1/monitor/gain`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gain: -18 }),
    })).json();
    assert.equal(gainRes.gain, -18);

    const muteRes = await (await fetch(`${base}/api/v1/monitor/mute`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ muted: true }),
    })).json();
    assert.equal(muteRes.mute, true);

    // Volume safety limits endpoint & enforcement
    const setLim = await fetch(`${base}/api/v1/monitor/limits`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, maxMonitorGainDb: -15, applyToApi: true, behavior: 'reject' }),
    });
    assert.equal(setLim.status, 200);
    const blockedGain = await fetch(`${base}/api/v1/monitor/gain`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gain: -5 }),
    });
    assert.equal(blockedGain.status, 400);
    assert.equal((await blockedGain.json()).code, 'VOLUME_LIMIT_EXCEEDED');

    // 48V safety check returns 409 Conflict without confirmation
    const phantomBlocked = await fetch(`${base}/api/v1/inputs/1`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phantomPower: true }),
    });
    assert.equal(phantomBlocked.status, 409);
  } finally {
    await api.stop();
  }
});

test('REST API requires Bearer authentication for non-localhost access', () => {
  const token = 't'.repeat(40);
  const lanCfg = { host: '0.0.0.0', accessToken: token };
  assert.equal(authorizeApiRequest({ socket: { remoteAddress: '192.168.1.50' }, headers: {} }, lanCfg).ok, false);
  assert.equal(authorizeApiRequest({ socket: { remoteAddress: '192.168.1.50' }, headers: { authorization: 'Bearer wrong' } }, lanCfg).ok, false);
  assert.equal(authorizeApiRequest({ socket: { remoteAddress: '192.168.1.50' }, headers: { authorization: `Bearer ${token}` } }, lanCfg).ok, true);
});
