import { EventEmitter } from 'node:events';
import { createSecureSession, withTimeout } from './secure-transport.js';

export class Aes70Session extends EventEmitter {
  constructor({ commandTimeoutMs = 5000, logger = null } = {}) {
    super();
    this.commandTimeoutMs = commandTimeoutMs;
    this.logger = logger;
    this.session = null;
    this.queue = Promise.resolve();
    this.subscriptions = [];
  }

  get connected() {
    return Boolean(this.session && !this.session.connection.closed);
  }

  get device() {
    return this.session?.device ?? null;
  }

  get connection() {
    return this.session?.connection ?? null;
  }

  async connect({ host, port, serverPublicKey, keyPath, timeoutMs = this.commandTimeoutMs }) {
    this.close();
    const session = await createSecureSession({ host, port, serverPublicKey, keyPath, timeoutMs });
    this.session = session;

    session.connection.on('close', () => {
      if (this.session === session) {
        this.session = null;
        this.subscriptions = [];
        this.emit('close');
      }
    });

    session.connection.on('error', (error) => {
      this.logger?.warn('AES70 connection error', { error: error.message });
      this.emit('error', error);
    });

    return session;
  }

  enqueue(operation) {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => {});
    return next;
  }

  async call(promiseFactory, label = 'AES70 command', timeoutMs = this.commandTimeoutMs) {
    return this.enqueue(async () => {
      if (!this.connected) throw new Error('AES70 session is not connected.');
      const pending = promiseFactory(this.session.device);
      this.session.connection.sendCommands();
      this.session.connection.flush();
      return withTimeout(pending, timeoutMs, label);
    });
  }

  async callBatch(promiseFactories, label = 'AES70 batch', timeoutMs = this.commandTimeoutMs) {
    return this.enqueue(async () => {
      if (!this.connected) throw new Error('AES70 session is not connected.');
      const pending = promiseFactories.map((fn) => fn(this.session.device));
      this.session.connection.sendCommands();
      this.session.connection.flush();
      return withTimeout(Promise.all(pending), timeoutMs, label);
    });
  }

  async subscribe(eventObject, handler, label = 'AES70 subscribe') {
    return this.enqueue(async () => {
      if (!this.connected) throw new Error('AES70 session is not connected.');
      const pending = eventObject.subscribe(handler);
      this.session.connection.sendCommands();
      this.session.connection.flush();
      const handle = await withTimeout(pending, this.commandTimeoutMs, label);
      this.subscriptions.push({ eventObject, handler, handle });
      return handle;
    });
  }

  close() {
    const session = this.session;
    this.session = null;
    this.subscriptions = [];
    if (!session) return;
    try { session.device?.close(); } catch {}
    try { session.connection?.cleanup(); } catch {}
  }
}
