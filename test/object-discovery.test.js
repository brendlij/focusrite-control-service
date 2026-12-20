import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OCA_CLASS, ROOT_BLOCK_ONO, discoverDeviceObjects } from '../src/discovery/object-discovery.js';
import { CapabilityCache, buildCacheKey } from '../src/discovery/capability-cache.js';

function createMockReader() {
  const blocks = {
    [ROOT_BLOCK_ONO]: [
      { ono: 4096, classId: OCA_CLASS.BLOCK, role: 'DeviceInfo' },
      { ono: 4101, classId: OCA_CLASS.BLOCK, role: 'Inputs' },
      { ono: 4102, classId: OCA_CLASS.BLOCK, role: 'Outputs' },
      { ono: 4103, classId: OCA_CLASS.BLOCK, role: 'Mixes' },
      { ono: 4104, classId: OCA_CLASS.BLOCK, role: 'Settings' },
      { ono: 4112, classId: OCA_CLASS.BLOCK, role: 'MainOutputs' },
    ],
    4096: [
      { ono: 4097, classId: OCA_CLASS.STRING_SENSOR, role: 'ProductName' },
      { ono: 4098, classId: OCA_CLASS.UINT_SENSOR, role: 'ProductId' },
      { ono: 4099, classId: OCA_CLASS.STRING_SENSOR, role: 'SerialNumber' },
      { ono: 4100, classId: OCA_CLASS.STRING_SENSOR, role: 'FirmwareVersion' },
    ],
    4112: [
      { ono: 4113, classId: OCA_CLASS.SWITCH, role: 'ActiveMonitorGroup' },
      { ono: 4114, classId: OCA_CLASS.LEVEL_SENSOR, role: 'LeftMeter' },
      { ono: 4115, classId: OCA_CLASS.LEVEL_SENSOR, role: 'RightMeter' },
      { ono: 4116, classId: OCA_CLASS.MUTE, role: 'Mute' },
      { ono: 4117, classId: OCA_CLASS.BOOLEAN_ACTUATOR, role: 'Dim' },
      { ono: 4118, classId: OCA_CLASS.GAIN, role: 'Gain' },
    ],
    4101: [
      { ono: 4119, classId: OCA_CLASS.BLOCK, role: '1' },
      { ono: 4137, classId: OCA_CLASS.BLOCK, role: '2' },
    ],
    4119: [
      { ono: 4120, classId: OCA_CLASS.STRING_SENSOR, role: 'Name' },
      { ono: 4122, classId: OCA_CLASS.STRING_SENSOR, role: 'Type' },
      { ono: 4127, classId: OCA_CLASS.GAIN, role: 'Gain' },
      { ono: 4132, classId: OCA_CLASS.BOOLEAN_ACTUATOR, role: 'PhantomPower' },
      { ono: 4135, classId: OCA_CLASS.SWITCH, role: 'AirMode' },
      { ono: 4136, classId: OCA_CLASS.BOOLEAN_ACTUATOR, role: 'Instrument' },
    ],
    4137: [
      { ono: 4138, classId: OCA_CLASS.STRING_SENSOR, role: 'Name' },
      { ono: 4140, classId: OCA_CLASS.STRING_SENSOR, role: 'Type' },
      { ono: 4145, classId: OCA_CLASS.GAIN, role: 'Gain' },
      { ono: 4150, classId: OCA_CLASS.BOOLEAN_ACTUATOR, role: 'PhantomPower' },
    ],
    4102: [
      { ono: 4487, classId: OCA_CLASS.BLOCK, role: '11' },
      { ono: 4494, classId: OCA_CLASS.BLOCK, role: '12' },
    ],
    4487: [
      { ono: 4488, classId: OCA_CLASS.STRING_SENSOR, role: 'Name' },
      { ono: 4489, classId: OCA_CLASS.STRING_SENSOR, role: 'Type' },
      { ono: 4492, classId: OCA_CLASS.SWITCH, role: 'RoutedSource' },
      { ono: 4493, classId: OCA_CLASS.GAIN, role: 'Gain' },
    ],
    4494: [
      { ono: 4495, classId: OCA_CLASS.STRING_SENSOR, role: 'Name' },
      { ono: 4496, classId: OCA_CLASS.STRING_SENSOR, role: 'Type' },
      { ono: 4499, classId: OCA_CLASS.SWITCH, role: 'RoutedSource' },
      { ono: 4500, classId: OCA_CLASS.GAIN, role: 'Gain' },
    ],
    4103: [{ ono: 4635, classId: OCA_CLASS.BLOCK, role: '0' }],
    4635: [
      { ono: 4636, classId: OCA_CLASS.STRING_SENSOR, role: 'Name' },
      { ono: 4640, classId: OCA_CLASS.GAIN, role: 'Gain' },
      { ono: 4641, classId: OCA_CLASS.MUTE, role: 'Mute' },
    ],
    4104: [],
  };

  const roles = new Map();
  for (const list of Object.values(blocks)) {
    for (const item of list) roles.set(item.ono, item.role);
  }

  const strings = {
    4097: 'Scarlett 18i20 4th Gen',
    4099: 'S0TEST00000001',
    4100: '4.0.2827',
    4120: 'Analogue 1',
    4122: 'preamp',
    4138: 'Analogue 2',
    4140: 'preamp',
    4488: 'Headphones 1',
    4489: 'headphones',
    4495: 'Headphones 1',
    4496: 'headphones',
    4636: 'Mix A',
  };

  return {
    getMembers: async (ono) => (blocks[ono] || []).map(({ ono: id, classId }) => ({ ono: id, classId })),
    getRoles: async (onos) => onos.map((id) => roles.get(id) || 'Unknown'),
    readString: async (ono) => strings[ono] ?? '',
    readUint: async () => 33309,
    readGainRange: async (ono) => (ono === 4127 || ono === 4145 ? { value: 10, min: 0, max: 70 } : { value: -25, min: -127, max: 0 }),
    readSwitchNames: async (ono) => {
      if (ono === 4113) return ['main', 'alt'];
      if (ono === 4135) return ['presence', 'presence-drive'];
      return ['None', 'Mix A'];
    },
  };
}

test('dynamically discovers DeviceInfo, MainOutputs, Inputs, Headphones, Mixes via GetMembers()', async () => {
  const caps = await discoverDeviceObjects(createMockReader());

  assert.equal(caps.deviceInfo.productName, 'Scarlett 18i20 4th Gen');
  assert.equal(caps.deviceInfo.serialNumber, 'S0TEST00000001');
  assert.equal(caps.mainOutputs.ActiveMonitorGroup.ono, 4113);
  assert.deepEqual(caps.mainOutputs.ActiveMonitorGroup.positionNames, ['main', 'alt']);
  assert.equal(caps.preampInputs.length, 2);
  assert.equal(caps.headphones.length, 1);
  assert.deepEqual(caps.headphones[0].gainOnos, [4493, 4500]);
  assert.equal(caps.mixes.length, 1);
  assert.equal(caps.supported.sampleRate, false);
  assert.equal(caps.supported.clockSource, false);
  assert.equal(caps.supported.monitorAlt, true);
});

test('capability cache keys strictly by serial, productId, firmwareVersion, and protocolVersion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'focusrite-cache-test-'));
  try {
    const cache = new CapabilityCache(join(dir, 'cache.json'));
    const caps = await discoverDeviceObjects(createMockReader());
    const id = { serialNumber: 'S0TEST00000001', productId: 33309, firmwareVersion: '4.0.2827', protocolVersion: '2' };

    await cache.set(id, caps);
    const cache2 = new CapabilityCache(join(dir, 'cache.json'));
    await cache2.load();

    assert.ok(cache2.get(id));
    // Different firmware must NOT return stale cache entry
    assert.equal(cache2.get({ ...id, firmwareVersion: '4.1.0000' }), null);
    assert.ok(buildCacheKey(id).includes('4.0.2827'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
