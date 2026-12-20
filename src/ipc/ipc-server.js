import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { dirname } from 'node:path';
import { isLoopbackHost } from '../config/config-store.js';

export async function loadOrCreateIpcToken(tokenPath) {
  await mkdir(dirname(tokenPath), { recursive: true });
  if (existsSync(tokenPath)) {
    try {
      const parsed = JSON.parse(await readFile(tokenPath, 'utf8'));
      if (typeof parsed.token === 'string' && parsed.token.length >= 32) {
        return parsed.token;
      }
    } catch {}
  }

  const token = randomBytes(32).toString('hex');
  await writeFile(tokenPath, `${JSON.stringify({ token, createdAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  try { await chmod(tokenPath, 0o600); } catch {}
  return token;
}

function verifyToken(expected, supplied) {
  if (typeof expected !== 'string' || typeof supplied !== 'string') return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(Object.assign(new Error('IPC request body too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload.'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, body) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

export class LocalIpcServer {
  constructor({ host = '127.0.0.1', port = 41781, tokenPath, service, logger = null } = {}) {
    if (!isLoopbackHost(host)) {
      throw new Error('LocalIpcServer must bind strictly to a loopback interface.');
    }
    this.host = host;
    this.port = port;
    this.tokenPath = tokenPath;
    this.service = service;
    this.logger = logger;
    this.token = null;
    this.server = null;
    this.sseClients = new Set();
    this.agentStatus = {
      connected: false,
      lastSeenAt: null,
      fc2Visible: null,
      fc2Running: null,
      sessionId: null,
    };
  }

  get hasConnectedAgent() {
    return this.sseClients.size > 0;
  }

  async start() {
    this.token = await loadOrCreateIpcToken(this.tokenPath);
    this.server = http.createServer((req, res) => {
      this.#handleRequest(req, res).catch((error) => {
        const status = error.statusCode || (error.code === 'DEVICE_UNAVAILABLE' ? 503 : (error.code === 'PHANTOM_CONFIRMATION_REQUIRED' ? 409 : 400));
        sendJson(res, status, { ok: false, error: error.message, code: error.code || 'IPC_ERROR' });
      });
    });

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => {
        this.server.off('error', reject);
        resolve();
      });
    });

    const address = this.server.address();
    this.boundPort = typeof address === 'object' ? address.port : this.port;
    this.logger?.info('Authenticated local IPC server listening', { host: this.host, port: this.boundPort });
    return { host: this.host, port: this.boundPort };
  }

  async stop() {
    for (const client of this.sseClients) {
      try { client.res.end(); } catch {}
    }
    this.sseClients.clear();
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise((resolve) => srv.close(() => resolve()));
  }

  broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.res.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  requestAgentCommand(command, params = {}) {
    if (this.sseClients.size === 0) return false;
    this.broadcast('agent_command', {
      command,
      params,
      timestamp: new Date().toISOString(),
    });
    return true;
  }

  async #handleRequest(req, res) {
    const url = new URL(req.url || '/', `http://${this.host}:${this.port}`);
    const suppliedToken = req.headers['x-ipc-token'] || url.searchParams.get('token') || '';

    if (!verifyToken(this.token, String(suppliedToken))) {
      return sendJson(res, 401, { ok: false, error: 'Unauthorized IPC request.' });
    }

    if (req.method === 'GET' && url.pathname === '/ipc/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      const client = { res, connectedAt: Date.now() };
      this.sseClients.add(client);
      this.agentStatus.connected = true;
      this.agentStatus.lastSeenAt = new Date().toISOString();

      res.write(`event: snapshot\ndata: ${JSON.stringify(this.service.getFullOverview())}\n\n`);

      const keepAlive = setInterval(() => {
        try { res.write(': keepalive\n\n'); } catch {}
      }, 15000);
      keepAlive.unref?.();

      req.on('close', () => {
        clearInterval(keepAlive);
        this.sseClients.delete(client);
        this.agentStatus.connected = this.sseClients.size > 0;
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/ipc/overview') {
      return sendJson(res, 200, { ok: true, data: this.service.getFullOverview() });
    }

    if (req.method === 'POST' && url.pathname === '/ipc/agent/heartbeat') {
      const body = await readJsonBody(req);
      this.agentStatus = {
        connected: true,
        lastSeenAt: new Date().toISOString(),
        fc2Visible: body.fc2Visible ?? this.agentStatus.fc2Visible,
        fc2Running: body.fc2Running ?? this.agentStatus.fc2Running,
        sessionId: body.sessionId ?? this.agentStatus.sessionId,
      };
      return sendJson(res, 200, { ok: true, agentStatus: this.agentStatus });
    }

    if (req.method === 'POST' && url.pathname === '/ipc/command') {
      const body = await readJsonBody(req);
      const { action, payload = {} } = body;
      const result = await this.service.executeCommand(action, payload);
      return sendJson(res, 200, { ok: true, result });
    }

    return sendJson(res, 404, { ok: false, error: 'Unknown IPC endpoint.' });
  }
}
