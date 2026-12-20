import { EventEmitter } from 'node:events';
import { ConfigStore, redactConfig } from '../config/config-store.js';
import { migrateLegacyIdentityIfNeeded } from '../config/paths.js';
import { RotatingLogger } from '../logging/logger.js';
import { discoverFc2ViaMdns } from '../protocol/mdns-discovery.js';
import { probeWindowsHardwareAndFc2 } from '../protocol/fc2-process.js';
import { Aes70Session } from '../protocol/aes70-session.js';
import { getIdentityStatus, verifyServerIdentity } from '../protocol/pairing.js';
import {
  InvalidCredentialsError,
  PairingRequiredError,
  ServerIdentityChangedError,
} from '../protocol/secure-transport.js';
import { createAes70Reader, discoverDeviceObjects } from '../discovery/object-discovery.js';
import { CapabilityCache } from '../discovery/capability-cache.js';
import { CONNECTION_STATES, ConnectionStateMachine } from '../state/connection-fsm.js';
import { DeviceStateManager, createAes70Driver } from '../state/device-state.js';
import { LocalIpcServer } from '../ipc/ipc-server.js';
import { RestApiServer } from '../api/http-server.js';
import { MqttBridge, testMqttConnection } from '../integrations/mqtt-bridge.js';

export class FocusriteControlService extends EventEmitter {
  constructor({ dataDir = null, dependencies = {} } = {}) {
    super();
    this.configStore = dependencies.configStore || new ConfigStore(dataDir);
    this.paths = this.configStore.paths;
    this.dependencies = dependencies;

    this.logger = null;
    this.fsm = null;
    this.session = null;
    this.capabilityCache = null;
    this.stateManager = null;
    this.ipcServer = null;
    this.apiServer = null;
    this.mqttBridge = null;

    this.startedAt = new Date().toISOString();
    this.running = false;
    this.stopping = false;
    this.retryTimer = null;
    this.pollTimer = null;
    this.meterTimer = null;
    this.sleepWatchdogTimer = null;
    this.lastWatchdogTick = Date.now();
    this.lastFc2LaunchRequestAt = 0;

    this.fc2Status = {
      running: null,
      host: null,
      securePort: null,
      onboardingPort: null,
      serverPublicKey: null,
      discoverySource: null,
      pendingServerPublicKey: null,
      scarlettConnected: null,
      scarlettDevices: [],
    };
  }

  getConfig() {
    return this.configStore.config;
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.stopping = false;

    const config = await this.configStore.load();
    this.logger = this.dependencies.logger || new RotatingLogger({
      logsDir: this.paths.logsDir,
      level: config.logging.level,
      maxFileSizeBytes: config.logging.maxFileSizeBytes,
      maxFiles: config.logging.maxFiles,
      consoleOutput: config.logging.console,
    });

    const migration = await migrateLegacyIdentityIfNeeded(this.paths, this.logger);
    this.logger.info('Starting Focusrite Control Service', {
      dataDir: this.paths.dataDir,
      keyPath: this.paths.keyPath,
      identityMigration: migration.reason,
    });

    this.fsm = new ConnectionStateMachine({
      reconnectConfig: config.reconnect,
      logger: this.logger,
    });
    this.capabilityCache = new CapabilityCache(this.paths.cachePath);
    await this.capabilityCache.load();

    this.session = this.dependencies.session || new Aes70Session({
      commandTimeoutMs: config.reconnect.commandTimeoutMs,
      logger: this.logger,
    });

    this.stateManager = new DeviceStateManager({
      monitorProfiles: config.monitorProfiles,
      safetyConfig: config.safety,
      logger: this.logger,
    });

    this.fsm.on('transition', (_record, snapshot) => {
      this.ipcServer?.broadcast('connection', snapshot);
      this.ipcServer?.broadcast('overview', this.getFullOverview());
      this.emit('connection', snapshot);
    });

    this.stateManager.on('stateChanged', (snapshot) => {
      this.ipcServer?.broadcast('state', snapshot);
      this.ipcServer?.broadcast('overview', this.getFullOverview());
      this.mqttBridge?.publishState(snapshot);
      this.emit('stateChanged', snapshot);
    });

    this.session.on('close', () => {
      if (this.stopping) return;
      this.logger.warn('AES70 session closed unexpectedly');
      this.#handleSessionLost('FC2 connection closed');
    });

    // Start local authenticated IPC server
    if (config.ipc.enabled) {
      this.ipcServer = new LocalIpcServer({
        host: config.ipc.host,
        port: config.ipc.port,
        tokenPath: this.paths.ipcTokenPath,
        service: this,
        logger: this.logger,
      });
      await this.ipcServer.start();
    }

    // Start REST API server
    this.apiServer = new RestApiServer({ service: this, logger: this.logger });
    await this.apiServer.start();

    // Start optional MQTT bridge
    await this.#startMqtt(config);

    // Start sleep/resume watchdog
    this.#startSleepWatchdog();

    // Kick off connection loop immediately
    this.#scheduleConnectCycle(10);
  }

  async stop() {
    if (!this.running || this.stopping) return;
    this.stopping = true;
    this.running = false;
    this.logger?.info('Stopping Focusrite Control Service gracefully');

    clearTimeout(this.retryTimer);
    clearInterval(this.pollTimer);
    clearInterval(this.meterTimer);
    clearInterval(this.sleepWatchdogTimer);

    this.stateManager?.detach();
    this.session?.close();

    await this.mqttBridge?.stop();
    await this.apiServer?.stop();
    await this.ipcServer?.stop();

    this.fsm?.transition(CONNECTION_STATES.DISCONNECTED, { reason: 'Service stopped' });
    this.logger?.info('Focusrite Control Service stopped');
  }

  async #startMqtt(config) {
    await this.mqttBridge?.stop();
    this.mqttBridge = new MqttBridge({
      config: config.mqtt,
      safetyConfig: config.safety,
      logger: this.logger,
      mqttConnectFn: this.dependencies.mqttConnectFn,
      handlers: {
        getSnapshot: () => this.stateManager?.getSnapshot(),
        setMonitorAlt: (v) => this.setMonitorAlt(v),
        toggleMonitorAlt: () => this.toggleMonitorAlt(),
        setMonitorGain: (v) => this.setMonitorGain(v, { source: 'mqtt' }),
        setMonitorMute: (v) => this.setMonitorMute(v),
        toggleMonitorMute: () => this.toggleMonitorMute(),
        setMonitorDim: (v) => this.setMonitorDim(v),
        toggleMonitorDim: () => this.toggleMonitorDim(),
      },
    });
    await this.mqttBridge.start();
  }

  #startSleepWatchdog() {
    this.lastWatchdogTick = Date.now();
    this.sleepWatchdogTimer = setInterval(() => {
      const now = Date.now();
      const elapsed = now - this.lastWatchdogTick;
      this.lastWatchdogTick = now;
      // Detect Windows sleep/hibernate resume (> 10s jump on a 2s timer)
      if (elapsed > 10000) {
        this.logger?.info('System wake from sleep detected; verifying connection', { elapsedMs: elapsed });
        if (this.fsm.state === CONNECTION_STATES.READY) {
          this.stateManager.refreshMonitor().catch(() => {
            this.#handleSessionLost('Connection stale after system wake');
          });
        } else {
          this.triggerReconnect('System resumed from sleep');
        }
      }
    }, 2000);
    this.sleepWatchdogTimer.unref?.();
  }

  #startPolling() {
    clearInterval(this.pollTimer);
    clearInterval(this.meterTimer);
    const { stateIntervalMs, meterIntervalMs } = this.getConfig().polling;

    this.pollTimer = setInterval(async () => {
      if (this.stopping || !this.session?.connected) return;
      try {
        await this.stateManager.refreshMonitor();
        await this.stateManager.refreshHeadphones();
      } catch (error) {
        this.logger?.warn('State poll failed', { error: error.message });
        this.#handleSessionLost(`Poll failed: ${error.message}`);
      }
    }, stateIntervalMs);
    this.pollTimer.unref?.();

    if (meterIntervalMs > 0) {
      this.meterTimer = setInterval(async () => {
        if (this.stopping || !this.session?.connected) return;
        try {
          await this.stateManager.refreshMonitor();
        } catch {}
      }, meterIntervalMs);
      this.meterTimer.unref?.();
    }
  }

  #handleSessionLost(reason) {
    clearInterval(this.pollTimer);
    clearInterval(this.meterTimer);
    this.session?.close();
    this.stateManager?.detach();
    if (this.stopping) return;

    const delay = this.fsm.nextBackoffDelayMs();
    this.fsm.transition(CONNECTION_STATES.RECONNECTING, { reason });
    this.#scheduleConnectCycle(delay);
  }

  triggerReconnect(reason = 'Manual reconnect requested') {
    if (this.stopping) return;
    clearTimeout(this.retryTimer);
    clearInterval(this.pollTimer);
    clearInterval(this.meterTimer);
    this.session?.close();
    this.stateManager?.detach();
    this.fsm.resetBackoff();
    this.fsm.transition(CONNECTION_STATES.RECONNECTING, { reason });
    this.#scheduleConnectCycle(50);
  }

  #scheduleConnectCycle(delayMs) {
    clearTimeout(this.retryTimer);
    if (this.stopping) return;
    this.retryTimer = setTimeout(() => {
      this.#runConnectCycle().catch((error) => {
        this.logger?.error('Unhandled error in connect cycle', { error: error.message });
        const delay = this.fsm.nextBackoffDelayMs();
        this.fsm.transition(CONNECTION_STATES.ERROR, { reason: 'Unexpected connection error', error });
        this.#scheduleConnectCycle(delay);
      });
    }, delayMs);
    this.retryTimer.unref?.();
  }

  async #runConnectCycle() {
    if (this.stopping) return;
    const config = this.getConfig();
    const probeFn = this.dependencies.probeHardwareAndFc2 || probeWindowsHardwareAndFc2;
    const mdnsFn = this.dependencies.discoverMdns || discoverFc2ViaMdns;

    // 1. Hardware & FC2 process check
    const probe = await probeFn();
    this.fc2Status.scarlettConnected = probe.scarlettConnected;
    this.fc2Status.scarlettDevices = probe.scarlettDevices || [];
    this.fc2Status.running = probe.fc2Running;

    if (probe.supported && probe.scarlettConnected === false) {
      const delay = this.fsm.nextBackoffDelayMs();
      this.fsm.transition(CONNECTION_STATES.WAITING_FOR_DEVICE, {
        reason: 'Focusrite Scarlett USB interface is not connected',
      });
      this.#scheduleConnectCycle(delay);
      return;
    }

    if (probe.supported && probe.fc2Running === false) {
      this.fsm.transition(CONNECTION_STATES.WAITING_FOR_FC2, {
        reason: 'Focusrite Control 2 is not running in user session',
      });

      // Ask user-session companion to launch FC2 (with duplicate-prevention cooldown)
      const now = Date.now();
      if (config.fc2.autoStart && (now - this.lastFc2LaunchRequestAt) > 15000) {
        const sent = this.ipcServer?.requestAgentCommand('ensure_fc2_running', {
          executablePath: config.fc2.executablePath,
          extraArgs: config.fc2.extraArgs,
          hideToBackground: config.fc2.hideToBackground,
        });
        if (sent) {
          this.lastFc2LaunchRequestAt = now;
          this.logger.info('Requested user-session agent to launch Focusrite Control 2');
        }
      }

      const delay = this.fsm.nextBackoffDelayMs();
      this.#scheduleConnectCycle(delay);
      return;
    }

    // 2. Discover FC2 server via mDNS (_ocaws._tcp.local.), with local process port fallback
    this.fsm.transition(CONNECTION_STATES.DISCOVERING, {
      reason: 'Discovering Focusrite Control 2 AES70 server via mDNS',
    });

    const mdnsServices = await mdnsFn({ timeoutMs: config.fc2.discoveryTimeoutMs });
    const chosenMdns = mdnsServices.find((s) => s.isLocal) || mdnsServices[0] || null;

    let endpoint = null;
    if (chosenMdns && chosenMdns.securePort) {
      endpoint = {
        host: chosenMdns.host || '127.0.0.1',
        securePort: chosenMdns.securePort,
        onboardingPort: chosenMdns.onboardingPort || config.fc2.onboardingPort,
        serverPublicKey: chosenMdns.serverPublicKey || config.fc2.serverPublicKey,
        protocolVersion: chosenMdns.version || '2',
        source: 'mdns',
      };
    } else if (probe.listeningPorts?.length > 0) {
      endpoint = {
        host: '127.0.0.1',
        securePort: probe.listeningPorts[0],
        onboardingPort: probe.listeningPorts[1] ?? config.fc2.onboardingPort,
        serverPublicKey: config.fc2.serverPublicKey,
        protocolVersion: '2',
        source: 'local-process-ports',
      };
    } else if (config.fc2.serverPublicKey) {
      endpoint = {
        host: config.fc2.host,
        securePort: config.fc2.securePort,
        onboardingPort: config.fc2.onboardingPort,
        serverPublicKey: config.fc2.serverPublicKey,
        protocolVersion: '2',
        source: 'configured-fallback',
      };
    }

    if (!endpoint || !endpoint.serverPublicKey) {
      const delay = this.fsm.nextBackoffDelayMs();
      this.fsm.transition(CONNECTION_STATES.WAITING_FOR_FC2, {
        reason: 'Focusrite Control 2 server not yet reachable via mDNS or local ports',
      });
      this.#scheduleConnectCycle(delay);
      return;
    }

    // 3. Verify server identity pinning
    try {
      const verified = verifyServerIdentity({
        pinnedServerPublicKey: config.fc2.serverPublicKey,
        discoveredServerPublicKey: endpoint.serverPublicKey,
      });
      this.fc2Status.pendingServerPublicKey = null;
      if (verified.newlyPinned && verified.serverPublicKey) {
        await this.configStore.update({
          fc2: {
            serverPublicKey: verified.serverPublicKey,
            securePort: endpoint.securePort,
            onboardingPort: endpoint.onboardingPort,
          },
        });
      }
    } catch (error) {
      if (error instanceof ServerIdentityChangedError) {
        this.fc2Status.pendingServerPublicKey = error.discoveredKey;
        this.fsm.transition(CONNECTION_STATES.PAIRING_REQUIRED, {
          reason: 'Server public key changed unexpectedly — explicit authorization required',
          error,
        });
        const delay = this.fsm.nextBackoffDelayMs();
        this.#scheduleConnectCycle(delay);
        return;
      }
      throw error;
    }

    // Update dynamic ports if changed after FC2 restart
    this.fc2Status.host = endpoint.host;
    this.fc2Status.securePort = endpoint.securePort;
    this.fc2Status.onboardingPort = endpoint.onboardingPort;
    this.fc2Status.serverPublicKey = endpoint.serverPublicKey;
    this.fc2Status.discoverySource = endpoint.source;
    this.fc2Status.running = true;

    // 4. Connect authenticated AES70 session
    this.fsm.transition(CONNECTION_STATES.CONNECTING, {
      reason: `Connecting to FC2 at ${endpoint.host}:${endpoint.securePort} (${endpoint.source})`,
    });

    try {
      await this.session.connect({
        host: endpoint.host,
        port: endpoint.securePort,
        serverPublicKey: endpoint.serverPublicKey,
        keyPath: this.paths.keyPath,
        timeoutMs: config.reconnect.commandTimeoutMs,
      });

      // 5. Dynamic AES70 object discovery (with per-device/firmware cache check)
      const reader = this.dependencies.aes70Reader || createAes70Reader(this.session);
      const capabilities = await discoverDeviceObjects(reader, {
        includeMixChannels: false,
        logger: this.logger,
      });

      await this.capabilityCache.set({
        serialNumber: capabilities.deviceInfo.serialNumber,
        productId: capabilities.deviceInfo.productId,
        firmwareVersion: capabilities.deviceInfo.firmwareVersion,
        protocolVersion: endpoint.protocolVersion,
      }, capabilities);

      const driver = this.dependencies.aes70Driver || createAes70Driver(this.session);
      this.stateManager.attach({ driver, capabilities });

      // Read full initial hardware state (strictly read-only; never alters preamp/routing state!)
      await this.stateManager.refreshFull({
        includeInputs: true,
        includeOutputs: true,
        includeMixes: true,
      });

      if (config.polling.preferSubscriptions) {
        await this.stateManager.enableSubscriptions();
      }

      // Persist updated ports if changed
      if (config.fc2.securePort !== endpoint.securePort || config.fc2.onboardingPort !== endpoint.onboardingPort) {
        await this.configStore.update({
          fc2: {
            securePort: endpoint.securePort,
            onboardingPort: endpoint.onboardingPort,
          },
        }).catch(() => {});
      }

      this.fsm.transition(CONNECTION_STATES.READY, {
        reason: `Connected to ${capabilities.deviceInfo.productName} (fw ${capabilities.deviceInfo.firmwareVersion})`,
      });

      this.#startPolling();

      // Ensure FC2 stays hidden in background if configured
      if (config.fc2.hideToBackground) {
        this.ipcServer?.requestAgentCommand('hide_fc2', {});
      }
    } catch (error) {
      this.session.close();
      this.stateManager.detach();

      if (error instanceof PairingRequiredError || error instanceof InvalidCredentialsError) {
        this.fsm.transition(CONNECTION_STATES.PAIRING_REQUIRED, {
          reason: error.message,
          error,
        });
      } else {
        this.fsm.transition(CONNECTION_STATES.ERROR, {
          reason: `Failed to connect to Focusrite Control 2: ${error.message}`,
          error,
        });
      }

      const delay = this.fsm.nextBackoffDelayMs();
      this.#scheduleConnectCycle(delay);
    }
  }

  async rediscoverCapabilities() {
    if (!this.session?.connected) {
      const err = new Error('Cannot rediscover capabilities while disconnected.');
      err.code = 'DEVICE_UNAVAILABLE';
      throw err;
    }
    await this.capabilityCache.clear();
    const reader = this.dependencies.aes70Reader || createAes70Reader(this.session);
    const capabilities = await discoverDeviceObjects(reader, { includeMixChannels: true, logger: this.logger });
    const driver = this.dependencies.aes70Driver || createAes70Driver(this.session);
    this.stateManager.attach({ driver, capabilities });
    await this.stateManager.refreshFull();
    return capabilities;
  }

  async authorizeServerKey(serverPublicKey) {
    if (!/^[0-9a-f]{64}$/i.test(serverPublicKey ?? '')) {
      throw new TypeError('serverPublicKey must be 64 hexadecimal characters.');
    }
    this.fc2Status.pendingServerPublicKey = null;
    await this.configStore.update({ fc2: { serverPublicKey: serverPublicKey.toLowerCase() } });
    this.triggerReconnect('New FC2 server key authorized by user');
    return { authorized: true, serverPublicKey: serverPublicKey.toLowerCase() };
  }

  // --- High-level Control Facade ---

  async setMonitorAlt(enabled) {
    return this.stateManager.setMonitorAlt(enabled);
  }

  async toggleMonitorAlt() {
    return this.stateManager.toggleMonitorAlt();
  }

  async setMonitorGain(valueDb, options = {}) {
    return this.stateManager.setMonitorGain(valueDb, options);
  }

  async adjustMonitorGain(deltaDb, options = {}) {
    return this.stateManager.adjustMonitorGain(deltaDb, options);
  }

  async setMonitorMute(muted) {
    return this.stateManager.setMonitorMute(muted);
  }

  async toggleMonitorMute() {
    return this.stateManager.toggleMonitorMute();
  }

  async setMonitorDim(dim) {
    return this.stateManager.setMonitorDim(dim);
  }

  async toggleMonitorDim() {
    return this.stateManager.toggleMonitorDim();
  }

  async setHeadphoneGain(id, valueDb, options = {}) {
    return this.stateManager.setHeadphoneGain(id, valueDb, options);
  }

  async updateMonitorProfiles(monitorProfiles) {
    const updated = await this.configStore.update({ monitorProfiles });
    this.stateManager.setMonitorProfiles(updated.monitorProfiles);
    this.mqttBridge?.publishState(this.stateManager.getSnapshot());
    return updated.monitorProfiles;
  }

  async updateConfig(patch) {
    const previous = structuredClone(this.getConfig());
    const updated = await this.configStore.update(patch);

    this.logger?.setLevel(updated.logging.level);
    this.stateManager?.setMonitorProfiles(updated.monitorProfiles);
    this.stateManager?.setSafetyConfig(updated.safety);

    if (JSON.stringify(previous.mqtt) !== JSON.stringify(updated.mqtt)) {
      await this.#startMqtt(updated);
    } else if (JSON.stringify(previous.safety) !== JSON.stringify(updated.safety)) {
      this.mqttBridge?.setSafetyConfig(updated.safety);
      this.mqttBridge?.publishState(this.stateManager.getSnapshot(), { includeDiscovery: true });
    }

    if (previous.api.enabled !== updated.api.enabled || previous.api.host !== updated.api.host || previous.api.port !== updated.api.port) {
      await this.apiServer?.stop();
      this.apiServer = new RestApiServer({ service: this, logger: this.logger });
      await this.apiServer.start();
    }

    if (previous.polling.stateIntervalMs !== updated.polling.stateIntervalMs || previous.polling.meterIntervalMs !== updated.polling.meterIntervalMs) {
      if (this.session?.connected) this.#startPolling();
    }

    this.ipcServer?.broadcast('config', redactConfig(updated));
    return updated;
  }

  async executeCommand(action, payload = {}) {
    switch (action) {
      case 'monitor.alt.set': return this.setMonitorAlt(Boolean(payload.enabled));
      case 'monitor.alt.toggle': return this.toggleMonitorAlt();
      case 'monitor.gain.set': return this.setMonitorGain(Number(payload.gain), { source: 'tray' });
      case 'monitor.gain.adjust': return this.adjustMonitorGain(Number(payload.delta), { source: 'tray' });
      case 'monitor.mute.set': return this.setMonitorMute(Boolean(payload.muted));
      case 'monitor.mute.toggle': return this.toggleMonitorMute();
      case 'monitor.dim.set': return this.setMonitorDim(Boolean(payload.dim));
      case 'monitor.dim.toggle': return this.toggleMonitorDim();
      case 'headphones.gain.set': return this.setHeadphoneGain(payload.id, Number(payload.gain), { source: 'tray' });
      case 'inputs.refresh': return this.stateManager.refreshInputs({ preampsOnly: !payload.all });
      case 'inputs.update': return this.stateManager.updateInput(payload.index, payload.changes || {}, { confirmPhantomPower: Boolean(payload.confirmPhantomPower) });
      case 'outputs.gain.set': return this.stateManager.setOutputGain(payload.index, Number(payload.gain), { source: 'tray' });
      case 'mixes.update': return this.stateManager.updateMix(payload.index, payload.changes || {});
      case 'profiles.update': return this.updateMonitorProfiles(payload.monitorProfiles || payload);
      case 'config.update': return redactConfig(await this.updateConfig(payload));
      case 'service.reconnect': this.triggerReconnect('IPC reconnect'); return { ok: true };
      case 'service.rediscover': return this.rediscoverCapabilities();
      case 'service.authorizeServerKey': return this.authorizeServerKey(payload.serverPublicKey);
      case 'service.testMqtt': {
        const currentMqtt = this.getConfig().mqtt;
        const candidate = {
          ...currentMqtt,
          ...(payload && typeof payload === 'object' ? payload : {}),
        };
        if (candidate.password === '***REDACTED***') {
          candidate.password = currentMqtt.password;
        }
        return testMqttConnection(candidate, { mqttConnectFn: this.dependencies.mqttConnectFn });
      }
      case 'fc2.show': return { dispatched: this.ipcServer?.requestAgentCommand('show_fc2', {}) ?? false };
      case 'fc2.hide': return { dispatched: this.ipcServer?.requestAgentCommand('hide_fc2', {}) ?? false };
      case 'diagnostics.get': return this.getDiagnostics();
      default:
        throw new TypeError(`Unknown IPC command: ${action}`);
    }
  }

  // --- Read Views ---

  getHealth() {
    const conn = this.fsm?.snapshot() || { state: CONNECTION_STATES.DISCONNECTED, connected: false };
    return {
      status: conn.connected ? 'ok' : (conn.state === CONNECTION_STATES.ERROR || conn.state === CONNECTION_STATES.PAIRING_REQUIRED ? 'degraded' : 'waiting'),
      serviceRunning: this.running,
      startedAt: this.startedAt,
      uptimeSeconds: Math.floor((Date.now() - Date.parse(this.startedAt)) / 1000),
      connection: conn,
      fc2: {
        running: this.fc2Status.running,
        host: this.fc2Status.host,
        securePort: this.fc2Status.securePort,
        discoverySource: this.fc2Status.discoverySource,
      },
      api: {
        listening: this.apiServer?.listening ?? false,
        host: this.apiServer?.boundHost ?? null,
        port: this.apiServer?.boundPort ?? null,
      },
      mqtt: this.mqttBridge?.getStatus() ?? { enabled: false, connected: false },
      agent: this.ipcServer?.agentStatus ?? { connected: false },
      lastCommunicationAt: this.stateManager?.lastCommunicationAt ?? null,
    };
  }

  getDeviceSummary() {
    const snap = this.stateManager?.getSnapshot();
    const conn = this.fsm?.snapshot();
    return {
      connected: Boolean(snap?.connected),
      connectionState: conn?.state ?? CONNECTION_STATES.DISCONNECTED,
      ...(snap?.device || {}),
      activeMonitorGroup: snap?.monitor?.profile ?? null,
      altEnabled: snap?.monitor?.alt ?? null,
      capabilities: this.stateManager?.capabilities?.supported ?? null,
      lastCommunicationAt: snap?.lastCommunicationAt ?? null,
    };
  }

  getStateResponse() {
    const snap = this.stateManager?.getSnapshot();
    const conn = this.fsm?.snapshot();
    return {
      connected: Boolean(snap?.connected),
      connectionState: conn?.state ?? CONNECTION_STATES.DISCONNECTED,
      alt: snap?.monitor?.alt ?? null,
      position: snap?.monitor?.position ?? null,
      profile: snap?.monitor?.profile ?? null,
      monitor: snap?.monitor ?? null,
      headphones: snap?.headphones ?? [],
      inputs: snap?.inputs ?? [],
      outputs: snap?.outputs ?? [],
      mixes: snap?.mixes ?? [],
      lastCommunicationAt: snap?.lastCommunicationAt ?? null,
    };
  }

  getDiagnostics() {
    return {
      health: this.getHealth(),
      device: this.getDeviceSummary(),
      fc2: this.fc2Status,
      paths: {
        dataDir: this.paths.dataDir,
        configPath: this.paths.configPath,
        logsDir: this.paths.logsDir,
        keyPath: this.paths.keyPath,
      },
      fsmHistory: this.fsm?.history ?? [],
      recentLogs: this.logger?.getRecent(80) ?? [],
    };
  }

  getFullOverview() {
    return {
      health: this.getHealth(),
      device: this.getDeviceSummary(),
      state: this.stateManager?.getSnapshot() ?? null,
      config: redactConfig(this.getConfig()),
      diagnostics: {
        fc2: this.fc2Status,
        logsDir: this.paths.logsDir,
        dataDir: this.paths.dataDir,
        pendingServerPublicKey: this.fc2Status.pendingServerPublicKey,
      },
    };
  }

  async getIdentityInfo() {
    return getIdentityStatus(this.paths.keyPath);
  }
}
