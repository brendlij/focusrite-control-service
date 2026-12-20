import { timingSafeEqual } from 'node:crypto';
import { isLoopbackHost } from '../config/config-store.js';

export function isLoopbackRemoteAddress(remoteAddress = '') {
  const addr = String(remoteAddress).trim().toLowerCase();
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

export function verifyBearerToken(expectedToken, authHeader) {
  if (!expectedToken) return false;
  const header = String(authHeader ?? '').trim();
  if (!header.toLowerCase().startsWith('bearer ')) return false;
  const supplied = header.slice(7).trim();
  const a = Buffer.from(expectedToken, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

export function authorizeApiRequest(req, apiConfig) {
  const hostIsLoopback = isLoopbackHost(apiConfig.host);
  const remoteIsLoopback = isLoopbackRemoteAddress(req.socket?.remoteAddress);
  const hasToken = Boolean(apiConfig.accessToken);

  // If exposed beyond localhost, ALWAYS require a valid Bearer token
  if (!hostIsLoopback || !remoteIsLoopback) {
    if (!hasToken) {
      return { ok: false, statusCode: 403, error: 'Network API access is disabled without an accessToken.' };
    }
    if (!verifyBearerToken(apiConfig.accessToken, req.headers.authorization)) {
      return { ok: false, statusCode: 401, error: 'Valid Bearer authentication token is required.' };
    }
    return { ok: true };
  }

  // On localhost: if an accessToken is explicitly configured, require it as well
  if (hasToken && !verifyBearerToken(apiConfig.accessToken, req.headers.authorization)) {
    return { ok: false, statusCode: 401, error: 'Valid Bearer authentication token is required.' };
  }

  return { ok: true };
}
