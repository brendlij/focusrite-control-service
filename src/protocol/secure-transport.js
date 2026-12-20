import sodium from 'libsodium-wrappers';
import WebSocket from 'ws';
import { readFile } from 'node:fs/promises';
import { RemoteDevice } from 'aes70';
import { WebSocketConnectionBase } from 'aes70/src/controller/websocket_connection_base.js';

const RECORD_PLAINTEXT_LIMIT = 1283;

export class TimeoutError extends Error {
  constructor(label, milliseconds) {
    super(`${label} timed out after ${milliseconds} ms.`);
    this.name = 'TimeoutError';
    this.code = 'ETIMEDOUT';
  }
}

export class PairingRequiredError extends Error {
  constructor(message = 'Focusrite Control 2 does not recognize this client identity. Re-pairing is required.') {
    super(message);
    this.name = 'PairingRequiredError';
    this.code = 'PAIRING_REQUIRED';
  }
}

export class InvalidCredentialsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InvalidCredentialsError';
    this.code = 'INVALID_CREDENTIALS';
  }
}

export class ServerIdentityChangedError extends Error {
  constructor(expectedKey, discoveredKey) {
    super('Focusrite Control 2 server public key changed unexpectedly. Explicit user authorization is required before connecting.');
    this.name = 'ServerIdentityChangedError';
    this.code = 'SERVER_IDENTITY_CHANGED';
    this.expectedKey = expectedKey;
    this.discoveredKey = discoveredKey;
  }
}

export function withTimeout(promise, milliseconds, label = 'Operation') {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(label, milliseconds)), milliseconds);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function loadClientIdentity(keyPath) {
  await sodium.ready;
  let raw;
  try {
    raw = await readFile(keyPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new PairingRequiredError(`Client identity file not found at ${keyPath}. Pair with Focusrite Control 2 first.`);
    }
    throw new InvalidCredentialsError(`Cannot read client identity at ${keyPath}: ${error.message}`);
  }

  let record;
  try {
    record = JSON.parse(raw);
  } catch {
    throw new InvalidCredentialsError(`Client identity at ${keyPath} is not valid JSON.`);
  }

  if (!/^[0-9a-f]{64}$/i.test(record.publicKeyHex ?? '')) {
    throw new InvalidCredentialsError(`Client public key at ${keyPath} is invalid.`);
  }
  if (typeof record.privateKeyDerBase64 !== 'string' || !record.privateKeyDerBase64.length) {
    throw new InvalidCredentialsError(`Client private key at ${keyPath} is missing.`);
  }

  const clientPublicKey = sodium.from_hex(record.publicKeyHex);
  const privateDer = Buffer.from(record.privateKeyDerBase64, 'base64');
  if (privateDer.length < 32) {
    throw new InvalidCredentialsError('Stored client private key DER buffer is truncated.');
  }
  const clientPrivateKey = new Uint8Array(privateDer.subarray(-32));
  if (!sodium.memcmp(sodium.crypto_scalarmult_base(clientPrivateKey), clientPublicKey)) {
    throw new InvalidCredentialsError('Stored client public and private keys do not match.');
  }

  return {
    publicKeyHex: record.publicKeyHex.toLowerCase(),
    clientPublicKey,
    clientPrivateKey,
    createdAt: record.createdAt ?? null,
  };
}

export class FocusriteSecureConnection extends WebSocketConnectionBase {
  constructor(webSocket, options, key) {
    super(webSocket, options);
    this.key = key;
    this.receiveBuffer = new Uint8Array(0);
    this.pullState = null;
    this.sentHeader = false;
    this.handshakeStage = 0;
    this.closed = false;
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });

    const push = sodium.crypto_secretstream_xchacha20poly1305_init_push(key);
    this.pushState = push.state;
    this.pushHeader = push.header;
    this.localNonce = sodium.randombytes_buf(32);
    this.write(this.localNonce);

    this.on('close', () => {
      this.closed = true;
      if (this.handshakeStage < 2) {
        this.rejectReady(new Error('The secure session closed during authentication.'));
      }
    });
  }

  read(data) {
    const incoming = new Uint8Array(data);
    const combined = new Uint8Array(this.receiveBuffer.length + incoming.length);
    combined.set(this.receiveBuffer);
    combined.set(incoming, this.receiveBuffer.length);
    this.receiveBuffer = combined;

    if (!this.pullState) {
      const headerLength = sodium.crypto_secretstream_xchacha20poly1305_HEADERBYTES;
      if (this.receiveBuffer.length < headerLength) return;
      this.pullState = sodium.crypto_secretstream_xchacha20poly1305_init_pull(
        this.receiveBuffer.slice(0, headerLength),
        this.key,
      );
      this.receiveBuffer = this.receiveBuffer.slice(headerLength);
    }

    while (this.receiveBuffer.length >= 2) {
      const recordLength = (this.receiveBuffer[0] << 8) | this.receiveBuffer[1];
      if (this.receiveBuffer.length < recordLength + 2) return;
      const encrypted = this.receiveBuffer.slice(2, recordLength + 2);
      this.receiveBuffer = this.receiveBuffer.slice(recordLength + 2);
      this.#readRecord(encrypted);
    }
  }

  #readRecord(encrypted) {
    const result = sodium.crypto_secretstream_xchacha20poly1305_pull(this.pullState, encrypted);
    if (!result) {
      const err = new InvalidCredentialsError('Focusrite Control 2 sent a record that failed authentication (mismatched server key or pairing).');
      if (this.handshakeStage < 2) this.rejectReady(err);
      throw err;
    }
    const message = result.message;

    if (this.handshakeStage === 0) {
      if (message.length !== 32 || sodium.memcmp(message, this.localNonce)) {
        const err = new Error('The server session nonce is invalid.');
        this.rejectReady(err);
        throw err;
      }
      this.serverNonce = message;
      this.handshakeStage = 1;
      this.write(message);
      return;
    }

    if (this.handshakeStage === 1) {
      if (message.length !== 32 || !sodium.memcmp(message, this.localNonce)) {
        const err = new Error('Focusrite Control 2 did not confirm the client nonce.');
        this.rejectReady(err);
        throw err;
      }
      this.handshakeStage = 2;
      this.resolveReady();
      return;
    }

    super.read(message.buffer.slice(message.byteOffset, message.byteOffset + message.byteLength));
  }

  write(data) {
    const bytes = new Uint8Array(data);
    const headerLength = this.sentHeader ? 0 : this.pushHeader.length;
    const records = [];
    let byteLength = headerLength;

    for (let offset = 0; offset < bytes.length; offset += RECORD_PLAINTEXT_LIMIT) {
      const chunk = bytes.subarray(offset, Math.min(offset + RECORD_PLAINTEXT_LIMIT, bytes.length));
      const encrypted = sodium.crypto_secretstream_xchacha20poly1305_push(
        this.pushState,
        chunk,
        null,
        sodium.crypto_secretstream_xchacha20poly1305_TAG_MESSAGE,
      );
      records.push(encrypted);
      byteLength += 2 + encrypted.length;
    }

    const framed = new Uint8Array(byteLength);
    if (!this.sentHeader) {
      framed.set(this.pushHeader);
      this.sentHeader = true;
    }
    let position = headerLength;
    for (const encrypted of records) {
      framed[position] = encrypted.length >>> 8;
      framed[position + 1] = encrypted.length & 0xff;
      framed.set(encrypted, position + 2);
      position += encrypted.length + 2;
    }
    this.ws.send(framed);
    this.last_tx_time = this._now();
    this.tx_bytes += bytes.byteLength;
  }

  _now() {
    return performance.now();
  }

  static connect(url, key, timeoutMs = 4000) {
    return withTimeout(new Promise((resolve, reject) => {
      const webSocket = new WebSocket(url, {
        origin: 'capacitor://localhost',
        perMessageDeflate: true,
        handshakeTimeout: timeoutMs,
      });
      const onError = (error) => reject(error);
      webSocket.once('error', onError);
      webSocket.once('unexpected-response', (_request, response) => {
        if (response.statusCode === 404 || response.statusCode === 401 || response.statusCode === 403) {
          reject(new PairingRequiredError(`Focusrite Control 2 rejected this client identity (HTTP ${response.statusCode}).`));
        } else {
          reject(new Error(`Secure WebSocket upgrade returned HTTP ${response.statusCode}.`));
        }
      });
      webSocket.once('open', () => {
        webSocket.off('error', onError);
        resolve(new this(webSocket, { url }, key));
      });
    }), timeoutMs, 'Secure WebSocket connect');
  }
}

export async function createSecureSession({ host, port, serverPublicKey, keyPath, timeoutMs = 5000 }) {
  if (!/^[0-9a-f]{64}$/i.test(serverPublicKey ?? '')) {
    throw new InvalidCredentialsError('A valid 64-hex Focusrite Control 2 server public key is required.');
  }

  const identity = await loadClientIdentity(keyPath);
  const keys = sodium.crypto_kx_client_session_keys(
    identity.clientPublicKey,
    identity.clientPrivateKey,
    sodium.from_hex(serverPublicKey),
  );

  // FC2 uses the client receive key (sharedRx) for both secretstream directions.
  const connection = await FocusriteSecureConnection.connect(
    `ws://${host}:${port}/${identity.publicKeyHex}`,
    keys.sharedRx,
    timeoutMs,
  );

  try {
    await withTimeout(connection.ready, timeoutMs, 'Secure session authentication');
  } catch (error) {
    try { connection.cleanup(); } catch {}
    throw error;
  }

  const device = new RemoteDevice(connection);
  device.set_keepalive_interval(1);
  connection.flush();

  return {
    connection,
    device,
    clientPublicKey: identity.publicKeyHex,
    serverPublicKey: serverPublicKey.toLowerCase(),
    host,
    port,
  };
}
