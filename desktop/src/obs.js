// Talks to OBS Studio on this PC (obs-websocket 5, built into OBS since version 28): reports
// scenes, recording and stream to the deck and runs the OBS actions it sends.
// Port and password come from OBS' own settings file, so there is nothing to type in. The
// password never leaves this PC.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const WebSocket = require('ws');
const { t } = require('./i18n');

const RETRY_MS = 4000;
const POLL_MS = 1000;       // only while recording or streaming (running time)
const REQUEST_MS = 6000;
// event groups: General | Config | Scenes | Outputs
const EVENTS = 1 | 2 | 4 | 64;
const REFRESH_ON = new Set(['CurrentProgramSceneChanged', 'SceneListChanged', 'SceneNameChanged', 'SceneCreated',
  'SceneRemoved', 'CurrentSceneCollectionChanged', 'RecordStateChanged', 'StreamStateChanged']);
const CODE_AUTH_FAILED = 4009;
const NOT_FOUND = 600;

const REASONS = {
  missing: 'OBS wurde auf diesem PC nicht gefunden',
  disabled: 'In OBS ist der WebSocket-Server ausgeschaltet (Werkzeuge → WebSocket-Servereinstellungen)',
  closed: 'OBS ist nicht geöffnet',
  auth: 'OBS lehnt das Passwort ab – bitte OBS neu starten',
};

function configDir() {
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'obs-studio');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'obs-studio');
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'obs-studio');
}

const readText = (file) => {
  try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch { return null; }
};

/** Section of an OBS .ini file as object. */
function iniSection(text, name) {
  const out = {};
  let inside = false;
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[(.+)\]\s*$/.exec(line);
    if (head) inside = head[1] === name;
    else if (inside) {
      const m = /^\s*([^=]+?)\s*=(.*)$/.exec(line);
      if (m) out[m[1]] = m[2].trim();
    }
  }
  return out;
}

/** {enabled, port, password} or null when OBS has never run here. */
function readObsConfig(dir = configDir()) {
  // OBS 30.2 and newer
  const json = readText(path.join(dir, 'plugin_config', 'obs-websocket', 'config.json'));
  if (json) {
    try {
      const c = JSON.parse(json);
      return { enabled: c.server_enabled === true, port: Number(c.server_port) || 4455,
        password: c.auth_required === false ? '' : String(c.server_password || '') };
    } catch { /* being written right now, or damaged */ }
  }
  // OBS 28 to 30.1
  const ini = readText(path.join(dir, 'global.ini'));
  if (ini === null) return json || fs.existsSync(dir) ? { enabled: false, port: 4455, password: '' } : null;
  const c = iniSection(ini, 'OBSWebSocket');
  return { enabled: c.ServerEnabled === 'true', port: Number(c.ServerPort) || 4455,
    password: c.AuthRequired === 'false' ? '' : c.ServerPassword || '' };
}

function authString(password, { salt, challenge }) {
  const sha = (s) => crypto.createHash('sha256').update(s).digest('base64');
  return sha(sha(password + salt) + challenge);
}

class ObsLink extends EventEmitter {
  constructor({ readConfig = readObsConfig, retryMs = RETRY_MS } = {}) {
    super();
    Object.assign(this, { readConfig, retryMs });
    this.running = false;
    this.ws = null;
    this.ready = false;
    this.timer = null;
    this.refreshTimer = null;
    this.seq = 0;
    this.pending = new Map();
    this.report = { status: 'closed' };
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.connect();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.drop();
    this.report = { status: 'closed' };
  }

  drop() {
    clearTimeout(this.refreshTimer);
    this.ready = false;
    if (this.ws) {
      this.ws.removeAllListeners();
      this.ws.on('error', () => {}); // terminating while connecting still reports one
      this.ws.terminate();
      this.ws = null;
    }
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error(t(REASONS.closed)));
    }
    this.pending.clear();
  }

  setReport(report) {
    if (JSON.stringify(report) === JSON.stringify(this.report)) return;
    this.report = report;
    this.emit('report', report);
  }

  // ---------------------------------------------------------- connection
  retry(status) {
    this.drop();
    this.setReport({ status });
    clearTimeout(this.timer);
    if (this.running) this.timer = setTimeout(() => this.connect(), this.retryMs);
  }

  connect() {
    if (!this.running) return;
    const conf = this.readConfig();
    if (!conf || !conf.enabled) {
      this.retry(conf ? 'disabled' : 'missing');
      return;
    }
    const ws = new WebSocket(`ws://127.0.0.1:${conf.port}`, { handshakeTimeout: 5000, perMessageDeflate: false });
    this.ws = ws;
    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      this.onMessage(msg, conf);
    });
    ws.on('close', (code) => this.retry(code === CODE_AUTH_FAILED ? 'auth' : 'closed'));
    ws.on('error', () => { /* close follows */ });
  }

  send(op, d) {
    this.ws.send(JSON.stringify({ op, d }));
  }

  onMessage({ op, d }, conf) {
    if (op === 0) { // Hello
      const identify = { rpcVersion: 1, eventSubscriptions: EVENTS };
      if (d.authentication) identify.authentication = authString(conf.password, d.authentication);
      this.send(1, identify);
    } else if (op === 2) { // Identified
      this.ready = true;
      this.refresh();
    } else if (op === 5) { // Event
      if (REFRESH_ON.has(d.eventType)) this.refreshSoon(20);
    } else if (op === 7) { // RequestResponse
      const p = this.pending.get(d.requestId);
      if (!p) return;
      this.pending.delete(d.requestId);
      clearTimeout(p.timer);
      if (d.requestStatus.result) p.resolve(d.responseData || {});
      else p.reject(Object.assign(new Error(d.requestStatus.comment || t('OBS-Fehler {code}', { code: d.requestStatus.code })), { code: d.requestStatus.code }));
    }
  }

  request(requestType, requestData) {
    if (!this.ready) return Promise.reject(new Error(t(REASONS[this.report.status] || REASONS.closed)));
    const requestId = String(++this.seq);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new Error(t('OBS antwortet nicht')));
      }, REQUEST_MS);
      this.pending.set(requestId, { resolve, reject, timer });
      this.send(6, { requestType, requestId, requestData });
    });
  }

  // --------------------------------------------------------------- state
  refreshSoon(ms) {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.refresh(), ms);
  }

  async refresh() {
    const { ws } = this;
    let active = false;
    try {
      const [list, rec, stream] = await Promise.all(
        [this.request('GetSceneList'), this.request('GetRecordStatus'), this.request('GetStreamStatus')]);
      if (ws !== this.ws) return;
      active = rec.outputActive || stream.outputActive;
      const seconds = (s) => Math.floor((s.outputDuration || 0) / 1000);
      this.setReport({
        status: 'connected',
        // OBS lists scenes from bottom to top
        scenes: list.scenes.map((s) => s.sceneName).reverse(),
        scene: list.currentProgramSceneName || '',
        record: { active: !!rec.outputActive, paused: !!rec.outputPaused, seconds: seconds(rec) },
        stream: { active: !!stream.outputActive, reconnecting: !!stream.outputReconnecting, seconds: seconds(stream) },
      });
    } catch {
      active = true; // e.g. while the scene collection changes: try again
    }
    if (ws === this.ws && this.ready && active) this.refreshSoon(POLL_MS);
  }

  // ------------------------------------------------------------- actions
  async execute(action) {
    switch (action.op) {
      case 'scene': return this.scene(action);
      case 'record': return this.output('Record', action.mode);
      case 'stream': return this.output('Stream', action.mode);
      case 'pause': {
        const { outputActive } = await this.request('GetRecordStatus');
        if (!outputActive) throw new Error(t('Es läuft gerade keine Aufnahme'));
        return this.request('ToggleRecordPause');
      }
      default: throw new Error(t('Unbekannte OBS-Aktion: {op}', { op: action.op }));
    }
  }

  async scene(action) {
    let name = action.scene;
    if (action.index) {
      const { scenes } = await this.request('GetSceneList');
      name = scenes[scenes.length - action.index]?.sceneName;
      if (!name) throw new Error(t('In OBS gibt es keine {n}. Szene', { n: action.index }));
    }
    if (!name) throw new Error(t('Keine Szene gewählt'));
    try {
      await this.request('SetCurrentProgramScene', { sceneName: name });
      this.refreshSoon(0); // the event only comes after the transition
      return undefined;
    } catch (err) {
      throw err.code === NOT_FOUND ? new Error(t('Die Szene „{name}“ gibt es in OBS nicht', { name })) : err;
    }
  }

  async output(kind, mode) {
    const { outputActive } = await this.request(`Get${kind}Status`);
    const on = mode === 'start' || mode === 'stop' ? mode === 'start' : !outputActive;
    if (on === outputActive) return undefined;
    return this.request(`${on ? 'Start' : 'Stop'}${kind}`);
  }
}

module.exports = { ObsLink, readObsConfig, authString };
