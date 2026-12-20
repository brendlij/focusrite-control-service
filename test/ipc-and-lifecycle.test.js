import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalIpcServer } from '../src/ipc/ipc-server.js';
import { verifyServerIdentity } from '../src/protocol/pairing.js';
import {
  InvalidCredentialsError,
  PairingRequiredError,
  ServerIdentityChangedError,
  TimeoutError,
  loadClientIdentity,
  withTimeout,
} from '../src/protocol/secure-transport.js';
import { extractFc2Services } from '../src/protocol/mdns-discovery.js';
import { FocusriteControlService } from '../src/service/control-service.js';
import { CONNECTION_STATES } from '../src/state/connection-fsm.js';

test('withTimeout rejects with TimeoutError when promise exceeds deadline', async () => {
  const never = new Promise(() => {});
  await assert.rejects(() => withTimeout(never, 40, 'Test op'), TimeoutError);
});

test('loadClientIdentity detects missing and invalid credential files without regenerating them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'focusrite-cred-test-'));
  try {
    await assert.rejects(() => loadClientIdentity(join(dir, 'missing.json')), PairingRequiredError);

    const badPath = join(dir, 'bad-key.json');
    writeFileSync(badPath, JSON.stringify({ publicKeyHex: '0'.repeat(64), privateKeyDerBase64: Buffer.alloc(48, 1).toString('base64') }));
    await assert.rejects(() => loadClientIdentity(badPath), InvalidCredentialsError);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyServerIdentity blocks unexpected server public key changes until authorized', () => {
  const k1 = 'a'.repeat(64);
  const k2 = 'b'.repeat(64);
  assert.equal(verifyServerIdentity({ pinnedServerPublicKey: k1, discoveredServerPublicKey: k1 }).ok, true);
  assert.throws(() => verifyServerIdentity({ pinnedServerPublicKey: k1, discoveredServerPublicKey: k2 }), ServerIdentityChangedError);
});

test('extractFc2Services extracts securePort, onboardingPort, publicKey and local loopback preference', () => {
  const records = [
    { name: 'fc2-0123456789ab._ocaws._tcp.local', type: 33, data: { port: 58323, target: 'myhost.local' } },
    { name: 'fc2-0123456789ab._ocaws._tcp.local', type: 16, data: { version: '2', securePort: '58322', publicKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef' } },
    { name: 'myhost.local', type: 1, data: '192.168.1.10' },
  ];
  const found = extractFc2Services(records, { localHostname: 'myhost', localAddresses: new Set(['192.168.1.10']) });
  assert.equal(found.length, 1);
  assert.equal(found[0].isLocal, true);
  assert.equal(found[0].host, '127.0.0.1');
  assert.equal(found[0].securePort, 58322);
  assert.equal(found[0].onboardingPort, 58323);
});

test('LocalIpcServer enforces token authentication and dispatches commands', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'focusrite-ipc-test-'));
  const ipc = new LocalIpcServer({
    host: '127.0.0.1',
    port: 0,
    tokenPath: join(dir, 'ipc-token.json'),
    service: {
      getFullOverview: () => ({ health: { status: 'ok' } }),
      executeCommand: async (action, payload) => ({ action, payload }),
    },
  });

  try {
    const { host, port } = await ipc.start();
    const unauth = await fetch(`http://${host}:${port}/ipc/overview`);
    assert.equal(unauth.status, 401);

    const auth = await fetch(`http://${host}:${port}/ipc/overview`, {
      headers: { 'X-IPC-Token': ipc.token },
    });
    assert.equal(auth.status, 200);
    const body = await auth.json();
    assert.equal(body.ok, true);

    const cmd = await fetch(`http://${host}:${port}/ipc/command`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-IPC-Token': ipc.token },
      body: JSON.stringify({ action: 'monitor.alt.toggle' }),
    });
    assert.equal(cmd.status, 200);
    assert.equal((await cmd.json()).result.action, 'monitor.alt.toggle');
  } finally {
    await ipc.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FocusriteControlService stays operational when Scarlett is disconnected and shuts down gracefully', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'focusrite-svc-test-'));
  const service = new FocusriteControlService({
    dataDir: dir,
    dependencies: {
      probeHardwareAndFc2: async () => ({
        supported: true,
        scarlettConnected: false,
        scarlettDevices: [],
        fc2Running: false,
        fc2Processes: [],
        listeningPorts: [],
      }),
      discoverMdns: async () => [],
    },
  });

  try {
    await service.configStore.load();
    await service.configStore.update({
      api: { host: '127.0.0.1', port: 49780 },
      ipc: { host: '127.0.0.1', port: 49781 },
      logging: { console: false },
    });

    await service.start();
    await new Promise((r) => setTimeout(r, 120));

    assert.equal(service.fsm.state, CONNECTION_STATES.WAITING_FOR_DEVICE);
    assert.equal(service.apiServer.listening, true);

    await service.stop();
    assert.equal(service.running, false);
    assert.equal(service.fsm.state, CONNECTION_STATES.DISCONNECTED);
  } finally {
    await service.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
});
