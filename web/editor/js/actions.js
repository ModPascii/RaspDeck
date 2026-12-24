// Action editor: everything a button can do.
import { html, useState, useEffect, clone } from '../../shared/js/core.js';
import { t } from '../../shared/js/i18n.js';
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
  if (!a || a.type === 'none') return 'Keine Aktion';
  const t = ACTION_TYPES.find((x) => x.value === a.type);
  const base = t ? t.label : a.type;
  const label = (list, v) => list.find((x) => x.value === v)?.label;
  let detail = '';
  if (a.type === 'hue') detail = [label(HUE_OPS, a.op), a.op === 'scene' ? a.sceneName : a.target?.name].filter(Boolean).join(' · ');
  else if (a.type === 'ha') detail = [label(HA_OPS, a.op), a.op === 'service' ? a.service : null, a.entityName || a.entity].filter(Boolean).join(' · ');
  else if (a.type === 'pc') {
    if (a.op === 'hotkey') detail = formatKeys(a.keys) || 'Tastenkombination';
    else if (a.op === 'media') detail = label(MEDIA, a.media || 'playpause');
    else if (a.op === 'volume') detail = `${a.target === 'mic' ? 'Mikrofon' : 'Lautstärke'} ${a.mode === 'up' ? `+${a.value ?? 5}` : a.mode === 'down' ? `−${a.value ?? 5}` : `${a.value ?? 50} %`}`;
    else if (a.op === 'mute') detail = `${a.target === 'mic' ? 'Mikrofon' : 'Lautsprecher'} ${label(MUTE_MODES, a.mode || 'toggle')}`;
    else if (a.op === 'display') detail = `Zweiter Bildschirm ${a.mode === 'stop' ? 'beenden' : 'zeigen'}`;
    else detail = label(PC_OPS, a.op) || '';
  } else if (a.type === 'obs') {
    detail = [label(OBS_OPS, a.op), a.op === 'scene' ? (a.index ? `Position ${a.index}` : a.scene) : ['start', 'stop'].includes(a.mode) ? label(OBS_MODES, a.mode) : null].filter(Boolean).join(' · ');
  } else if (a.type === 'page') detail = { __back: 'Zurück', __home: 'Erste Seite', __next: 'Nächste Seite', __prev: 'Vorherige Seite' }[a.page] || '';
  else if (a.type === 'multi') detail = `${(a.steps || []).length} Schritte`;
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
        title=${x.label}>${I(x.icon)}<span>${x.label}</span></button>`)}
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
    if (res.ok) toast('Aktion ausgeführt', 'ok');
    else toast(res.error, 'error');
  } catch (e) {
    toast(e.message, 'error');
  }
}

// ----------------------------------------------------------- navigation
function PageAction({ a, patch }) {
  const prof = currentProfile();
  const options = [
    { group: 'Spezial', options: [
      { value: '__back', label: '← Zurück (vorherige Seite)' },
      { value: '__home', label: '⌂ Erste Seite' },
      { value: '__next', label: '→ Nächste Seite' },
      { value: '__prev', label: '← Vorherige Seite' },
    ] },
    { group: 'Seiten', options: prof.pages.map((p) => ({ value: p.id, label: p.name })) },
  ];
  return html`<${Field} label="Ziel"><${Select} value=${a.page} onChange=${(v) => patch({ page: v })} options=${options} /><//>
    <p class="hint">Tipp: Mit „Ordner anlegen“ im Inspektor entsteht automatisch eine neue Seite mit Zurück-Knopf.</p>`;
}

function ProfileAction({ a, patch }) {
  return html`<${Field} label="Profil">
    <${Select} value=${a.profile} placeholder="Profil wählen" onChange=${(v) => patch({ profile: v })}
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
    <div><strong>${what} ist ${status === 'error' ? 'gerade nicht erreichbar' : 'noch nicht eingerichtet'}.</strong>
      <div>Unter <a href="#" onClick=${(e) => { e.preventDefault(); set({ view: 'integrations' }); }}>Integrationen</a> verbinden.</div></div>
  </div>`;
}

function HueAction({ a, patch }) {
  const hue = useHue();
  const status = S.runtime?.hue?.status;
  const targets = [
    ...(hue?.groups || []).map((g) => ({ value: `grouped_light:${g.id}`, label: g.name,
      sub: g.kind === 'zone' ? 'Zone' : g.kind === 'home' ? 'Alle' : 'Raum' })),
    ...(hue?.lights || []).map((l) => ({ value: `light:${l.id}`, label: l.name, sub: 'Lampe' })),
  ];
  const tv = a.target ? `${a.target.type}:${a.target.id}` : '';
  return html`
    ${status !== 'connected' && html`<${NotConnected} what="Philips Hue" status=${status} />`}
    <${Field} label="Aktion"><${Select} value=${a.op} onChange=${(v) => patch({ op: v })} options=${HUE_OPS} /><//>
    ${a.op === 'scene'
    ? html`<${Field} label="Szene"><${Combo} value=${a.scene} onChange=${(v, it) => patch({ scene: v, sceneName: it.label })}
        items=${(hue?.scenes || []).map((s) => ({ value: s.id, label: s.name, sub: s.group }))} emptyText="Keine Szenen gefunden" /><//>`
    : html`<${Field} label="Raum, Zone oder Lampe"><${Combo} value=${tv}
        onChange=${(v, it) => { const [type, id] = v.split(':'); patch({ target: { type, id, name: it.label } }); }}
        items=${targets} emptyText="Keine Lampen gefunden" /><//>`}
    ${a.op === 'brightness' && html`<${Field} label="Helligkeit"><${Slider} value=${a.value ?? 100} min=${1} max=${100} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
    ${(a.op === 'brighter' || a.op === 'darker') && html`<${Field} label="Schritt"><${Slider} value=${a.value ?? 15} min=${5} max=${50} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
    ${a.op === 'color' && html`<${Field} label="Farbe"><${ColorField} value=${a.color || '#FF8040'} onInput=${(v) => patch({ color: v || '#FFFFFF' })} /><//>
      <div class="swatches">${['#FF3B30', '#FF9500', '#FFCC00', '#34C759', '#00C7BE', '#007AFF', '#5856D6', '#AF52DE', '#FF2D55', '#FFFFFF']
    .map((c) => html`<button type="button" style=${{ background: c }} onClick=${() => patch({ color: c })} title=${c}></button>`)}</div>`}
    ${a.op === 'temperature' && html`<${Field} label="Farbtemperatur" hint="warm ← → kalt">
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
    placeholder="Entität suchen (Name oder ID) …" emptyText="Keine Entitäten – ist Home Assistant verbunden?" />`;
}

function HaAction({ a, patch }) {
  const ha = useHa();
  const status = S.runtime?.ha?.status;
  return html`
    ${status !== 'connected' && html`<${NotConnected} what="Home Assistant" status=${status} />`}
    <${Field} label="Aktion"><${Select} value=${a.op} onChange=${(v) => patch({ op: v })} options=${HA_OPS} /><//>
    ${a.op === 'service' && html`<${Field} label="Dienst" hint="z. B. light.turn_on, script.turn_on, notify.mobile_app">
      <${TextInput} mono value=${a.service} onInput=${(v) => patch({ service: v })} list="ha-services" placeholder="domain.service" />
      <datalist id="ha-services">${(ha?.services || []).map((s) => html`<option value=${s} />`)}</datalist><//>`}
    <${Field} label=${a.op === 'service' ? 'Entität (optional)' : 'Entität'}>
      <${EntityCombo} value=${a.entity} onChange=${(v, it) => patch({ entity: v, entityName: it.label })} /><//>
    ${a.op === 'turn_on' && (a.entity || '').startsWith('light.') && html`<${Field} label="Helligkeit (optional)">
      <${Slider} value=${a.brightness ?? 100} min=${1} max=${100} suffix=" %" onInput=${(v) => patch({ brightness: v })} /><//>`}
    ${a.op === 'service' && html`<${Field} label="Daten (JSON, optional)">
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
  { value: 'command', label: 'Befehl ausführen', icon: 'console' },
  { value: 'display', label: 'Zweiter Bildschirm', icon: 'monitor-share' },
];
const AUDIO_TARGETS = [
  { value: 'speaker', label: 'Lautsprecher', icon: 'volume-high' },
  { value: 'mic', label: 'Mikrofon', icon: 'microphone' },
];
const MUTE_MODES = [
  { value: 'toggle', label: 'umschalten' }, { value: 'mute', label: 'stumm' }, { value: 'unmute', label: 'laut' },
];
const MEDIA = [
  { value: 'playpause', label: 'Play / Pause' }, { value: 'next', label: 'Nächster Titel' },
  { value: 'prev', label: 'Vorheriger Titel' }, { value: 'stop', label: 'Stopp' },
  { value: 'volup', label: 'Lauter' }, { value: 'voldown', label: 'Leiser' }, { value: 'mute', label: 'Stumm' },
];

function PcAction({ a, patch }) {
  const agents = S.runtime?.agents || [];
  const devices = S.config.devices.filter((d) => d.kind === 'desktop');
  return html`
    ${!agents.length && html`<div class="notice notice-soft">${I('monitor-off')}
      <div><strong>Gerade ist kein PC verbunden.</strong><div>PC-Aktionen werden von der RaspDeck-Desktop-App ausgeführt. Starte sie auf deinem PC.</div></div></div>`}
    <div class="pc-ops">${PC_OPS.map((o) => html`<button type="button" class=${a.op === o.value ? 'is-on' : ''}
      onClick=${() => patch({ op: o.value, ...(o.value === 'volume' && a.op !== 'volume' ? { mode: 'set', value: 50, target: 'speaker' } : {}),
        ...(o.value === 'display' && a.op !== 'display' ? { mode: 'show' } : {}),
        ...(o.value === 'mute' && a.op !== 'mute' ? { mode: 'toggle', target: a.target || 'mic' } : {}) })}>${I(o.icon)}<span>${o.label}</span></button>`)}</div>
    ${a.op === 'hotkey' && html`<${Field} label="Tastenkombination" hint="Feld anklicken und Kombination drücken. Windows-Taste per Schalter.">
      <${HotkeyInput} keys=${a.keys || []} onChange=${(keys) => patch({ keys })} /><//>`}
    ${a.op === 'launch' && html`
      <${Field} label="Programm, Datei oder Ordner" hint="z. B. C:\\Program Files\\OBS\\obs64.exe – oder ein Explorer-Pfad">
        <div class="row gap"><${TextInput} mono value=${a.path} onInput=${(v) => patch({ path: v })} placeholder="C:\\…\\programm.exe" />
        ${isDesktop && html`<${Button} icon="folder-open-outline" onClick=${async () => { const p = await desk.pickFile(); if (p) patch({ path: p }); }}>Durchsuchen<//>`}</div><//>
      <${Field} label="Argumente (optional)"><${TextInput} mono value=${a.args} onInput=${(v) => patch({ args: v })} /><//>`}
    ${a.op === 'url' && html`<${Field} label="Adresse"><${TextInput} mono value=${a.url} onInput=${(v) => patch({ url: v })} placeholder="https://…" /><//>`}
    ${a.op === 'text' && html`<${Field} label="Text" hint="Wird an der aktuellen Cursorposition getippt.">
      <${TextArea} mono=${false} rows=${3} value=${a.text} onInput=${(v) => patch({ text: v })} /><//>
      <${Toggle} label="Danach Enter drücken" value=${a.enter} onChange=${(v) => patch({ enter: v })} />`}
    ${a.op === 'media' && html`<${Field} label="Funktion"><${Select} value=${a.media || 'playpause'} onChange=${(v) => patch({ media: v })} options=${MEDIA} /><//>
      ${(a.media === 'volup' || a.media === 'voldown') && html`<${Field} label="Schritte"><${Slider} value=${a.steps ?? 2} min=${1} max=${10} onInput=${(v) => patch({ steps: v })} /><//>`}`}
    ${(a.op === 'volume' || a.op === 'mute') && html`<${Field} label="Gerät">
      <${Segmented} value=${a.target || 'speaker'} onChange=${(v) => patch({ target: v })} options=${AUDIO_TARGETS} /><//>`}
    ${a.op === 'volume' && html`<${Field} label="Funktion"><${Segmented} value=${a.mode || 'set'}
        onChange=${(v) => patch({ mode: v, value: v === 'set' ? 50 : 5 })}
        options=${[{ value: 'set', label: 'Fester Wert' }, { value: 'up', label: 'Lauter' }, { value: 'down', label: 'Leiser' }]} /><//>
      ${(a.mode || 'set') === 'set'
    ? html`<${Field} label="Lautstärke"><${Slider} value=${a.value ?? 50} min=${0} max=${100} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`
    : html`<${Field} label="Schritt"><${Slider} value=${a.value ?? 5} min=${1} max=${25} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
      <p class="hint">Für stufenloses Regeln: Inhalt „Regler“ mit Quelle „PC-Lautstärke“ verwenden.</p>`}
    ${a.op === 'mute' && html`<${Field} label="Funktion"><${Segmented} value=${a.mode || 'toggle'} onChange=${(v) => patch({ mode: v })}
      options=${[{ value: 'toggle', label: 'Umschalten' }, { value: 'mute', label: 'Stumm' }, { value: 'unmute', label: 'Wieder an' }]} /><//>
      <p class="hint">Der Knopf zeigt den Zustand live an (hervorgehoben = stumm), sobald die Desktop-App verbunden ist.</p>`}
    ${a.op === 'command' && html`<${Field} label="Befehl" hint="Wird über cmd.exe ausgeführt, z. B. shutdown /s /t 60">
      <${TextInput} mono value=${a.command} onInput=${(v) => patch({ command: v })} /><//>
      <${Toggle} label="Fenster anzeigen" value=${a.showWindow} onChange=${(v) => patch({ showWindow: v })} />`}
    ${a.op === 'display' && html`<${Field} label="Funktion"><${Segmented} value=${a.mode || 'show'} onChange=${(v) => patch({ mode: v })}
        options=${[{ value: 'show', label: 'Zeigen' }, { value: 'stop', label: 'Beenden' }]} /><//>
      ${(a.mode || 'show') === 'show' && html`
        ${agents.length > 0 && html`<${DisplayNotice} />`}
        <p class="hint">Zeigt den zusätzlichen Windows-Bildschirm im Vollbild. Liegt auf der Seite ein Feld „PC-Bildschirm“, erscheint er dort,
          und nochmaliges Drücken wechselt zwischen Feld und Vollbild.</p>
        <${DisplayFields} value=${a} onChange=${patch} />`}`}
    ${a.op !== 'display' && devices.length > 1 && html`<${Field} label="Auf welchem PC?">
      <${Select} value=${a.device || 'any'} onChange=${(v) => patch({ device: v })}
        options=${[{ value: 'any', label: 'Alle verbundenen PCs' }, ...devices.map((d) => ({ value: d.id, label: d.name }))]} /><//>`}
  `;
}

const KEY_NAMES = {
  ctrl: 'Strg', shift: 'Umschalt', alt: 'Alt', win: 'Win', space: 'Leertaste', enter: 'Enter', esc: 'Esc',
  backspace: '⌫', delete: 'Entf', tab: 'Tab', up: '↑', down: '↓', left: '←', right: '→', pageup: 'Bild↑',
  pagedown: 'Bild↓', home: 'Pos1', end: 'Ende', insert: 'Einfg', printscreen: 'Druck',
};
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
  return (keys || []).map((k) => KEY_NAMES[k] || k.toUpperCase()).join(' + ');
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
      ${rec ? html`<span class="muted">Drücke die Tastenkombination …</span>`
    : keys.length ? keys.map((k) => html`<kbd>${KEY_NAMES[k] || k.toUpperCase()}</kbd>`) : html`<span class="muted">Klicken zum Aufnehmen</span>`}
    </button>
    <${Toggle} label="Win" value=${mods.includes('win')} onChange=${toggleWin} />
    ${keys.length > 0 && html`<${IconButton} icon="close" title="Leeren" onClick=${() => onChange([])} />`}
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

const tr = (options) => options.map((o) => ({ ...o, label: t(o.label) }));

function ObsAction({ a, patch }) {
  const obs = S.runtime?.obs || {};
  const byIndex = !!a.index;
  return html`
    ${obs.status !== 'connected' && html`<${NotConnected} what="OBS" status=${obs.status ? 'error' : undefined} />`}
    <${Field} label=${t('Aktion')}><${Select} value=${a.op} onChange=${(v) => patch({ op: v })} options=${tr(OBS_OPS)} /><//>
    ${a.op === 'scene' && html`
      <${Field} label=${t('Szene wählen nach')}><${Segmented} value=${byIndex ? 'index' : 'name'}
        onChange=${(v) => patch(v === 'index' ? { index: 1, scene: undefined } : { index: undefined })}
        options=${tr([{ value: 'name', label: 'Name' }, { value: 'index', label: 'Position' }])} /><//>
      ${byIndex ? html`<${Field} label=${t('Position in der Szenenliste')} hint=${obs.scenes?.[a.index - 1] ? `${t('Zurzeit:')} ${obs.scenes[a.index - 1]}` : t('Von oben gezählt.')}>
          <${NumberInput} value=${a.index} min=${1} max=${200} onInput=${(v) => patch({ index: Math.max(1, v || 1) })} /><//>`
    : html`<${Field} label=${t('Szene')}><${TextInput} value=${a.scene} onInput=${(v) => patch({ scene: v })} list="obs-scenes" placeholder=${t('Name wie in OBS')} />
          <datalist id="obs-scenes">${(obs.scenes || []).map((s) => html`<option value=${s} />`)}</datalist><//>`}
      <p class="hint">${t('Der Knopf leuchtet, solange die Szene aktiv ist.')}</p>`}
    ${(a.op === 'record' || a.op === 'stream') && html`<${Field} label=${t('Funktion')}>
      <${Segmented} value=${a.mode || 'toggle'} onChange=${(v) => patch({ mode: v })} options=${tr(OBS_MODES)} /><//>
      <p class="hint">${a.op === 'record' ? t('Läuft die Aufnahme, wird der Knopf rot und zeigt die Laufzeit.')
    : t('Läuft der Stream, wird der Knopf rot und zeigt die Laufzeit.')}</p>`}
  `;
}

// ---------------------------------------------------------------- http
function HttpAction({ a, patch }) {
  return html`
    <div class="row gap">
      <div style="width:110px"><${Field} label="Methode"><${Select} value=${a.method || 'POST'} onChange=${(v) => patch({ method: v })}
        options=${['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => ({ value: m, label: m }))} /><//></div>
      <div class="grow"><${Field} label="URL"><${TextInput} mono value=${a.url} onInput=${(v) => patch({ url: v })} placeholder="http://…" /><//></div>
    </div>
    <${Field} label="Header (JSON, optional)"><${TextArea} rows=${2} value=${typeof a.headers === 'string' ? a.headers : a.headers ? JSON.stringify(a.headers) : ''}
      onInput=${(v) => patch({ headers: v })} placeholder='{"Authorization": "Bearer …"}' /><//>
    ${a.method !== 'GET' && html`<${Field} label="Body (optional)"><${TextArea} rows=${3} value=${a.body} onInput=${(v) => patch({ body: v })} /><//>`}
    <p class="hint">Wird vom Raspberry Pi aus gesendet – ideal für Node-RED, IFTTT u. v. m.</p>`;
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
        <span class="muted">Warten</span>
        <div style="width:110px"><${NumberInput} value=${st.delay || 0} min=${0} max=${60000} step=${100} suffix="ms" onInput=${(v) => upd(i, { delay: v })} /></div>
        <div class="spacer"></div>
        <${IconButton} icon="arrow-up" title="Nach oben" disabled=${i === 0} onClick=${() => move(i, -1)} />
        <${IconButton} icon="arrow-down" title="Nach unten" disabled=${i === steps.length - 1} onClick=${() => move(i, 1)} />
        <${IconButton} icon="delete-outline" danger title="Schritt löschen" onClick=${() => setSteps(steps.filter((_, j) => j !== i))} />
      </div>
      <${ActionEditor} action=${st.action} depth=${depth + 1} exclude=${exclude} onChange=${(act) => upd(i, { action: act })} />
    </div>`)}
    <div class="row gap">
      <${Button} icon="plus" onClick=${() => setSteps([...steps, { delay: steps.length ? 200 : 0, action: { type: 'hue', op: 'toggle' } }])}>Schritt hinzufügen<//>
      <${Toggle} label="Bei Fehler abbrechen" value=${a.stopOnError} onChange=${(v) => patch({ stopOnError: v })} />
    </div>
  </div>`;
}

// ---------------------------------------------------------------- deck
function DeckAction({ a, patch }) {
  return html`
    <${Field} label="Funktion"><${Select} value=${a.op} onChange=${(v) => patch({ op: v })} options=${[
      { value: 'brightness_up', label: 'Display heller' }, { value: 'brightness_down', label: 'Display dunkler' },
      { value: 'brightness_set', label: 'Helligkeit setzen' }, { value: 'sleep', label: 'Bildschirmschoner starten' },
      { value: 'info', label: 'Info (IP-Adresse) anzeigen' }, { value: 'reload', label: 'Oberfläche neu laden' }]} /><//>
    ${a.op === 'brightness_set' && html`<${Field} label="Helligkeit"><${Slider} value=${a.value ?? 80} min=${5} max=${100} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
    ${(a.op === 'brightness_up' || a.op === 'brightness_down') && html`<${Field} label="Schritt"><${Slider} value=${a.value ?? 15} min=${5} max=${50} suffix=" %" onInput=${(v) => patch({ value: v })} /><//>`}
  `;
}

