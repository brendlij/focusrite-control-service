import { mkdirSync, renameSync, statSync, appendFileSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const LEVEL_PRIORITY = Object.freeze({
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
});

const SECRET_KEYS = /privateKey|password|accessToken|ipcToken|authorization|secret|token/i;

export function sanitizeForLog(value, depth = 0) {
  if (depth > 6) return '[MaxDepth]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***REDACTED***');
  }
  if (value instanceof Error) {
    return { name: value.name, message: sanitizeForLog(value.message, depth + 1), code: value.code };
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEYS.test(k) && v) {
        out[k] = '***REDACTED***';
      } else {
        out[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export class RotatingLogger {
  constructor({
    logsDir = null,
    fileName = 'service.log',
    level = 'info',
    maxFileSizeBytes = 5 * 1024 * 1024,
    maxFiles = 5,
    consoleOutput = true,
  } = {}) {
    this.logsDir = logsDir;
    this.filePath = logsDir ? join(logsDir, fileName) : null;
    this.level = LEVEL_PRIORITY[level] ? level : 'info';
    this.maxFileSizeBytes = maxFileSizeBytes;
    this.maxFiles = maxFiles;
    this.consoleOutput = consoleOutput;
    this.recentEntries = [];
    this.maxRecent = 200;

    if (this.logsDir) {
      try { mkdirSync(this.logsDir, { recursive: true }); } catch {}
    }
  }

  setLevel(level) {
    if (LEVEL_PRIORITY[level]) this.level = level;
  }

  #shouldLog(level) {
    return (LEVEL_PRIORITY[level] ?? 20) >= (LEVEL_PRIORITY[this.level] ?? 20);
  }

  #rotateIfNeeded() {
    if (!this.filePath || !existsSync(this.filePath)) return;
    try {
      const { size } = statSync(this.filePath);
      if (size < this.maxFileSizeBytes) return;

      const oldest = `${this.filePath}.${this.maxFiles}`;
      if (existsSync(oldest)) {
        try { unlinkSync(oldest); } catch {}
      }
      for (let i = this.maxFiles - 1; i >= 1; i -= 1) {
        const src = `${this.filePath}.${i}`;
        const dst = `${this.filePath}.${i + 1}`;
        if (existsSync(src)) {
          try { renameSync(src, dst); } catch {}
        }
      }
      renameSync(this.filePath, `${this.filePath}.1`);
    } catch {
      // Never crash the service on log rotation failure
    }
  }

  log(level, message, meta) {
    if (!this.#shouldLog(level)) return;
    const timestamp = new Date().toISOString();
    const safeMessage = sanitizeForLog(String(message));
    const safeMeta = meta !== undefined ? sanitizeForLog(meta) : undefined;

    const entry = {
      ts: timestamp,
      level,
      msg: safeMessage,
      ...(safeMeta !== undefined ? { meta: safeMeta } : {}),
    };

    this.recentEntries.push(entry);
    if (this.recentEntries.length > this.maxRecent) {
      this.recentEntries.shift();
    }

    const line = `${JSON.stringify(entry)}\n`;
    if (this.filePath) {
      try {
        this.#rotateIfNeeded();
        appendFileSync(this.filePath, line, 'utf8');
      } catch {
        // Ignore file write errors
      }
    }

    if (this.consoleOutput) {
      const metaSuffix = safeMeta !== undefined ? ` ${JSON.stringify(safeMeta)}` : '';
      const formatted = `[${timestamp}] [${level.toUpperCase()}] ${safeMessage}${metaSuffix}`;
      if (level === 'error') console.error(formatted);
      else if (level === 'warn') console.warn(formatted);
      else console.log(formatted);
    }
  }

  debug(msg, meta) { this.log('debug', msg, meta); }
  info(msg, meta) { this.log('info', msg, meta); }
  warn(msg, meta) { this.log('warn', msg, meta); }
  error(msg, meta) { this.log('error', msg, meta); }

  getRecent(limit = 100) {
    return this.recentEntries.slice(-Math.max(1, Math.min(limit, this.maxRecent)));
  }
}
