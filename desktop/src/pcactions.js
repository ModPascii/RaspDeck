// Executes PC actions sent by the deck: hotkeys, text, media keys, programs, URLs, commands.
const { shell, app } = require('electron');
const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const readline = require('readline');
const { t, tError } = require('./i18n');

const VK = {
  ctrl: 0x11, shift: 0x10, alt: 0x12, win: 0x5b,
  enter: 0x0d, esc: 0x1b, tab: 0x09, space: 0x20, backspace: 0x08, delete: 0x2e, insert: 0x2d,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  printscreen: 0x2c, pause: 0x13, capslock: 0x14, scrolllock: 0x91, menu: 0x5d,
  nummul: 0x6a, numadd: 0x6b, numsub: 0x6d, numdec: 0x6e, numdiv: 0x6f,
  minus: 0xbd, plus: 0xbb, comma: 0xbc, period: 0xbe, slash: 0xbf, backquote: 0xc0, bracketleft: 0xdb,
  backslash: 0xdc, bracketright: 0xdd, quote: 0xde, semicolon: 0xba, intlbackslash: 0xe2,
};
for (let i = 0; i < 26; i++) VK[String.fromCharCode(97 + i)] = 0x41 + i;
for (let i = 0; i < 10; i++) {
  VK[String(i)] = 0x30 + i;
  VK[`num${i}`] = 0x60 + i;
}
for (let i = 1; i <= 24; i++) VK[`f${i}`] = 0x6f + i;

const MEDIA = { playpause: 0xb3, next: 0xb0, prev: 0xb1, stop: 0xb2, volup: 0xaf, voldown: 0xae, mute: 0xad };
const XDO_MEDIA = {
  playpause: 'XF86AudioPlay', next: 'XF86AudioNext', prev: 'XF86AudioPrev', stop: 'XF86AudioStop',
  volup: 'XF86AudioRaiseVolume', voldown: 'XF86AudioLowerVolume', mute: 'XF86AudioMute',
};
const XDO_KEYS = { ctrl: 'ctrl', shift: 'shift', alt: 'alt', win: 'super', esc: 'Escape', enter: 'Return',
  backspace: 'BackSpace', delete: 'Delete', pageup: 'Prior', pagedown: 'Next', printscreen: 'Print' };

// ------------------------------------------------------ Windows helper
// Long-running PowerShell process (see winhelper.ps1). Two instances: one injects input,
// the other reads the PC state, so a slow state poll never delays a key press.
class WinHelper {
  constructor(name) {
    this.name = name;
    this.proc = null;
    this.pending = new Map();
    this.seq = 0;
    this.ready = null;
  }

  scriptPath() {
    // Inside the packaged app, src/ lives in app.asar – PowerShell cannot read from there.
    const inAsar = path.join(__dirname, 'winhelper.ps1');
    const target = path.join(app.getPath('userData'), 'winhelper.ps1');
    const src = fs.readFileSync(inAsar, 'utf8');
    if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== src) fs.writeFileSync(target, src, 'utf8');
    return target;
  }

  start() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', this.scriptPath()], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      this.proc = proc;
      const rl = readline.createInterface({ input: proc.stdout });
      const timeout = setTimeout(() => reject(new Error(t('PowerShell-Helfer startet nicht'))), 20000);
      rl.on('line', (line) => {
        let msg;
        try { msg = JSON.parse(line.trim()); } catch { return; }
        if (msg.ready) {
          clearTimeout(timeout);
          resolve();
          return;
        }
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.result ?? undefined);
        else p.reject(new Error(tError(msg.error || 'Befehl fehlgeschlagen')));
      });
      let stderr = '';
      proc.stderr.on('data', (d) => { stderr = (stderr + d.toString()).slice(-2000); });
      proc.on('error', (e) => reject(e));
      proc.on('exit', () => {
        clearTimeout(timeout);
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new Error(t('Helfer beendet {error}', { error: stderr.slice(-200) })));
        }
        this.pending.clear();
        this.proc = null;
        this.ready = null;
        reject(new Error(t('PowerShell-Helfer beendet {error}', { error: stderr.slice(-300) })));
      });
    });
    return this.ready;
  }

  async send(cmd, timeoutMs = 10000) {
    await this.start();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(t('Zeitüberschreitung beim Windows-Helfer')));
        }
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.proc.stdin.write(`${JSON.stringify({ ...cmd, id })}\n`);
    });
  }

  stop() {
    if (this.proc) this.proc.kill();
  }
}

const isWin = process.platform === 'win32';
const win = isWin ? new WinHelper('input') : null;
const winState = isWin ? new WinHelper('state') : null;

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? t('{cmd} ist nicht installiert', { cmd }) : e.message)));
    p.on('exit', (code) => (code === 0 ? resolve(out) : reject(new Error(t('{cmd} beendet mit {code}', { cmd, code })))));
  });
}

function parseArgs(str) {
  const out = [];
  const re = /"([^"]*)"|(\S+)/g;
  let m;
  while ((m = re.exec(str || ''))) out.push(m[1] !== undefined ? m[1] : m[2]);
  return out;
}

// -------------------------------------------------------------- actions
async function hotkey(keys) {
  if (!keys || !keys.length) throw new Error(t('Keine Tastenkombination festgelegt'));
  if (win) {
    const vks = keys.map((k) => {
      const vk = VK[k];
      if (!vk) throw new Error(t('Unbekannte Taste: {key}', { key: k }));
      return vk;
    });
    return win.send({ cmd: 'combo', vks });
  }
  if (process.platform === 'linux') return run('xdotool', ['key', keys.map((k) => XDO_KEYS[k] || k).join('+')]);
  throw new Error(t('Tastenkürzel werden auf diesem System nicht unterstützt'));
}

async function typeText(text, enter) {
  const typed = `${text || ''}${enter ? '\n' : ''}`;
  if (!typed) return undefined;
  if (win) return win.send({ cmd: 'text', text: typed });
  if (process.platform === 'linux') return run('xdotool', ['type', '--delay', '5', typed]);
  throw new Error(t('Texteingabe wird auf diesem System nicht unterstützt'));
}

async function media(what, steps) {
  const n = what === 'volup' || what === 'voldown' ? Math.max(1, Math.min(10, steps || 2)) : 1;
  if (win) {
    const vk = MEDIA[what];
    if (!vk) throw new Error(t('Unbekannte Medienfunktion: {what}', { what }));
    return win.send({ cmd: 'tap', vk, n });
  }
  if (process.platform === 'linux') {
    for (let i = 0; i < n; i++) await run('xdotool', ['key', XDO_MEDIA[what]]);
    return undefined;
  }
  throw new Error(t('Mediensteuerung wird auf diesem System nicht unterstützt'));
}

async function launch(target, args) {
  const p = (target || '').trim().replace(/^"(.*)"$/, '$1');
  if (!p) throw new Error(t('Kein Programm angegeben'));
  if (!args || !args.trim()) {
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
    return undefined;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(p, parseArgs(args), { detached: true, stdio: 'ignore', cwd: path.isAbsolute(p) ? path.dirname(p) : undefined });
    child.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? t('Nicht gefunden: {path}', { path: p }) : e.message)));
    child.on('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function openUrl(url) {
  const u = (url || '').trim();
  if (!u) throw new Error(t('Keine Adresse angegeben'));
  if (/^(javascript|file|data):/i.test(u)) throw new Error(t('Diese Adresse wird aus Sicherheitsgründen nicht geöffnet'));
  await shell.openExternal(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
}

function command(cmd, showWindow) {
  const c = (cmd || '').trim();
  if (!c) throw new Error(t('Kein Befehl angegeben'));
  return new Promise((resolve, reject) => {
    if (process.platform === 'win32' && showWindow) {
      const child = spawn('cmd.exe', ['/c', 'start', '"RaspDeck"', 'cmd.exe', '/k', c], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
      child.on('error', reject);
      child.on('spawn', () => { child.unref(); resolve(); });
      return;
    }
    const child = exec(c, { windowsHide: true, timeout: 120000 }, () => {});
    child.on('error', reject);
    child.on('spawn', () => resolve());
  });
}

// ------------------------------------------------------- volume & mute
const clampPct = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));

// One program only: {target:'app', app:'spotify', appName:'Spotify'}. Windows lists a program
// as soon as it has opened an audio output, also while it is silent.
async function appSound(action, cmd) {
  const app = appId(action.app);
  if (!app) throw new Error(t('Kein Programm angegeben'));
  if (!win) throw new Error(t('Die Lautstärke einzelner Programme gibt es nur unter Windows'));
  const r = await win.send({ ...cmd, app });
  if (!r) throw new Error(t('{name} gibt gerade keinen Ton aus', { name: action.appName || app }));
  return r;
}

// {op:'output', outputs:[{id, name}, …]} – see nextOutput()
async function output(action) {
  if (!win) throw new Error(t('Die Tonausgabe lässt sich nur unter Windows wechseln'));
  const { outputs, current } = await win.send({ cmd: 'outputs' });
  const next = nextOutput(outputs, current, action.outputs);
  if (next.id !== current) await win.send({ cmd: 'output', device: next.id });
  return { output: next.name };
}

async function readVolume(flow) {
  if (win) {
    const st = await winState.send({ cmd: 'state' });
    return flow === 1 ? st.micVolume : st.volume;
  }
  const out = await run('pactl', flow === 1 ? ['get-source-volume', '@DEFAULT_SOURCE@'] : ['get-sink-volume', '@DEFAULT_SINK@']);
  const m = /(\d+)%/.exec(out);
  return m ? Number(m[1]) : 50;
}

// {op:'volume', mode:'set'|'up'|'down', value, target:'speaker'|'mic'|'app'}
async function volume(action) {
  const flow = action.target === 'mic' ? 1 : 0;
  const mode = action.mode || 'set';
  let value = clampPct(action.value ?? 50);
  const step = Math.max(1, Math.min(50, Number(action.value) || 5));
  if (action.target === 'app') {
    return appSound(action, { cmd: 'appvolume', ...(mode === 'set' ? { value } : { delta: mode === 'up' ? step : -step }) });
  }
  if (mode === 'up' || mode === 'down') {
    const cur = await readVolume(flow);
    value = clampPct((cur ?? 50) + (mode === 'up' ? step : -step));
  }
  if (win) return win.send({ cmd: 'volume', flow, value });
  if (process.platform === 'linux') {
    await run('pactl', flow === 1 ? ['set-source-volume', '@DEFAULT_SOURCE@', `${value}%`] : ['set-sink-volume', '@DEFAULT_SINK@', `${value}%`]);
    return { volume: value };
  }
  throw new Error(t('Lautstärke wird auf diesem System nicht unterstützt'));
}

// {op:'mute', target:'speaker'|'mic'|'app', mode:'toggle'|'mute'|'unmute'}
async function mute(action) {
  const flow = action.target === 'mic' ? 1 : 0;
  const mode = ['mute', 'unmute'].includes(action.mode) ? action.mode : 'toggle';
  if (action.target === 'app') return appSound(action, { cmd: 'appmute', mode });
  if (win) return win.send({ cmd: 'mute', flow, mode });
  if (process.platform === 'linux') {
    const arg = mode === 'toggle' ? 'toggle' : mode === 'mute' ? '1' : '0';
    await run('pactl', flow === 1 ? ['set-source-mute', '@DEFAULT_SOURCE@', arg] : ['set-sink-mute', '@DEFAULT_SINK@', arg]);
    return undefined;
  }
  throw new Error(t('Stummschalten wird auf diesem System nicht unterstützt'));
}

// Backend of the second screen (display.js). Linux has no virtual screen: there the main
// screen is shared, which is enough to develop and test the rest.
const linuxScreen = () => {
  const { bounds } = require('electron').screen.getPrimaryDisplay();
  return { installed: true, active: true, primary: true, ...bounds };
};
const secondScreen = {
  info: async () => (win ? win.send({ cmd: 'display', op: 'info' }) : process.platform === 'linux' ? linuxScreen() : null),
  attach: async (modes) => (win ? win.send({ cmd: 'display', op: 'attach', modes: modes.flat() }, 20000) : linuxScreen()),
  detach: async () => (win ? win.send({ cmd: 'display', op: 'detach' }) : undefined),
  pointer: async (kind, x, y, dy) => {
    if (win) return win.send({ cmd: 'pointer', kind, x, y, dy: dy || 0 });
    const s = linuxScreen();
    const move = ['mousemove', String(Math.round(s.x + x * s.width)), String(Math.round(s.y + y * s.height))];
    const button = { down: ['mousedown', '1'], up: ['mouseup', '1'], wheel: ['click', dy > 0 ? '4' : '5'] }[kind] || [];
    return run('xdotool', [...move, ...button]);
  },
};

async function execute(action) {
  switch (action.op) {
    case 'hotkey': return hotkey(action.keys);
    case 'text': return typeText(action.text, action.enter);
    case 'media': return media(action.media || 'playpause', action.steps);
    case 'launch': return launch(action.path, action.args);
    case 'url': return openUrl(action.url);
    case 'command': return command(action.command, action.showWindow);
    case 'volume': return volume(action);
    case 'mute': return mute(action);
    case 'output': return output(action);
    default: throw new Error(t('Unbekannte PC-Aktion: {op}', { op: action.op }));
  }
}

function warmUp() {
  if (win) win.start().catch(() => {});
}

function shutdown() {
  if (win) win.stop();
  if (winState) winState.stop();
}

module.exports = { execute, warmUp, shutdown, VK, parseArgs, winState, WinHelper, secondScreen, helperSend: (cmd) => win.send(cmd) };
