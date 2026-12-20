// Executes PC actions sent by the deck: hotkeys, text, media keys, programs, URLs, commands.
const { shell, app } = require('electron');
const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const readline = require('readline');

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
class WinInput {
  constructor() {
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
      const timeout = setTimeout(() => reject(new Error('PowerShell-Helfer startet nicht')), 15000);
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
        if (msg.ok) p.resolve();
        else p.reject(new Error(msg.error || 'Eingabe fehlgeschlagen'));
      });
      let stderr = '';
      proc.stderr.on('data', (d) => { stderr += d.toString(); });
      proc.on('exit', () => {
        clearTimeout(timeout);
        for (const p of this.pending.values()) p.reject(new Error(`Helfer beendet ${stderr.slice(-200)}`));
        this.pending.clear();
        this.proc = null;
        this.ready = null;
        reject(new Error(`PowerShell-Helfer beendet ${stderr.slice(-300)}`));
      });
    });
    return this.ready;
  }

  async send(cmd) {
    await this.start();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.proc.stdin.write(`${JSON.stringify({ ...cmd, id })}\n`);
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('Zeitüberschreitung bei der Tastatureingabe'));
        }
      }, 10000);
    });
  }

  stop() {
    if (this.proc) this.proc.kill();
  }
}

const win = process.platform === 'win32' ? new WinInput() : null;

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: 'ignore' });
    p.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? `${cmd} ist nicht installiert` : e.message)));
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} beendet mit ${code}`))));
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
  if (!keys || !keys.length) throw new Error('Keine Tastenkombination festgelegt');
  if (win) {
    const vks = keys.map((k) => {
      const vk = VK[k];
      if (!vk) throw new Error(`Unbekannte Taste: ${k}`);
      return vk;
    });
    return win.send({ cmd: 'combo', vks });
  }
  if (process.platform === 'linux') return run('xdotool', ['key', keys.map((k) => XDO_KEYS[k] || k).join('+')]);
  throw new Error('Tastenkürzel werden auf diesem System nicht unterstützt');
}

async function typeText(text, enter) {
  const t = `${text || ''}${enter ? '\n' : ''}`;
  if (!t) return undefined;
  if (win) return win.send({ cmd: 'text', text: t });
  if (process.platform === 'linux') return run('xdotool', ['type', '--delay', '5', t]);
  throw new Error('Texteingabe wird auf diesem System nicht unterstützt');
}

async function media(what, steps) {
  const n = what === 'volup' || what === 'voldown' ? Math.max(1, Math.min(10, steps || 2)) : 1;
  if (win) {
    const vk = MEDIA[what];
    if (!vk) throw new Error(`Unbekannte Medienfunktion: ${what}`);
    return win.send({ cmd: 'tap', vk, n });
  }
  if (process.platform === 'linux') {
    for (let i = 0; i < n; i++) await run('xdotool', ['key', XDO_MEDIA[what]]);
    return undefined;
  }
  throw new Error('Mediensteuerung wird auf diesem System nicht unterstützt');
}

async function launch(target, args) {
  const p = (target || '').trim().replace(/^"(.*)"$/, '$1');
  if (!p) throw new Error('Kein Programm angegeben');
  if (!args || !args.trim()) {
    const err = await shell.openPath(p);
    if (err) throw new Error(err);
    return undefined;
  }
  return new Promise((resolve, reject) => {
    const child = spawn(p, parseArgs(args), { detached: true, stdio: 'ignore', cwd: path.isAbsolute(p) ? path.dirname(p) : undefined });
    child.on('error', (e) => reject(new Error(e.code === 'ENOENT' ? `Nicht gefunden: ${p}` : e.message)));
    child.on('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function openUrl(url) {
  const u = (url || '').trim();
  if (!u) throw new Error('Keine Adresse angegeben');
  if (/^(javascript|file|data):/i.test(u)) throw new Error('Diese Adresse wird aus Sicherheitsgründen nicht geöffnet');
  await shell.openExternal(/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`);
}

function command(cmd, showWindow) {
  const c = (cmd || '').trim();
  if (!c) throw new Error('Kein Befehl angegeben');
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

async function execute(action) {
  switch (action.op) {
    case 'hotkey': return hotkey(action.keys);
    case 'text': return typeText(action.text, action.enter);
    case 'media': return media(action.media || 'playpause', action.steps);
    case 'launch': return launch(action.path, action.args);
    case 'url': return openUrl(action.url);
    case 'command': return command(action.command, action.showWindow);
    default: throw new Error(`Unbekannte PC-Aktion: ${action.op}`);
  }
}

function warmUp() {
  if (win) win.start().catch(() => {});
}

function shutdown() {
  if (win) win.stop();
}

module.exports = { execute, warmUp, shutdown, VK, parseArgs };
