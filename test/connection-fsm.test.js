import test from 'node:test';
import assert from 'node:assert/strict';
import { CONNECTION_STATES, ConnectionStateMachine, computeBackoffMs } from '../src/state/connection-fsm.js';

test('supports all 9 explicit connection states', () => {
  const expected = [
    'DISCONNECTED',
    'WAITING_FOR_DEVICE',
    'WAITING_FOR_FC2',
    'DISCOVERING',
    'PAIRING_REQUIRED',
    'CONNECTING',
    'READY',
    'RECONNECTING',
    'ERROR',
  ];
  assert.deepEqual(Object.values(CONNECTION_STATES), expected);
});

test('bounded exponential backoff grows and never exceeds maxDelayMs', () => {
  const delays = [];
  for (let i = 0; i < 12; i += 1) {
    delays.push(computeBackoffMs(i, { initialDelayMs: 1000, maxDelayMs: 10000, factor: 2, jitterRatio: 0, random: () => 0.5 }));
  }
  assert.equal(delays[0], 1000);
  assert.equal(delays[1], 2000);
  assert.equal(delays[2], 4000);
  assert.equal(delays[3], 8000);
  assert.equal(delays[4], 10000);
  assert.equal(delays[11], 10000);
});

test('FSM resets attempt counter and clears errors upon reaching READY', () => {
  const fsm = new ConnectionStateMachine({ reconnectConfig: { initialDelayMs: 500, maxDelayMs: 5000, factor: 2, jitterRatio: 0 } });
  const events = [];
  fsm.on('transition', (rec) => events.push(rec));

  fsm.transition(CONNECTION_STATES.WAITING_FOR_FC2, { reason: 'FC2 absent' });
  fsm.nextBackoffDelayMs(() => 0.5);
  fsm.transition(CONNECTION_STATES.ERROR, { reason: 'Connection refused', error: new Error('ECONNREFUSED') });
  assert.equal(fsm.attempt, 1);
  assert.equal(fsm.lastError, 'ECONNREFUSED');

  fsm.transition(CONNECTION_STATES.READY, { reason: 'Connected' });
  assert.equal(fsm.attempt, 0);
  assert.equal(fsm.lastError, null);
  assert.equal(fsm.snapshot().connected, true);
  assert.equal(events.length, 3);
});
