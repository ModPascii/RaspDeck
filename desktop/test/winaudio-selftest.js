// Manual check on a Windows PC with a sound card: volume of a single program and the default
// output through winhelper.ps1. Plays a sound and changes the default output of this PC!
const { spawn } = require('child_process');
const path = require('path');
const readline = require('readline');

const PS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'];
const proc = spawn('powershell.exe', [...PS, '-File', path.join(__dirname, '..', 'src', 'winhelper.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] });
// the "program": a second PowerShell that plays a Windows sound in a loop
const player = spawn('powershell.exe', [...PS, '-Command',
  "(New-Object System.Media.SoundPlayer (Get-ChildItem C:\\Windows\\Media\\*.wav | Sort-Object Length -Descending)[0].FullName).PlayLooping(); Start-Sleep 300"], { stdio: 'inherit' });

const waiting = new Map();
let seq = 0;
let ready;
const started = new Promise((r) => { ready = r; });
readline.createInterface({ input: proc.stdout }).on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.ready) ready();
  else waiting.get(msg.id)(msg);
});
const send = (cmd) => new Promise((resolve, reject) => {
  const id = ++seq;
  const timer = setTimeout(() => reject(new Error(`timeout: ${cmd.cmd}`)), 30000);
  waiting.set(id, (m) => { clearTimeout(timer); resolve(m); });
  proc.stdin.write(`${JSON.stringify({ ...cmd, id })}\n`);
});
const check = (name, cond, extra) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name} – ${JSON.stringify(extra)}`);
  if (!cond) process.exitCode = 1;
};

(async () => {
  await started;
  const { result: out, error } = await send({ cmd: 'outputs' });
  check('outputs have names, one is the default', out?.outputs.length && out.outputs.every((o) => o.id && o.name)
    && out.outputs.some((o) => o.id === out.current), out || error);

  let apps = [];
  for (let i = 0; i < 20 && !apps.length; i++) {
    await new Promise((r) => { setTimeout(r, 500); });
    const st = await send({ cmd: 'state' });
    apps = (st.result?.apps || []).filter((a) => a.exe === 'powershell');
    if (i === 19) console.log(JSON.stringify(st));
  }
  check('the playing program is listed', apps.length === 1, apps);

  const app = 'powershell';
  let r = await send({ cmd: 'appvolume', app, value: 30 });
  check('set the volume', r.result?.volume === 30, r);
  r = await send({ cmd: 'appvolume', app, delta: 15 });
  check('louder', r.result?.volume === 45, r);
  r = await send({ cmd: 'appvolume', app, delta: -50 });
  check('quieter stops at 0', r.result?.volume === 0, r);
  r = await send({ cmd: 'appmute', app, mode: 'toggle' });
  check('mute', r.result?.muted === true, r);
  r = await send({ cmd: 'appvolume', app, value: 60 });
  check('changing the volume unmutes', r.result?.volume === 60 && r.result.muted === false, r);
  const before = out.current;
  const speaker = (await send({ cmd: 'state' })).result;
  check('the volume of the PC stays as it is', speaker.volume !== undefined && speaker.muted === false, [speaker.volume, speaker.muted]);
  r = await send({ cmd: 'appvolume', app: 'gibtsnicht', value: 10 });
  check('a program without sound', r.ok && r.result === null, r);

  for (const o of [...out.outputs, ...out.outputs]) {
    r = await send({ cmd: 'output', device: o.id });
    check(`switch to ${o.name}`, r.result?.current === o.id, r.result || r);
  }
  r = await send({ cmd: 'output', device: '{0.0.0.00000000}.{00000000-0000-0000-0000-000000000000}' });
  check('an unknown output is an error', !r.ok && /nicht umschalten/.test(r.error), r);

  await send({ cmd: 'output', device: before });

  // polled every second while the app runs: must stay quick and keep no handles
  const t0 = Date.now();
  for (let i = 0; i < 100; i++) await send({ cmd: 'state' });
  const ms = (Date.now() - t0) / 100;
  check('reading the state is quick', ms < 150, `${ms} ms`);
})().catch((e) => {
  console.log('FAIL', e.message);
  process.exitCode = 1;
}).finally(() => {
  player.kill();
  proc.kill();
});
