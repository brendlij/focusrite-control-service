/**
 * Safe Live Hardware Verification for Focusrite Scarlett 18i20 4th Gen.
 *
 * SAFETY GUARANTEES:
 * - Never changes 48V phantom power, input gain, or unrelated routing.
 * - Starts with strictly read-only operations.
 * - Explicitly tests MAIN/ALT switching only after verifying safe state,
 *   and restores the exact original monitor group position afterward.
 */
import assert from 'node:assert/strict';
import { ConfigStore } from '../src/config/config-store.js';
import { discoverFc2ViaMdns } from '../src/protocol/mdns-discovery.js';
import { probeWindowsHardwareAndFc2 } from '../src/protocol/fc2-process.js';
import { Aes70Session } from '../src/protocol/aes70-session.js';
import { createAes70Reader, discoverDeviceObjects } from '../src/discovery/object-discovery.js';
import { DeviceStateManager, createAes70Driver } from '../src/state/device-state.js';

const allowAltSwitch = process.argv.includes('--test-alt-switch');

const store = new ConfigStore();
const cfg = await store.load();

console.log('1. Probing Windows PnP USB & Focusrite Control 2 process...');
const probe = await probeWindowsHardwareAndFc2();
console.log('   Scarlett connected:', probe.scarlettConnected, '| FC2 running:', probe.fc2Running, '| Ports:', probe.listeningPorts);
assert.equal(probe.scarlettConnected, true, 'Scarlett 18i20 must be connected');
assert.equal(probe.fc2Running, true, 'Focusrite Control 2 must be running');

console.log('2. Discovering FC2 via mDNS (_ocaws._tcp.local.)...');
const mdns = await discoverFc2ViaMdns({ timeoutMs: 2500 });
const svc = mdns.find((s) => s.isLocal) || mdns[0];
assert.ok(svc?.securePort && svc?.serverPublicKey, 'mDNS must discover FC2 securePort and serverPublicKey');
console.log('   mDNS discovered:', { host: svc.host, securePort: svc.securePort, onboardingPort: svc.onboardingPort, version: svc.version });

console.log('3. Connecting authenticated AES70 session (preserving existing client key)...');
const session = new Aes70Session({ commandTimeoutMs: 5000 });
try {
  await session.connect({
    host: svc.host,
    port: svc.securePort,
    serverPublicKey: svc.serverPublicKey,
    keyPath: store.paths.keyPath,
  });

  console.log('4. Running dynamic AES70 GetMembers() discovery...');
  const caps = await discoverDeviceObjects(createAes70Reader(session));
  console.log('   Device:', caps.deviceInfo);
  console.log('   Supported:', caps.supported);
  assert.equal(caps.supported.monitorAlt, true);
  assert.equal(caps.supported.preamps, 8, 'Expected 8 analogue preamps on Scarlett 18i20 4th Gen');
  assert.equal(caps.supported.headphones, 2, 'Expected 2 headphone outputs');
  assert.equal(caps.supported.mixes, 6, 'Expected 6 internal mixes (Mix A-F)');

  console.log('5. Reading full read-only hardware snapshot...');
  const mgr = new DeviceStateManager({ monitorProfiles: cfg.monitorProfiles });
  mgr.attach({ driver: createAes70Driver(session), capabilities: caps });
  const snap = await mgr.refreshFull();
  console.log('   Monitor:', snap.monitor);
  console.log('   Headphones:', snap.headphones);
  console.log('   Preamps read:', snap.inputs.length, '| Outputs read:', snap.outputs.length, '| Mixes read:', snap.mixes.length);

  console.log('6. Enabling real-time AES70 event subscriptions...');
  const subCount = await mgr.enableSubscriptions();
  console.log('   Active subscriptions:', subCount);
  assert.ok(subCount >= 1, 'Expected at least 1 active AES70 subscription');

  if (allowAltSwitch) {
    const initialAlt = snap.monitor.alt;
    const gain = snap.monitor.gain;
    console.log(`7. Testing safe MAIN/ALT round-trip switch (current monitor gain: ${gain} dB, initial ALT=${initialAlt})...`);
    assert.ok(gain !== null && gain <= -10, `Refusing ALT switch test because monitor gain (${gain} dB) is above -10 dB safety threshold`);

    const switched = await mgr.setMonitorAlt(!initialAlt);
    assert.equal(switched.alt, !initialAlt);
    console.log('   Switched & verified:', switched);

    const restored = await mgr.setMonitorAlt(initialAlt);
    assert.equal(restored.alt, initialAlt);
    console.log('   Restored & verified:', restored);
  } else {
    console.log('7. Skipping MAIN/ALT write test (pass --test-alt-switch to execute safe round-trip switch).');
  }

  console.log('\nALL LIVE HARDWARE CHECKS PASSED!');
} finally {
  session.close();
}
