// Action editor: everything a button can do.
import { html, useState, useEffect, clone, appId } from '../../shared/js/core.js';
import { t, tl, tx } from '../../shared/js/i18n.js';
import {
  Field, Select, TextInput, TextArea, NumberInput, Slider, ColorField, Toggle, Button, Combo, I, IconButton, Segmented,
} from './ui.js';
import { S, api, desk, isDesktop, currentProfile, toast, set } from './store.js';
import { DisplayNotice, DisplayFields } from './display.js';

// --------------------------------------------------------- data caches
const cache = { hue: null, ha: null };
const waiters = { hue: new Set(), ha: new Set() };

export async function loadHue(force = false) {
  if (cache.hue && !force) return cache.hue;
  try { cache.hue = await api('GET', '/api/hue/resources'); } catch { cache.hue = { groups: [], lights: [], scenes: [] }; }
  waiters.hue.forEach((f) => f(cache.hue));
  return cache.hue;
}
export async function loadHa(force = false) {
  if (cache.ha && !force) return cache.ha;
  try { cache.ha = await api('GET', '/api/ha/entities'); } catch { cache.ha = { entities: [], services: [] }; }
  waiters.ha.forEach((f) => f(cache.ha));
  return cache.ha;
}
function useCached(kind, loader) {
  const [data, setData] = useState(cache[kind]);
  useEffect(() => {
    waiters[kind].add(setData);
    if (!cache[kind]) loader();
    return () => waiters[kind].delete(setData);
  }, []);
  return data;
}
export const useHue = () => useCached('hue', loadHue);
export const useHa = () => useCached('ha', loadHa);

// ------------------------------------------------------------- catalogue
export const ACTION_TYPES = [
  { value: 'none', label: 'Keine Aktion', icon: 'cancel' },
  { value: 'page', label: 'Seite öffnen', icon: 'folder-arrow-right-outline' },
  { value: 'profile', label: 'Profil wechseln', icon: 'account-switch-outline' },
  { value: 'hue', label: 'Philips Hue', icon: 'lightbulb-group' },
  { value: 'ha', label: 'Home Assistant', icon: 'home-assistant' },
  { value: 'pc', label: 'PC (Desktop-App)', icon: 'monitor' },
  { value: 'obs', label: 'OBS Studio', icon: 'video-outline' },
  { value: 'http', label: 'Webhook / HTTP', icon: 'webhook' },
  { value: 'multi', label: 'Multi-Aktion', icon: 'playlist-play' },
  { value: 'deck', label: 'Deck', icon: 'tablet' },
];

const DEFAULTS = {
  none: {},
  page: { page: '__back' },
  profile: {},
  hue: { op: 'toggle' },
  ha: { op: 'toggle' },
  pc: { op: 'hotkey', keys: [] },
  obs: { op: 'scene' },
  http: { method: 'POST', url: '' },
  multi: { steps: [] },
  deck: { op: 'brightness_up' },
};

export function describeAction(a) {
  if (!a || a.type === 'none') return t('Keine Aktion');
  const known = ACTION_TYPES.find((x) => x.value === a.type);
  const base = known ? t(known.label) : a.type;
  const label = (list, v) => { const o = list.find((x) => x.value === v); return o && t(o.label); };
  let detail = '';
  if (a.type === 'hue') detail = [label(HUE_OPS, a.op), a.op === 'scene' ? a.sceneName : a.target?.name].filter(Boolean).join(' · ');
  else if (a.type === 'ha') detail = [label(HA_OPS, a.op), a.op === 'service' ? a.service : null, a.entityName || a.entity].filter(Boolean).join(' · ');
  else if (a.type === 'pc') {
    if (a.op === 'hotkey') detail = formatKeys(a.keys) || t('Tastenkombination');
    else if (a.op === 'media') detail = label(MEDIA, a.media || 'playpause');
    else if (a.op === 'output') detail = [t('Tonausgabe'), ...(a.outputs || []).map((o) => o.name)].join(' · ');
    else if (a.op === 'volume') detail = `${a.target === 'mic' ? t('Mikrofon') : a.target === 'app' ? soundAppName(a) : t('Lautstärke')} ${a.mode === 'up' ? `+${a.value ?? 5}` : a.mode === 'down' ? `−${a.value ?? 5}` : `${a.value ?? 50} %`}`;
    else if (a.op === 'mute') detail = `${a.target === 'mic' ? t('Mikrofon') : a.target === 'app' ? soundAppName(a) : t('Lautsprecher')} ${label(MUTE_MODES, a.mode || 'toggle')}`;
    else if (a.op === 'display') detail = a.mode === 'stop' ? t('Zweiter Bildschirm beenden') : t('Zweiter Bildschirm zeigen');
    else detail = label(PC_OPS, a.op) || '';
  } else if (a.type === 'obs') {
    detail = [t(label(OBS_OPS, a.op)), a.op === 'scene' ? (a.index ? `Position ${a.index}` : a.scene) : ['start', 'stop'].includes(a.mode) ? t(label(OBS_MODES, a.mode)) : null].filter(Boolean).join(' · ');
  } else if (a.type === 'page') detail = { __back: t('Zurück'), __home: t('Erste Seite'), __next: t('Nächste Seite'), __prev: t('Vorherige Seite') }[a.page] || '';
  else if (a.type === 'multi') detail = t('{n} Schritte', { n: (a.steps || []).length });
  return detail ? `${base}: ${detail}` : base;
}

// -------------------------------------------------------------- editor
export function ActionEditor({ action, onChange, depth = 0, exclude = [] }) {
  const a = action || { type: 'none' };
  const patch = (p) => onChange({ ...a, ...p });
  const setType = (type) => onChange({ type, ...clone(DEFAULTS[type] || {}) });
  const types = ACTION_TYPES.filter((x) => !exclude.includes(x.value) && (depth === 0 || (x.value !== 'multi' && x.value !== 'none')));
  return html`<div class="action-editor">
    <div class="action-types">
      ${types.map((x) => html`<button type="button" class=${a.type === x.value ? 'is-on' : ''} onClick=${() => setType(x.value)}
        title=${t(x.label)}>${I(x.icon)}<span>${t(x.label)}</span></button>`)}
    </div>
    ${a.type === 'page' && html`<${PageAction} a=${a} patch=${patch} />`}
    ${a.type === 'profile' && html`<${ProfileAction} a=${a} patch=${patch} />`}
    ${a.type === 'hue' && html`<${HueAction} a=${a} patch=${patch} />`}
    ${a.type === 'ha' && html`<${HaAction} a=${a} patch=${patch} />`}
    ${a.type === 'pc' && html`<${PcAction} a=${a} patch=${patch} />`}
    ${a.type === 'obs' && html`<${ObsAction} a=${a} patch=${patch} />`}
    ${a.type === 'http' && html`<${HttpAction} a=${a} patch=${patch} />`}
    ${a.type === 'multi' && html`<${MultiAction} a=${a} patch=${patch} depth=${depth} exclude=${exclude} />`}
    ${a.type === 'deck' && html`<${DeckAction} a=${a} patch=${patch} />`}
  </div>`;
}

export async function testAction(action) {
  try {
    const res = await api('POST', '/api/action', { action });
    if (res.ok) toast(t('Aktion ausgeführt'), 'ok');
    else toast(res.error, 'error');
  } catch (e) {
    toast(e.message, 'error');
  }
}

// ----------------------------------------------------------- navigation
function PageAction({ a, patch }) {
  const prof = currentProfile();
  const options = [
    { group: t('Spezial'), options: [
      { value: '__back', label: t('← Zurück (vorherige Seite)') },
      { value: '__home', label: t('⌂ Erste Seite') },
      { value: '__next', label: t('→ Nächste Seite') },
      { value: '__prev', label: t('← Vorherige Seite') },
    ] },
    { group: t('Seiten'), options: prof.pages.map((p) => ({ value: p.id, label: p.name })) },
  ];
  return html`<${Field} label=${t('Ziel')}><${Select} value=${a.page} onChange=${(v) => patch({ page: v })} options=${options} /><//>
    <p class="hint">${t('Tipp: Mit „Ordner anlegen“ im Inspektor entsteht automatisch eine neue Seite mit Zurück-Knopf.')}</p>`;
}

function ProfileAction({ a, patch }) {
  return html`<${Field} label=${t('Profil')}>
    <${Select} value=${a.profile} placeholder=${t('Profil wählen')} onChange=${(v) => patch({ profile: v })}
      options=${S.config.profiles.map((p) => ({ value: p.id, label: p.name }))} />
  <//>`;
}

// ------------------------------------------------------------------ hue
const HUE_OPS = [
  { value: 'toggle', label: 'Umschalten' }, { value: 'on', label: 'Einschalten' }, { value: 'off', label: 'Ausschalten' },
  { value: 'brightness', label: 'Helligkeit setzen' }, { value: 'brighter', label: 'Heller' }, { value: 'darker', label: 'Dunkler' },
  { value: 'color', label: 'Farbe' }, { value: 'temperature', label: 'Farbtemperatur' }, { value: 'scene', label: 'Szene aktivieren' },
];

function NotConnected({ what, status }) {
  return html`<div class="notice">
    ${I('link-variant-off')}
    <div><strong>${status === 'error' ? t('{what} ist gerade nicht erreichbar.', { what }) : t('{what} ist noch nicht eingerichtet.', { what })}</strong>
      <div>${tx('Unter {link} verbinden.', { link: html`<a href="#" onClick=${(e) => { e.preventDefault(); set({ view: 'integrations' }); }}>${t('Integrationen')}</a>` })}</div></div>
  </div>`;
}

function HueAction({ a, patch }) {
  const hue = useHue();
  const status = S.runtime?.hue?.status;
  const targets = [
    ...(hue?.groups || []).map((g) => ({ value: `grouped_light:${g.id}`, label: g.name,
      sub: g.kind === 'zone' ? t('Zone') : g.kind === 'home' ? t('Alle') : t('Raum') })),
    ...(hue?.lights || []).map((l) => ({ value: `light:${l.id}`, label: l.name, sub: t('Lampe') })),
  ];
  const tv = a.target ? `${a.target.type}:${a.target.id}` : '';
  return html`
    ${status !== 'connected' && html`<${NotConnected} what="Philips Hue" status=${status} />`}
    <${Field} label=${t('Aktion')}><${Select} value=${a.op} onChange=${(v) => patch({ op: v })} options=${tl(HUE_OPS)} /><//>
    ${a.op === 'scene'
    ? html`<${Field} label=${t('Szene')}><${Combo} value=${a.scene} onChange=${(v, it) => patch({ scene: v, sceneName: it.label })}
        items=${(hue?.scenes || []).map((s) => ({ value: s.id, label: s.name, sub: s.group }))} emptyText=${t('Keine Szenen gefunden')} /><//>`
    : html`<${Field} label=${t('Raum, Zone oder Lampe')}><${Combo} value=${tv}
        onChange=${(v, it) => { const [type, id] = v.split(':'); patch({ target: { type, id, name: it.label } }); }}
        items=${targets} emptyText=${t('Keine Lampen gefunden')} /><//>`}
    ${a.op === 'brightness' && html`<${Field} label=${t('Helligkeit')}><${Slider} value=${a.value ?? 100} min=${1} max=${100} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
    ${(a.op === 'brighter' || a.op === 'darker') && html`<${Field} label=${t('Schritt')}><${Slider} value=${a.value ?? 15} min=${5} max=${50} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
    ${a.op === 'color' && html`<${Field} label=${t('Farbe')}><${ColorField} value=${a.color || '#FF8040'} onInput=${(v) => patch({ color: v || '#FFFFFF' })} /><//>
      <div class="swatches">${['#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE', '#007AFF', '#5856D6', '#AF52DE', '#FF2D55', '#FFFFFF']
    .map((c) => html`<button type="button" style=${{ background: c }} onClick=${() => patch({ color: c })} title=${c}></button>`)}</div>`}
    ${a.op === 'temperature' && html`<${Field} label=${t('Farbtemperatur')} hint=${t('kalt ← → warm')}>
      <${Slider} value=${a.value ?? 366} min=${153} max=${500} onInput=${(v) => patch({ value: v })} suffix=" mired" /><//>`}
  `;
}

// ------------------------------------------------------- home assistant
const HA_OPS = [
  { value: 'toggle', label: 'Umschalten' }, { value: 'turn_on', label: 'Einschalten' },
  { value: 'turn_off', label: 'Ausschalten' }, { value: 'service', label: 'Dienst aufrufen' },
];

export function EntityCombo({ value, onChange, filter }) {
  const ha = useHa();
  const items = (ha?.entities || []).filter((e) => !filter || filter(e))
    .map((e) => ({ value: e.id, label: e.name, sub: `${e.id} · ${e.state}` }));
  return html`<${Combo} value=${value} onChange=${onChange} items=${items}
    placeholder=${t('Entität suchen (Name oder ID) …')} emptyText=${t('Keine Entitäten – ist Home Assistant verbunden?')} />`;
}

function HaAction({ a, patch }) {
  const ha = useHa();
  const status = S.runtime?.ha?.status;
  return html`
    ${status !== 'connected' && html`<${NotConnected} what="Home Assistant" status=${status} />`}
    <${Field} label=${t('Aktion')}><${Select} value=${a.op} onChange=${(v) => patch({ op: v })} options=${tl(HA_OPS)} /><//>
    ${a.op === 'service' && html`<${Field} label=${t('Dienst')} hint=${t('z. B. light.turn_on, script.turn_on, notify.mobile_app')}>
      <${TextInput} mono value=${a.service} onInput=${(v) => patch({ service: v })} list="ha-services" placeholder="domain.service" />
      <datalist id="ha-services">${(ha?.services || []).map((s) => html`<option value=${s} />`)}</datalist><//>`}
    <${Field} label=${a.op === 'service' ? t('Entität (optional)') : t('Entität')}>
      <${EntityCombo} value=${a.entity} onChange=${(v, it) => patch({ entity: v, entityName: it.label })} /><//>
    ${a.op === 'turn_on' && (a.entity || '').startsWith('light.') && html`<${Field} label=${t('Helligkeit (optional)')}>
      <${Slider} value=${a.brightness ?? 100} min=${1} max=${100} suffix=" %" onInput=${(v) => patch({ brightness: v })} /><//>`}
    ${a.op === 'service' && html`<${Field} label=${t('Daten (JSON, optional)')}>
      <${TextArea} rows=${3} value=${typeof a.data === 'string' ? a.data : a.data ? JSON.stringify(a.data, null, 1) : ''}
        onInput=${(v) => patch({ data: v })} placeholder='{"brightness_pct": 50}' /><//>`}
  `;
}

// ------------------------------------------------------------------- PC
const PC_OPS = [
  { value: 'hotkey', label: 'Tastenkombination', icon: 'keyboard-outline' },
  { value: 'launch', label: 'Programm / Datei öffnen', icon: 'application-outline' },
  { value: 'url', label: 'Webseite öffnen', icon: 'web' },
  { value: 'text', label: 'Text tippen', icon: 'form-textbox' },
  { value: 'media', label: 'Medientasten', icon: 'play-pause' },
  { value: 'volume', label: 'Lautstärke setzen', icon: 'volume-high' },
  { value: 'mute', label: 'Stumm / Mikro aus', icon: 'microphone-off' },
  { value: 'output', label: 'Tonausgabe wechseln', icon: 'headphones' },
  { value: 'command', label: 'Befehl ausführen', icon: 'console' },
  { value: 'display', label: 'Zweiter Bildschirm', icon: 'monitor-share' },
];
export const AUDIO_TARGETS = [
  { value: 'speaker', label: 'Lautsprecher', icon: 'volume-high' },
  { value: 'mic', label: 'Mikrofon', icon: 'microphone' },
  { value: 'app', label: 'Programm', icon: 'application-outline' },
];
const MUTE_MODES = [
  { value: 'toggle', label: 'umschalten' }, { value: 'mute', label: 'stumm' }, { value: 'unmute', label: 'laut' },
];
const MEDIA = [
  { value: 'playpause', label: 'Play / Pause' }, { value: 'next', label: 'Nächster Titel' },
  { value: 'prev', label: 'Vorheriger Titel' }, { value: 'stop', label: 'Stopp' },
  { value: 'volup', label: 'Lauter' }, { value: 'voldown', label: 'Leiser' }, { value: 'mute', label: 'Stumm' },
];

// ------------------------------------------- single programs, audio outputs
const FOCUS = '__focus'; // the program in the foreground, see server/raspdeck/pc.py

/** Name of the chosen program for labels. */
export function soundAppName(v) {
  if (v.app === FOCUS) return t('Programm vorne');
  return v.appName || v.app || t('Programm');
}

/** Which program? `value` has { app, appName }; onChange gets both. */
export function SoundAppField({ value, onChange }) {
  const front = value.app === FOCUS;
  const pc = S.runtime?.pc || {};
  const known = new Map((pc.recentApps || []).map((r) => [r.id, r.desc || r.exe]));
  (pc.audioApps || []).forEach((x) => known.set(x.id, x.name));
  const playing = pc.audioApps || [];
  const pick = (app, name) => onChange({ app, appName: name || undefined });
  return html`
    <${Field} label=${t('Welches Programm?')}><${Segmented} value=${front ? 'front' : 'app'}
      onChange=${(v) => pick(v === 'front' ? FOCUS : '')}
      options=${[{ value: 'app', label: t('Bestimmtes') }, { value: 'front', label: t('Das im Vordergrund') }]} /><//>
    ${front ? html`<p class="hint">${t('Gilt immer für das Programm, das am PC gerade vorne ist. Praktisch für Spiele: Ein Regler passt für alle.')}</p>` : html`
      <${Field} label=${t('Programm')} hint=${t('Name der Programmdatei, z. B. discord oder spotify.')}>
        <${TextInput} value=${value.app} placeholder="discord" onInput=${(v) => pick(appId(v), known.get(appId(v)))} /><//>
      ${playing.length ? html`<div class="recent-apps"><span class="muted">${t('Gerade mit Ton:')}</span>
        ${playing.map((x) => html`<button type="button" class=${`chip chip-add${x.id === value.app ? ' is-on' : ''}`} title=${x.id}
          onClick=${() => pick(x.id, x.name)}>${I(x.id === value.app ? 'check' : 'plus')}${x.name}</button>`)}</div>`
    : html`<p class="hint">${t('Programme, die am PC gerade Ton ausgeben, erscheinen hier als Vorschlag.')}</p>`}`}
  `;
}

function OutputFields({ a, patch }) {
  const chosen = a.outputs || [];
  const has = (o) => chosen.some((c) => c.id === o.id);
  const online = S.runtime?.pc?.outputs || [];
  const all = [...online, ...chosen.filter((c) => !online.some((o) => o.id === c.id))];
  const toggle = (o) => patch({ outputs: has(o) ? chosen.filter((c) => c.id !== o.id) : [...chosen, { id: o.id, name: o.name }] });
  return html`
    <div class="ui-field"><span class="ui-label">${t('Zwischen welchen Geräten?')}</span>
      ${all.length ? html`<div class="chips">${all.map((o) => html`<button type="button" class=${`chip chip-add${has(o) ? ' is-on' : ''}`}
        aria-pressed=${has(o)} onClick=${() => toggle(o)}>${I(has(o) ? 'check' : 'plus')}${o.name}
        ${!online.includes(o) && html`<small>${t('nicht angeschlossen')}</small>`}</button>`)}</div>`
    : html`<p class="hint">${t('Die Geräte erscheinen hier, sobald die RaspDeck-App am PC verbunden ist.')}</p>`}</div>
    <p class="hint">${chosen.length === 1 ? t('Der Knopf schaltet immer auf dieses Gerät um und leuchtet, solange es aktiv ist.')
    : chosen.length ? t('Jeder Druck schaltet zum nächsten gewählten Gerät. Der Knopf zeigt, welches gerade aktiv ist.')
      : t('Nichts gewählt: Jeder Druck schaltet der Reihe nach durch alle angeschlossenen Geräte.')}</p>`;
}

function PcAction({ a, patch }) {
  const agents = S.runtime?.agents || [];
  const devices = S.config.devices.filter((d) => d.kind === 'desktop');
  return html`
    ${!agents.length && html`<div class="notice notice-soft">${I('monitor-off')}
      <div><strong>${t('Gerade ist kein PC verbunden.')}</strong><div>${t('PC-Aktionen werden von der RaspDeck-Desktop-App ausgeführt. Starte sie auf deinem PC.')}</div></div></div>`}
    <div class="pc-ops">${PC_OPS.map((o) => html`<button type="button" class=${a.op === o.value ? 'is-on' : ''}
      onClick=${() => patch({ op: o.value, ...(o.value === 'volume' && a.op !== 'volume' ? { mode: 'set', value: 50, target: 'speaker' } : {}),
        ...(o.value === 'display' && a.op !== 'display' ? { mode: 'show' } : {}),
        ...(o.value === 'mute' && a.op !== 'mute' ? { mode: 'toggle', target: a.target || 'mic' } : {}) })}>${I(o.icon)}<span>${t(o.label)}</span></button>`)}</div>
    ${a.op === 'hotkey' && html`<${Field} label=${t('Tastenkombination')} hint=${t('Feld anklicken und Kombination drücken. Windows-Taste per Schalter.')}>
      <${HotkeyInput} keys=${a.keys || []} onChange=${(keys) => patch({ keys })} /><//>`}
    ${a.op === 'launch' && html`
      <${Field} label=${t('Programm, Datei oder Ordner')} hint=${t('z. B. {path} – oder ein Explorer-Pfad', { path: 'C:\\Program Files\\OBS\\obs64.exe' })}>
        <div class="row gap"><${TextInput} mono value=${a.path} onInput=${(v) => patch({ path: v })} placeholder=${t('C:\\…\\programm.exe')} />
        ${isDesktop && html`<${Button} icon="folder-open-outline" onClick=${async () => { const p = await desk.pickFile(); if (p) patch({ path: p }); }}>${t('Durchsuchen')}<//>`}</div><//>
      <${Field} label=${t('Argumente (optional)')}><${TextInput} mono value=${a.args} onInput=${(v) => patch({ args: v })} /><//>`}
    ${a.op === 'url' && html`<${Field} label=${t('Adresse')}><${TextInput} mono value=${a.url} onInput=${(v) => patch({ url: v })} placeholder="https://…" /><//>`}
    ${a.op === 'text' && html`<${Field} label="Text" hint=${t('Wird an der aktuellen Cursorposition getippt.')}>
      <${TextArea} mono=${false} rows=${3} value=${a.text} onInput=${(v) => patch({ text: v })} /><//>
      <${Toggle} label=${t('Danach Enter drücken')} value=${a.enter} onChange=${(v) => patch({ enter: v })} />`}
    ${a.op === 'media' && html`<${Field} label=${t('Funktion')}><${Select} value=${a.media || 'playpause'} onChange=${(v) => patch({ media: v })} options=${tl(MEDIA)} /><//>
      ${(a.media === 'volup' || a.media === 'voldown') && html`<${Field} label=${t('Schritte')}><${Slider} value=${a.steps ?? 2} min=${1} max=${10} onInput=${(v) => patch({ steps: v })} /><//>`}`}
    ${(a.op === 'volume' || a.op === 'mute') && html`<${Field} label=${t('Gerät')}>
      <${Segmented} value=${a.target || 'speaker'} onChange=${(v) => patch({ target: v })} options=${tl(AUDIO_TARGETS)} /><//>
      ${a.target === 'app' && html`<${SoundAppField} value=${a} onChange=${patch} />`}`}
    ${a.op === 'output' && html`<${OutputFields} a=${a} patch=${patch} />`}
    ${a.op === 'volume' && html`<${Field} label=${t('Funktion')}><${Segmented} value=${a.mode || 'set'}
        onChange=${(v) => patch({ mode: v, value: v === 'set' ? 50 : 5 })}
        options=${[{ value: 'set', label: t('Fester Wert') }, { value: 'up', label: t('Lauter') }, { value: 'down', label: t('Leiser') }]} /><//>
      ${(a.mode || 'set') === 'set'
    ? html`<${Field} label=${t('Lautstärke')}><${Slider} value=${a.value ?? 50} min=${0} max=${100} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`
    : html`<${Field} label=${t('Schritt')}><${Slider} value=${a.value ?? 5} min=${1} max=${25} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
      <p class="hint">${t('Für stufenloses Regeln: Inhalt „Regler“ mit Quelle „PC-Lautstärke“ verwenden.')}</p>`}
    ${a.op === 'mute' && html`<${Field} label=${t('Funktion')}><${Segmented} value=${a.mode || 'toggle'} onChange=${(v) => patch({ mode: v })}
      options=${[{ value: 'toggle', label: t('Umschalten') }, { value: 'mute', label: t('Stumm') }, { value: 'unmute', label: t('Wieder an') }]} /><//>
      <p class="hint">${t('Der Knopf zeigt den Zustand live an (hervorgehoben = stumm), sobald die Desktop-App verbunden ist.')}</p>`}
    ${a.op === 'command' && html`<${Field} label=${t('Befehl')} hint=${t('Wird über cmd.exe ausgeführt, z. B. shutdown /s /t 60')}>
      <${TextInput} mono value=${a.command} onInput=${(v) => patch({ command: v })} /><//>
      <${Toggle} label=${t('Fenster anzeigen')} value=${a.showWindow} onChange=${(v) => patch({ showWindow: v })} />`}
    ${a.op === 'display' && html`<${Field} label=${t('Funktion')}><${Segmented} value=${a.mode || 'show'} onChange=${(v) => patch({ mode: v })}
        options=${[{ value: 'show', label: t('Zeigen') }, { value: 'stop', label: t('Beenden') }]} /><//>
      ${(a.mode || 'show') === 'show' && html`
        ${agents.length > 0 && html`<${DisplayNotice} />`}
        <p class="hint">${t('Zeigt den zusätzlichen Windows-Bildschirm im Vollbild. Liegt auf der Seite ein Feld „PC-Bildschirm“, erscheint er dort, und nochmaliges Drücken wechselt zwischen Feld und Vollbild.')}</p>
        <${DisplayFields} value=${a} onChange=${patch} />`}`}
    ${a.op !== 'display' && devices.length > 1 && html`<${Field} label=${t('Auf welchem PC?')}>
      <${Select} value=${a.device || 'any'} onChange=${(v) => patch({ device: v })}
        options=${[{ value: 'any', label: t('Alle verbundenen PCs') }, ...devices.map((d) => ({ value: d.id, label: d.name }))]} /><//>`}
  `;
}

const KEY_NAMES = {
  ctrl: 'Strg', shift: 'Umschalt', alt: 'Alt', win: 'Win', space: 'Leertaste', enter: 'Enter', esc: 'Esc',
  backspace: '⌫', delete: 'Entf', tab: 'Tab', up: '↑', down: '↓', left: '←', right: '→', pageup: 'Bild↑',
  pagedown: 'Bild↓', home: 'Pos1', end: 'Ende', insert: 'Einfg', printscreen: 'Druck',
};
const keyName = (k) => (KEY_NAMES[k] ? t(KEY_NAMES[k]) : k.toUpperCase());
const MOD_ORDER = ['ctrl', 'shift', 'alt', 'win'];

function keyFromEvent(e) {
  // letters by the active layout (German QWERTZ: Y/Z), everything else by physical key
  if (e.key && /^[a-zA-Z]$/.test(e.key)) return e.key.toLowerCase();
  const c = e.code;
  if (/^Key[A-Z]$/.test(c)) return c.slice(3).toLowerCase();
  if (/^Digit\d$/.test(c)) return c.slice(5);
  if (/^Numpad\d$/.test(c)) return `num${c.slice(6)}`;
  if (/^F\d{1,2}$/.test(c)) return c.toLowerCase();
  const map = {
    Space: 'space', Enter: 'enter', NumpadEnter: 'enter', Escape: 'esc', Backspace: 'backspace', Delete: 'delete',
    Tab: 'tab', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', PageUp: 'pageup',
    PageDown: 'pagedown', Home: 'home', End: 'end', Insert: 'insert', PrintScreen: 'printscreen', Minus: 'minus',
    Equal: 'plus', Comma: 'comma', Period: 'period', Slash: 'slash', Backslash: 'backslash', BracketLeft: 'bracketleft',
    BracketRight: 'bracketright', Semicolon: 'semicolon', Quote: 'quote', Backquote: 'backquote', IntlBackslash: 'intlbackslash',
    NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummul', NumpadDivide: 'numdiv', NumpadDecimal: 'numdec',
    Pause: 'pause', ScrollLock: 'scrolllock', CapsLock: 'capslock', ContextMenu: 'menu',
  };
  return map[c] || null;
}

export function formatKeys(keys) {
  return (keys || []).map(keyName).join(' + ');
}

function HotkeyInput({ keys, onChange }) {
  const [rec, setRec] = useState(false);
  const mods = keys.filter((k) => MOD_ORDER.includes(k));
  const main = keys.filter((k) => !MOD_ORDER.includes(k));
  const onKeyDown = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(e.key)) return;
    const k = keyFromEvent(e);
    if (!k) return;
    const m = [];
    if (e.ctrlKey) m.push('ctrl');
    if (e.shiftKey) m.push('shift');
    if (e.altKey) m.push('alt');
    if (e.metaKey || mods.includes('win')) m.push('win');
    onChange([...m, k]);
    setRec(false);
    e.currentTarget.blur();
  };
  const toggleWin = (on) => {
    const ms = MOD_ORDER.filter((x) => (x === 'win' ? on : mods.includes(x)));
    onChange([...ms, ...main]);
  };
  return html`<div class="hotkey">
    <button type="button" class=${`hotkey-field${rec ? ' is-rec' : ''}`} onFocus=${() => setRec(true)} onBlur=${() => setRec(false)}
      onKeyDown=${onKeyDown}>
      ${rec ? html`<span class="muted">${t('Drücke die Tastenkombination …')}</span>`
    : keys.length ? keys.map((k) => html`<kbd>${keyName(k)}</kbd>`) : html`<span class="muted">${t('Klicken zum Aufnehmen')}</span>`}
    </button>
    <${Toggle} label="Win" value=${mods.includes('win')} onChange=${toggleWin} />
    ${keys.length > 0 && html`<${IconButton} icon="close" title=${t('Leeren')} onClick=${() => onChange([])} />`}
  </div>`;
}

// ------------------------------------------------------------------ OBS
const OBS_OPS = [
  { value: 'scene', label: 'Szene wechseln' }, { value: 'record', label: 'Aufnahme' },
  { value: 'pause', label: 'Aufnahme pausieren / fortsetzen' }, { value: 'stream', label: 'Stream' },
];
const OBS_MODES = [
  { value: 'toggle', label: 'Umschalten' }, { value: 'start', label: 'Starten' }, { value: 'stop', label: 'Stoppen' },
];

function ObsAction({ a, patch }) {
  const obs = S.runtime?.obs || {};
  const byIndex = !!a.index;
  return html`
    ${obs.status !== 'connected' && html`<${NotConnected} what="OBS" status=${obs.status ? 'error' : undefined} />`}
    <${Field} label=${t('Aktion')}><${Select} value=${a.op} onChange=${(v) => patch({ op: v })} options=${tl(OBS_OPS)} /><//>
    ${a.op === 'scene' && html`
      <${Field} label=${t('Szene wählen nach')}><${Segmented} value=${byIndex ? 'index' : 'name'}
        onChange=${(v) => patch(v === 'index' ? { index: 1, scene: undefined } : { index: undefined })}
        options=${tl([{ value: 'name', label: 'Name' }, { value: 'index', label: 'Position' }])} /><//>
      ${byIndex ? html`<${Field} label=${t('Position in der Szenenliste')} hint=${obs.scenes?.[a.index - 1] ? `${t('Zurzeit:')} ${obs.scenes[a.index - 1]}` : t('Von oben gezählt.')}>
          <${NumberInput} value=${a.index} min=${1} max=${200} onInput=${(v) => patch({ index: Math.max(1, v || 1) })} /><//>`
    : html`<${Field} label=${t('Szene')}><${TextInput} value=${a.scene} onInput=${(v) => patch({ scene: v })} list="obs-scenes" placeholder=${t('Name wie in OBS')} />
          <datalist id="obs-scenes">${(obs.scenes || []).map((s) => html`<option value=${s} />`)}</datalist><//>`}
      <p class="hint">${t('Der Knopf leuchtet, solange die Szene aktiv ist.')}</p>`}
    ${(a.op === 'record' || a.op === 'stream') && html`<${Field} label=${t('Funktion')}>
      <${Segmented} value=${a.mode || 'toggle'} onChange=${(v) => patch({ mode: v })} options=${tl(OBS_MODES)} /><//>
      <p class="hint">${a.op === 'record' ? t('Läuft die Aufnahme, wird der Knopf rot und zeigt die Laufzeit.')
    : t('Läuft der Stream, wird der Knopf rot und zeigt die Laufzeit.')}</p>`}
  `;
}

// ---------------------------------------------------------------- http
function HttpAction({ a, patch }) {
  return html`
    <div class="row gap">
      <div style="width:110px"><${Field} label=${t('Methode')}><${Select} value=${a.method || 'POST'} onChange=${(v) => patch({ method: v })}
        options=${['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m }))} /><//></div>
      <div class="grow"><${Field} label="URL"><${TextInput} mono value=${a.url} onInput=${(v) => patch({ url: v })} placeholder="http://…" /><//></div>
    </div>
    <${Field} label=${t('Header (JSON, optional)')}><${TextArea} rows=${2} value=${typeof a.headers === 'string' ? a.headers : a.headers ? JSON.stringify(a.headers) : ''}
      onInput=${(v) => patch({ headers: v })} placeholder='{"Authorization": "Bearer …"}' /><//>
    ${a.method !== 'GET' && html`<${Field} label="Body (optional)"><${TextArea} rows=${3} value=${a.body} onInput=${(v) => patch({ body: v })} /><//>`}
    <p class="hint">${t('Wird vom Raspberry Pi aus gesendet – ideal für Node-RED, IFTTT u. v. m.')}</p>`;
}

// --------------------------------------------------------------- multi
function MultiAction({ a, patch, depth, exclude }) {
  const steps = a.steps || [];
  const setSteps = (s) => patch({ steps: s });
  const upd = (i, p) => setSteps(steps.map((st, j) => (i === j ? { ...st, ...p } : st)));
  const move = (i, d) => {
    const s = [...steps];
    const [x] = s.splice(i, 1);
    s.splice(i + d, 0, x);
    setSteps(s);
  };
  return html`<div class="multi">
    ${steps.map((st, i) => html`<div class="multi-step" key=${i}>
      <div class="multi-head">
        <span class="multi-num">${i + 1}</span>
        <span class="muted">${t('Warten')}</span>
        <div style="width:110px"><${NumberInput} value=${st.delay || 0} min=${0} max=${60000} step=${100} suffix="ms" onInput=${(v) => upd(i, { delay: v })} /></div>
        <div class="spacer"></div>
        <${IconButton} icon="arrow-up" title=${t('Nach oben')} disabled=${i === 0} onClick=${() => move(i, -1)} />
        <${IconButton} icon="arrow-down" title=${t('Nach unten')} disabled=${i === steps.length - 1} onClick=${() => move(i, 1)} />
        <${IconButton} icon="delete-outline" danger title=${t('Schritt löschen')} onClick=${() => setSteps(steps.filter((_, j) => j !== i))} />
      </div>
      <${ActionEditor} action=${st.action} depth=${depth + 1} exclude=${exclude} onChange=${(act) => upd(i, { action: act })} />
    </div>`)}
    <div class="row gap">
      <${Button} icon="plus" onClick=${() => setSteps([...steps, { delay: steps.length ? 200 : 0, action: { type: 'hue', op: 'toggle' } }])}>${t('Schritt hinzufügen')}<//>
      <${Toggle} label=${t('Bei Fehler abbrechen')} value=${a.stopOnError} onChange=${(v) => patch({ stopOnError: v })} />
    </div>
  </div>`;
}

// ---------------------------------------------------------------- deck
function DeckAction({ a, patch }) {
  return html`
    <${Field} label=${t('Funktion')}><${Select} value=${a.op} onChange=${(v) => patch({ op: v })} options=${[
      { value: 'brightness_up', label: t('Display heller') }, { value: 'brightness_down', label: t('Display dunkler') },
      { value: 'brightness_set', label: t('Helligkeit setzen') }, { value: 'sleep', label: t('Bildschirmschoner starten') },
      { value: 'info', label: t('Info (IP-Adresse) anzeigen') }, { value: 'reload', label: t('Oberfläche neu laden') }]} /><//>
    ${a.op === 'brightness_set' && html`<${Field} label=${t('Helligkeit')}><${Slider} value=${a.value ?? 80} min=${5} max=${100} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
    ${(a.op === 'brightness_up' || a.op === 'brightness_down') && html`<${Field} label=${t('Schritt')}><${Slider} value=${a.value ?? 15} min=${5} max=${50} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
  `;
}

