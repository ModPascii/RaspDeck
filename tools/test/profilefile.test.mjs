// node --test tools/test/profilefile.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// web/ has no package.json, so load the module as text (works with every Node version)
const src = readFileSync(new URL('../../web/editor/js/profilefile.js', import.meta.url), 'utf8');
const m = await import(`data:text/javascript;base64,${Buffer.from(src).toString('base64')}`);

let n = 0;
const uid = (p) => `${p}new${++n}`;
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const btn = (id, x, action, extra = {}) => ({ id, x, y: 0, w: 1, h: 1, label: id, style: {}, action, ...extra });
const profile = (...buttons) => ({ id: 'p1', name: 'Test', theme: 'midnight', grid: { cols: 12, rows: 3, gap: 12, padding: 14 },
  apps: ['obs64'], pages: [{ id: 'a', name: 'A', buttons }, { id: 'b', name: 'B', buttons: [] }] });
const wrap = (p, extra = {}) => JSON.stringify({ app: 'raspdeck', kind: 'profile', format: 1, info: {}, profile: p, ...extra });

test('sharing leaves out private data, also inside multi actions', () => {
  const steps = [
    { action: { type: 'http', url: 'https://hook.example/SECRET1', headers: '{"a":"SECRET2"}', body: 'SECRET3' } },
    { action: { type: 'pc', op: 'text', text: 'SECRET4', device: 'dev-SECRET5' } },
  ];
  const { file, removed } = m.packProfile(profile(
    btn('m', 0, { type: 'multi', steps }),
    btn('h', 1, { type: 'hue', op: 'toggle', target: { type: 'light', id: 'SECRET6', name: 'SECRET7' } }, { status: { source: 'ha', entity: 'light.SECRET8' } }),
    btn('e', 2, { type: 'none' }, { longAction: { type: 'ha', op: 'service', service: 'script.SECRET14', entity: 'light.SECRET9', data: 'SECRET10' } }),
    btn('l', 3, { type: 'pc', op: 'launch', path: 'C:\\Users\\SECRET11\\x.exe' }),
    btn('s', 4, { type: 'none' }, { widget: { type: 'slider', source: 'hue', target: { id: 'SECRET12' } } }),
    btn('p', 5, { type: 'profile', profile: 'prof-SECRET13' }),
    btn('o', 2, { type: 'pc', op: 'output', outputs: [{ id: 'SECRET15', name: 'SECRET16' }] }),
    btn('a', 3, { type: 'none' }, { widget: { type: 'slider', source: 'pc', target: 'app', app: 'spotify' } }),
    btn('k', 6, { type: 'pc', op: 'launch', path: 'C:\\Program Files\\obs64.exe' }),
  ));
  assert.ok(!JSON.stringify(file).includes('SECRET'));
  assert.deepEqual(removed, { home: 4, http: 1, text: 1, path: 1, profile: 1, audio: 1 });
  assert.deepEqual(m.notableActions(file.profile).map((x) => x.value), ['C:\\Program Files\\obs64.exe']);
  assert.deepEqual(m.openButtons(file.profile), ['m', 'h', 'e', 'l', 's', 'p']);
});

test('a shared profile survives the round trip with its pictures', () => {
  const p = profile(btn('x', 0, { type: 'page', page: 'b' }, { icon: { type: 'image', value: '/uploads/1.png', fit: 'contain' } }));
  const { file, images } = m.packProfile(p, { theme: { id: 't', name: 'Mein', background: { type: 'image', image: '/uploads/2.png' }, button: { bg: '#FFFFFF1F' } } });
  assert.deepEqual(images, ['/uploads/1.png', '/uploads/2.png']);
  const tpl = m.readProfile(JSON.stringify(m.embedImages(file, { '/uploads/1.png': PNG })));
  assert.deepEqual(m.fileImages(tpl), [PNG]);
  const { profile: out, theme } = m.placeProfile(tpl, { uid, uploads: { [PNG]: '/uploads/new.png' } });
  assert.equal(out.pages[0].buttons[0].icon.value, '/uploads/new.png');
  assert.equal(out.pages[0].buttons[0].action.page, out.pages[1].id);
  assert.notEqual(out.pages[1].id, 'b');
  assert.equal(out.theme, theme.id);
  assert.equal(theme.background.type, 'solid');
  assert.equal(theme.button.bg, '#FFFFFF1F');
});

test('files from strangers cannot load anything from the internet', () => {
  const evil = 'https://evil.example/x.png';
  const p = profile(btn('x', 0, { type: 'none' }, {
    icon: { type: 'image', value: evil }, icon2: { type: 'image', value: 'embed:svg' },
    style: { bg: `url(${evil})`, bgImage: evil, fg: '#fff', border: 'image-set("x")', labelSize: 20 } }));
  const tpl = m.readProfile(wrap(p, {
    theme: { name: 'T', accent: `url("${evil}")`, background: { type: 'image', image: evil, color: `red; background: url(${evil})` } },
    images: { svg: 'data:image/svg+xml;base64,PHN2Zz4=' } }));
  assert.ok(!JSON.stringify(tpl).includes('evil'));
  const b = tpl.profile.pages[0].buttons[0];
  assert.equal(b.icon, null);
  assert.equal(b.icon2, null);
  assert.deepEqual(b.style, { fg: '#fff', labelSize: 20 });
});

test('wrong files are rejected', () => {
  assert.throws(() => m.readProfile('nope'), /keine RaspDeck-Profildatei/);
  assert.throws(() => m.readProfile('null'), /keine RaspDeck-Profildatei/);
  assert.throws(() => m.readProfile('{"app":"raspdeck","profiles":[]}'), /Sicherung/);
  assert.throws(() => m.readProfile(JSON.stringify({ ...JSON.parse(wrap(profile())), format: 2 })), /neueren/);
  assert.throws(() => m.readProfile(wrap({ pages: [] })), /leer/);
});

test('placing keeps existing profiles and program assignments', () => {
  const existing = [{ id: 'old', name: 'Test', apps: ['OBS64'] }];
  const tpl = m.readProfile(wrap(profile(btn('x', 0, { type: 'profile', profile: '__home' }), btn('y', 1, { type: 'profile', profile: 'foreign' }))));
  const { profile: out, skippedApps } = m.placeProfile(tpl, { uid, profiles: existing, home: 'old' });
  assert.equal(out.name, 'Test 2');
  assert.deepEqual(out.apps, []);
  assert.deepEqual(skippedApps, ['obs64']);
  assert.equal(out.pages[0].buttons[0].action.profile, 'old');
  assert.equal(out.pages[0].buttons[1].action.profile, undefined);
});
