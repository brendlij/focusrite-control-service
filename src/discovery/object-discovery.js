import { OcaBlock } from 'aes70/src/controller/ControlClasses/OcaBlock.js';
import { OcaRoot } from 'aes70/src/controller/ControlClasses/OcaRoot.js';
import { OcaStringSensor } from 'aes70/src/controller/ControlClasses/OcaStringSensor.js';
import { OcaUint32Sensor } from 'aes70/src/controller/ControlClasses/OcaUint32Sensor.js';
import { OcaGain } from 'aes70/src/controller/ControlClasses/OcaGain.js';
import { OcaSwitch } from 'aes70/src/controller/ControlClasses/OcaSwitch.js';

export const ROOT_BLOCK_ONO = 100;
export const CAPABILITY_SCHEMA_VERSION = 1;

export const OCA_CLASS = Object.freeze({
  BLOCK: '1.1.3',
  BOOLEAN_ACTUATOR: '1.1.1.1.1',
  STRING_ACTUATOR: '1.1.1.1.12',
  MUTE: '1.1.1.2',
  SWITCH: '1.1.1.4',
  GAIN: '1.1.1.5',
  PAN_BALANCE: '1.1.1.6',
  BOOLEAN_SENSOR: '1.1.2.1.1',
  UINT_SENSOR: '1.1.2.1.8',
  STRING_SENSOR: '1.1.2.1.12',
  LEVEL_SENSOR: '1.1.2.2',
});

export function formatClassId(classIdentification) {
  const raw = classIdentification?.ClassID;
  if (!raw) return '';
  if (typeof raw === 'string') {
    return Array.from(raw, (ch) => ch.charCodeAt(0)).join('.');
  }
  if (Array.isArray(raw) || ArrayBuffer.isView(raw)) {
    return Array.from(raw, (n) => Number(n)).join('.');
  }
  return String(raw);
}

export function isBlockClass(classId) {
  return classId === OCA_CLASS.BLOCK || classId.startsWith(`${OCA_CLASS.BLOCK}.`);
}

function firstVal(result) {
  if (result && typeof result.item === 'function') return result.item(0);
  if (Array.isArray(result)) return result[0];
  return result;
}

function gainRangeOf(result) {
  const value = Number(firstVal(result));
  const min = Number(typeof result?.item === 'function' ? result.item(1) : result?.[1]);
  const max = Number(typeof result?.item === 'function' ? result.item(2) : result?.[2]);
  return {
    value: Number.isFinite(value) ? value : 0,
    min: Number.isFinite(min) ? min : -127,
    max: Number.isFinite(max) ? max : 0,
  };
}

export function createAes70Reader(session) {
  return {
    async getMembers(blockOno) {
      const members = await session.call(
        (device) => new OcaBlock(blockOno, device).GetMembers(),
        `GetMembers(${blockOno})`,
      );
      return members.map((m) => ({
        ono: Number(m.ONo),
        classId: formatClassId(m.ClassIdentification),
      }));
    },

    async getRoles(onos) {
      if (!onos.length) return [];
      const results = await session.callBatch(
        onos.map((ono) => (device) => new OcaRoot(ono, device).GetRole().catch(() => 'Unknown')),
        `GetRole batch (${onos.length})`,
      );
      return results.map((r) => String(r ?? 'Unknown'));
    },

    async readString(ono) {
      const res = await session.call(
        (device) => new OcaStringSensor(ono, device).GetReading(),
        `ReadString(${ono})`,
      );
      return String(firstVal(res) ?? '');
    },

    async readUint(ono) {
      const res = await session.call(
        (device) => new OcaUint32Sensor(ono, device).GetReading(),
        `ReadUint(${ono})`,
      );
      return Number(firstVal(res));
    },

    async readGainRange(ono) {
      const res = await session.call(
        (device) => new OcaGain(ono, device).GetGain(),
        `ReadGain(${ono})`,
      );
      return gainRangeOf(res);
    },

    async readSwitchNames(ono) {
      try {
        const names = await session.call(
          (device) => new OcaSwitch(ono, device).GetPositionNames(),
          `GetPositionNames(${ono})`,
        );
        return Array.isArray(names) ? names.map(String) : [];
      } catch {
        return [];
      }
    },
  };
}

async function listBlockChildren(reader, blockOno) {
  const members = await reader.getMembers(blockOno);
  const roles = await reader.getRoles(members.map((m) => m.ono));
  return members.map((m, i) => ({
    ono: m.ono,
    classId: m.classId,
    role: roles[i] || 'Unknown',
  }));
}

function indexByRole(children) {
  const map = {};
  for (const child of children) {
    map[child.role] = child;
  }
  return map;
}

export async function discoverDeviceObjects(reader, { includeMixChannels = false, logger = null } = {}) {
  const rootChildren = await listBlockChildren(reader, ROOT_BLOCK_ONO);
  const rootByRole = indexByRole(rootChildren);

  // 1. DeviceInfo
  const deviceInfoBlock = rootByRole.DeviceInfo;
  const deviceInfoMap = {};
  const deviceInfo = {
    productName: 'Unknown Focusrite Device',
    productId: null,
    serialNumber: null,
    firmwareVersion: null,
  };

  if (deviceInfoBlock) {
    const fields = await listBlockChildren(reader, deviceInfoBlock.ono);
    for (const f of fields) {
      deviceInfoMap[f.role] = { ono: f.ono, classId: f.classId };
    }
    if (deviceInfoMap.ProductName) deviceInfo.productName = await reader.readString(deviceInfoMap.ProductName.ono).catch(() => deviceInfo.productName);
    if (deviceInfoMap.ProductId) deviceInfo.productId = await reader.readUint(deviceInfoMap.ProductId.ono).catch(() => null);
    if (deviceInfoMap.SerialNumber) deviceInfo.serialNumber = await reader.readString(deviceInfoMap.SerialNumber.ono).catch(() => null);
    if (deviceInfoMap.FirmwareVersion) deviceInfo.firmwareVersion = await reader.readString(deviceInfoMap.FirmwareVersion.ono).catch(() => null);
  }

  // 2. MainOutputs
  const mainOutputs = {};
  if (rootByRole.MainOutputs) {
    const children = await listBlockChildren(reader, rootByRole.MainOutputs.ono);
    for (const child of children) {
      mainOutputs[child.role] = { ono: child.ono, classId: child.classId };
    }
    if (mainOutputs.ActiveMonitorGroup && mainOutputs.ActiveMonitorGroup.classId === OCA_CLASS.SWITCH) {
      mainOutputs.ActiveMonitorGroup.positionNames = await reader.readSwitchNames(mainOutputs.ActiveMonitorGroup.ono);
    }
    if (mainOutputs.Gain && mainOutputs.Gain.classId === OCA_CLASS.GAIN) {
      const range = await reader.readGainRange(mainOutputs.Gain.ono).catch(() => ({ min: -127, max: 0 }));
      mainOutputs.Gain.min = range.min;
      mainOutputs.Gain.max = range.max;
    }
  }

  // 3. Inputs (discover all analogue preamps and digital inputs)
  const inputs = [];
  if (rootByRole.Inputs) {
    const inputBlocks = (await listBlockChildren(reader, rootByRole.Inputs.ono)).filter((c) => isBlockClass(c.classId));
    for (const block of inputBlocks) {
      const children = await listBlockChildren(reader, block.ono);
      const byRole = indexByRole(children);
      const type = byRole.Type ? await reader.readString(byRole.Type.ono).catch(() => 'unknown') : 'unknown';
      const name = byRole.Name ? await reader.readString(byRole.Name.ono).catch(() => `Input ${block.role}`) : `Input ${block.role}`;

      const entry = {
        index: Number(block.role) || inputs.length + 1,
        role: block.role,
        ono: block.ono,
        name,
        type,
        isPreamp: type === 'preamp' || Boolean(byRole.Gain),
        controls: Object.fromEntries(children.map((c) => [c.role, { ono: c.ono, classId: c.classId }])),
      };

      if (entry.controls.Gain) {
        const range = await reader.readGainRange(entry.controls.Gain.ono).catch(() => ({ min: 0, max: 70 }));
        entry.controls.Gain.min = range.min;
        entry.controls.Gain.max = range.max;
      }
      if (entry.controls.AirMode) {
        entry.controls.AirMode.positionNames = await reader.readSwitchNames(entry.controls.AirMode.ono);
      }
      inputs.push(entry);
    }
  }

  // 4. Outputs (Line outputs, Headphones 1 & 2, Digital outputs)
  const outputs = [];
  if (rootByRole.Outputs) {
    const outputBlocks = (await listBlockChildren(reader, rootByRole.Outputs.ono)).filter((c) => isBlockClass(c.classId));
    let sharedRouteNames = null;
    for (const block of outputBlocks) {
      const children = await listBlockChildren(reader, block.ono);
      const byRole = indexByRole(children);
      const type = byRole.Type ? await reader.readString(byRole.Type.ono).catch(() => 'unknown') : 'unknown';
      const name = byRole.Name ? await reader.readString(byRole.Name.ono).catch(() => `Output ${block.role}`) : `Output ${block.role}`;

      const entry = {
        index: Number(block.role) || outputs.length + 1,
        role: block.role,
        ono: block.ono,
        name,
        type,
        controls: Object.fromEntries(children.map((c) => [c.role, { ono: c.ono, classId: c.classId }])),
      };

      if (entry.controls.Gain) {
        const range = await reader.readGainRange(entry.controls.Gain.ono).catch(() => ({ min: -127, max: 0 }));
        entry.controls.Gain.min = range.min;
        entry.controls.Gain.max = range.max;
      }
      if (entry.controls.RoutedSource) {
        if (!sharedRouteNames) {
          sharedRouteNames = await reader.readSwitchNames(entry.controls.RoutedSource.ono);
        }
        entry.controls.RoutedSource.positionNames = sharedRouteNames;
      }
      outputs.push(entry);
    }
  }

  // 5. Mixes
  const mixes = [];
  if (rootByRole.Mixes) {
    const mixBlocks = (await listBlockChildren(reader, rootByRole.Mixes.ono)).filter((c) => isBlockClass(c.classId));
    for (const block of mixBlocks) {
      const children = await listBlockChildren(reader, block.ono);
      const byRole = indexByRole(children);
      const name = byRole.Name ? await reader.readString(byRole.Name.ono).catch(() => `Mix ${block.role}`) : `Mix ${block.role}`;
      const entry = {
        index: Number(block.role),
        role: block.role,
        ono: block.ono,
        name,
        controls: Object.fromEntries(children.filter((c) => c.role !== 'Channels').map((c) => [c.role, { ono: c.ono, classId: c.classId }])),
        channelsBlockOno: byRole.Channels?.ono ?? null,
        channels: [],
      };
      if (entry.controls.Gain) {
        const range = await reader.readGainRange(entry.controls.Gain.ono).catch(() => ({ min: -128, max: 6 }));
        entry.controls.Gain.min = range.min;
        entry.controls.Gain.max = range.max;
      }

      if (includeMixChannels && entry.channelsBlockOno) {
        const chBlocks = (await listBlockChildren(reader, entry.channelsBlockOno)).filter((c) => isBlockClass(c.classId));
        // Discover first 16 channels (analogue + primary playback) to keep discovery fast & responsive
        for (const chBlock of chBlocks.slice(0, 16)) {
          const chChildren = await listBlockChildren(reader, chBlock.ono);
          const chByRole = indexByRole(chChildren);
          const chName = chByRole.Name ? await reader.readString(chByRole.Name.ono).catch(() => `Ch ${chBlock.role}`) : `Ch ${chBlock.role}`;
          const chGroup = chByRole.Group ? await reader.readString(chByRole.Group.ono).catch(() => '') : '';
          entry.channels.push({
            index: Number(chBlock.role),
            ono: chBlock.ono,
            name: chName,
            group: chGroup,
            controls: Object.fromEntries(chChildren.map((c) => [c.role, { ono: c.ono, classId: c.classId }])),
          });
        }
      }
      mixes.push(entry);
    }
  }

  // 6. Settings (check if sample rate / clock source are exposed)
  const settings = {};
  if (rootByRole.Settings) {
    const settingChildren = await listBlockChildren(reader, rootByRole.Settings.ono);
    for (const c of settingChildren) {
      settings[c.role] = { ono: c.ono, classId: c.classId };
    }
  }

  // Group headphones cleanly by name (stereo pair -> logical Headphone 1 / Headphone 2)
  const headphones = [];
  const seenHeadphoneNames = new Set();
  for (const out of outputs.filter((o) => o.type === 'headphones')) {
    if (seenHeadphoneNames.has(out.name)) continue;
    seenHeadphoneNames.add(out.name);
    const pair = outputs.filter((o) => o.type === 'headphones' && o.name === out.name);
    headphones.push({
      id: `headphones-${headphones.length + 1}`,
      name: out.name,
      channelIndices: pair.map((p) => p.index),
      gainOnos: pair.map((p) => p.controls.Gain?.ono).filter(Boolean),
      routeOnos: pair.map((p) => p.controls.RoutedSource?.ono).filter(Boolean),
      min: out.controls.Gain?.min ?? -127,
      max: out.controls.Gain?.max ?? 0,
    });
  }

  const capabilities = {
    schemaVersion: CAPABILITY_SCHEMA_VERSION,
    discoveredAt: new Date().toISOString(),
    deviceInfo,
    deviceInfoMap,
    mainOutputs,
    inputs,
    preampInputs: inputs.filter((i) => i.isPreamp),
    outputs,
    headphones,
    mixes,
    settings,
    supported: {
      monitorAlt: Boolean(mainOutputs.ActiveMonitorGroup),
      monitorGain: Boolean(mainOutputs.Gain),
      monitorMute: Boolean(mainOutputs.Mute),
      monitorDim: Boolean(mainOutputs.Dim),
      monitorMeters: Boolean(mainOutputs.LeftMeter && mainOutputs.RightMeter),
      monitorClipping: Boolean(mainOutputs.Clipping),
      sampleRate: Boolean(settings.SampleRate),
      clockSource: Boolean(settings.ClockSource),
      clockSync: Boolean(settings.ClockSync || settings.SyncStatus),
      headphones: headphones.length,
      preamps: inputs.filter((i) => i.isPreamp).length,
      mixes: mixes.length,
    },
  };

  logger?.info('Discovered AES70 device capabilities', {
    productName: deviceInfo.productName,
    serialNumber: deviceInfo.serialNumber,
    firmwareVersion: deviceInfo.firmwareVersion,
    preamps: capabilities.supported.preamps,
    outputs: outputs.length,
    headphones: headphones.length,
    mixes: mixes.length,
  });

  return capabilities;
}
