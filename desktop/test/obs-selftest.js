// Tests src/obs.js against a small fake OBS (obs-websocket 5 protocol). Runs without OBS.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const { ObsLink, readObsConfig, authString } = require('../src/obs');

const PASSWORD = 'geheim';
const AUTH = { salt: 'c2FsdA==', challenge: 'Y2hhbGxlbmdl' };

class FakeObs {
  constructor() {
    this.scenes = ['Pause', 'Spiel', 'Kamera']; // bottom to top, like OBS
    this.scene = 'Kamera';
    this.Record = { outputActive: false, outputPaused: false, outputDuration: 0 };
    this.Stream = { outputActive: false, outputReconnecting: false, outputDuration: 0 };
  }

  async listen() {
    this.wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise((r) => this.wss.on('listening', r));
    this.wss.on('connection', (ws) => {
      ws.send(JSON.stringify({ op: 0, d: { rpcVersion: 1, authentication: AUTH } }));
      ws.on('message', (raw) => {
        const { op, d } = JSON.parse(raw);
        if (op === 1) {
          if (d.authentication !== authString(PASSWORD, AUTH)) ws.close(4009, 'Authentication failed.');
          else ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
        } else if (op === 6) {
          const res = this.handle(d.requestType, d.requestData || {});
          ws.send(JSON.stringify({ op: 7, d: { requestType: d.requestType, requestId: d.requestId,
            requestStatus: res.error ? { result: false, code: res.error } : { result: true, code: 100 }, responseData: res.data } }));
        }
      });
    });
    return this.wss.address().port;
  }

  event(eventType) {
    for (const ws of this.wss.clients) ws.send(JSON.stringify({ op: 5, d: { eventType, eventIntent: 4, eventData: {} } }));
  }

  handle(type, data) {
    const out = /^(Get|Start|Stop)(Record|Stream)(Status)?$/.exec(type);
    if (type === 'GetSceneList') {
      return { data: { currentProgramSceneName: this.scene, scenes: this.scenes.map((sceneName, sceneIndex) => ({ sceneName, sceneIndex })) } };
    }
    if (type === 'SetCurrentProgramScene') {
      if (!this.scenes.includes(data.sceneName)) return { error: 600 };
      this.scene = data.sceneName;
      this.event('CurrentProgramSceneChanged');
      return {};
    }
    if (type === 'ToggleRecordPause') {
      this.Record.outputPaused = !this.Record.outputPaused;
      this.event('RecordStateChanged');
      return {};
    }
    if (!out) return { error: 204 };
    if (out[1] === 'Get') return { data: this[out[2]] };
    this[out[2]].outputActive = out[1] === 'Start';
    this[out[2]].outputDuration = 65400;
    this.event(`${out[2]}StateChanged`);
    return {};
  }

  close() {
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }
}

async function until(cond, what) {
  for (let i = 0; i < 250; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Nicht eingetreten: ${what}`);
}

function testConfig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'obs-'));
  assert.strictEqual(readObsConfig(path.join(dir, 'fehlt')), null);
  assert.strictEqual(readObsConfig(dir).enabled, false);
  // OBS 28 to 30.1
  fs.writeFileSync(path.join(dir, 'global.ini'),
    '\uFEFF[General]\r\nServerPort=1\r\n\r\n[OBSWebSocket]\r\nServerEnabled=true\r\nServerPort=4460\r\nAuthRequired=true\r\nServerPassword=a=b\r\n[Other]\r\nServerPort=2\r\n');
  assert.deepStrictEqual(readObsConfig(dir), { enabled: true, port: 4460, password: 'a=b' });
  // newer versions win
  const sub = path.join(dir, 'plugin_config', 'obs-websocket');
  fs.mkdirSync(sub, { recursive: true });
  const write = (c) => fs.writeFileSync(path.join(sub, 'config.json'), JSON.stringify(c));
  write({ server_enabled: true, server_port: 4455, auth_required: true, server_password: PASSWORD });
  assert.deepStrictEqual(readObsConfig(dir), { enabled: true, port: 4455, password: PASSWORD });
  write({ server_enabled: false, server_port: 4455, auth_required: false, server_password: PASSWORD });
  assert.deepStrictEqual(readObsConfig(dir), { enabled: false, port: 4455, password: '' });
  fs.rmSync(dir, { recursive: true });
}

async function main() {
  testConfig();
  const obs = new FakeObs();
  const port = await obs.listen();
  let conf = null;
  const link = new ObsLink({ readConfig: () => conf, retryMs: 50 });
  const is = (status) => () => link.report.status === status;
  await assert.rejects(link.execute({ op: 'record' }), /nicht geöffnet/);
  link.start();
  await until(is('missing'), 'OBS fehlt');
  conf = { enabled: false, port, password: PASSWORD };
  await until(is('disabled'), 'Server aus');
  conf = { enabled: true, port, password: 'falsch' };
  await until(is('auth'), 'falsches Passwort');
  conf = { enabled: true, port, password: PASSWORD };
  await until(is('connected'), 'verbunden');
  assert.deepStrictEqual(link.report.scenes, ['Kamera', 'Spiel', 'Pause']);
  assert.strictEqual(link.report.scene, 'Kamera');

  await link.execute({ op: 'scene', scene: 'Spiel' });
  await until(() => link.report.scene === 'Spiel', 'Szene nach Name');
  await link.execute({ op: 'scene', index: 3 });
  await until(() => link.report.scene === 'Pause', 'Szene nach Position');
  await assert.rejects(link.execute({ op: 'scene', scene: 'Weg' }), /„Weg“ gibt es in OBS nicht/);
  await assert.rejects(link.execute({ op: 'scene', index: 4 }), /keine 4\. Szene/);

  await assert.rejects(link.execute({ op: 'pause' }), /keine Aufnahme/);
  await link.execute({ op: 'record' });
  await until(() => link.report.record.active && link.report.record.seconds === 65, 'Aufnahme läuft');
  await link.execute({ op: 'pause' });
  await until(() => link.report.record.paused, 'Aufnahme pausiert');
  await link.execute({ op: 'record', mode: 'start' }); // already running: nothing happens
  assert.strictEqual(obs.Record.outputActive, true);
  await link.execute({ op: 'record', mode: 'stop' });
  await until(() => !link.report.record.active, 'Aufnahme gestoppt');
  await link.execute({ op: 'stream', mode: 'start' });
  await until(() => link.report.stream.active, 'Stream läuft');

  obs.close();
  await until(is('closed'), 'OBS beendet');
  link.stop();
  console.log('OBS-Selbsttest bestanden');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
