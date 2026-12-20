import http from 'node:http';
import { authorizeApiRequest } from './auth.js';
import { redactConfig } from '../config/config-store.js';

function readJson(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Request body too large.'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('Request body must be valid JSON.'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function statusForError(error) {
  if (error.statusCode) return error.statusCode;
  if (error.code === 'DEVICE_UNAVAILABLE') return 503;
  if (error.code === 'PHANTOM_CONFIRMATION_REQUIRED') return 409;
  if (error instanceof TypeError || error instanceof RangeError) return 400;
  return 500;
}

export class RestApiServer {
  constructor({ service, logger = null } = {}) {
    this.service = service;
    this.logger = logger;
    this.server = null;
    this.boundHost = null;
    this.boundPort = null;
  }

  get listening() {
    return Boolean(this.server && this.server.listening);
  }

  async start() {
    const apiConfig = this.service.getConfig().api;
    if (!apiConfig.enabled) {
      this.logger?.info('REST API is disabled by configuration.');
      return null;
    }

    this.server = http.createServer((req, res) => {
      this.#route(req, res).catch((error) => {
        const statusCode = statusForError(error);
        this.logger?.warn('REST API error', {
          method: req.method,
          url: req.url,
          statusCode,
          error: error.message,
        });
        sendJson(res, statusCode, {
          error: error.message,
          code: error.code || 'API_ERROR',
        });
      });
    });

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(apiConfig.port, apiConfig.host, () => {
        this.server.off('error', reject);
        resolve();
      });
    });

    const address = this.server.address();
    this.boundHost = apiConfig.host;
    this.boundPort = typeof address === 'object' ? address.port : apiConfig.port;
    this.logger?.info('REST API listening', { host: this.boundHost, port: this.boundPort });
    return { host: this.boundHost, port: this.boundPort };
  }

  async stop() {
    if (!this.server) return;
    const srv = this.server;
    this.server = null;
    await new Promise((resolve) => srv.close(() => resolve()));
  }

  async #route(req, res) {
    const config = this.service.getConfig();
    const auth = authorizeApiRequest(req, config.api);
    if (!auth.ok) {
      return sendJson(res, auth.statusCode, { error: auth.error });
    }

    const url = new URL(req.url || '/', `http://${config.api.host}:${config.api.port}`);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method;

    // --- Health & Device & State ---
    if (method === 'GET' && path === '/api/v1/health') {
      return sendJson(res, 200, this.service.getHealth());
    }
    if (method === 'GET' && path === '/api/v1/device') {
      return sendJson(res, 200, this.service.getDeviceSummary());
    }
    if (method === 'GET' && path === '/api/v1/state') {
      return sendJson(res, 200, this.service.getStateResponse());
    }

    // --- Monitor ALT & Profiles ---
    if (method === 'GET' && path === '/api/v1/monitor/alt') {
      return sendJson(res, 200, this.service.stateManager.getMonitorAltState());
    }
    if (method === 'PUT' && path === '/api/v1/monitor/alt') {
      const body = await readJson(req);
      if (typeof body.enabled !== 'boolean') {
        return sendJson(res, 400, { error: 'Body must contain boolean "enabled".' });
      }
      const result = await this.service.setMonitorAlt(body.enabled);
      return sendJson(res, 200, result);
    }
    if (method === 'POST' && path === '/api/v1/monitor/alt/toggle') {
      const result = await this.service.toggleMonitorAlt();
      return sendJson(res, 200, result);
    }
    if (method === 'GET' && path === '/api/v1/monitor/profiles') {
      return sendJson(res, 200, { monitorProfiles: config.monitorProfiles });
    }
    if (method === 'PUT' && path === '/api/v1/monitor/profiles') {
      const body = await readJson(req);
      const profiles = body.monitorProfiles ?? body;
      if (!profiles?.main || !profiles?.alt) {
        return sendJson(res, 400, { error: 'Body must include "main" and "alt" profile definitions.' });
      }
      const updated = await this.service.updateMonitorProfiles({
        main: { position: 0, name: String(profiles.main.name ?? '').trim() },
        alt: { position: 1, name: String(profiles.alt.name ?? '').trim() },
      });
      return sendJson(res, 200, { monitorProfiles: updated });
    }

    // --- Monitor Gain, Mute, Dim & Safety Limits ---
    if (method === 'GET' && path === '/api/v1/monitor/limits') {
      return sendJson(res, 200, { safety: config.safety });
    }
    if (method === 'PUT' && path === '/api/v1/monitor/limits') {
      const body = await readJson(req);
      const updated = await this.service.updateConfig({ safety: body.safety ?? body });
      return sendJson(res, 200, { safety: updated.safety });
    }
    if (method === 'PUT' && path === '/api/v1/monitor/gain') {
      const body = await readJson(req);
      if (body.delta !== undefined) {
        return sendJson(res, 200, await this.service.adjustMonitorGain(Number(body.delta), { source: 'api' }));
      }
      if (body.gain === undefined && body.value === undefined) {
        return sendJson(res, 400, { error: 'Body must contain numeric "gain" or "delta".' });
      }
      return sendJson(res, 200, await this.service.setMonitorGain(Number(body.gain ?? body.value), { source: 'api' }));
    }
    if (method === 'PUT' && path === '/api/v1/monitor/mute') {
      const body = await readJson(req);
      const val = body.muted ?? body.enabled;
      if (typeof val !== 'boolean') {
        return sendJson(res, 400, { error: 'Body must contain boolean "muted" (or "enabled").' });
      }
      return sendJson(res, 200, await this.service.setMonitorMute(val));
    }
    if (method === 'POST' && path === '/api/v1/monitor/mute/toggle') {
      return sendJson(res, 200, await this.service.toggleMonitorMute());
    }
    if (method === 'PUT' && path === '/api/v1/monitor/dim') {
      const body = await readJson(req);
      const val = body.dim ?? body.enabled;
      if (typeof val !== 'boolean') {
        return sendJson(res, 400, { error: 'Body must contain boolean "dim" (or "enabled").' });
      }
      return sendJson(res, 200, await this.service.setMonitorDim(val));
    }
    if (method === 'POST' && path === '/api/v1/monitor/dim/toggle') {
      return sendJson(res, 200, await this.service.toggleMonitorDim());
    }

    // --- Headphones ---
    if (method === 'GET' && path === '/api/v1/headphones') {
      return sendJson(res, 200, { headphones: this.service.stateManager.getSnapshot().headphones });
    }
    const hpMatch = path.match(/^\/api\/v1\/headphones\/([^/]+)\/gain$/);
    if (method === 'PUT' && hpMatch) {
      const body = await readJson(req);
      if (body.gain === undefined && body.value === undefined) {
        return sendJson(res, 400, { error: 'Body must contain numeric "gain".' });
      }
      const result = await this.service.setHeadphoneGain(decodeURIComponent(hpMatch[1]), Number(body.gain ?? body.value), { source: 'api' });
      return sendJson(res, 200, result);
    }

    // --- Inputs (8 analogue preamps + digital) ---
    if (method === 'GET' && path === '/api/v1/inputs') {
      if (url.searchParams.get('refresh') === '1' && this.service.stateManager.state.connected) {
        await this.service.stateManager.refreshInputs({ preampsOnly: url.searchParams.get('all') !== '1' });
      }
      return sendJson(res, 200, { inputs: this.service.stateManager.getSnapshot().inputs });
    }
    const inputMatch = path.match(/^\/api\/v1\/inputs\/(\d+)$/);
    if (method === 'PATCH' && inputMatch) {
      const body = await readJson(req);
      const { confirmPhantomPower = false, ...changes } = body;
      const result = await this.service.stateManager.updateInput(Number(inputMatch[1]), changes, { confirmPhantomPower: Boolean(confirmPhantomPower) });
      return sendJson(res, 200, result);
    }

    // --- Outputs ---
    if (method === 'GET' && path === '/api/v1/outputs') {
      return sendJson(res, 200, { outputs: this.service.stateManager.getSnapshot().outputs });
    }
    const outputMatch = path.match(/^\/api\/v1\/outputs\/(\d+)\/gain$/);
    if (method === 'PUT' && outputMatch) {
      const body = await readJson(req);
      if (body.gain === undefined && body.value === undefined) {
        return sendJson(res, 400, { error: 'Body must contain numeric "gain".' });
      }
      const result = await this.service.stateManager.setOutputGain(Number(outputMatch[1]), Number(body.gain ?? body.value), { source: 'api' });
      return sendJson(res, 200, result);
    }

    // --- Mixes ---
    if (method === 'GET' && path === '/api/v1/mixes') {
      return sendJson(res, 200, { mixes: this.service.stateManager.getSnapshot().mixes });
    }
    const mixMatch = path.match(/^\/api\/v1\/mixes\/(\d+)$/);
    if (method === 'PATCH' && mixMatch) {
      const body = await readJson(req);
      return sendJson(res, 200, await this.service.stateManager.updateMix(Number(mixMatch[1]), body));
    }
    const mixChMatch = path.match(/^\/api\/v1\/mixes\/(\d+)\/channels\/(\d+)$/);
    if (method === 'PATCH' && mixChMatch) {
      const body = await readJson(req);
      return sendJson(res, 200, await this.service.stateManager.updateMixChannel(Number(mixChMatch[1]), Number(mixChMatch[2]), body));
    }

    // --- Config & Diagnostics ---
    if (method === 'GET' && path === '/api/v1/config') {
      return sendJson(res, 200, redactConfig(config));
    }
    if (method === 'PATCH' && path === '/api/v1/config') {
      const body = await readJson(req);
      const updated = await this.service.updateConfig(body);
      return sendJson(res, 200, redactConfig(updated));
    }
    if (method === 'GET' && path === '/api/v1/diagnostics') {
      return sendJson(res, 200, this.service.getDiagnostics());
    }
    if (method === 'POST' && path === '/api/v1/reconnect') {
      this.service.triggerReconnect('REST API reconnect request');
      return sendJson(res, 202, { ok: true, message: 'Reconnect triggered.' });
    }
    if (method === 'POST' && path === '/api/v1/rediscover') {
      await this.service.rediscoverCapabilities();
      return sendJson(res, 200, { ok: true, device: this.service.getDeviceSummary() });
    }

    return sendJson(res, 404, { error: `Endpoint not found: ${method} ${path}` });
  }
}
