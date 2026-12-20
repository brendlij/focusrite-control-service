import test from 'node:test';
import assert from 'node:assert/strict';
import { DeviceStateManager } from '../src/state/device-state.js';

function createMockHardware({ failAltReadback = false } = {}) {
  const hw = {
    altPos: 0,
    gain: -25,
    mute: false,
    dim: false,
    hp1: -50,
    in1Gain: 15,
    in1Phantom: false,
    in1Air: false,
    in1Safe: false,
    in1Inst: false,
    subs: {},
  };

  const capabilities = {
    deviceInfo: {
      productName: 'Scarlett 18i20 4th Gen',
      productId: 33309,
      serialNumber: 'S0TEST00000001',
      firmwareVersion: '4.0.2827',
    },
    mainOutputs: {
      ActiveMonitorGroup: { ono: 4113, positionNames: ['main', 'alt'] },
      LeftMeter: { ono: 4114 },
      RightMeter: { ono: 4115 },
      Mute: { ono: 4116 },
      Dim: { ono: 4117 },
      Gain: { ono: 4118, min: -127, max: 0 },
    },
    headphones: [
      { id: 'headphones-1', name: 'Headphones 1', channelIndices: [11, 12], gainOnos: [4493, 4500], min: -127, max: 0 },
    ],
    preampInputs: [
      {
        index: 1,
        name: 'Analogue 1',
        type: 'preamp',
        isPreamp: true,
        controls: {
          Gain: { ono: 4127, min: 0, max: 70 },
          PhantomPower: { ono: 4132 },
          Safe: { ono: 4133 },
          AirOn: { ono: 4134 },
          AirMode: { ono: 4135, positionNames: ['presence', 'presence-drive'] },
          Instrument: { ono: 4136 },
        },
      },
    ],
    inputs: [],
    outputs: [],
    mixes: [],
    supported: { monitorAlt: true, monitorGain: true, monitorMute: true, monitorDim: true, monitorMeters: true },
  };
  capabilities.inputs = capabilities.preampInputs;

  const driver = {
    readSwitch: async (ono) => (ono === 4113 ? hw.altPos : 0),
    writeSwitch: async (ono, val) => {
      if (ono === 4113 && !failAltReadback) hw.altPos = val;
    },
    readGain: async (ono) => {
      if (ono === 4118) return { value: hw.gain, min: -127, max: 0 };
      if (ono === 4493 || ono === 4500) return { value: hw.hp1, min: -127, max: 0 };
      return { value: hw.in1Gain, min: 0, max: 70 };
    },
    writeGain: async (ono, val) => {
      if (ono === 4118) hw.gain = val;
      if (ono === 4493 || ono === 4500) hw.hp1 = val;
      if (ono === 4127) hw.in1Gain = val;
    },
    readMute: async () => hw.mute,
    writeMute: async (_ono, val) => { hw.mute = val; },
    readBoolActuator: async (ono) => {
      if (ono === 4117) return hw.dim;
      if (ono === 4132) return hw.in1Phantom;
      if (ono === 4133) return hw.in1Safe;
      if (ono === 4134) return hw.in1Air;
      if (ono === 4136) return hw.in1Inst;
      return false;
    },
    writeBoolActuator: async (ono, val) => {
      if (ono === 4117) hw.dim = val;
      if (ono === 4132) hw.in1Phantom = val;
      if (ono === 4133) hw.in1Safe = val;
      if (ono === 4134) hw.in1Air = val;
      if (ono === 4136) hw.in1Inst = val;
    },
    readBoolSensor: async () => false,
    readStringSensor: async () => 'idle',
    readStringActuator: async () => '',
    writeStringActuator: async () => {},
    readLevel: async () => -60,
    subscribeSwitch: async (ono, cb) => { hw.subs[ono] = cb; },
    subscribeGain: async (ono, cb) => { hw.subs[ono] = cb; },
    subscribeMute: async (ono, cb) => { hw.subs[ono] = cb; },
    subscribeBoolActuator: async (ono, cb) => { hw.subs[ono] = cb; },
  };

  return { hw, driver, capabilities };
}

test('verifies readback after every ALT write and throws when hardware mismatches', async () => {
  const { driver, capabilities } = createMockHardware({ failAltReadback: true });
  const mgr = new DeviceStateManager({
    monitorProfiles: { main: { position: 0, name: 'Desktop 2.1' }, alt: { position: 1, name: 'Desktop 2.0' } },
  });
  mgr.attach({ driver, capabilities });
  await mgr.refreshMonitor();

  await assert.rejects(() => mgr.setMonitorAlt(true), /verification failed/);
  assert.equal(mgr.getMonitorAltState().alt, false);
});

test('synchronizes physical hardware changes immediately via AES70 subscriptions', async () => {
  const { hw, driver, capabilities } = createMockHardware();
  const mgr = new DeviceStateManager({
    monitorProfiles: { main: { position: 0, name: 'Desktop 2.1' }, alt: { position: 1, name: 'Desktop 2.0' } },
  });
  mgr.attach({ driver, capabilities });
  await mgr.refreshFull();
  await mgr.enableSubscriptions();

  let observed = null;
  mgr.on('monitorChanged', (state) => { observed = state; });

  // Simulate user pressing ALT button directly on the Scarlett front panel
  hw.altPos = 1;
  hw.subs[4113](1);

  assert.deepEqual(observed, {
    connected: true,
    alt: true,
    position: 1,
    profileKey: 'alt',
    profile: 'Desktop 2.0',
  });
});

test('blocks enabling 48V phantom power without explicit user confirmation', async () => {
  const { hw, driver, capabilities } = createMockHardware();
  const mgr = new DeviceStateManager();
  mgr.attach({ driver, capabilities });
  await mgr.refreshFull();

  await assert.rejects(
    () => mgr.updateInput(1, { phantomPower: true }),
    (err) => err.code === 'PHANTOM_CONFIRMATION_REQUIRED',
  );
  assert.equal(hw.in1Phantom, false);

  const updated = await mgr.updateInput(1, { phantomPower: true }, { confirmPhantomPower: true });
  assert.equal(updated.phantomPower, true);
  assert.equal(hw.in1Phantom, true);
});

test('enforces configurable volume safety limits (reject, clamp, per-source toggles, and soft-clamp on step up)', async () => {
  const { hw, driver, capabilities } = createMockHardware();
  const mgr = new DeviceStateManager({
    safetyConfig: {
      enabled: true,
      maxMonitorGainDb: -15,
      maxHeadphoneGainDb: -20,
      maxOutputGainDb: -10,
      applyToApi: true,
      applyToMqtt: true,
      applyToTray: false,
      behavior: 'reject',
    },
  });
  mgr.attach({ driver, capabilities });
  await mgr.refreshFull();

  // API request above -15 dB is rejected without touching hardware
  await assert.rejects(
    () => mgr.setMonitorGain(-5, { source: 'api' }),
    (err) => err.code === 'VOLUME_LIMIT_EXCEEDED' && err.limitDb === -15,
  );
  assert.equal(hw.gain, -25);

  // MQTT request above -15 dB is also rejected
  await assert.rejects(
    () => mgr.setMonitorGain(0, { source: 'mqtt' }),
    (err) => err.code === 'VOLUME_LIMIT_EXCEEDED',
  );

  // Headphone limit (-20 dB) is enforced on API
  await assert.rejects(
    () => mgr.setHeadphoneGain('headphones-1', -5, { source: 'api' }),
    (err) => err.code === 'VOLUME_LIMIT_EXCEEDED' && err.limitDb === -20,
  );

  // Tray is excluded when applyToTray is false
  const trayRes = await mgr.setMonitorGain(-10, { source: 'tray' });
  assert.equal(trayRes.gain, -10);

  // Turning DOWN via API still works even when hardware is currently above the limit
  const downRes = await mgr.adjustMonitorGain(-2, { source: 'api' });
  assert.equal(downRes.gain, -12);

  // Clamp mode caps writes softly instead of rejecting
  mgr.setSafetyConfig({
    enabled: true,
    maxMonitorGainDb: -15,
    maxHeadphoneGainDb: -20,
    maxOutputGainDb: -10,
    applyToApi: true,
    applyToMqtt: true,
    applyToTray: true,
    behavior: 'clamp',
  });
  const clamped = await mgr.setMonitorGain(0, { source: 'mqtt' });
  assert.equal(clamped.gain, -15);
  assert.equal(clamped.clamped, true);
  assert.equal(hw.gain, -15);
});
