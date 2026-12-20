import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { CAPABILITY_SCHEMA_VERSION } from './object-discovery.js';

export function buildCacheKey({ serialNumber, productId, firmwareVersion, protocolVersion = '2' }) {
  if (!serialNumber || !firmwareVersion) return null;
  return `${serialNumber}|${productId ?? 'unknown'}|${firmwareVersion}|v${protocolVersion}|s${CAPABILITY_SCHEMA_VERSION}`;
}

export class CapabilityCache {
  constructor(cachePath) {
    this.cachePath = cachePath;
    this.entries = {};
  }

  async load() {
    if (!this.cachePath) return;
    try {
      const parsed = JSON.parse(await readFile(this.cachePath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        this.entries = parsed;
      }
    } catch {
      this.entries = {};
    }
  }

  get(identity) {
    const key = buildCacheKey(identity);
    if (!key) return null;
    const entry = this.entries[key];
    if (!entry || entry.schemaVersion !== CAPABILITY_SCHEMA_VERSION) return null;
    return entry;
  }

  async set(identity, capabilities) {
    const key = buildCacheKey(identity);
    if (!key) return;
    this.entries[key] = capabilities;
    if (!this.cachePath) return;
    try {
      await mkdir(dirname(this.cachePath), { recursive: true });
      const tmp = `${this.cachePath}.${process.pid}.tmp`;
      await writeFile(tmp, `${JSON.stringify(this.entries, null, 2)}\n`, 'utf8');
      await rename(tmp, this.cachePath);
    } catch {
      // Cache persistence is best-effort
    }
  }

  async clear() {
    this.entries = {};
    if (!this.cachePath) return;
    try {
      await mkdir(dirname(this.cachePath), { recursive: true });
      await writeFile(this.cachePath, '{}\n', 'utf8');
    } catch {}
  }
}
