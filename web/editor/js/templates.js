// Ready-made profiles: choose a template or a file from someone else, look at it, take it over – and share your own.
import { html, useState, useEffect, DeckGrid, DeckSurface, findTheme, clone, uid } from '../../shared/js/core.js';
import { t, getLang } from '../../shared/js/i18n.js';
import { S, update, select, currentProfile, toast } from './store.js';
import { Button, Field, TextInput, TextArea, Toggle, Modal, I } from './ui.js';
import { ACTION_TYPES } from './actions.js';
import { uploadImage } from './iconpicker.js';
import {
  IMAGE_TYPES, readProfile, translated, placeProfile, fileImages, packProfile, embedImages,
  notableActions, openButtons, unknownTypes,
} from './profilefile.js';

const BASE = '/editor/templates/';
const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m);
const knownTypes = () => ACTION_TYPES.map((x) => x.value);

let cache = null;
async function loadTemplates() {
  if (cache) return cache;
  const get = async (name) => {
    const res = await fetch(BASE + name);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  };
  const ids = await (await get('index.json')).json();
  const list = await Promise.all(ids.map(async (id) => readProfile(await (await get(`${id}.json`)).text())));
  // a template may use actions that this version does not have
  cache = list.filter((tpl) => !unknownTypes(tpl.profile, knownTypes()).length);
  return cache;
}

// ------------------------------------------------------------- preview
// Example values, so that the preview looks like a deck in use.
const SAMPLE = {
  'pc:volume': { on: false, value: 60, bar: 60, text: '60 %' },
  'pc:media': { on: true, playing: true, title: 'Song', artist: 'Artist', text: 'Song' },
  'pc:load': { cpu: 24, ram: 48, gpu: 61 },
  calendar: { events: [] },
};

function ProfilePreview({ tpl, pageIndex = 0, width }) {
  const theme = tpl.theme || findTheme(S.config, tpl.profile.theme);
  const page = tpl.profile.pages[pageIndex] || tpl.profile.pages[0];
  const scale = width / 800;
  return html`<div class="tpl-preview" style=${{ width: `${width}px`, height: `${480 * scale}px` }}>
    <div class="device-screen" style=${{ width: '800px', height: '480px', transform: `scale(${scale})` }}>
      <${DeckSurface} theme=${theme}>
        <div class="deck-root"><div class="deck-page">
          <${DeckGrid} profile=${tpl.profile} page=${page} theme=${theme} states=${SAMPLE} lang=${getLang()} />
        </div></div>
      <//>
    </div>
  </div>`;
}

// ---------------------------------------------------------------- take over
function freeCell(page, grid) {
  const used = new Set();
  page.buttons.forEach((b) => {
    for (let x = b.x; x < b.x + b.w; x++) for (let y = b.y; y < b.y + b.h; y++) used.add(`${x},${y}`);
  });
  for (let y = 0; y < grid.rows; y++) for (let x = 0; x < grid.cols; x++) if (!used.has(`${x},${y}`)) return { x, y };
  return null;
}

async function dataUrlToFile(url) {
  const blob = await (await fetch(url)).blob();
  return new File([blob], `image.${blob.type.split('/')[1]}`, { type: blob.type });
}

async function takeOver(tpl, { link }) {
  const uploads = {};
  for (const img of fileImages(tpl)) uploads[img] = (await uploadImage(await dataUrlToFile(img))).url;
  const from = currentProfile();
  const placed = placeProfile(tpl, { uid, profiles: S.config.profiles, home: from.id, uploads });
  if (placed.theme) update('themes', (list) => { list.push(placed.theme); });
  update('profiles', (profiles) => {
    profiles.push(placed.profile);
    const prof = profiles.find((p) => p.id === from.id);
    const cell = link && prof && freeCell(prof.pages[0], prof.grid);
    if (cell) {
      prof.pages[0].buttons.push({ id: uid('b'), ...cell, w: 1, h: 1, label: placed.profile.name,
        icon: { type: 'mdi', value: tpl.info.icon || 'account-switch-outline' }, style: {},
        action: { type: 'profile', profile: placed.profile.id } });
    }
  });
  select({ profile: placed.profile.id, page: null, button: null });
  toast(fill(t('Profil „{name}“ angelegt'), { name: placed.profile.name }), 'ok');
}

// --------------------------------------------------------------- dialogs
const KIND_ICONS = { command: 'console', launch: 'application-outline', url: 'web', text: 'form-textbox', http: 'webhook' };
const kindLabel = (k) => ({ command: t('Befehl'), launch: t('Programm'), url: t('Webseite'), text: t('Text'), http: t('Webhook') }[k]);

function ActionList({ items }) {
  return html`<ul class="tpl-actions">${items.map((x) => html`<li>${I(KIND_ICONS[x.kind])}
    <span><strong>${x.label}</strong> · ${kindLabel(x.kind)}</span><code>${x.value}</code></li>`)}</ul>`;
}

export function TemplatesModal({ onClose }) {
  const [list, setList] = useState(cache);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(null); // { tpl, foreign }
  const load = () => { setErr(null); loadTemplates().then(setList).catch((e) => setErr(e.message)); };
  useEffect(() => { if (!list) load(); }, []);

  const openFile = async (file) => {
    if (!file) return;
    try {
      setOpen({ tpl: readProfile(await file.text()), foreign: true });
    } catch (e) {
      toast(t(e.message), 'error');
    }
  };
  if (open) return html`<${TemplateDetail} ...${open} onBack=${() => setOpen(null)} onClose=${onClose} />`;

  return html`<${Modal} title=${t('Vorlagen')} wide onClose=${onClose} footer=${html`
      <span class="muted grow">${t('Du hast eine Profildatei bekommen?')}</span>
      <label class="ui-btn">${I('upload')}<span>${t('Datei öffnen …')}</span>
        <input type="file" accept="application/json,.json" hidden onChange=${(e) => { openFile(e.currentTarget.files[0]); e.currentTarget.value = ''; }} /></label>`}>
    <p class="muted tpl-intro">${t('Fertige Profile zum Übernehmen. Deine bisherigen Profile bleiben, wie sie sind.')}</p>
    ${err && html`<div class="notice">${I('alert-circle-outline')}<div>${t('Die Vorlagen konnten nicht geladen werden.')} ${err}
      <div><${Button} small onClick=${load}>${t('Erneut versuchen')}<//></div></div></div>`}
    ${!list && !err && html`<p class="muted">${t('Lade …')}</p>`}
    <div class="tpl-grid">
      ${(list || []).map((raw) => {
    const tpl = translated(raw, getLang());
    return html`<button type="button" class="tpl-card" key=${tpl.id} onClick=${() => setOpen({ tpl })}>
          <${ProfilePreview} tpl=${tpl} width=${376} />
          <span class="tpl-card-text">${I(tpl.info.icon)}<span><strong>${tpl.info.name}</strong><small>${tpl.info.description}</small></span></span>
        </button>`;
  })}
    </div>
  <//>`;
}

function TemplateDetail({ tpl, foreign, onBack, onClose }) {
  const [pageIndex, setPageIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const from = currentProfile();
  const canLink = !!freeCell(from.pages[0], from.grid);
  const [link, setLink] = useState(canLink && !tpl.profile.apps.length);
  const notable = foreign ? notableActions(tpl.profile) : [];
  const unknown = unknownTypes(tpl.profile, knownTypes());
  const open = openButtons(clone(placeProfile(tpl, { uid, home: from.id }).profile));
  const apply = async () => {
    setBusy(true);
    try {
      await takeOver(tpl, { link });
      onClose();
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };
  return html`<${Modal} title=${tpl.info.name} wide onClose=${onClose} footer=${html`
      <${Button} icon="arrow-left" onClick=${onBack}>${t('Zurück')}<//>
      <div class="spacer"></div>
      <${Button} kind="primary" icon="check" busy=${busy} onClick=${apply}>${t('Übernehmen')}<//>`}>
    <p class="tpl-intro">${tpl.info.description}${tpl.info.author && html` <span class="muted">${fill(t('Von {name}'), { name: tpl.info.author })}</span>`}</p>
    <div class="tpl-stage"><${ProfilePreview} tpl=${tpl} pageIndex=${pageIndex} width=${560} /></div>
    ${tpl.profile.pages.length > 1 && html`<div class="ui-seg tpl-pages">${tpl.profile.pages.map((p, i) => html`<button type="button"
      class=${i === pageIndex ? 'is-on' : ''} onClick=${() => setPageIndex(i)}><span>${p.name}</span></button>`)}</div>`}
    ${notable.length > 0 && html`<div class="notice">${I('shield-alert-outline')}<div>
      <strong>${t('Diese Knöpfe starten, öffnen oder tippen etwas auf deinem PC:')}</strong>
      <${ActionList} items=${notable} />
      <div>${t('Übernimm das Profil nur, wenn du der Quelle vertraust.')}</div></div></div>`}
    ${unknown.length > 0 && html`<div class="notice notice-soft">${I('update')}<div>
      ${t('Einige Knöpfe brauchen eine neuere RaspDeck-Version und tun vorerst nichts.')}</div></div>`}
    ${open.length > 0 && html`<div class="notice notice-soft">${I('tune-vertical')}<div>
      ${t('Danach noch zuordnen:')} <strong>${open.join(', ')}</strong></div></div>`}
    ${tpl.info.note && html`<p class="hint">${tpl.info.note}</p>`}
    ${tpl.profile.apps.length > 0 && html`<p class="hint">${fill(t('Erscheint von selbst, wenn dieses Programm am PC vorne ist: {apps}'), { apps: tpl.profile.apps.join(', ') })}</p>`}
    ${canLink && html`<${Toggle} label=${fill(t('Knopf zum Wechseln in „{name}“ anlegen'), { name: from.name })}
      hint=${fill(t('Auf der Seite „{page}“, im ersten freien Feld'), { page: from.pages[0].name })} value=${link} onChange=${setLink} />`}
  <//>`;
}

// ----------------------------------------------------------------- share
async function toDataUrl(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  const blob = await res.blob();
  if (IMAGE_TYPES.includes(blob.type) && blob.size < 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  // SVG can carry scripts and big photos blow up the file: draw both as a plain picture
  const src = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const w = img.naturalWidth || 256;
    const h = img.naturalHeight || 256;
    const k = blob.type === 'image/svg+xml' ? 256 / Math.max(w, h) : Math.min(1, 1280 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * k));
    canvas.height = Math.max(1, Math.round(h * k));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.9);
  } finally {
    URL.revokeObjectURL(src);
  }
}

export function ShareModal({ prof, onClose }) {
  const [name, setName] = useState(prof.name);
  const [description, setDescription] = useState('');
  const [author, setAuthor] = useState('');
  const [busy, setBusy] = useState(false);
  const theme = (S.config.themes || []).find((x) => x.id === prof.theme) || null;
  const pack = () => packProfile(prof, { theme, version: S.runtime?.version || '', info: { name, description, author } });
  const { file, removed, images } = pack();
  const visible = notableActions(file.profile);
  const left = [
    removed.home && fill(t('{n}× Hue und Home Assistant (Lampen, Szenen, Entitäten)'), { n: removed.home }),
    removed.http && fill(t('{n}× Webhook-Adressen samt Zugangsdaten'), { n: removed.http }),
    removed.text && fill(t('{n}× Texte zum Eintippen'), { n: removed.text }),
    removed.path && fill(t('{n}× Pfade in deinem Benutzerordner'), { n: removed.path }),
    removed.profile && fill(t('{n}× Wechsel zu anderen Profilen'), { n: removed.profile }),
  ].filter(Boolean);
  const save = async () => {
    setBusy(true);
    try {
      const data = {};
      for (const url of images) data[url] = await toDataUrl(url).catch(() => null);
      const out = embedImages(pack().file, data);
      const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `raspdeck-${name.trim().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'profil'}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast(t('Profildatei gespeichert'), 'ok');
      onClose();
    } catch (e) {
      toast(e.message, 'error');
      setBusy(false);
    }
  };
  return html`<${Modal} title=${fill(t('„{name}“ teilen'), { name: prof.name })} onClose=${onClose} footer=${html`
      <${Button} onClick=${onClose}>${t('Abbrechen')}<//>
      <${Button} kind="primary" icon="download" busy=${busy} disabled=${!name.trim()} onClick=${save}>${t('Datei speichern')}<//>`}>
    <p class="muted tpl-intro">${t('Speichert dieses Profil als Datei, z. B. für Discord. Andere öffnen sie unter „Vorlagen“.')}</p>
    <${Field} label=${t('Name')}><${TextInput} value=${name} onInput=${(v) => setName(v.slice(0, 40))} /><//>
    <${Field} label=${t('Beschreibung (optional)')}><${TextArea} mono=${false} rows=${2} value=${description} onInput=${(v) => setDescription(v.slice(0, 160))} /><//>
    <${Field} label=${t('Dein Name (optional)')}><${TextInput} value=${author} onInput=${(v) => setAuthor(v.slice(0, 40))} /><//>
    ${left.length > 0 && html`<div class="notice notice-ok">${I('shield-check-outline')}<div><strong>${t('Bleibt bei dir:')}</strong>
      <ul class="tpl-list">${left.map((x) => html`<li>${x}</li>`)}</ul></div></div>`}
    ${visible.length > 0 && html`<div class="notice notice-soft">${I('eye-outline')}<div><strong>${t('Steht für andere lesbar in der Datei:')}</strong>
      <${ActionList} items=${visible} /></div></div>`}
    ${visible.length === 0 && html`<p class="hint">${t('Beschriftungen, Symbole, Bilder, Tastenkürzel und das Design kommen mit.')}</p>`}
  <//>`;
}
