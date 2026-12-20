import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import sodium from 'libsodium-wrappers';
import { WebSocketConnection, RemoteDevice, define_custom_class } from 'aes70';
import { OcaString } from 'aes70/src/OCP1/OcaString.js';
import { OcaUint16 } from 'aes70/src/OCP1/OcaUint16.js';
import { createType } from 'aes70/src/OCP1/createType.js';
import { ServerIdentityChangedError, loadClientIdentity } from './secure-transport.js';

const OcaBinaryString = createType({
  isConstantLength: false,
  canEncode: (value) => value instanceof Uint8Array,
  encodedLength: (value) => 2 + value.byteLength,
  encodeTo(dataView, position, value) {
    if (!(value instanceof Uint8Array) || value.byteLength > 0xffff) {
      throw new TypeError('Invalid binary OCA string.');
    }
    dataView.setUint16(position, value.byteLength, false);
    new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength).set(value, position + 2);
    return position + 2 + value.byteLength;
  },
});

const AuthenticationAgent = define_custom_class(
  'FocusriteAuthenticationAgent',
  3,
  '1.2.65535.0.4878.1',
  1,
  'OcaAgent',
  [
    ['RequestApproval', 3, 1, [OcaBinaryString, OcaBinaryString], [OcaString]],
    ['SendQRData', 3, 2, [OcaBinaryString], [OcaString]],
    ['GetOnboardingState', 3, 3, [], [OcaString]],
    ['GetApiVersion', 3, 4, [], [OcaUint16]],
  ],
  [],
  [],
);

export function verifyServerIdentity({ pinnedServerPublicKey, discoveredServerPublicKey }) {
  const pinned = String(pinnedServerPublicKey ?? '').trim().toLowerCase();
  const discovered = String(discoveredServerPublicKey ?? '').trim().toLowerCase();

  if (!discovered) {
    return { ok: Boolean(pinned), serverPublicKey: pinned || null, changed: false };
  }
  if (!pinned) {
    return { ok: true, serverPublicKey: discovered, changed: false, newlyPinned: true };
  }
  if (pinned !== discovered) {
    throw new ServerIdentityChangedError(pinned, discovered);
  }
  return { ok: true, serverPublicKey: pinned, changed: false };
}

export async function getIdentityStatus(keyPath) {
  if (!existsSync(keyPath)) {
    return { present: false, valid: false, publicKeyHex: null, keyPath };
  }
  try {
    const id = await loadClientIdentity(keyPath);
    return {
      present: true,
      valid: true,
      publicKeyHex: id.publicKeyHex,
      createdAt: id.createdAt,
      keyPath,
    };
  } catch (error) {
    return {
      present: true,
      valid: false,
      publicKeyHex: null,
      keyPath,
      error: error.message,
    };
  }
}

function rawKey(der) {
  return Buffer.from(der).subarray(-32);
}

export async function ensureClientIdentity(keyPath) {
  await mkdir(dirname(keyPath), { recursive: true });
  if (existsSync(keyPath)) {
    const record = JSON.parse(await readFile(keyPath, 'utf8'));
    const privateKey = createPrivateKey({
      key: Buffer.from(record.privateKeyDerBase64, 'base64'),
      type: 'pkcs8',
      format: 'der',
    });
    const derived = rawKey(createPublicKey(privateKey).export({ type: 'spki', format: 'der' })).toString('hex');
    if (derived.toLowerCase() !== String(record.publicKeyHex ?? '').toLowerCase()) {
      throw new Error(`Stored client identity at ${keyPath} is corrupt. Refusing to overwrite automatically.`);
    }
    return { record, created: false };
  }

  const pair = generateKeyPairSync('x25519');
  const publicDer = pair.publicKey.export({ type: 'spki', format: 'der' });
  const privateDer = pair.privateKey.export({ type: 'pkcs8', format: 'der' });
  const record = {
    algorithm: 'X25519',
    publicKeyHex: rawKey(publicDer).toString('hex'),
    publicKeyDerBase64: Buffer.from(publicDer).toString('base64'),
    privateKeyDerBase64: Buffer.from(privateDer).toString('base64'),
    createdAt: new Date().toISOString(),
  };
  await writeFile(keyPath, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  try { await chmod(keyPath, 0o600); } catch {}
  return { record, created: true };
}

async function decodeQrPng(filePath) {
  const [{ default: jsQR }, { default: pngjs }] = await Promise.all([
    import('jsqr'),
    import('pngjs'),
  ]);
  const png = pngjs.PNG.sync.read(readFileSync(filePath));
  const pixels = new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.byteLength);
  const result = jsQR(pixels, png.width, png.height, { inversionAttempts: 'attemptBoth' });
  if (!result?.data) throw new Error('No readable QR code found in the PNG file.');
  return result.data.trim();
}

export async function runInteractivePairing({ host, onboardingPort, serverPublicKey, clientName, keyPath, qrPayload }) {
  await sodium.ready;
  const { record } = await ensureClientIdentity(keyPath);
  const privateKey = new Uint8Array(rawKey(Buffer.from(record.privateKeyDerBase64, 'base64')));
  const publicKey = sodium.from_hex(record.publicKeyHex);
  const serverKey = sodium.from_hex(serverPublicKey);

  const nonce = sodium.randombytes_buf(sodium.crypto_box_NONCEBYTES);
  const encryptedName = sodium.crypto_box_easy(sodium.from_string(clientName), nonce, serverKey, privateKey);
  const approvalPayload = new Uint8Array(nonce.length + encryptedName.length);
  approvalPayload.set(nonce);
  approvalPayload.set(encryptedName, nonce.length);

  let connection;
  let device;
  try {
    connection = await WebSocketConnection.connect({ url: `ws://${host}:${onboardingPort}/` });
    device = new RemoteDevice(connection, [AuthenticationAgent]);
    device.set_keepalive_interval(1);
    const members = await device.Root.GetMembers();
    const ident = members.find((m) => Number(m.ONo ?? m.MemberObjectIdentification?.ONo) === 4096);
    if (!ident) throw new Error('Focusrite Control 2 did not expose its authentication agent.');
    const auth = device.resolve_object(ident);

    const apiVersion = await auth.GetApiVersion();
    const state = await auth.GetOnboardingState();
    if (state === 'ready') {
      console.log(`Authentication API v${apiVersion}. Please approve "${clientName}" in Focusrite Control 2...`);
      const decision = await auth.RequestApproval(publicKey, approvalPayload);
      if (decision !== 'approved') throw new Error(`Pairing approval was ${decision}.`);
    } else if (state !== 'scanning') {
      throw new Error(`Pairing cannot start while FC2 onboarding state is "${state}".`);
    }

    let qrHex = qrPayload;
    if (!qrHex) {
      const rl = createInterface({ input: stdin, output: stdout });
      try {
        const answer = (await rl.question('Enter path to QR PNG screenshot or hex QR payload: ')).trim().replace(/^["']|["']$/g, '');
        qrHex = existsSync(answer) ? await decodeQrPng(answer) : answer;
      } finally {
        rl.close();
      }
    }

    if (!/^[0-9a-f]+$/i.test(qrHex) || qrHex.length % 2 !== 0) {
      throw new Error('QR payload must be valid hexadecimal data.');
    }
    const verifyDecision = await auth.SendQRData(sodium.from_hex(qrHex));
    if (verifyDecision !== 'approved') throw new Error(`QR verification was ${verifyDecision}.`);

    return { paired: true, clientPublicKey: record.publicKeyHex };
  } finally {
    try { device?.close(); } catch {}
    try { connection?.close(); } catch {}
  }
}
