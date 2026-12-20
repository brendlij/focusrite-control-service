import { EventEmitter } from 'node:events';

export const CONNECTION_STATES = Object.freeze({
  DISCONNECTED: 'DISCONNECTED',
  WAITING_FOR_DEVICE: 'WAITING_FOR_DEVICE',
  WAITING_FOR_FC2: 'WAITING_FOR_FC2',
  DISCOVERING: 'DISCOVERING',
  PAIRING_REQUIRED: 'PAIRING_REQUIRED',
  CONNECTING: 'CONNECTING',
  READY: 'READY',
  RECONNECTING: 'RECONNECTING',
  ERROR: 'ERROR',
});

const ALL_STATES = new Set(Object.values(CONNECTION_STATES));

export function computeBackoffMs(attempt, {
  initialDelayMs = 1000,
  maxDelayMs = 30000,
  factor = 1.8,
  jitterRatio = 0.2,
  random = Math.random,
} = {}) {
  const exp = Math.min(maxDelayMs, initialDelayMs * Math.pow(factor, Math.max(0, attempt)));
  const jitterSpan = exp * jitterRatio;
  const jitter = (random() * 2 - 1) * jitterSpan;
  return Math.max(100, Math.min(maxDelayMs, Math.round(exp + jitter)));
}

export class ConnectionStateMachine extends EventEmitter {
  constructor({ reconnectConfig = {}, logger = null } = {}) {
    super();
    this.reconnectConfig = {
      initialDelayMs: 1000,
      maxDelayMs: 30000,
      factor: 1.8,
      jitterRatio: 0.2,
      ...reconnectConfig,
    };
    this.logger = logger;
    this.state = CONNECTION_STATES.DISCONNECTED;
    this.reason = 'Service starting';
    this.lastError = null;
    this.attempt = 0;
    this.nextRetryAt = null;
    this.lastTransitionAt = new Date().toISOString();
    this.history = [];
  }

  transition(nextState, { reason = '', error = null } = {}) {
    if (!ALL_STATES.has(nextState)) {
      throw new Error(`Invalid connection state: ${nextState}`);
    }
    const previousState = this.state;
    const now = new Date().toISOString();

    if (nextState === CONNECTION_STATES.READY) {
      this.attempt = 0;
      this.lastError = null;
      this.nextRetryAt = null;
    }

    this.state = nextState;
    this.reason = reason || nextState;
    this.lastTransitionAt = now;
    if (error) {
      this.lastError = typeof error === 'string' ? error : error.message;
    } else if (nextState === CONNECTION_STATES.READY || nextState === CONNECTION_STATES.DISCOVERING || nextState === CONNECTION_STATES.CONNECTING) {
      this.lastError = null;
    }

    const record = {
      at: now,
      from: previousState,
      to: nextState,
      reason: this.reason,
      ...(this.lastError ? { error: this.lastError } : {}),
    };
    this.history.push(record);
    if (this.history.length > 50) this.history.shift();

    if (previousState !== nextState) {
      this.logger?.info(`Connection state: ${previousState} -> ${nextState}`, {
        reason: this.reason,
        ...(this.lastError ? { error: this.lastError } : {}),
      });
    }

    this.emit('transition', record, this.snapshot());
    return record;
  }

  nextBackoffDelayMs(random = Math.random) {
    const delay = computeBackoffMs(this.attempt, { ...this.reconnectConfig, random });
    this.attempt += 1;
    this.nextRetryAt = new Date(Date.now() + delay).toISOString();
    return delay;
  }

  resetBackoff() {
    this.attempt = 0;
    this.nextRetryAt = null;
  }

  snapshot() {
    return {
      state: this.state,
      connected: this.state === CONNECTION_STATES.READY,
      reason: this.reason,
      lastError: this.lastError,
      attempt: this.attempt,
      nextRetryAt: this.nextRetryAt,
      lastTransitionAt: this.lastTransitionAt,
    };
  }
}
