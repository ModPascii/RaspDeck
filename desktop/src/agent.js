// Keeps a WebSocket connection to the deck, executes PC actions it sends and reports the
// PC state (volume, now playing, load, foreground program) back to it.
const { EventEmitter } = require('events');
const os = require('os');
const WebSocket = require('ws');

class Agent extends EventEmitter {
  constructor({ host, port, token, version, execute, monitor, display, obs }) {
    super();
    Object.assign(this, { host, port, token, version, execute, monitor, display, obs });
    this.lastState = null;
    this.lastCover = undefined;
    this.cover = undefined;
    this.focus = null;
    if (monitor) {
      this.onState = (state, cover) => this.sendState(state, cover);
      this.onFocus = (focus) => {
        this.focus = focus;
        this.sendJson({ type: 'focus', ...focus });
      };
      monitor.on('state', this.onState);
      monitor.on('focus', this.onFocus);
    }
    if (display) {
      this.onSignal = (m) => this.sendJson({ type: 'display', op: 'signal', ...m });
      this.onEnded = (m) => this.sendJson({ type: 'display', op: 'ended', ...m });
      display.on('signal', this.onSignal);
      display.on('ended', this.onEnded);
    }
    if (obs) {
      this.onObs = (report) => this.sendJson({ type: 'obs', ...report });
      obs.on('report', this.onObs);
    }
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

  sendJson(msg) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  sendState(state, cover) {
    if (cover !== undefined) this.cover = cover;
    const json = JSON.stringify(state);
    const coverChanged = this.cover !== this.lastCover;
    if (json === this.lastState && !coverChanged) return;
    const msg = { type: 'pcstate', state };
    if (coverChanged) msg.cover = this.cover ?? null;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.send(JSON.stringify(msg));
    this.lastState = json;
    this.lastCover = this.cover;
  }

  resync() {
    this.lastState = null;
    this.lastCover = undefined;
    if (this.focus) this.sendJson({ type: 'focus', ...this.focus });
    if (this.monitor) this.monitor.pollSoon();
  }

  // Second screen: requests from the deck (start/stop), WebRTC signalling and touches.
  async onDisplay(msg) {
    const { display } = this;
    if (!display) return;
    if (msg.op === 'signal') {
      display.signal(msg.session, msg.data);
    } else if (msg.op === 'input') {
      display.input(msg.session, msg);
    } else if (msg.op === 'start') {
      let reply;
      try {
        reply = { ok: true, result: await display.start(msg) };
      } catch (err) {
        reply = { ok: false, error: String(err?.message || err) };
        this.reportDisplay();
      }
      this.sendJson({ type: 'result', id: msg.id, ...reply });
    } else if (msg.op === 'stop') {
      await display.stop();
    }
  }

  /** ready | missing (driver not installed) | unsupported */
  async reportDisplay() {
    if (this.display) this.sendJson({ type: 'display', op: 'status', status: await this.display.status() });
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    if (this.display) {
      this.display.stop();
      this.display.off('signal', this.onSignal);
      this.display.off('ended', this.onEnded);
    }
    if (this.monitor) {
      this.monitor.stop();
      this.monitor.off('state', this.onState);
      this.monitor.off('focus', this.onFocus);
    }
    if (this.obs) {
      this.obs.stop();
      this.obs.off('report', this.onObs);
    }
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
      ws.send(JSON.stringify({ type: 'hello', name: os.hostname(), platform: process.platform, version: this.version,
        features: ['pcstate', 'focus', 'mixer', ...(this.display ? ['display'] : []), ...(this.obs ? ['obs'] : [])] }));
      this.reportDisplay();
      this.lastState = null;
      this.lastCover = undefined;
      if (this.monitor) this.monitor.start();
      if (this.obs) {
        this.onObs(this.obs.report);
        this.obs.start();
      }
      if (this.focus) this.sendJson({ type: 'focus', ...this.focus });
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
      if (this.monitor) this.monitor.stop();
      if (this.obs) this.obs.stop();
      if (this.display) this.display.stop();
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

  /** app '__focus' = the program in the foreground, e.g. whatever game is running. */
  resolveApp(action) {
    if (action?.target !== 'app' || action.app !== '__focus') return action;
    return { ...action, app: this.focus?.exe, appName: this.focus?.desc || this.focus?.exe };
  }

  async onMessage(raw) {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'hello' || msg.type === 'config') {
      this.emit('language', msg.config?.deck?.language);
      return;
    }
    if (msg.type === 'resync') {
      this.resync();
      return;
    }
    if (msg.type === 'display') {
      this.onDisplay(msg);
      return;
    }
    if (msg.type !== 'pc' && msg.type !== 'obs') return;
    let reply;
    try {
      const result = msg.type === 'obs' ? await this.obs.execute(msg.action) : await this.execute(this.resolveApp(msg.action));
      reply = { type: 'result', id: msg.id, ok: true, result };
      this.emit('action', msg.action, null);
    } catch (err) {
      reply = { type: 'result', id: msg.id, ok: false, error: String(err && err.message ? err.message : err) };
      this.emit('action', msg.action, err);
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(reply));
    if (this.monitor && msg.type === 'pc' && ['volume', 'mute', 'media', 'output'].includes(msg.action?.op)) this.monitor.pollSoon();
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
