// Reads the PC state for the deck while connected: volume/mute (also of single programs),
// microphone, audio outputs, now playing
// (with cover), CPU/RAM/GPU load and the program in the foreground (auto profile).
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { winState } = require('./pcactions');

const POLL_MS = 1000;

// Windows parts that briefly take the focus but are no "program" for the auto profile.
const IGNORE_EXE = new Set(['lockapp', 'shellexperiencehost', 'searchhost', 'searchapp', 'searchui',
  'startmenuexperiencehost', 'textinputhost', 'applicationframehost', 'shellhost', 'credentialuibroker',
  'consent', 'snippingtool', 'screenclippinghost', 'rundll32']);
const IGNORE_CLASS = new Set(['Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'XamlExplorerHostIslandWindow',
  'MultitaskingViewFrame', 'TaskSwitcherWnd', 'ForegroundStaging', 'TopLevelWindowForOverflowXamlIsland',
  'NotifyIconOverflowWindow', 'Windows.UI.Core.CoreWindow']);
const OWN_EXE = path.basename(process.execPath, path.extname(process.execPath)).toLowerCase();

const PLAYER_NAMES = {
  '308046b0af4a39cb': 'Firefox', 'firefox': 'Firefox', 'chrome': 'Chrome', 'msedge': 'Edge', 'spotify': 'Spotify',
  'zunemusic': 'Medienwiedergabe', 'zunevideo': 'Filme & TV', 'vlc': 'VLC', 'brave': 'Brave', 'opera': 'Opera',
  'tidal': 'TIDAL', 'deezer': 'Deezer', 'applemusic': 'Apple Music', 'itunes': 'iTunes', 'foobar2000': 'foobar2000',
  'musicbee': 'MusicBee', 'aimp': 'AIMP', 'winamp': 'Winamp', 'discord': 'Discord',
};

function playerName(aumid) {
  if (!aumid) return '';
  let id = String(aumid).split('!').pop();
  id = id.replace(/\.exe$/i, '');
  const last = id.split(/[._]/).filter(Boolean).pop() || id;
  return PLAYER_NAMES[id.toLowerCase()] || PLAYER_NAMES[last.toLowerCase()] || last;
}

const isOwnExe = (exe) => [OWN_EXE, 'raspdeck'].includes(String(exe).toLowerCase());

function ignoredFocus(f) {
  if (!f || !f.exe) return true;
  const exe = f.exe.toLowerCase();
  return isOwnExe(exe) || IGNORE_EXE.has(exe) || IGNORE_CLASS.has(f.class);
}

class PcMonitor extends EventEmitter {
  constructor() {
    super();
    this.running = false;
    this.timer = null;
    this.busy = false;
    this.tick = 0;
    this.prevCpu = os.cpus();
    this.gpu = undefined;
    this.focusExe = null;
    this.failures = 0;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.failures = 0;
    this.schedule(300);
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.focusExe = null;
  }

  // after a volume/mute change: show it on the deck right away
  pollSoon() {
    if (this.running) this.schedule(120);
  }

  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.poll(), ms);
  }

  cpuLoad() {
    const cur = os.cpus();
    let idle = 0;
    let total = 0;
    cur.forEach((c, i) => {
      const p = this.prevCpu[i];
      if (!p) return;
      for (const k of Object.keys(c.times)) total += c.times[k] - p.times[k];
      idle += c.times.idle - p.times.idle;
    });
    this.prevCpu = cur;
    return total > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - idle / total)))) : 0;
  }

  async poll() {
    if (!this.running) return;
    if (this.busy) {
      this.schedule(200);
      return;
    }
    this.busy = true;
    this.tick += 1;
    try {
      const total = os.totalmem();
      const free = os.freemem();
      const state = {
        load: {
          cpu: this.cpuLoad(),
          ram: Math.round(((total - free) / total) * 100),
          ramUsedGb: Math.round(((total - free) / 1073741824) * 10) / 10,
          ramTotalGb: Math.round((total / 1073741824) * 10) / 10,
        },
      };
      let cover;
      if (winState) {
        const r = await winState.send({ cmd: 'state', media: true, gpu: this.tick % 2 === 1 }, 8000);
        if (r.gpu !== undefined) this.gpu = r.gpu;
        if (this.gpu !== undefined) state.load.gpu = this.gpu;
        if (r.volume !== undefined) state.audio = { volume: r.volume, muted: !!r.muted };
        if (r.micVolume !== undefined) state.mic = { volume: r.micVolume, muted: !!r.micMuted };
        if (Array.isArray(r.apps)) {
          state.apps = r.apps.filter((a) => !isOwnExe(a.exe)).slice(0, 40)
            .map((a) => ({ exe: a.exe, desc: (a.desc || '').slice(0, 80), volume: a.volume, muted: !!a.muted }));
        }
        if (r.output) state.output = { devices: r.output.outputs || [], current: r.output.current || '' };
        const m = r.media;
        if (m && (m.title || m.artist)) {
          state.media = {
            title: m.title || '', artist: m.artist || '', album: m.album || '', app: playerName(m.app),
            status: m.status || '', playing: m.status === 'Playing', key: m.key,
          };
        } else {
          state.media = null;
        }
        // the helper only sends the artwork when the track changes
        if (m && Object.prototype.hasOwnProperty.call(m, 'cover')) cover = m.cover || null;
        const f = r.focus;
        if (f && !ignoredFocus(f) && f.exe.toLowerCase() !== this.focusExe) {
          this.focusExe = f.exe.toLowerCase();
          this.emit('focus', { exe: f.exe, title: (f.title || '').slice(0, 120), desc: (f.desc || '').slice(0, 80) });
        }
      }
      this.failures = 0;
      this.emit('state', state, cover);
    } catch (err) {
      this.failures += 1;
      if (this.failures === 3) console.warn(`[pcstate] ${err.message}`);
    } finally {
      this.busy = false;
      if (this.running) this.schedule(this.failures > 3 ? 10000 : POLL_MS);
    }
  }
}

module.exports = { PcMonitor, playerName, ignoredFocus };
