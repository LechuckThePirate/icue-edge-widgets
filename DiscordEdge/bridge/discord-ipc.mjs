// Discord RPC client over the local IPC named pipe (\\?\pipe\discord-ipc-N).
import net from 'node:net';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

function pipePath(i) {
  return process.platform === 'win32'
    ? `\\\\?\\pipe\\discord-ipc-${i}`
    : `${process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || '/tmp'}/discord-ipc-${i}`;
}

function connectPipe(i) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(pipePath(i));
    const onError = (err) => { sock.destroy(); reject(err); };
    sock.once('connect', () => { sock.off('error', onError); resolve(sock); });
    sock.once('error', onError);
  });
}

export class DiscordIpc extends EventEmitter {
  constructor(clientId) {
    super();
    this.clientId = clientId;
    this.sock = null;
    this.buffer = Buffer.alloc(0);
    this.pending = new Map();
  }

  /** Tries pipes 0..9 and performs the handshake. Resolves on READY. */
  async connect() {
    let sock = null;
    for (let i = 0; i < 10 && !sock; i++) {
      try { sock = await connectPipe(i); } catch { /* try next */ }
    }
    if (!sock) throw new Error('DISCORD_NOT_RUNNING');
    this.sock = sock;
    sock.on('data', (chunk) => this._onData(chunk));
    sock.on('close', () => this._onClose('pipe closed'));
    sock.on('error', (err) => this._onClose(err.message));

    const ready = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Handshake timeout')), 10000);
      this.once('READY', (data) => { clearTimeout(t); resolve(data); });
      this.once('disconnected', (why) => { clearTimeout(t); reject(new Error(why)); });
    });
    this._write(OP_HANDSHAKE, { v: 1, client_id: this.clientId });
    return ready;
  }

  _write(op, obj) {
    const json = Buffer.from(JSON.stringify(obj), 'utf8');
    const header = Buffer.alloc(8);
    header.writeInt32LE(op, 0);
    header.writeInt32LE(json.length, 4);
    this.sock.write(Buffer.concat([header, json]));
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 8) {
      const op = this.buffer.readInt32LE(0);
      const len = this.buffer.readInt32LE(4);
      if (this.buffer.length < 8 + len) return;
      const body = this.buffer.subarray(8, 8 + len).toString('utf8');
      this.buffer = this.buffer.subarray(8 + len);
      let msg;
      try { msg = JSON.parse(body); } catch { continue; }

      if (op === OP_PING) { this._write(OP_PONG, msg); continue; }
      if (op === OP_CLOSE) { this._onClose(msg.message || 'closed by Discord'); return; }
      if (op !== OP_FRAME) continue;

      if (msg.nonce && this.pending.has(msg.nonce)) {
        const { resolve, reject } = this.pending.get(msg.nonce);
        this.pending.delete(msg.nonce);
        if (msg.evt === 'ERROR') {
          const err = new Error(msg.data?.message || 'RPC error');
          err.code = msg.data?.code;
          reject(err);
        } else {
          resolve(msg.data);
        }
      } else if (msg.cmd === 'DISPATCH' && msg.evt) {
        this.emit(msg.evt, msg.data);
        this.emit('dispatch', msg.evt, msg.data);
      }
    }
  }

  _onClose(why) {
    if (!this.sock) return;
    try { this.sock.destroy(); } catch { /* ignore */ }
    this.sock = null;
    for (const { reject } of this.pending.values()) reject(new Error('disconnected'));
    this.pending.clear();
    this.emit('disconnected', why);
  }

  request(cmd, args = {}, evt, timeoutMs = 15000) {
    if (!this.sock) return Promise.reject(new Error('not connected'));
    const nonce = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        if (this.pending.delete(nonce)) reject(new Error(`${cmd} timeout`));
      }, timeoutMs);
      this.pending.set(nonce, {
        resolve: (d) => { clearTimeout(t); resolve(d); },
        reject: (e) => { clearTimeout(t); reject(e); },
      });
      const frame = { cmd, args, nonce };
      if (evt) frame.evt = evt;
      this._write(OP_FRAME, frame);
    });
  }

  subscribe(evt, args = {}) {
    return this.request('SUBSCRIBE', args, evt);
  }

  unsubscribe(evt, args = {}) {
    return this.request('UNSUBSCRIBE', args, evt);
  }

  close() {
    if (!this.sock) return;
    try { this._write(OP_CLOSE, {}); } catch { /* ignore */ }
    this._onClose('closed');
  }
}
