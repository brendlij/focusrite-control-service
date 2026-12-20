import dgram from 'node:dgram';
import { hostname, networkInterfaces } from 'node:os';

export const OCAWS_SERVICE_TYPE = '_ocaws._tcp.local';
const MDNS_ADDRESS = '224.0.0.251';
const MDNS_PORT = 5353;

export function encodeDnsName(name) {
  const labels = String(name).replace(/\.$/, '').split('.').filter(Boolean);
  const buffers = labels.map((label) => {
    const buf = Buffer.from(label, 'utf8');
    return Buffer.concat([Buffer.from([buf.length]), buf]);
  });
  return Buffer.concat([...buffers, Buffer.from([0])]);
}

export function buildPtrQuery(serviceType = OCAWS_SERVICE_TYPE) {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(0, 2);
  header.writeUInt16BE(1, 4); // QDCOUNT = 1
  const qname = encodeDnsName(serviceType);
  const trailer = Buffer.alloc(4);
  trailer.writeUInt16BE(12, 0); // QTYPE = PTR
  trailer.writeUInt16BE(1, 2);  // QCLASS = IN
  return Buffer.concat([header, qname, trailer]);
}

export function readDnsName(buffer, startOffset) {
  const labels = [];
  let offset = startOffset;
  let nextOffset = startOffset;
  let jumped = false;
  let guard = 0;

  while (offset < buffer.length && guard < 64) {
    guard += 1;
    const len = buffer[offset];
    if (len === 0) {
      if (!jumped) nextOffset = offset + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (offset + 1 >= buffer.length) break;
      const pointer = ((len & 0x3f) << 8) | buffer[offset + 1];
      if (!jumped) nextOffset = offset + 2;
      offset = pointer;
      jumped = true;
    } else {
      const end = offset + 1 + len;
      if (end > buffer.length) break;
      labels.push(buffer.toString('utf8', offset + 1, end));
      offset = end;
      if (!jumped) nextOffset = offset;
    }
  }

  return { name: labels.join('.'), nextOffset };
}

export function parseDnsPacket(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return [];
  const qdCount = buffer.readUInt16BE(4);
  const anCount = buffer.readUInt16BE(6);
  const nsCount = buffer.readUInt16BE(8);
  const arCount = buffer.readUInt16BE(10);

  let offset = 12;
  for (let i = 0; i < qdCount && offset < buffer.length; i += 1) {
    const q = readDnsName(buffer, offset);
    offset = q.nextOffset + 4;
  }

  const records = [];
  const total = anCount + nsCount + arCount;
  for (let i = 0; i < total && offset < buffer.length; i += 1) {
    const rr = readDnsName(buffer, offset);
    offset = rr.nextOffset;
    if (offset + 10 > buffer.length) break;

    const type = buffer.readUInt16BE(offset);
    const cls = buffer.readUInt16BE(offset + 2) & 0x7fff;
    const ttl = buffer.readUInt32BE(offset + 4);
    const rdLength = buffer.readUInt16BE(offset + 8);
    offset += 10;
    if (offset + rdLength > buffer.length) break;

    const rdataStart = offset;
    let data = null;

    if (type === 12) { // PTR
      data = readDnsName(buffer, rdataStart).name;
    } else if (type === 33 && rdLength >= 6) { // SRV
      data = {
        priority: buffer.readUInt16BE(rdataStart),
        weight: buffer.readUInt16BE(rdataStart + 2),
        port: buffer.readUInt16BE(rdataStart + 4),
        target: readDnsName(buffer, rdataStart + 6).name,
      };
    } else if (type === 16) { // TXT
      const txt = {};
      let pos = rdataStart;
      const end = rdataStart + rdLength;
      while (pos < end) {
        const len = buffer[pos++];
        if (pos + len > end) break;
        const entry = buffer.toString('utf8', pos, pos + len);
        pos += len;
        const eq = entry.indexOf('=');
        if (eq > 0) {
          txt[entry.slice(0, eq)] = entry.slice(eq + 1);
        } else if (entry) {
          txt[entry] = true;
        }
      }
      data = txt;
    } else if (type === 1 && rdLength === 4) { // A
      data = `${buffer[rdataStart]}.${buffer[rdataStart + 1]}.${buffer[rdataStart + 2]}.${buffer[rdataStart + 3]}`;
    }

    records.push({ name: rr.name, type, cls, ttl, data });
    offset += rdLength;
  }

  return records;
}

function getLocalAddresses() {
  const addresses = new Set(['127.0.0.1', '::1']);
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.address) addresses.add(entry.address);
    }
  }
  return addresses;
}

export function extractFc2Services(records, { localHostname = hostname(), localAddresses = getLocalAddresses() } = {}) {
  const services = new Map();
  const hostIps = new Map();

  for (const rec of records) {
    if (rec.type === 1 && rec.data) {
      const key = rec.name.toLowerCase();
      if (!hostIps.has(key)) hostIps.set(key, new Set());
      hostIps.get(key).add(rec.data);
    }
  }

  for (const rec of records) {
    const lowerName = rec.name.toLowerCase();
    if (!lowerName.endsWith(`.${OCAWS_SERVICE_TYPE}`)) continue;

    if (!services.has(rec.name)) {
      services.set(rec.name, {
        instanceName: rec.name,
        target: null,
        onboardingPort: null,
        securePort: null,
        serverPublicKey: null,
        version: null,
        addresses: [],
        isLocal: false,
        host: null,
        source: 'mdns',
      });
    }

    const svc = services.get(rec.name);
    if (rec.type === 33 && rec.data) {
      svc.target = rec.data.target;
      svc.onboardingPort = Number(rec.data.port);
    } else if (rec.type === 16 && rec.data) {
      if (rec.data.securePort) svc.securePort = Number(rec.data.securePort);
      if (rec.data.publicKey) svc.serverPublicKey = String(rec.data.publicKey).toLowerCase();
      if (rec.data.version) svc.version = String(rec.data.version);
    }
  }

  const normalizedLocalHost = `${String(localHostname).toLowerCase()}.local`;
  const result = [];
  for (const svc of services.values()) {
    if (svc.target) {
      const targetLower = svc.target.toLowerCase();
      const ips = [...(hostIps.get(targetLower) || [])];
      svc.addresses = ips;
      const matchesHost = targetLower === normalizedLocalHost || targetLower === String(localHostname).toLowerCase();
      const matchesIp = ips.some((ip) => localAddresses.has(ip));
      svc.isLocal = matchesHost || matchesIp;
      svc.host = svc.isLocal ? '127.0.0.1' : (ips[0] || svc.target);
    } else {
      svc.host = '127.0.0.1';
    }

    if (svc.securePort || svc.onboardingPort) {
      result.push(svc);
    }
  }

  return result;
}

export async function discoverFc2ViaMdns({ timeoutMs = 2500, serviceType = OCAWS_SERVICE_TYPE } = {}) {
  return new Promise((resolve) => {
    const collectedRecords = [];
    let settled = false;
    let socket;
    let resendTimer;
    let finishTimer;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(resendTimer);
      clearTimeout(finishTimer);
      try { socket?.close(); } catch {}
      resolve(extractFc2Services(collectedRecords));
    };

    try {
      socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      resolve([]);
      return;
    }

    socket.on('error', () => finish());
    socket.on('message', (msg) => {
      try {
        const parsed = parseDnsPacket(msg);
        if (parsed.length) {
          collectedRecords.push(...parsed);
          const found = extractFc2Services(collectedRecords);
          // Finish early once we have a complete local service with securePort + publicKey
          if (found.some((s) => s.isLocal && s.securePort && s.onboardingPort && s.serverPublicKey)) {
            setTimeout(finish, 120);
          }
        }
      } catch {
        // Ignore malformed packets
      }
    });

    socket.bind(MDNS_PORT, () => {
      try { socket.addMembership(MDNS_ADDRESS); } catch {}
      const query = buildPtrQuery(serviceType);
      try { socket.send(query, MDNS_PORT, MDNS_ADDRESS); } catch {}
      resendTimer = setTimeout(() => {
        try { socket.send(query, MDNS_PORT, MDNS_ADDRESS); } catch {}
      }, Math.min(500, Math.floor(timeoutMs / 3)));
      finishTimer = setTimeout(finish, timeoutMs);
    });
  });
}
