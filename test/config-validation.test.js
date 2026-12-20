import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigStore, DEFAULT_CONFIG, deepMerge, redactConfig, validateConfig } from '../src/config/config-store.js';
import { migrateLegacyIdentityIfNeeded } from '../src/config/paths.js';

test('default configuration passes validation', () => {
  assert.doesNotThrow(() => validateConfig(structuredClone(DEFAULT_CONFIG)));
});

test('rejects non-localhost REST API bind without a 32+ char accessToken', () => {
  const cfg = deepMerge(DEFAULT_CONFIG, { api: { host: '0.0.0.0', accessToken: 'short-token' } });
  assert.throws(() => validateConfig(cfg), /32 characters/);

  const valid = deepMerge(DEFAULT_CONFIG, { api: { host: '0.0.0.0', accessToken: 'a'.repeat(32) } });
  assert.doesNotThrow(() => validateConfig(valid));
});

test('rejects non-loopback IPC host', () => {
  const cfg = deepMerge(DEFAULT_CONFIG, { ipc: { host: '0.0.0.0' } });
  assert.throws(() => validateConfig(cfg), /loopback/);
});

test('rejects invalid monitor profile positions or blank names', () => {
  const badPos = deepMerge(DEFAULT_CONFIG, { monitorProfiles: { main: { position: 1, name: 'A' }, alt: { position: 0, name: 'B' } } });
  assert.throws(() => validateConfig(badPos), /position/);

  const badName = deepMerge(DEFAULT_CONFIG, { monitorProfiles: { main: { position: 0, name: '   ' }, alt: { position: 1, name: 'ALT' } } });
  assert.throws(() => validateConfig(badName), /non-empty/);
});

test('rejects MQTT wildcard in baseTopic when enabled', () => {
  const cfg = deepMerge(DEFAULT_CONFIG, { mqtt: { enabled: true, baseTopic: 'focusrite/#' } });
  assert.throws(() => validateConfig(cfg), /wildcards/);
});

test('redactConfig hides API token and MQTT password and preserves them across ConfigStore updates', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'focusrite-cfg-test-'));
  try {
    const store = new ConfigStore(dir);
    await store.load();
    await store.save(deepMerge(store.config, {
      api: { accessToken: 'x'.repeat(40) },
      mqtt: { password: 'super-secret-password' },
    }));

    const redacted = redactConfig(store.config);
    assert.equal(redacted.api.accessToken, '***REDACTED***');
    assert.equal(redacted.api.hasAccessToken, true);
    assert.equal(redacted.mqtt.password, '***REDACTED***');
    assert.equal(redacted.mqtt.hasPassword, true);

    // Updating with redacted placeholder must NOT overwrite real secrets
    await store.update({
      api: { accessToken: '***REDACTED***', port: 41790 },
      mqtt: { password: '***REDACTED***' },
    });
    assert.equal(store.config.api.accessToken, 'x'.repeat(40));
    assert.equal(store.config.mqtt.password, 'super-secret-password');
    assert.equal(store.config.api.port, 41790);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('migrateLegacyIdentityIfNeeded performs one-time non-destructive copy and preserves original', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'focusrite-migrate-test-'));
  try {
    const legacyKeyPath = join(dir, 'legacy-client-key.json');
    const primaryKeyPath = join(dir, 'new-app', 'client-key.json');
    const sample = JSON.stringify({ publicKeyHex: 'a'.repeat(64), privateKeyDerBase64: 'ZmFrZQ==' });
    writeFileSync(legacyKeyPath, sample, 'utf8');

    const first = await migrateLegacyIdentityIfNeeded({ keyPath: primaryKeyPath, primaryKeyPath, legacyKeyPath });
    assert.equal(first.migrated, true);
    assert.equal(existsSync(primaryKeyPath), true);
    assert.equal(existsSync(legacyKeyPath), true); // Original NOT deleted!
    assert.equal(readFileSync(primaryKeyPath, 'utf8'), sample);

    // Second call must NOT overwrite
    writeFileSync(primaryKeyPath, '{"custom":true}', 'utf8');
    const second = await migrateLegacyIdentityIfNeeded({ keyPath: primaryKeyPath, primaryKeyPath, legacyKeyPath });
    assert.equal(second.migrated, false);
    assert.equal(second.reason, 'already-present');
    assert.equal(readFileSync(primaryKeyPath, 'utf8'), '{"custom":true}');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
