import test from 'node:test';
import assert from 'node:assert/strict';
import { mapAltState } from '../src/state/device-state.js';

test('maps position 0 to MAIN profile and alt=false', () => {
  const profiles = {
    main: { position: 0, name: 'Desktop 2.1' },
    alt: { position: 1, name: 'Desktop 2.0' },
  };
  const result = mapAltState(0, profiles);
  assert.deepEqual(result, {
    alt: false,
    position: 0,
    profileKey: 'main',
    profile: 'Desktop 2.1',
  });
});

test('maps position 1 to ALT profile and alt=true', () => {
  const profiles = {
    main: { position: 0, name: 'Nearfields' },
    alt: { position: 1, name: 'Cube Reference' },
  };
  const result = mapAltState(1, profiles);
  assert.deepEqual(result, {
    alt: true,
    position: 1,
    profileKey: 'alt',
    profile: 'Cube Reference',
  });
});

test('falls back to generic Main/ALT names when custom profiles are absent', () => {
  assert.equal(mapAltState(0, null).profile, 'Main');
  assert.equal(mapAltState(1, null).profile, 'ALT');
});

test('rejects invalid monitor group positions', () => {
  assert.throws(() => mapAltState(2, {}), RangeError);
  assert.throws(() => mapAltState(-1, {}), RangeError);
  assert.throws(() => mapAltState('invalid', {}), RangeError);
});
