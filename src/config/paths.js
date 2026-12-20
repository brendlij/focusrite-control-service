import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const APP_NAME = 'FocusriteControlService';

export function getDefaultDataDir() {
  if (process.env.FOCUSRITE_SERVICE_DATA_DIR) {
    return process.env.FOCUSRITE_SERVICE_DATA_DIR;
  }

  if (process.platform === 'win32') {
    const programData = process.env.PROGRAMDATA || 'C:\\ProgramData';
    const serviceDir = join(programData, APP_NAME);
    const userAppData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    const userDir = join(userAppData, APP_NAME);

    // If running as SYSTEM/service account or ProgramData config already exists, prefer ProgramData
    const username = (process.env.USERNAME || '').toUpperCase();
    const isServiceAccount = username === 'SYSTEM' || username === 'LOCAL SERVICE' || username === 'NETWORK SERVICE' || username.endsWith('$');
    if (isServiceAccount || existsSync(join(serviceDir, 'config.json'))) {
      return serviceDir;
    }
    return userDir;
  }

  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', APP_NAME);
  }

  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), APP_NAME);
}

export function getLegacyApiDataDir() {
  if (process.platform === 'win32') {
    const userAppData = process.env.APPDATA || join(homedir(), 'AppData', 'Roaming');
    return join(userAppData, 'focusrite-control-2-api');
  }
  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'focusrite-control-2-api');
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'focusrite-control-2-api');
}

export function resolvePaths(customDataDir) {
  const dataDir = customDataDir || getDefaultDataDir();
  const legacyDir = getLegacyApiDataDir();
  const primaryKeyPath = join(dataDir, 'client-key.json');
  const legacyKeyPath = join(legacyDir, 'client-key.json');

  // Runtime ALWAYS uses the application's own data directory (or explicit FOCUSRITE_KEY_PATH override).
  // Legacy keys are migrated once into primaryKeyPath via migrateLegacyIdentityIfNeeded() without deleting the original.
  const keyPath = process.env.FOCUSRITE_KEY_PATH || primaryKeyPath;

  return Object.freeze({
    dataDir,
    legacyDir,
    configPath: join(dataDir, 'config.json'),
    legacyConfigPath: join(legacyDir, 'config.json'),
    keyPath,
    primaryKeyPath,
    legacyKeyPath,
    cachePath: join(dataDir, 'capability-cache.json'),
    ipcTokenPath: join(dataDir, 'ipc-token.json'),
    logsDir: join(dataDir, 'logs'),
  });
}

/**
 * One-time non-destructive migration of an existing focusrite-control-2-api client identity
 * into FocusriteControlService's own application data directory.
 * Never overwrites an existing target identity and never deletes the original file.
 */
export async function migrateLegacyIdentityIfNeeded(paths, logger = null) {
  if (process.env.FOCUSRITE_KEY_PATH) {
    return { migrated: false, reason: 'explicit-override', keyPath: paths.keyPath };
  }
  if (existsSync(paths.primaryKeyPath)) {
    return { migrated: false, reason: 'already-present', keyPath: paths.primaryKeyPath };
  }
  if (!existsSync(paths.legacyKeyPath)) {
    return { migrated: false, reason: 'no-legacy-key', keyPath: paths.primaryKeyPath };
  }

  await mkdir(dirname(paths.primaryKeyPath), { recursive: true });
  await copyFile(paths.legacyKeyPath, paths.primaryKeyPath);
  try { await chmod(paths.primaryKeyPath, 0o600); } catch {}

  logger?.info('Migrated existing pairing identity into service data directory (original preserved)', {
    targetPath: paths.primaryKeyPath,
  });
  return { migrated: true, reason: 'copied-once', keyPath: paths.primaryKeyPath };
}

export const DEFAULT_FC2_EXECUTABLE = process.platform === 'win32'
  ? 'C:\\Program Files\\Focusrite\\Focusrite Control 2\\Focusrite Control 2.exe'
  : '/Applications/Focusrite Control 2.app';
