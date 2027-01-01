// CI check on Windows: starts winhelper.ps1 like the app does and exercises every command
// that works without a logged-in desktop (the runner has no audio device or media session).
const { spawn } = require('child_process');
const path = require('path');
const readline = require('readline');

const script = path.join(__dirname, '..', 'src', 'winhelper.ps1');
const proc = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
  { stdio: ['pipe', 'pipe', 'pipe'] });
let stderr = '';
proc.stderr.on('data', (d) => { stderr += d.toString(); });
const rl = readline.createInterface({ input: proc.stdout });
const waiting = new Map();
let ready;
const readyP = new Promise((r) => { ready = r; });
rl.on('line', (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { console.log('stdout:', line); return; }
  if (msg.ready) return ready();
  const w = waiting.get(msg.id);
  if (w) { waiting.delete(msg.id); w(msg); }
  return undefined;
});
let seq = 0;
function send(cmd) {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout: ${cmd.cmd}`)), 30000);
    waiting.set(id, (m) => { clearTimeout(t); resolve(m); });
    proc.stdin.write(`${JSON.stringify({ ...cmd, id })}\n`);
  });
}
function check(name, cond, extra) {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${extra ? ` – ${extra}` : ''}`);
  if (!cond) process.exitCode = 1;
}

(async () => {
  const timer = setTimeout(() => { console.log('FAIL helper did not start', stderr); process.exit(1); }, 60000);
  await readyP;
  clearTimeout(timer);
  check('helper starts (C# compiles)', true);
  check('ping', (await send({ cmd: 'ping' })).ok);
  const st = await send({ cmd: 'selftest' });
  check('selftest', st.ok, JSON.stringify(st.result || st.error).slice(0, 400));
  const state = await send({ cmd: 'state', media: true, gpu: true });
  check('state', state.ok && typeof state.result === 'object', JSON.stringify(state.result || state.error).slice(0, 300));
  const vol = await send({ cmd: 'volume', flow: 0, value: 30 });
  check('volume answers (ok or "no device")', vol.ok || /^Kein Audiogerät gefunden$/.test(vol.error || ''), vol.error || JSON.stringify(vol.result));
  const mute = await send({ cmd: 'mute', flow: 'mic', mode: 'toggle' });
  check('mute answers (ok or "no device")', mute.ok || /Audiogerät|Mikrofon/.test(mute.error || ''), mute.error || JSON.stringify(mute.result));
  const out = await send({ cmd: 'outputs' });
  check('outputs answers', out.ok && Array.isArray(out.result.outputs), JSON.stringify(out.result || out.error));
  check('state lists programs and outputs', Array.isArray(state.result?.apps) && Array.isArray(state.result?.output?.outputs),
    state.result?.appsError || state.result?.outputError);
  const app = await send({ cmd: 'appvolume', app: 'gibtsnicht', value: 30 });
  check('a program without sound has no volume', app.ok && app.result === null, JSON.stringify(app.result || app.error));
  const appMute = await send({ cmd: 'appmute', app: 'gibtsnicht', mode: 'toggle' });
  check('a program without sound cannot be muted', appMute.ok && appMute.result === null, JSON.stringify(appMute.result || appMute.error));
  const wrong = await send({ cmd: 'output', device: '{0.0.0.00000000}.{00000000-0000-0000-0000-000000000000}' });
  check('an unknown output is an error', !wrong.ok, wrong.error);
  const bad = await send({ cmd: 'nope' });
  check('unknown command is an error', !bad.ok && /Unbekannter Befehl/.test(bad.error || ''));
  const text = await send({ cmd: 'text', text: '' });
  check('empty text', text.ok);
  proc.stdin.end();
  if (stderr.trim()) console.log('stderr:', stderr.slice(-1000));
})().catch((e) => {
  console.log('FAIL', e.message, stderr.slice(-1000));
  process.exit(1);
});
