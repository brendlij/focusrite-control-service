import { EventEmitter } from 'node:events';
import { OcaBooleanActuator } from 'aes70/src/controller/ControlClasses/OcaBooleanActuator.js';
import { OcaBooleanSensor } from 'aes70/src/controller/ControlClasses/OcaBooleanSensor.js';
import { OcaGain } from 'aes70/src/controller/ControlClasses/OcaGain.js';
import { OcaLevelSensor } from 'aes70/src/controller/ControlClasses/OcaLevelSensor.js';
import { OcaMute } from 'aes70/src/controller/ControlClasses/OcaMute.js';
import { OcaPanBalance } from 'aes70/src/controller/ControlClasses/OcaPanBalance.js';
import { OcaStringActuator } from 'aes70/src/controller/ControlClasses/OcaStringActuator.js';
import { OcaStringSensor } from 'aes70/src/controller/ControlClasses/OcaStringSensor.js';
import { OcaSwitch } from 'aes70/src/controller/ControlClasses/OcaSwitch.js';

function firstVal(result) {
  if (result && typeof result.item === 'function') return result.item(0);
  if (Array.isArray(result)) return result[0];
  return result;
}

function gainTuple(result) {
  const value = Number(firstVal(result));
  const min = Number(typeof result?.item === 'function' ? result.item(1) : result?.[1]);
  const max = Number(typeof result?.item === 'function' ? result.item(2) : result?.[2]);
  return {
    value: Number.isFinite(value) ? Number(value.toFixed(2)) : null,
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
  };
}

/**
 * Reads back hardware state with bounded short retries to tolerate Focusrite Control 2's
 * brief (~10-60ms) asynchronous USB FCP propagation window after a write.
 */
async function verifyReadback(readFn, matches, { attempts = 5, delayMs = 60 } = {}) {
  let latest;
  for (let i = 0; i < attempts; i += 1) {
    latest = await readFn();
    if (matches(latest)) return { ok: true, value: latest };
    if (i < attempts - 1) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return { ok: false, value: latest };
}

export function mapAltState(position, monitorProfiles) {
  const pos = Number(position);
  if (pos !== 0 && pos !== 1) {
    throw new RangeError(`Unexpected monitor group position: ${position}. Expected 0 (MAIN) or 1 (ALT).`);
  }
  const alt = pos === 1;
  const profileKey = alt ? 'alt' : 'main';
  const profileName = alt
    ? (monitorProfiles?.alt?.name || 'ALT')
    : (monitorProfiles?.main?.name || 'Main');
  return {
    alt,
    position: pos,
    profileKey,
    profile: profileName,
  };
}

export function createAes70Driver(session) {
  return {
    readSwitch: async (ono) => Number(firstVal(await session.call((d) => new OcaSwitch(ono, d).GetPosition(), `GetPosition(${ono})`))),
    writeSwitch: async (ono, pos) => session.call((d) => new OcaSwitch(ono, d).SetPosition(pos), `SetPosition(${ono})`),
    readGain: async (ono) => gainTuple(await session.call((d) => new OcaGain(ono, d).GetGain(), `GetGain(${ono})`)),
    writeGain: async (ono, val) => session.call((d) => new OcaGain(ono, d).SetGain(val), `SetGain(${ono})`),
    readMute: async (ono) => Number(await session.call((d) => new OcaMute(ono, d).GetState(), `GetMute(${ono})`)) === 1,
    writeMute: async (ono, muted) => session.call((d) => new OcaMute(ono, d).SetState(muted ? 1 : 2), `SetMute(${ono})`),
    readBoolActuator: async (ono) => Boolean(firstVal(await session.call((d) => new OcaBooleanActuator(ono, d).GetSetting(), `GetSetting(${ono})`))),
    writeBoolActuator: async (ono, val) => session.call((d) => new OcaBooleanActuator(ono, d).SetSetting(Boolean(val)), `SetSetting(${ono})`),
    readBoolSensor: async (ono) => Boolean(firstVal(await session.call((d) => new OcaBooleanSensor(ono, d).GetReading(), `GetBoolSensor(${ono})`))),
    readStringSensor: async (ono) => String(firstVal(await session.call((d) => new OcaStringSensor(ono, d).GetReading(), `GetStringSensor(${ono})`)) ?? ''),
    readStringActuator: async (ono) => String(firstVal(await session.call((d) => new OcaStringActuator(ono, d).GetSetting(), `GetStringActuator(${ono})`)) ?? ''),
    writeStringActuator: async (ono, val) => session.call((d) => new OcaStringActuator(ono, d).SetSetting(String(val)), `SetStringActuator(${ono})`),
    readLevel: async (ono) => Number(firstVal(await session.call((d) => new OcaLevelSensor(ono, d).GetReading(), `GetLevel(${ono})`))),
    readPan: async (ono) => Number(firstVal(await session.call((d) => new OcaPanBalance(ono, d).GetPosition(), `GetPan(${ono})`))),
    writePan: async (ono, val) => session.call((d) => new OcaPanBalance(ono, d).SetPosition(val), `SetPan(${ono})`),
    subscribeSwitch: async (ono, cb) => session.subscribe(new OcaSwitch(ono, session.device).OnPositionChanged, (val) => cb(Number(firstVal(val))), `SubSwitch(${ono})`),
    subscribeGain: async (ono, cb) => session.subscribe(new OcaGain(ono, session.device).OnGainChanged, (val) => cb(Number(firstVal(val))), `SubGain(${ono})`),
    subscribeMute: async (ono, cb) => session.subscribe(new OcaMute(ono, session.device).OnStateChanged, (val) => cb(Number(val) === 1), `SubMute(${ono})`),
    subscribeBoolActuator: async (ono, cb) => session.subscribe(new OcaBooleanActuator(ono, session.device).OnSettingChanged, (val) => cb(Boolean(firstVal(val))), `SubBool(${ono})`),
  };
}

export class DeviceStateManager extends EventEmitter {
  constructor({ monitorProfiles, safetyConfig = null, logger = null } = {}) {
    super();
    this.monitorProfiles = monitorProfiles || {
      main: { position: 0, name: 'Main' },
      alt: { position: 1, name: 'ALT' },
    };
    this.safetyConfig = safetyConfig || {
      enabled: false,
      maxMonitorGainDb: 0,
      maxHeadphoneGainDb: 0,
      maxOutputGainDb: 0,
      applyToApi: true,
      applyToMqtt: true,
      applyToTray: true,
      behavior: 'reject',
    };
    this.logger = logger;
    this.driver = null;
    this.capabilities = null;
    this.subscriptionsActive = false;
    this.lastCommunicationAt = null;

    this.state = this.#createEmptyState();
  }

  setSafetyConfig(safetyConfig) {
    if (!safetyConfig) return;
    this.safetyConfig = structuredClone(safetyConfig);
  }

  #enforceGainLimit(requestedDb, { kind, source = 'internal', min, max, forceClamp = false }) {
    const s = this.safetyConfig;
    if (!s?.enabled) return { targetDb: requestedDb, clamped: false, limitDb: null };

    const applies = (source === 'api' && s.applyToApi !== false)
      || (source === 'mqtt' && s.applyToMqtt !== false)
      || (source === 'tray' && s.applyToTray !== false);

    if (!applies) return { targetDb: requestedDb, clamped: false, limitDb: null };

    const limitField = kind === 'monitor'
      ? 'maxMonitorGainDb'
      : (kind === 'headphone' ? 'maxHeadphoneGainDb' : 'maxOutputGainDb');
    const limitDb = Number(s[limitField]);
    if (!Number.isFinite(limitDb)) return { targetDb: requestedDb, clamped: false, limitDb: null };

    const effectiveMax = Math.max(min, Math.min(max, limitDb));
    if (requestedDb <= effectiveMax) {
      return { targetDb: requestedDb, clamped: false, limitDb: effectiveMax };
    }

    if (forceClamp || s.behavior === 'clamp') {
      this.logger?.warn(`Clamped ${kind} gain to safety limit`, {
        source,
        requestedDb,
        clampedToDb: effectiveMax,
      });
      return { targetDb: effectiveMax, clamped: true, limitDb: effectiveMax };
    }

    const err = new Error(`Requested ${kind} gain (${requestedDb} dB) exceeds configured safety limit (${effectiveMax} dB) for ${source}.`);
    err.code = 'VOLUME_LIMIT_EXCEEDED';
    err.statusCode = 400;
    err.limitDb = effectiveMax;
    throw err;
  }

  #createEmptyState() {
    return {
      connected: false,
      lastCommunicationAt: null,
      device: {
        productName: null,
        productId: null,
        serialNumber: null,
        firmwareVersion: null,
        sampleRate: { available: false, value: null, reason: 'Not exposed by Focusrite Control 2 AES70 server' },
        clockSource: { available: false, value: null, reason: 'Not exposed by Focusrite Control 2 AES70 server' },
        clockSync: { available: false, value: null, reason: 'Not exposed by Focusrite Control 2 AES70 server' },
      },
      monitor: {
        alt: null,
        position: null,
        profileKey: null,
        profile: null,
        gain: null,
        gainRange: { min: -127, max: 0 },
        mute: null,
        dim: null,
        meters: { available: false, left: null, right: null },
        clipping: { available: false, value: null, reason: 'Output clipping indicator is not exposed by FC2 AES70' },
      },
      headphones: [],
      inputs: [],
      outputs: [],
      mixes: [],
      subscriptionsActive: false,
    };
  }

  setMonitorProfiles(monitorProfiles) {
    this.monitorProfiles = structuredClone(monitorProfiles);
    if (this.state.monitor.position === 0 || this.state.monitor.position === 1) {
      const mapped = mapAltState(this.state.monitor.position, this.monitorProfiles);
      this.state.monitor = { ...this.state.monitor, ...mapped };
      this.emit('stateChanged', this.getSnapshot());
    }
  }

  attach({ driver, capabilities }) {
    this.driver = driver;
    this.capabilities = capabilities;
    this.subscriptionsActive = false;
    this.state.connected = true;
    this.state.device = {
      ...this.state.device,
      productName: capabilities.deviceInfo?.productName ?? null,
      productId: capabilities.deviceInfo?.productId ?? null,
      serialNumber: capabilities.deviceInfo?.serialNumber ?? null,
      firmwareVersion: capabilities.deviceInfo?.firmwareVersion ?? null,
      sampleRate: capabilities.supported?.sampleRate
        ? { available: true, value: null }
        : { available: false, value: null, reason: 'Not exposed by Focusrite Control 2 AES70 server' },
      clockSource: capabilities.supported?.clockSource
        ? { available: true, value: null }
        : { available: false, value: null, reason: 'Not exposed by Focusrite Control 2 AES70 server' },
      clockSync: capabilities.supported?.clockSync
        ? { available: true, value: null }
        : { available: false, value: null, reason: 'Not exposed by Focusrite Control 2 AES70 server' },
    };
    this.state.monitor.meters.available = Boolean(capabilities.supported?.monitorMeters);
    if (capabilities.mainOutputs?.Gain) {
      this.state.monitor.gainRange = {
        min: capabilities.mainOutputs.Gain.min ?? -127,
        max: capabilities.mainOutputs.Gain.max ?? 0,
      };
    }
  }

  detach() {
    this.driver = null;
    this.subscriptionsActive = false;
    this.state.connected = false;
    this.state.subscriptionsActive = false;
    this.emit('stateChanged', this.getSnapshot());
  }

  #assertReady() {
    if (!this.driver || !this.capabilities || !this.state.connected) {
      const err = new Error('Scarlett device is not connected.');
      err.code = 'DEVICE_UNAVAILABLE';
      throw err;
    }
  }

  #markComm() {
    const now = new Date().toISOString();
    this.lastCommunicationAt = now;
    this.state.lastCommunicationAt = now;
  }

  async enableSubscriptions() {
    this.#assertReady();
    const m = this.capabilities.mainOutputs || {};
    let count = 0;

    if (m.ActiveMonitorGroup && this.driver.subscribeSwitch) {
      try {
        await this.driver.subscribeSwitch(m.ActiveMonitorGroup.ono, (pos) => {
          if (pos === 0 || pos === 1) {
            const mapped = mapAltState(pos, this.monitorProfiles);
            const changed = this.state.monitor.position !== pos;
            this.state.monitor = { ...this.state.monitor, ...mapped };
            this.#markComm();
            if (changed) {
              this.logger?.info('Hardware monitor group changed', mapped);
              this.emit('monitorChanged', this.getMonitorAltState());
              this.emit('stateChanged', this.getSnapshot());
            }
          }
        });
        count += 1;
      } catch (error) {
        this.logger?.debug('ActiveMonitorGroup subscription unavailable', { error: error.message });
      }
    }

    if (m.Gain && this.driver.subscribeGain) {
      try {
        await this.driver.subscribeGain(m.Gain.ono, (gain) => {
          if (Number.isFinite(gain)) {
            const rounded = Number(gain.toFixed(2));
            const changed = this.state.monitor.gain !== rounded;
            this.state.monitor.gain = rounded;
            this.#markComm();
            if (changed) this.emit('stateChanged', this.getSnapshot());
          }
        });
        count += 1;
      } catch (error) {
        this.logger?.debug('MainOutputs Gain subscription unavailable', { error: error.message });
      }
    }

    if (m.Mute && this.driver.subscribeMute) {
      try {
        await this.driver.subscribeMute(m.Mute.ono, (muted) => {
          const changed = this.state.monitor.mute !== muted;
          this.state.monitor.mute = muted;
          this.#markComm();
          if (changed) this.emit('stateChanged', this.getSnapshot());
        });
        count += 1;
      } catch (error) {
        this.logger?.debug('MainOutputs Mute subscription unavailable', { error: error.message });
      }
    }

    if (m.Dim && this.driver.subscribeBoolActuator) {
      try {
        await this.driver.subscribeBoolActuator(m.Dim.ono, (dim) => {
          const changed = this.state.monitor.dim !== dim;
          this.state.monitor.dim = dim;
          this.#markComm();
          if (changed) this.emit('stateChanged', this.getSnapshot());
        });
        count += 1;
      } catch (error) {
        this.logger?.debug('MainOutputs Dim subscription unavailable', { error: error.message });
      }
    }

    for (const hp of this.capabilities.headphones || []) {
      const primaryOno = hp.gainOnos?.[0];
      if (primaryOno && this.driver.subscribeGain) {
        try {
          await this.driver.subscribeGain(primaryOno, (gain) => {
            if (!Number.isFinite(gain)) return;
            const rounded = Number(gain.toFixed(2));
            const entry = this.state.headphones.find((h) => h.id === hp.id);
            if (entry && entry.gain !== rounded) {
              entry.gain = rounded;
              this.#markComm();
              this.emit('stateChanged', this.getSnapshot());
            }
          });
          count += 1;
        } catch {}
      }
    }

    this.subscriptionsActive = count > 0;
    this.state.subscriptionsActive = this.subscriptionsActive;
    this.logger?.info('AES70 event subscriptions initialized', { activeSubscriptions: count });
    return count;
  }

  async refreshMonitor() {
    this.#assertReady();
    const m = this.capabilities.mainOutputs || {};

    if (m.ActiveMonitorGroup) {
      const pos = await this.driver.readSwitch(m.ActiveMonitorGroup.ono);
      const mapped = mapAltState(pos, this.monitorProfiles);
      this.state.monitor = { ...this.state.monitor, ...mapped };
    }
    if (m.Gain) {
      const g = await this.driver.readGain(m.Gain.ono);
      this.state.monitor.gain = g.value;
      if (g.min !== null && g.max !== null) {
        this.state.monitor.gainRange = { min: g.min, max: g.max };
      }
    }
    if (m.Mute) {
      this.state.monitor.mute = await this.driver.readMute(m.Mute.ono);
    }
    if (m.Dim) {
      this.state.monitor.dim = await this.driver.readBoolActuator(m.Dim.ono);
    }
    if (m.LeftMeter && m.RightMeter) {
      try {
        const [left, right] = await Promise.all([
          this.driver.readLevel(m.LeftMeter.ono),
          this.driver.readLevel(m.RightMeter.ono),
        ]);
        this.state.monitor.meters = { available: true, left, right };
      } catch {}
    }

    this.#markComm();
    return structuredClone(this.state.monitor);
  }

  async refreshHeadphones() {
    this.#assertReady();
    const results = [];
    for (const hp of this.capabilities.headphones || []) {
      const primaryOno = hp.gainOnos?.[0];
      let gain = null;
      let min = hp.min ?? -127;
      let max = hp.max ?? 0;
      if (primaryOno) {
        const g = await this.driver.readGain(primaryOno).catch(() => null);
        if (g) {
          gain = g.value;
          if (g.min !== null) min = g.min;
          if (g.max !== null) max = g.max;
        }
      }
      results.push({
        id: hp.id,
        name: hp.name,
        channelIndices: hp.channelIndices,
        gain,
        min,
        max,
      });
    }
    this.state.headphones = results;
    this.#markComm();
    return structuredClone(results);
  }

  async refreshInputs({ preampsOnly = true } = {}) {
    this.#assertReady();
    const list = preampsOnly ? (this.capabilities.preampInputs || []) : (this.capabilities.inputs || []);
    const results = [];

    for (const inp of list) {
      const c = inp.controls || {};
      const entry = {
        index: inp.index,
        name: inp.name,
        customName: c.CustomName ? await this.driver.readStringActuator(c.CustomName.ono).catch(() => '') : '',
        type: inp.type,
        isPreamp: inp.isPreamp,
        gain: null,
        gainRange: c.Gain ? { min: c.Gain.min ?? 0, max: c.Gain.max ?? 70 } : null,
        level: c.Level ? await this.driver.readLevel(c.Level.ono).catch(() => null) : null,
        peak: c.Peak ? await this.driver.readLevel(c.Peak.ono).catch(() => null) : null,
        clipping: c.Clipping ? await this.driver.readBoolSensor(c.Clipping.ono).catch(() => null) : null,
        phantomPower: c.PhantomPower ? await this.driver.readBoolActuator(c.PhantomPower.ono).catch(() => null) : null,
        safe: c.Safe ? await this.driver.readBoolActuator(c.Safe.ono).catch(() => null) : null,
        airOn: c.AirOn ? await this.driver.readBoolActuator(c.AirOn.ono).catch(() => null) : null,
        airMode: null,
        airModes: c.AirMode?.positionNames || [],
        instrument: c.Instrument
          ? { available: true, enabled: await this.driver.readBoolActuator(c.Instrument.ono).catch(() => null) }
          : { available: false, enabled: null },
        autoGainState: c.AutoGainState ? await this.driver.readStringSensor(c.AutoGainState.ono).catch(() => null) : null,
      };

      if (c.Gain) {
        const g = await this.driver.readGain(c.Gain.ono).catch(() => null);
        if (g) {
          entry.gain = g.value;
          if (g.min !== null && g.max !== null) entry.gainRange = { min: g.min, max: g.max };
        }
      }
      if (c.AirMode) {
        const pos = await this.driver.readSwitch(c.AirMode.ono).catch(() => null);
        entry.airMode = pos !== null ? (c.AirMode.positionNames?.[pos] ?? String(pos)) : null;
      }

      results.push(entry);
    }

    this.state.inputs = results;
    this.#markComm();
    return structuredClone(results);
  }

  async refreshOutputs() {
    this.#assertReady();
    const results = [];
    for (const out of this.capabilities.outputs || []) {
      const c = out.controls || {};
      let gain = null;
      let gainRange = null;
      if (c.Gain) {
        const g = await this.driver.readGain(c.Gain.ono).catch(() => null);
        if (g) {
          gain = g.value;
          gainRange = { min: g.min ?? -127, max: g.max ?? 0 };
        }
      }
      let routedSourceIndex = null;
      let routedSource = null;
      if (c.RoutedSource) {
        routedSourceIndex = await this.driver.readSwitch(c.RoutedSource.ono).catch(() => null);
        if (routedSourceIndex !== null) {
          routedSource = c.RoutedSource.positionNames?.[routedSourceIndex] ?? String(routedSourceIndex);
        }
      }
      results.push({
        index: out.index,
        name: out.name,
        type: out.type,
        gain,
        gainRange,
        routedSourceIndex,
        routedSource,
      });
    }
    this.state.outputs = results;
    this.#markComm();
    return structuredClone(results);
  }

  async refreshMixes() {
    this.#assertReady();
    const outputs = this.state.outputs.length ? this.state.outputs : await this.refreshOutputs();
    const results = [];

    for (const mix of this.capabilities.mixes || []) {
      const c = mix.controls || {};
      let gain = null;
      let gainRange = c.Gain ? { min: c.Gain.min ?? -128, max: c.Gain.max ?? 6 } : null;
      if (c.Gain) {
        const g = await this.driver.readGain(c.Gain.ono).catch(() => null);
        if (g) {
          gain = g.value;
          if (g.min !== null && g.max !== null) gainRange = { min: g.min, max: g.max };
        }
      }
      const mute = c.Mute ? await this.driver.readMute(c.Mute.ono).catch(() => null) : null;
      const customName = c.CustomName ? await this.driver.readStringActuator(c.CustomName.ono).catch(() => '') : '';

      const destinations = [...new Set(
        outputs.filter((o) => o.routedSource === mix.name).map((o) => o.name),
      )];

      results.push({
        index: mix.index,
        name: mix.name,
        customName,
        gain,
        gainRange,
        mute,
        destinations,
        channelCount: mix.channels?.length || 0,
      });
    }

    this.state.mixes = results;
    this.#markComm();
    return structuredClone(results);
  }

  async refreshFull({ includeInputs = true, includeOutputs = true, includeMixes = true } = {}) {
    this.#assertReady();
    await this.refreshMonitor();
    await this.refreshHeadphones();
    if (includeInputs) await this.refreshInputs({ preampsOnly: true });
    if (includeOutputs) await this.refreshOutputs();
    if (includeMixes) await this.refreshMixes();
    const snapshot = this.getSnapshot();
    this.emit('stateChanged', snapshot);
    return snapshot;
  }

  // --- Verified Hardware Writes ---

  async setMonitorAlt(enabled) {
    this.#assertReady();
    if (typeof enabled !== 'boolean') {
      throw new TypeError('enabled must be a boolean.');
    }
    const sw = this.capabilities.mainOutputs?.ActiveMonitorGroup;
    if (!sw) throw new Error('ActiveMonitorGroup control is not supported by this device.');

    const target = enabled ? 1 : 0;
    await this.driver.writeSwitch(sw.ono, target);
    const check = await verifyReadback(() => this.driver.readSwitch(sw.ono), (v) => v === target);
    if (!check.ok) {
      throw new Error(`Monitor ALT verification failed: requested position ${target}, hardware returned ${check.value}.`);
    }
    const verified = check.value;

    const mapped = mapAltState(verified, this.monitorProfiles);
    this.state.monitor = { ...this.state.monitor, ...mapped };
    this.#markComm();
    const altState = this.getMonitorAltState();
    this.emit('monitorChanged', altState);
    this.emit('stateChanged', this.getSnapshot());
    return altState;
  }

  async toggleMonitorAlt() {
    this.#assertReady();
    const sw = this.capabilities.mainOutputs?.ActiveMonitorGroup;
    if (!sw) throw new Error('ActiveMonitorGroup control is not supported by this device.');
    const current = await this.driver.readSwitch(sw.ono);
    return this.setMonitorAlt(current === 0);
  }

  async setMonitorGain(valueDb, { source = 'internal', forceClamp = false } = {}) {
    this.#assertReady();
    const ctrl = this.capabilities.mainOutputs?.Gain;
    if (!ctrl) throw new Error('Monitor Gain control is not supported by this device.');
    const num = Number(valueDb);
    const min = this.state.monitor.gainRange.min ?? -127;
    const max = this.state.monitor.gainRange.max ?? 0;
    if (!Number.isFinite(num) || num < min || num > max) {
      throw new RangeError(`Monitor gain must be between ${min} and ${max} dB.`);
    }
    const { targetDb, clamped, limitDb } = this.#enforceGainLimit(Math.round(num), {
      kind: 'monitor',
      source,
      min,
      max,
      forceClamp,
    });
    const target = Math.round(targetDb);
    await this.driver.writeGain(ctrl.ono, target);
    const check = await verifyReadback(() => this.driver.readGain(ctrl.ono), (g) => Math.abs(g.value - target) <= 0.5);
    if (!check.ok) {
      throw new Error(`Monitor gain verification failed: requested ${target} dB, hardware returned ${check.value?.value} dB.`);
    }
    const verified = check.value;
    this.state.monitor.gain = verified.value;
    this.#markComm();
    this.emit('stateChanged', this.getSnapshot());
    return { gain: verified.value, min, max, clamped, ...(limitDb !== null ? { limitDb } : {}) };
  }

  async adjustMonitorGain(deltaDb, { source = 'internal' } = {}) {
    this.#assertReady();
    if (this.state.monitor.gain === null) await this.refreshMonitor();
    const { min, max } = this.state.monitor.gainRange;
    const delta = Number(deltaDb);
    const current = this.state.monitor.gain ?? -40;
    // Allow turning volume DOWN even if hardware is currently above the safety limit
    if (delta < 0) {
      const next = Math.max(min, Math.min(max, current + delta));
      return this.setMonitorGain(next, { source: 'internal' });
    }
    const next = Math.max(min, Math.min(max, current + delta));
    return this.setMonitorGain(next, { source, forceClamp: true });
  }

  async setMonitorMute(muted) {
    this.#assertReady();
    if (typeof muted !== 'boolean') throw new TypeError('muted must be a boolean.');
    const ctrl = this.capabilities.mainOutputs?.Mute;
    if (!ctrl) throw new Error('Monitor Mute control is not supported by this device.');
    await this.driver.writeMute(ctrl.ono, muted);
    const check = await verifyReadback(() => this.driver.readMute(ctrl.ono), (v) => v === muted);
    if (!check.ok) {
      throw new Error(`Monitor mute verification failed: requested ${muted}, hardware returned ${check.value}.`);
    }
    const verified = check.value;
    this.state.monitor.mute = verified;
    this.#markComm();
    this.emit('stateChanged', this.getSnapshot());
    return { mute: verified };
  }

  async toggleMonitorMute() {
    this.#assertReady();
    const ctrl = this.capabilities.mainOutputs?.Mute;
    if (!ctrl) throw new Error('Monitor Mute control is not supported by this device.');
    const current = await this.driver.readMute(ctrl.ono);
    return this.setMonitorMute(!current);
  }

  async setMonitorDim(dim) {
    this.#assertReady();
    if (typeof dim !== 'boolean') throw new TypeError('dim must be a boolean.');
    const ctrl = this.capabilities.mainOutputs?.Dim;
    if (!ctrl) throw new Error('Monitor Dim control is not supported by this device.');
    await this.driver.writeBoolActuator(ctrl.ono, dim);
    const check = await verifyReadback(() => this.driver.readBoolActuator(ctrl.ono), (v) => v === dim);
    if (!check.ok) {
      throw new Error(`Monitor dim verification failed: requested ${dim}, hardware returned ${check.value}.`);
    }
    const verified = check.value;
    this.state.monitor.dim = verified;
    this.#markComm();
    this.emit('stateChanged', this.getSnapshot());
    return { dim: verified };
  }

  async toggleMonitorDim() {
    this.#assertReady();
    const ctrl = this.capabilities.mainOutputs?.Dim;
    if (!ctrl) throw new Error('Monitor Dim control is not supported by this device.');
    const current = await this.driver.readBoolActuator(ctrl.ono);
    return this.setMonitorDim(!current);
  }

  async setHeadphoneGain(headphoneId, valueDb, { source = 'internal' } = {}) {
    this.#assertReady();
    const hp = (this.capabilities.headphones || []).find(
      (h) => h.id === headphoneId || h.name.toLowerCase() === String(headphoneId).toLowerCase(),
    );
    if (!hp) throw new Error(`Unknown headphone output: ${headphoneId}`);
    const num = Number(valueDb);
    if (!Number.isFinite(num) || num < hp.min || num > hp.max) {
      throw new RangeError(`${hp.name} gain must be between ${hp.min} and ${hp.max} dB.`);
    }
    const { targetDb, clamped, limitDb } = this.#enforceGainLimit(Math.round(num), {
      kind: 'headphone',
      source,
      min: hp.min,
      max: hp.max,
    });
    const target = Math.round(targetDb);
    for (const ono of hp.gainOnos) {
      await this.driver.writeGain(ono, target);
    }
    const check = await verifyReadback(() => this.driver.readGain(hp.gainOnos[0]), (g) => Math.abs(g.value - target) <= 0.5);
    if (!check.ok) {
      throw new Error(`${hp.name} gain verification failed: requested ${target} dB, received ${check.value?.value} dB.`);
    }
    const verified = check.value;
    const entry = this.state.headphones.find((h) => h.id === hp.id);
    if (entry) entry.gain = verified.value;
    this.#markComm();
    this.emit('stateChanged', this.getSnapshot());
    return { id: hp.id, name: hp.name, gain: verified.value, min: hp.min, max: hp.max, clamped, ...(limitDb !== null ? { limitDb } : {}) };
  }

  async setOutputGain(outputIndex, valueDb, { source = 'internal' } = {}) {
    this.#assertReady();
    const out = (this.capabilities.outputs || []).find((o) => o.index === Number(outputIndex));
    if (!out || !out.controls?.Gain) {
      throw new Error(`Output ${outputIndex} does not support gain control.`);
    }
    const min = out.controls.Gain.min ?? -127;
    const max = out.controls.Gain.max ?? 0;
    const num = Number(valueDb);
    if (!Number.isFinite(num) || num < min || num > max) {
      throw new RangeError(`Output ${outputIndex} gain must be between ${min} and ${max} dB.`);
    }
    const { targetDb, clamped, limitDb } = this.#enforceGainLimit(Math.round(num), {
      kind: 'output',
      source,
      min,
      max,
    });
    const target = Math.round(targetDb);
    await this.driver.writeGain(out.controls.Gain.ono, target);
    const check = await verifyReadback(() => this.driver.readGain(out.controls.Gain.ono), (g) => Math.abs(g.value - target) <= 0.5);
    if (!check.ok) {
      throw new Error(`Output ${outputIndex} gain verification failed.`);
    }
    const verified = check.value;
    const existing = this.state.outputs.find((o) => o.index === out.index);
    if (existing) existing.gain = verified.value;
    this.#markComm();
    this.emit('stateChanged', this.getSnapshot());
    return { index: out.index, name: out.name, gain: verified.value, min, max, clamped, ...(limitDb !== null ? { limitDb } : {}) };
  }

  async updateInput(inputIndex, changes, { confirmPhantomPower = false } = {}) {
    this.#assertReady();
    const inp = (this.capabilities.inputs || []).find((i) => i.index === Number(inputIndex));
    if (!inp) throw new Error(`Unknown input channel: ${inputIndex}`);
    const c = inp.controls || {};

    if (changes.phantomPower === true && !confirmPhantomPower) {
      const err = new Error('Enabling 48V phantom power requires explicit user confirmation (confirmPhantomPower: true).');
      err.code = 'PHANTOM_CONFIRMATION_REQUIRED';
      throw err;
    }

    if (changes.gain !== undefined) {
      if (!c.Gain) throw new Error(`Input ${inputIndex} does not support gain control.`);
      const min = c.Gain.min ?? 0;
      const max = c.Gain.max ?? 70;
      const num = Number(changes.gain);
      if (!Number.isFinite(num) || num < min || num > max) {
        throw new RangeError(`Input ${inputIndex} gain must be between ${min} and ${max} dB.`);
      }
      const target = Math.round(num);
      await this.driver.writeGain(c.Gain.ono, target);
      const check = await verifyReadback(() => this.driver.readGain(c.Gain.ono), (g) => Math.abs(g.value - target) <= 0.5);
      if (!check.ok) throw new Error(`Input ${inputIndex} gain verification failed.`);
    }

    if (changes.phantomPower !== undefined) {
      if (!c.PhantomPower) throw new Error(`Input ${inputIndex} does not support 48V phantom power.`);
      const target = Boolean(changes.phantomPower);
      await this.driver.writeBoolActuator(c.PhantomPower.ono, target);
      const check = await verifyReadback(() => this.driver.readBoolActuator(c.PhantomPower.ono), (v) => v === target);
      if (!check.ok) throw new Error(`Input ${inputIndex} phantom power verification failed.`);
    }

    if (changes.airOn !== undefined) {
      if (!c.AirOn) throw new Error(`Input ${inputIndex} does not support Air.`);
      const target = Boolean(changes.airOn);
      await this.driver.writeBoolActuator(c.AirOn.ono, target);
      const check = await verifyReadback(() => this.driver.readBoolActuator(c.AirOn.ono), (v) => v === target);
      if (!check.ok) throw new Error(`Input ${inputIndex} Air verification failed.`);
    }

    if (changes.airMode !== undefined) {
      if (!c.AirMode) throw new Error(`Input ${inputIndex} does not support Air mode.`);
      const names = c.AirMode.positionNames || [];
      let pos = Number(changes.airMode);
      if (!Number.isInteger(pos)) {
        pos = names.findIndex((n) => n.toLowerCase() === String(changes.airMode).toLowerCase());
      }
      if (pos < 0 || (names.length && pos >= names.length)) {
        throw new RangeError(`Invalid Air mode "${changes.airMode}". Valid: ${names.join(', ')}`);
      }
      await this.driver.writeSwitch(c.AirMode.ono, pos);
      const check = await verifyReadback(() => this.driver.readSwitch(c.AirMode.ono), (v) => v === pos);
      if (!check.ok) throw new Error(`Input ${inputIndex} Air mode verification failed.`);
    }

    if (changes.safe !== undefined) {
      if (!c.Safe) throw new Error(`Input ${inputIndex} does not support Clip Safe.`);
      const target = Boolean(changes.safe);
      await this.driver.writeBoolActuator(c.Safe.ono, target);
      const check = await verifyReadback(() => this.driver.readBoolActuator(c.Safe.ono), (v) => v === target);
      if (!check.ok) throw new Error(`Input ${inputIndex} Clip Safe verification failed.`);
    }

    if (changes.instrument !== undefined) {
      if (!c.Instrument) throw new Error(`Input ${inputIndex} does not support Instrument mode.`);
      const target = Boolean(changes.instrument);
      await this.driver.writeBoolActuator(c.Instrument.ono, target);
      const check = await verifyReadback(() => this.driver.readBoolActuator(c.Instrument.ono), (v) => v === target);
      if (!check.ok) throw new Error(`Input ${inputIndex} Instrument mode verification failed.`);
    }

    if (changes.customName !== undefined) {
      if (!c.CustomName) throw new Error(`Input ${inputIndex} does not support custom names.`);
      await this.driver.writeStringActuator(c.CustomName.ono, String(changes.customName).slice(0, 32));
    }

    const updatedList = await this.refreshInputs({ preampsOnly: true });
    this.emit('stateChanged', this.getSnapshot());
    return updatedList.find((i) => i.index === inp.index);
  }

  async updateMix(mixIndex, changes) {
    this.#assertReady();
    const mix = (this.capabilities.mixes || []).find((m) => m.index === Number(mixIndex));
    if (!mix) throw new Error(`Unknown mix index: ${mixIndex}`);
    const c = mix.controls || {};

    if (changes.gain !== undefined) {
      if (!c.Gain) throw new Error(`Mix ${mix.name} does not support gain.`);
      const min = c.Gain.min ?? -128;
      const max = c.Gain.max ?? 6;
      const num = Number(changes.gain);
      if (!Number.isFinite(num) || num < min || num > max) {
        throw new RangeError(`Mix gain must be between ${min} and ${max} dB.`);
      }
      await this.driver.writeGain(c.Gain.ono, Math.round(num));
      const verified = await this.driver.readGain(c.Gain.ono);
      if (Math.abs(verified.value - Math.round(num)) > 0.5) throw new Error('Mix gain verification failed.');
    }

    if (changes.mute !== undefined) {
      if (!c.Mute) throw new Error(`Mix ${mix.name} does not support mute.`);
      const target = Boolean(changes.mute);
      await this.driver.writeMute(c.Mute.ono, target);
      const verified = await this.driver.readMute(c.Mute.ono);
      if (verified !== target) throw new Error('Mix mute verification failed.');
    }

    const mixes = await this.refreshMixes();
    this.emit('stateChanged', this.getSnapshot());
    return mixes.find((m) => m.index === mix.index);
  }

  async updateMixChannel(mixIndex, channelIndex, changes) {
    this.#assertReady();
    const mix = (this.capabilities.mixes || []).find((m) => m.index === Number(mixIndex));
    if (!mix) throw new Error(`Unknown mix index: ${mixIndex}`);
    const ch = (mix.channels || []).find((item) => item.index === Number(channelIndex));
    if (!ch) throw new Error(`Channel ${channelIndex} is not discovered on ${mix.name}.`);
    const c = ch.controls || {};

    if (changes.gain !== undefined && c.Gain) {
      const num = Number(changes.gain);
      if (!Number.isFinite(num) || num < -128 || num > 6) throw new RangeError('Channel gain must be between -128 and 6 dB.');
      await this.driver.writeGain(c.Gain.ono, Math.round(num));
    }
    if (changes.pan !== undefined && c.Pan) {
      const num = Number(changes.pan);
      if (!Number.isFinite(num) || num < -1 || num > 1) throw new RangeError('Channel pan must be between -1 and 1.');
      await this.driver.writePan(c.Pan.ono, num);
    }
    if (changes.mute !== undefined && c.Mute) {
      await this.driver.writeMute(c.Mute.ono, Boolean(changes.mute));
    }
    if (changes.solo !== undefined && c.Solo) {
      await this.driver.writeBoolActuator(c.Solo.ono, Boolean(changes.solo));
    }

    this.#markComm();
    return {
      mixIndex: mix.index,
      channelIndex: ch.index,
      name: ch.name,
      gain: c.Gain ? (await this.driver.readGain(c.Gain.ono)).value : null,
      pan: c.Pan ? await this.driver.readPan(c.Pan.ono) : null,
      mute: c.Mute ? await this.driver.readMute(c.Mute.ono) : null,
      solo: c.Solo ? await this.driver.readBoolActuator(c.Solo.ono) : null,
    };
  }

  getMonitorAltState() {
    return {
      connected: this.state.connected,
      alt: this.state.monitor.alt,
      position: this.state.monitor.position,
      profileKey: this.state.monitor.profileKey,
      profile: this.state.monitor.profile,
    };
  }

  getSnapshot() {
    return structuredClone(this.state);
  }
}
