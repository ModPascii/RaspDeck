// End-to-end check of the second screen, run with "electron test/display-e2e.js".
// On Windows (CI, administrator) it installs the real driver; on Linux it uses the main screen.
// A stand-in for the deck receives the picture, checks a known colour and taps on it.
const { app, BrowserWindow, screen, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
const isWin = process.platform === 'win32';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raspdeck-e2e-'));
app.setPath('userData', path.join(tmp, 'data'));
fs.mkdirSync(app.getPath('userData'), { recursive: true });
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
let failed = false;
function check(name, ok, extra) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra !== undefined ? ` - ${typeof extra === 'string' ? extra : JSON.stringify(extra)}` : ''}`);
  if (!ok) failed = true;
}

function setup(mode) {
  const src = path.join(__dirname, '..', 'src');
  const result = path.join(tmp, `${mode}.json`);
  execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(src, 'displaysetup.ps1'),
    '-Mode', mode, '-Source', path.join(src, 'driver'), '-Result', result], { stdio: 'inherit', timeout: 180000 });
  return JSON.parse(fs.readFileSync(result, 'utf8').replace(/^\uFEFF/, ''));
}

const RECEIVER = `
  const { ipcRenderer } = require('electron');
  const pc = new RTCPeerConnection();
  const video = document.querySelector('video');
  pc.ontrack = (e) => { video.srcObject = e.streams[0]; video.play(); };
  pc.onicecandidate = (e) => { if (e.candidate) ipcRenderer.send('rx', { candidate: e.candidate.toJSON() }); };
  const pending = [];
  ipcRenderer.on('tx', async (_e, d) => {
    if (d.sdp) {
      await pc.setRemoteDescription(d.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      ipcRenderer.send('rx', { sdp: pc.localDescription.toJSON() });
      for (const c of pending) await pc.addIceCandidate(c);
    } else if (d.candidate) { if (pc.remoteDescription) await pc.addIceCandidate(d.candidate); else pending.push(d.candidate); }
  });
  window.sample = () => {
    if (!video.videoWidth) return { state: pc.connectionState };
    const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
    const g = c.getContext('2d'); g.drawImage(video, 0, 0);
    return { state: pc.connectionState, w: c.width, h: c.height, rgb: [...g.getImageData(Math.round(c.width * 0.7), Math.round(c.height * 0.7), 1, 1).data].slice(0, 3), png: c.toDataURL('image/jpeg') };
  };`;

async function main() {
  const pcactions = require('../src/pcactions');
  const { DisplayShare, pickModes } = require('../src/display');
  check('mode for full screen', String(pickModes(800 / 480, 'normal')[0]) === '800,480');
  check('mode for a 16:9 field', String(pickModes(16 / 9, 'large')[0]) === '1280,720');
  check('mode for a square field', String(pickModes(1, 'normal')[0]) === '640,640');

  let on = false;
  const share = new DisplayShare(pcactions.secondScreen, { get: () => on, set: (v) => { on = v; } });
  if (isWin) {
    check('status without driver', (await share.status()) === 'missing', await share.status());
    console.log('screens before', JSON.stringify(await pcactions.helperSend({ cmd: 'display', op: 'list' })));
    const r = setup('install');
    check('driver installs', r.ok, r);
    await sleep(5000);
    console.log('screens after', JSON.stringify(await pcactions.helperSend({ cmd: 'display', op: 'list' })));
    check('status with driver', (await share.status()) === 'ready', await share.backend.info());
    await share.stop(true);
    check('screen is off while unused', !(await share.backend.info()).active, await share.backend.info());
  }

  const rx = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await rx.loadURL('data:text/html,<video muted autoplay></video>');
  await rx.webContents.executeJavaScript(`(() => { ${RECEIVER} })()`);
  share.on('signal', (m) => rx.webContents.send('tx', m.data));
  share.on('ended', (m) => check('capture keeps running', false, m.error));
  ipcMain.on('rx', (_e, d) => share.signal('s1', d));

  const size = await share.start({ session: 's1', aspect: 800 / 480, space: 'normal' });
  console.log('started', JSON.stringify(size), JSON.stringify(screen.getAllDisplays().map((d) => [d.id, d.label, d.bounds, d.scaleFactor])));
  if (isWin) check('screen has the size of the deck', size.width === 800 && size.height === 480, size);
  const target = screen.getAllDisplays().find((d) => d.id === share.current.displayId);

  const page = new BrowserWindow({ ...target.bounds, frame: false, show: false, alwaysOnTop: true });
  await page.loadURL('data:text/html,<body style="margin:0;background:rgb(0,160,60)" onmousedown="window.hits=(window.hits||0)+1;window.at=[event.clientX/innerWidth,event.clientY/innerHeight];document.body.style.background=\'rgb(200,30,30)\'"></body>');
  page.showInactive();
  page.setBounds(target.bounds);
  share.signal('s1', { ready: true });

  let s = {};
  const near = (a, b) => a && a.every((v, i) => Math.abs(v - b[i]) < 45);
  for (let i = 0; i < 60 && !near(s.rgb, [0, 160, 60]); i++) {
    await sleep(500);
    s = await rx.webContents.executeJavaScript('window.sample ? window.sample() : {}');
  }
  if (s.png && process.env.E2E_SHOT) fs.writeFileSync(process.env.E2E_SHOT, Buffer.from(s.png.split(',')[1], 'base64'));
  check('deck receives the picture', near(s.rgb, [0, 160, 60]), { ...s, png: undefined });
  if (isWin) check('picture has the full resolution', s.w === 800 && s.h === 480, [s.w, s.h]);

  const canClick = isWin || (() => { try { execFileSync('which', ['xdotool']); return true; } catch { return false; } })();
  if (canClick) {
    const before = screen.getCursorScreenPoint();
    share.input('s1', { kind: 'down', x: 0.25, y: 0.5 });
    share.input('s1', { kind: 'up', x: 0.25, y: 0.5 });
    await sleep(1500);
    const at = await page.webContents.executeJavaScript('window.at');
    check('a tap clicks at the right place', at && Math.abs(at[0] - 0.25) < 0.02 && Math.abs(at[1] - 0.5) < 0.02, at || null);
    if (isWin) check('the mouse returns', JSON.stringify(screen.getCursorScreenPoint()) === JSON.stringify(before), [before, screen.getCursorScreenPoint()]);
  }

  if (isWin) {
    page.destroy();
    const wide = await share.start({ session: 's2', aspect: 16 / 9, space: 'large' });
    check('restart with another shape', wide.width === 1280 && wide.height === 720, wide);
  }
  await share.stop();
  if (isWin) {
    check('screen is off again', !(await share.backend.info()).active, await share.backend.info());
    const r = setup('uninstall');
    check('driver can be removed', r.ok, r);
    await sleep(2000);
    check('status after removal', (await share.status()) === 'missing', await share.backend.info());
  }
  pcactions.shutdown();
}

app.on('window-all-closed', () => {});
app.whenReady().then(main).catch((err) => check('no error', false, String(err?.stack || err)))
  .finally(() => app.exit(failed ? 1 : 0));
setTimeout(() => { console.log('FAIL timeout'); app.exit(1); }, 5 * 60000);
