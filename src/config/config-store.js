import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { DEFAULT_FC2_EXECUTABLE, resolvePaths } from './paths.js';

export const DEFAULT_CONFIG = Object.freeze({
  fc2: {
    host: '127.0.0.1',
    securePort: 58322,
    onboardingPort: 58323,
    serverPublicKey: '',
    clientName: 'Focusrite Control Service',
    autoStart: true,
    hideToBackground: true,
    executablePath: DEFAULT_FC2_EXECUTABLE,
    discoveryTimeoutMs: 2500,
    extraArgs: ['--bypass-updater', '--skip-first-update-check'],
  },
  monitorProfiles: {
    main: {
      position: 0,
      name: 'Main',
    },
    alt: {
      position: 1,
      name: 'ALT',
    },
  },
  safety: {
    enabled: true,
    maxMonitorGainDb: -10,
    maxHeadphoneGainDb: -10,
    maxOutputGainDb: 0,
    applyToApi: true,
    applyToMqtt: true,
    applyToTray: true,
    behavior: 'reject',
  },
  polling: {
    stateIntervalMs: 5000,
    meterIntervalMs: 0,
    presenceIntervalMs: 3000,
    preferSubscriptions: true,
  },
  reconnect: {
    initialDelayMs: 1000,
    maxDelayMs: 30000,
    factor: 1.8,
    jitterRatio: 0.2,
    commandTimeoutMs: 5000,
  },
  api: {
    enabled: true,
    host: '127.0.0.1',
    port: 41780,
    accessToken: '',
  },
  ipc: {
    enabled: true,
    host: '127.0.0.1',
    port: 41781,
  },
  mqtt: {
    enabled: false,
    host: '127.0.0.1',
    port: 1883,
    tls: false,
    rejectUnauthorized: true,
    username: '',
    password: '',
    clientId: 'focusrite-control-service',
    baseTopic: 'focusrite/scarlett',
    discoveryEnabled: true,
    discoveryPrefix: 'homeassistant',
    qos: 1,
    retain: true,
  },
  ui: {
    startWithWindows: true,
    theme: 'system',
    notifications: true,
    volumeStepDb: 2,
    shortcuts: {
      volumeUp: 'Ctrl+Alt+Shift+Up',
      volumeDown: 'Ctrl+Alt+Shift+Down',
      toggleMute: 'Ctrl+Alt+Shift+M',
      toggleDim: 'Ctrl+Alt+Shift+D',
      toggleAlt: 'Ctrl+Alt+Shift+A',
    },
  },
  logging: {
    level: 'info',
    maxFileSizeBytes: 5 * 1024 * 1024,
    maxFiles: 5,
    console: true,
  },
});

const VALID_LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error']);
const VALID_THEMES = new Set(['system', 'light', 'dark']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

export function deepMerge(base, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return structuredClone(base);
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (
      value !== null
      && typeof value === 'object'
      && !Array.isArray(value)
      && out[key] !== null
      && typeof out[key] === 'object'
      && !Array.isArray(out[key])
    ) {
      out[key] = deepMerge(out[key], value);
    } else {
      out[key] = structuredClone(value);
    }
  }
  return out;
}

function assertPort(value, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`${label} must be a valid TCP port (1-65535).`);
  }
}

function assertPositiveInt(value, min, max, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`${label} must be an integer between ${min} and ${max}.`);
  }
}

export function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.has(String(host ?? '').trim().toLowerCase());
}

export function validateConfig(config) {
  if (!config || typeof config !== 'object') throw new Error('Configuration must be an object.');

  // FC2
  if (typeof config.fc2?.host !== 'string' || !config.fc2.host.trim()) {
    throw new Error('fc2.host must be a non-empty hostname or IP address.');
  }
  assertPort(config.fc2.securePort, 'fc2.securePort');
  assertPort(config.fc2.onboardingPort, 'fc2.onboardingPort');
  if (config.fc2.serverPublicKey && !/^[0-9a-f]{64}$/i.test(config.fc2.serverPublicKey)) {
    throw new Error('fc2.serverPublicKey must be empty or 64 hexadecimal characters.');
  }
  assertPositiveInt(config.fc2.discoveryTimeoutMs, 500, 30000, 'fc2.discoveryTimeoutMs');

  // Monitor profiles
  const main = config.monitorProfiles?.main;
  const alt = config.monitorProfiles?.alt;
  if (!main || !alt) throw new Error('monitorProfiles must contain both "main" and "alt".');
  if (Number(main.position) !== 0 || Number(alt.position) !== 1) {
    throw new Error('monitorProfiles.main.position must be 0 and monitorProfiles.alt.position must be 1.');
  }
  for (const [k, p] of [['main', main], ['alt', alt]]) {
    if (typeof p.name !== 'string' || !p.name.trim() || p.name.trim().length > 64) {
      throw new Error(`monitorProfiles.${k}.name must be a non-empty string (max 64 chars).`);
    }
  }

  // Volume safety limits
  if (config.safety) {
    for (const field of ['maxMonitorGainDb', 'maxHeadphoneGainDb', 'maxOutputGainDb']) {
      const v = Number(config.safety[field]);
      if (!Number.isFinite(v) || v < -127 || v > 0) {
        throw new Error(`safety.${field} must be a number between -127 and 0 dB.`);
      }
    }
    if (!['reject', 'clamp'].includes(config.safety.behavior)) {
      throw new Error('safety.behavior must be "reject" or "clamp".');
    }
  }

  // Polling & reconnect
  assertPositiveInt(config.polling?.stateIntervalMs, 500, 300000, 'polling.stateIntervalMs');
  assertPositiveInt(config.polling?.meterIntervalMs, 0, 60000, 'polling.meterIntervalMs');
  assertPositiveInt(config.polling?.presenceIntervalMs, 500, 60000, 'polling.presenceIntervalMs');
  assertPositiveInt(config.reconnect?.initialDelayMs, 250, 60000, 'reconnect.initialDelayMs');
  assertPositiveInt(config.reconnect?.maxDelayMs, config.reconnect.initialDelayMs, 300000, 'reconnect.maxDelayMs');
  assertPositiveInt(config.reconnect?.commandTimeoutMs, 500, 60000, 'reconnect.commandTimeoutMs');

  // API
  if (typeof config.api?.host !== 'string' || !config.api.host.trim()) {
    throw new Error('api.host must be a non-empty hostname or IP address.');
  }
  assertPort(config.api.port, 'api.port');
  if (!isLoopbackHost(config.api.host) && String(config.api.accessToken ?? '').length < 32) {
    throw new Error('Exposing the REST API beyond localhost requires api.accessToken of at least 32 characters.');
  }

  // IPC (strictly local-only!)
  if (!isLoopbackHost(config.ipc?.host)) {
    throw new Error('ipc.host must be a loopback address (127.0.0.1, localhost, or ::1).');
  }
  assertPort(config.ipc.port, 'ipc.port');

  // MQTT
  if (config.mqtt?.enabled) {
    if (typeof config.mqtt.host !== 'string' || !config.mqtt.host.trim()) {
      throw new Error('mqtt.host must be set when MQTT is enabled.');
    }
    assertPort(config.mqtt.port, 'mqtt.port');
    if (typeof config.mqtt.baseTopic !== 'string' || !config.mqtt.baseTopic.trim() || /[+#]/.test(config.mqtt.baseTopic)) {
      throw new Error('mqtt.baseTopic must be non-empty and cannot contain MQTT wildcards (+ or #).');
    }
    if (![0, 1, 2].includes(Number(config.mqtt.qos))) {
      throw new Error('mqtt.qos must be 0, 1, or 2.');
    }
  }

  // UI
  if (!VALID_THEMES.has(config.ui?.theme)) {
    throw new Error('ui.theme must be "system", "light", or "dark".');
  }
  const step = Number(config.ui?.volumeStepDb);
  if (!Number.isFinite(step) || step < 0.5 || step > 12) {
    throw new Error('ui.volumeStepDb must be between 0.5 and 12 dB.');
  }

  // Logging
  if (!VALID_LOG_LEVELS.has(config.logging?.level)) {
    throw new Error('logging.level must be debug, info, warn, or error.');
  }

  return config;
}

export function redactConfig(config) {
  const copy = structuredClone(config);
  copy.api = {
    ...copy.api,
    hasAccessToken: Boolean(copy.api?.accessToken),
    accessToken: copy.api?.accessToken ? '***REDACTED***' : '',
  };
  copy.mqtt = {
    ...copy.mqtt,
    hasPassword: Boolean(copy.mqtt?.password),
    password: copy.mqtt?.password ? '***REDACTED***' : '',
  };
  return copy;
}

export class ConfigStore {
  constructor(dataDir) {
    this.paths = resolvePaths(dataDir);
    this.config = structuredClone(DEFAULT_CONFIG);
  }

  async load() {
    let stored = {};
    let loadedFromPrimary = false;
    try {
      stored = JSON.parse(await readFile(this.paths.configPath, 'utf8'));
      loadedFromPrimary = true;
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw new Error(`Cannot read ${this.paths.configPath}: ${error.message}`);
      }
    }

    // Seed initial FC2 connection metadata from legacy focusrite-control-2-api config if available
    let legacySeed = {};
    if (!loadedFromPrimary) {
      try {
        const legacy = JSON.parse(await readFile(this.paths.legacyConfigPath, 'utf8'));
        legacySeed = {
          fc2: {
            ...(legacy.host ? { host: legacy.host } : {}),
            ...(legacy.securePort ? { securePort: Number(legacy.securePort) } : {}),
            ...(legacy.onboardingPort ? { onboardingPort: Number(legacy.onboardingPort) } : {}),
            ...(legacy.serverPublicKey ? { serverPublicKey: legacy.serverPublicKey } : {}),
            ...(legacy.clientName ? { clientName: legacy.clientName } : {}),
          },
        };
      } catch {
        // Legacy config is optional
      }
    }

    let merged = deepMerge(DEFAULT_CONFIG, legacySeed);
    merged = deepMerge(merged, stored);

    // Environment overrides
    if (process.env.FOCUSRITE_SERVER_PUBLIC_KEY) merged.fc2.serverPublicKey = process.env.FOCUSRITE_SERVER_PUBLIC_KEY;
    if (process.env.FOCUSRITE_SECURE_PORT) merged.fc2.securePort = Number(process.env.FOCUSRITE_SECURE_PORT);
    if (process.env.FOCUSRITE_API_HOST) merged.api.host = process.env.FOCUSRITE_API_HOST;
    if (process.env.FOCUSRITE_API_PORT) merged.api.port = Number(process.env.FOCUSRITE_API_PORT);
    if (process.env.FOCUSRITE_API_TOKEN) merged.api.accessToken = process.env.FOCUSRITE_API_TOKEN;
    if (process.env.FOCUSRITE_IPC_PORT) merged.ipc.port = Number(process.env.FOCUSRITE_IPC_PORT);
    if (process.env.FOCUSRITE_LOG_LEVEL) merged.logging.level = process.env.FOCUSRITE_LOG_LEVEL;

    validateConfig(merged);
    this.config = merged;
    return this.config;
  }

  async save(nextConfig = this.config) {
    const validated = validateConfig(deepMerge(DEFAULT_CONFIG, nextConfig));
    await mkdir(dirname(this.paths.configPath), { recursive: true });
    const tmp = `${this.paths.configPath}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, `${JSON.stringify(validated, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.paths.configPath);
    try { await chmod(this.paths.configPath, 0o600); } catch {}
    this.config = validated;
    return this.config;
  }

  async update(patch) {
    // Preserve secrets if UI sends redacted placeholder back unchanged
    const cleanPatch = structuredClone(patch);
    if (cleanPatch?.api?.accessToken === '***REDACTED***') {
      delete cleanPatch.api.accessToken;
    }
    if (cleanPatch?.mqtt?.password === '***REDACTED***') {
      delete cleanPatch.mqtt.password;
    }
    if (cleanPatch?.api) delete cleanPatch.api.hasAccessToken;
    if (cleanPatch?.mqtt) delete cleanPatch.mqtt.hasPassword;

    const merged = deepMerge(this.config, cleanPatch);
    return this.save(merged);
  }
}
