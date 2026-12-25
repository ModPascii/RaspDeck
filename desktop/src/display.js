// Second screen: switches the virtual Windows screen on, captures it in a hidden window and
// streams it to the deck with WebRTC (directly from PC to deck, signalling over the deck's
// WebSocket). Touches on the deck come back as mouse input.
const path = require('path');
const { EventEmitter } = require('events');
const { BrowserWindow, desktopCapturer, ipcMain, screen, session } = require('electron');
const { t } = require('./i18n');

const PAGE = path.join(__dirname, 'display', 'capture.html');

// Resolutions the driver offers (see driver/vdd_settings.xml): "normal" has the pixel size of
// the 7" display, "large" fits more on it but shows everything smaller.
const MODES = {
  normal: [[800, 480], [848, 480], [800, 600], [640, 640], [960, 480], [600, 800], [480, 800]],
  large: [[1280, 768], [1280, 720], [1024, 768], [960, 960], [1440, 720], [768, 1024], [768, 1280]],
};

/** All resolutions, best match for the shape of the picture on the deck first. */
function pickModes(aspect, space) {
  const target = Number(aspect) > 0 ? Number(aspect) : 5 / 3;
  const off = ([w, h]) => Math.abs(Math.log(w / h / target));
  const byShape = (list) => [...list].sort((a, b) => off(a) - off(b));
  const first = space === 'large' ? 'large' : 'normal';
  // other modes only matter if Windows or a driver installed elsewhere lacks the first choice
  return [byShape(MODES[first])[0], ...byShape([...MODES.large, ...MODES[first].slice(1), [1920, 1080]])];
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

class DisplayShare extends EventEmitter {
  /**
   * backend: info/attach/detach/pointer (pcactions.secondScreen)
   * memory: get()/set(bool) - remembers across a crash that the screen is still switched on
   */
  constructor(backend, memory) {
    super();
    this.backend = backend;
    this.memory = memory;
    this.current = null; // { session, win, displayId }
    this.queue = Promise.resolve();
    this.pointerBusy = false;
    this.pointerQueue = [];
    this.onRemoved = (_e, d) => {
      if (this.current && d.id === this.current.displayId) this.end(t('Der zweite Bildschirm wurde am PC getrennt'));
    };
    this.onIpc = (e, msg) => this.fromPage(e, msg);
    ipcMain.on('display:page', this.onIpc);
  }

  async status() {
    try {
      const i = await this.backend.info();
      if (!i) return 'unsupported';
      return i.installed ? 'ready' : 'missing';
    } catch {
      return 'missing';
    }
  }

  // start/stop never overlap: a new start waits until the previous screen is gone
  exclusive(fn) {
    const p = this.queue.then(fn, fn);
    this.queue = p.catch(() => {});
    return p;
  }

  start(opts) {
    return this.exclusive(() => this.doStart(opts));
  }

  async doStart({ session: id, aspect, space }) {
    this.closeCapture();
    const info = await this.backend.info();
    if (!info) throw new Error(t('Der zweite Bildschirm wird auf diesem System nicht unterstützt'));
    if (!info.installed) throw new Error(t('Der Bildschirm-Treiber fehlt noch. Du installierst ihn am PC in der RaspDeck-App unter Gerät'));
    // A screen that was on before (driver also used by another program) stays on afterwards.
    if (!info.active) this.memory.set(true);
    try {
      const rect = await this.backend.attach(pickModes(aspect, space));
      const display = await this.findDisplay(rect);
      const win = await this.openCapture(display);
      this.current = { session: id, win, displayId: display.id };
      screen.on('display-removed', this.onRemoved);
      return { width: rect.width, height: rect.height };
    } catch (err) {
      await this.detach();
      throw err;
    }
  }

  // Electron notices a new screen a moment later than Windows switches it on.
  async findDisplay(rect) {
    for (let i = 0; i < 40; i++) {
      const hit = screen.getAllDisplays().find((d) => {
        const b = process.platform === 'win32' ? screen.dipToScreenRect(null, d.bounds) : d.bounds;
        return Math.abs(b.x - rect.x) < 3 && Math.abs(b.y - rect.y) < 3
          && Math.abs(b.width - rect.width) < 3 && Math.abs(b.height - rect.height) < 3;
      });
      if (hit) return hit;
      await sleep(150);
    }
    throw new Error(t('Windows meldet den zweiten Bildschirm nicht'));
  }

  async findSource(display) {
    for (let i = 0; i < 20; i++) {
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const hit = sources.find((s) => s.display_id === String(display.id))
        || (process.platform !== 'win32' && sources.length === 1 ? sources[0] : null);
      if (hit) return hit;
      await sleep(200);
    }
    throw new Error(t('Der zweite Bildschirm lässt sich nicht aufnehmen'));
  }

  async openCapture(display) {
    const source = await this.findSource(display);
    const ses = session.fromPartition('raspdeck-display'); // in memory, only for this window
    ses.setPermissionRequestHandler((_wc, permission, cb) => cb(['media', 'display-capture'].includes(permission)));
    ses.setDisplayMediaRequestHandler((_req, cb) => cb({ video: source }));
    const win = new BrowserWindow({
      show: false,
      width: 320,
      height: 200,
      skipTaskbar: true,
      webPreferences: {
        session: ses,
        preload: path.join(__dirname, 'display', 'preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    try {
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (e) => e.preventDefault());
      win.webContents.on('render-process-gone', () => {
        if (this.current?.win === win) this.end(t('Die Übertragung wurde unerwartet beendet'));
      });
      await win.loadFile(PAGE);
      const res = await win.webContents.executeJavaScript('startCapture()', true); // true = counts as a user gesture
      if (!res?.ok) throw new Error(`Aufnahme fehlgeschlagen: ${res?.error || 'unbekannter Fehler'}`);
      return win;
    } catch (err) {
      if (!win.isDestroyed()) win.destroy();
      throw err;
    }
  }

  fromPage(e, msg) {
    const c = this.current;
    if (!c || c.win.isDestroyed() || e.sender !== c.win.webContents || !msg) return;
    if (msg.type === 'signal') this.emit('signal', { session: c.session, data: msg.data });
    else if (msg.type === 'ended') this.end('Die Aufnahme des zweiten Bildschirms wurde beendet');
  }

  /** The deck is ready for a (new) connection or answers one. */
  signal(id, data) {
    const c = this.current;
    if (c && c.session === id && !c.win.isDestroyed()) c.win.webContents.send('display:signal', data);
  }

  /** Touch events in order; moves are merged while an earlier event is still being handled. */
  input(id, ev) {
    if (!this.current || this.current.session !== id) return;
    const kind = ['down', 'move', 'up', 'wheel'].includes(ev?.kind) ? ev.kind : null;
    const x = Number(ev?.x);
    const y = Number(ev?.y);
    if (!kind || !Number.isFinite(x) || !Number.isFinite(y)) return;
    const dy = Math.max(-1200, Math.min(1200, Math.round(Number(ev.dy) || 0)));
    const last = this.pointerQueue[this.pointerQueue.length - 1];
    if (last && last.kind === kind && kind === 'move') Object.assign(last, { x, y });
    else if (last && last.kind === kind && kind === 'wheel') Object.assign(last, { x, y, dy: last.dy + dy });
    else this.pointerQueue.push({ kind, x, y, dy });
    this.pump();
  }

  async pump() {
    if (this.pointerBusy) return;
    this.pointerBusy = true;
    while (this.pointerQueue.length) {
      const p = this.pointerQueue.shift();
      try {
        await this.backend.pointer(p.kind, p.x, p.y, p.dy);
      } catch (err) {
        console.warn(`[display] ${err.message}`);
      }
    }
    this.pointerBusy = false;
  }

  closeCapture() {
    const c = this.current;
    this.current = null;
    this.pointerQueue = [];
    screen.off('display-removed', this.onRemoved);
    if (c && !c.win.isDestroyed()) c.win.destroy();
  }

  async detach(force = false) {
    if (!force && !this.memory.get()) return;
    try {
      await this.backend.detach();
      this.memory.set(false);
    } catch (err) {
      console.warn(`[display] ${err.message}`);
    }
  }

  /** Stop on request. Windows moves open windows back to the main screen. */
  stop(force = false) {
    return this.exclusive(async () => {
      this.closeCapture();
      await this.detach(force);
    });
  }

  get active() {
    return !!this.current || this.memory.get();
  }

  // stopped on the PC side: tell the deck why
  end(reason) {
    const id = this.current?.session;
    if (!id) return;
    this.closeCapture();
    this.emit('ended', { session: id, error: reason });
    this.stop();
  }
}

module.exports = { DisplayShare, pickModes, MODES };
