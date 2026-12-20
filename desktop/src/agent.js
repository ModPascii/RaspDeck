// Keeps a WebSocket connection to the deck and executes PC actions it sends.
const { EventEmitter } = require('events');
const os = require('os');
const WebSocket = require('ws');

class Agent extends EventEmitter {
  constructor({ host, port, token, version, execute }) {
    super();
    Object.assign(this, { host, port, token, version, execute });
    this.status = 'offline';
    this.ws = null;
    this.timer = null;
    this.delay = 1000;
    this.failures = 0;
    this.stopped = false;
  }

  setStatus(s) {
    if (s !== this.status) {
      this.status = s;
      this.emit('status', s);
    }
  }

  start() {
    this.stopped = false;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.ws) {
      this.ws.removeAllListeners();
      try { this.ws.terminate(); } catch { /* ignore */ }
      this.ws = null;
    }
    this.setStatus('offline');
  }

  connect() {
    if (this.stopped) return;
    this.setStatus('connecting');
    const url = `ws://${this.host}:${this.port}/ws?role=agent&token=${encodeURIComponent(this.token)}`;
    const ws = new WebSocket(url, { handshakeTimeout: 6000 });
    this.ws = ws;
    ws.on('open', () => {
      this.delay = 1000;
      this.failures = 0;
      this.setStatus('connected');
      ws.send(JSON.stringify({ type: 'hello', name: os.hostname(), platform: process.platform, version: this.version }));
    });
    ws.on('message', (raw) => this.onMessage(raw));
    ws.on('unexpected-response', (_req, res) => {
      if (res.statusCode === 401) {
        this.stopped = true;
        this.setStatus('unpaired');
      }
    });
    ws.on('close', (code) => {
      this.ws = null;
      if (code === 4001) {
        this.stopped = true;
        this.setStatus('unpaired');
        return;
      }
      if (this.stopped) return;
      this.setStatus('offline');
      this.failures += 1;
      if (this.failures === 3) this.emit('lost');
      this.timer = setTimeout(() => this.connect(), this.delay);
      this.delay = Math.min(this.delay * 1.7, 30000);
    });
    ws.on('error', () => { /* close follows */ });
  }

  async onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type !== 'pc') return;
    let reply;
    try {
      const result = await this.execute(msg.action);
      reply = { type: 'result', id: msg.id, ok: true, result };
      this.emit('action', msg.action, null);
    } catch (err) {
      reply = { type: 'result', id: msg.id, ok: false, error: String(err && err.message ? err.message : err) };
      this.emit('action', msg.action, err);
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(reply));
  }

  retarget(host, port) {
    this.host = host;
    this.port = port;
    this.delay = 500;
    clearTimeout(this.timer);
    if (this.ws) this.ws.terminate();
    else this.connect();
  }
}

module.exports = { Agent };
