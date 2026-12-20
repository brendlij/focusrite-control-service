#!/usr/bin/env node
import { FocusriteControlService } from './service/control-service.js';
import { discoverFc2ViaMdns } from './protocol/mdns-discovery.js';
import { probeWindowsHardwareAndFc2 } from './protocol/fc2-process.js';
import { runInteractivePairing, getIdentityStatus } from './protocol/pairing.js';
import { ConfigStore } from './config/config-store.js';
import { migrateLegacyIdentityIfNeeded } from './config/paths.js';

const command = process.argv[2] || 'run';

async function main() {
  if (command === 'discover') {
    const [probe, mdns] = await Promise.all([
      probeWindowsHardwareAndFc2(),
      discoverFc2ViaMdns({ timeoutMs: 2500 }),
    ]);
    console.log(JSON.stringify({ probe, mdns }, null, 2));
    return;
  }

  if (command === 'status') {
    const store = new ConfigStore();
    const cfg = await store.load();
    await migrateLegacyIdentityIfNeeded(store.paths);
    const identity = await getIdentityStatus(store.paths.keyPath);
    try {
      const headers = cfg.api.accessToken ? { Authorization: `Bearer ${cfg.api.accessToken}` } : {};
      const res = await fetch(`http://${cfg.api.host}:${cfg.api.port}/api/v1/health`, { headers });
      const data = await res.json();
      console.log(JSON.stringify({ serviceReachable: res.ok, identity, health: data }, null, 2));
    } catch (error) {
      console.log(JSON.stringify({ serviceReachable: false, error: error.message, identity }, null, 2));
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'pair') {
    const store = new ConfigStore();
    const cfg = await store.load();
    const mdns = await discoverFc2ViaMdns({ timeoutMs: 2500 });
    const svc = mdns.find((s) => s.isLocal) || mdns[0];
    const host = svc?.host || cfg.fc2.host;
    const onboardingPort = svc?.onboardingPort || cfg.fc2.onboardingPort;
    const serverPublicKey = svc?.serverPublicKey || cfg.fc2.serverPublicKey;

    if (!serverPublicKey) {
      throw new Error('Could not discover Focusrite Control 2 server public key. Make sure Focusrite Control 2 is running.');
    }

    const result = await runInteractivePairing({
      host,
      onboardingPort,
      serverPublicKey,
      clientName: cfg.fc2.clientName,
      keyPath: store.paths.primaryKeyPath,
      qrPayload: process.argv[3],
    });

    await store.update({
      fc2: {
        host,
        onboardingPort,
        securePort: svc?.securePort || cfg.fc2.securePort,
        serverPublicKey,
      },
    });
    console.log(`Pairing complete! Client public key: ${result.clientPublicKey}`);
    return;
  }

  if (command === 'run' || command === 'service') {
    const service = new FocusriteControlService();

    let shuttingDown = false;
    const shutdown = async (signal) => {
      if (shuttingDown) return;
      shuttingDown = true;
      service.logger?.info(`Received ${signal}; shutting down gracefully`);
      await service.stop();
      process.exit(0);
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGBREAK', () => shutdown('SIGBREAK'));
    process.on('uncaughtException', (err) => {
      service.logger?.error('Uncaught exception', { error: err.message });
    });
    process.on('unhandledRejection', (err) => {
      service.logger?.error('Unhandled rejection', { error: err instanceof Error ? err.message : String(err) });
    });

    await service.start();
    return;
  }

  console.error(`Unknown command: ${command}`);
  console.error('Usage: node src/index.js [run|status|discover|pair]');
  process.exit(1);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
