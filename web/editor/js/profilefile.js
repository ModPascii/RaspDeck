// Profile files: the format behind the ready-made templates (web/editor/templates) and shared profiles.
// Pure functions without DOM or network access, so they can be tested with plain Node.
//
//   packProfile()   profile → file: leaves out everything personal and says what it left out
//   readProfile()   text → checked and cleaned file (it may come from a stranger)
//   placeProfile()  file → new profile for this deck, with fresh ids

export const FORMAT = 1;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

const ACTION_FIELDS = ['action', 'longAction', 'action2'];
const SPECIAL_PAGES = ['__back', '__home', '__next', '__prev'];
const PERSONAL_PATH = /[\\/](users|home)[\\/]/i;
const MAX_TEXT = 12 * 1024 * 1024;

const clone = (o) => JSON.parse(JSON.stringify(o));
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => String(v ?? '').trim().slice(0, max);

/** Calls fn for an action and, for multi actions, for every step in it. */
function walkAction(action, fn, depth = 0) {
  if (!isObj(action) || depth > 6) return;
  fn(action);
  if (action.type === 'multi' && Array.isArray(action.steps)) {
    action.steps.forEach((st) => walkAction(st?.action, fn, depth + 1));
  }
}

function eachButton(profile, fn) {
  profile.pages.forEach((page) => page.buttons.forEach((b) => fn(b, page)));
}

function eachAction(profile, fn) {
  eachButton(profile, (b) => ACTION_FIELDS.forEach((k) => walkAction(b[k], (a) => fn(a, b))));
}

/** Every place that can hold a picture: calls fn(value, setter). */
function eachImage(profile, theme, fn) {
  eachButton(profile, (b) => {
    for (const k of ['icon', 'icon2']) {
      if (b[k]?.type === 'image') fn(b[k].value, (v) => { if (v) b[k].value = v; else b[k] = null; });
    }
    if (b.style?.bgImage) fn(b.style.bgImage, (v) => { if (v) b.style.bgImage = v; else delete b.style.bgImage; });
  });
  if (theme?.background?.image) {
    fn(theme.background.image, (v) => {
      if (v) theme.background.image = v;
      else { delete theme.background.image; theme.background.type = 'solid'; }
    });
  }
}

// -------------------------------------------------------------- reports
const incomplete = (a) => {
  switch (a.type) {
    case 'hue': return a.op === 'scene' ? !a.scene : !a.target?.id;
    case 'ha': return a.op === 'service' ? !a.service : !a.entity;
    case 'http': return !a.url;
    case 'profile': return !a.profile;
    case 'pc': return (a.op === 'text' && !a.text) || (a.op === 'launch' && !a.path) || (a.op === 'url' && !a.url)
      || (a.op === 'command' && !a.command)
      || (['volume', 'mute'].includes(a.op) && a.target === 'app' && !a.app);
    default: return false;
  }
};

const widgetIncomplete = (w) => (w?.type === 'sensor' && !w.entity)
  || (w?.type === 'slider' && ((w.source === 'hue' && !w.target?.id) || (w.source === 'ha' && !w.entity)
    || (w.source === 'pc' && w.target === 'app' && !w.app)));

/** Labels of the buttons that still need a lamp, an entity, a text … */
export function openButtons(profile) {
  const out = [];
  eachButton(profile, (b) => {
    let open = widgetIncomplete(b.widget);
    ACTION_FIELDS.forEach((k) => walkAction(b[k], (a) => { open = open || incomplete(a); }));
    if (open) out.push(b.label || '–');
  });
  return out;
}

/** What the profile starts, opens, types or calls – shown before sharing and before taking over a file. */
export function notableActions(profile) {
  const out = [];
  eachAction(profile, (a, b) => {
    let kind = null;
    let value = '';
    if (a.type === 'pc' && a.op === 'command') { kind = 'command'; value = a.command; }
    else if (a.type === 'pc' && a.op === 'launch') { kind = 'launch'; value = [a.path, a.args].filter(Boolean).join(' '); }
    else if (a.type === 'pc' && a.op === 'url') { kind = 'url'; value = a.url; }
    else if (a.type === 'pc' && a.op === 'text') { kind = 'text'; value = a.text; }
    else if (a.type === 'http') { kind = 'http'; value = a.url; }
    if (kind && value) out.push({ kind, value: String(value), label: b.label || '–' });
  });
  return out;
}

/** Action types this version of RaspDeck does not know. */
export function unknownTypes(profile, known) {
  const out = new Set();
  eachAction(profile, (a) => { if (a.type && !known.includes(a.type)) out.add(String(a.type)); });
  return [...out];
}

// ---------------------------------------------------------------- share
/**
 * Turns a profile into a file for others. Lamps, entities, webhooks, typed text and paths into a
 * user folder stay here: they are private and useless elsewhere. `images` lists the pictures to embed.
 */
export function packProfile(source, { theme = null, info = {}, version = '' } = {}) {
  const src = clone(source);
  const profile = { name: src.name, theme: src.theme, grid: src.grid, apps: src.apps || [], pages: src.pages };
  const removed = { home: 0, http: 0, text: 0, path: 0, profile: 0, audio: 0 };
  eachAction(profile, (a) => {
    delete a.device;
    if (a.type === 'hue') {
      if (a.target || a.scene) removed.home += 1;
      delete a.target; delete a.scene; delete a.sceneName;
    } else if (a.type === 'ha') {
      // services carry names, too: script.kinderzimmer, notify.mobile_app_…
      if (a.entity || a.service) removed.home += 1;
      delete a.service; delete a.entity; delete a.entityName; delete a.data;
    } else if (a.type === 'http') {
      if (a.url) removed.http += 1;
      delete a.url; delete a.headers; delete a.body;
    } else if (a.type === 'profile') {
      if (a.profile) removed.profile += 1;
      delete a.profile;
    } else if (a.type === 'pc' && a.op === 'text') {
      if (a.text) removed.text += 1;
      delete a.text;
    } else if (a.type === 'pc' && a.op === 'output') {
      if (a.outputs?.length) removed.audio += 1;
      delete a.outputs;
    } else if (a.type === 'pc') {
      for (const k of ['path', 'args', 'command']) {
        if (PERSONAL_PATH.test(a[k] || '')) { removed.path += 1; delete a[k]; }
      }
    }
  });
  eachButton(profile, (b) => {
    if (b.widget) {
      delete b.widget.device;
      if (['hue', 'ha'].includes(b.widget.source) || b.widget.type === 'sensor') {
        if (b.widget.target || b.widget.entity) removed.home += 1;
        delete b.widget.target; delete b.widget.entity;
      }
    }
    if (['hue', 'ha'].includes(b.status?.source)) { delete b.status; removed.home += 1; }
  });
  const ownTheme = theme && !theme.builtin ? clone(theme) : null;
  const images = new Set();
  eachImage(profile, ownTheme, (v) => images.add(v));
  const file = {
    app: 'raspdeck', kind: 'profile', format: FORMAT, version,
    info: { name: text(info.name || src.name, 40), description: text(info.description, 160), author: text(info.author, 40) },
    profile,
    ...(ownTheme ? { theme: ownTheme } : {}),
  };
  return { file, removed, images: [...images] };
}

/** Puts the pictures into the file: `data` maps picture address → data URL (missing ones are dropped). */
export function embedImages(file, data) {
  const images = {};
  const names = new Map();
  eachImage(file.profile, file.theme, (v, setTo) => {
    if (!data[v]) return setTo(null);
    if (!names.has(v)) {
      names.set(v, `img${names.size + 1}`);
      images[names.get(v)] = data[v];
    }
    return setTo(`embed:${names.get(v)}`);
  });
  if (names.size) file.images = images;
  return file;
}

// ----------------------------------------------------------------- read
// Colors and other style values go straight into CSS. A url() there would load something from outside.
function cleanStyle(o) {
  if (!isObj(o)) return {};
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (k === 'bgImage' || k === 'image') out[k] = String(v);
    else if (typeof v === 'string' && /^[#\w\s.,%()-]{0,80}$/.test(v) && !/(url|image|src|element)\s*\(/i.test(v)) out[k] = v;
  }
  return out;
}

function cleanIcon(icon) {
  if (!isObj(icon) || !['mdi', 'emoji', 'text', 'image'].includes(icon.type) || !icon.value) return null;
  return { type: icon.type, value: String(icon.value).slice(0, 80), ...(icon.fit === 'cover' ? { fit: 'cover' } : {}) };
}

/** Parses a profile file. Throws an Error with a message for the user when it cannot be used. */
export function readProfile(raw) {
  if (String(raw).length > MAX_TEXT) throw new Error('Die Datei ist zu groß');
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('Das ist keine RaspDeck-Profildatei'); }
  if (data?.app === 'raspdeck' && Array.isArray(data.profiles)) {
    throw new Error('Das ist eine komplette Sicherung. Du stellst sie unter Gerät → Sicherung wieder her.');
  }
  if (data?.app !== 'raspdeck' || data.kind !== 'profile' || !Array.isArray(data.profile?.pages)) {
    throw new Error('Das ist keine RaspDeck-Profildatei');
  }
  if (!(Number(data.format) <= FORMAT)) throw new Error('Die Datei stammt aus einer neueren RaspDeck-Version. Bitte zuerst aktualisieren.');

  const p = data.profile;
  const num = (v, lo, hi, def) => (Number.isFinite(Number(v)) && v !== null ? Math.max(lo, Math.min(hi, Math.round(Number(v)))) : def);
  const grid = {
    cols: num(p.grid?.cols, 1, 12, 5), rows: num(p.grid?.rows, 1, 8, 3),
    gap: num(p.grid?.gap, 0, 48, 12), padding: num(p.grid?.padding, 0, 64, 14),
  };
  const pages = p.pages.filter(isObj).slice(0, 40).map((pg, i) => ({
    id: String(pg.id || `page${i}`), name: text(pg.name, 40) || `Seite ${i + 1}`,
    buttons: (Array.isArray(pg.buttons) ? pg.buttons : []).filter(isObj).slice(0, 96).map((b) => {
      const x = num(b.x, 0, grid.cols - 1, 0);
      const y = num(b.y, 0, grid.rows - 1, 0);
      const nb = { ...clone(b), x, y, w: num(b.w, 1, grid.cols - x, 1), h: num(b.h, 1, grid.rows - y, 1),
        label: text(b.label, 48), icon: cleanIcon(b.icon), style: cleanStyle(b.style) };
      if (b.label2) nb.label2 = text(b.label2, 48);
      if (b.icon2) nb.icon2 = cleanIcon(b.icon2);
      nb.action = isObj(b.action) ? nb.action : { type: 'none' };
      return nb;
    }),
  }));
  if (!pages.length) throw new Error('Das Profil in der Datei ist leer');
  const profile = {
    name: text(p.name, 40) || 'Profil', theme: text(p.theme, 60) || 'midnight', grid, pages,
    apps: (Array.isArray(p.apps) ? p.apps : []).map((a) => text(a, 60)).filter(Boolean).slice(0, 30),
  };
  eachAction(profile, (a) => { delete a.device; });
  let theme = null;
  if (isObj(data.theme)) {
    const t = data.theme;
    theme = { ...cleanStyle({ ...t, name: undefined, id: undefined }), name: text(t.name, 40) || 'Design',
      background: cleanStyle(t.background), button: cleanStyle(t.button) };
  }
  // only pictures that travel inside the file, never addresses on the internet
  const images = {};
  for (const [k, v] of Object.entries(isObj(data.images) ? data.images : {})) {
    if (typeof v === 'string' && IMAGE_TYPES.some((m) => v.startsWith(`data:${m};base64,`))
      && /^[A-Za-z0-9+/=]+$/.test(v.slice(v.indexOf(',') + 1))) images[k] = v;
  }
  eachImage(profile, theme, (v, setTo) => {
    const key = String(v).startsWith('embed:') ? String(v).slice(6) : null;
    setTo(key && Object.hasOwn(images, key) ? images[key] : null);
  });
  const info = isObj(data.info) ? data.info : {};
  return {
    id: data.id ? text(data.id, 40) : null,
    info: { name: text(info.name, 40) || profile.name, description: text(info.description, 160),
      author: text(info.author, 40), note: text(info.note, 300), icon: text(info.icon, 60) },
    profile, theme, en: isObj(data.en) ? data.en : {},
  };
}

/** English version of a template: its texts bring their own translation. */
export function translated(tpl, lang) {
  if (lang !== 'en') return tpl;
  const tr = (s) => (typeof tpl.en[s] === 'string' ? tpl.en[s] : s);
  const out = clone(tpl);
  for (const k of ['name', 'description', 'note']) out.info[k] = tr(out.info[k]);
  out.profile.name = tr(out.profile.name);
  out.profile.pages.forEach((p) => { p.name = tr(p.name); });
  eachButton(out.profile, (b) => {
    b.label = tr(b.label);
    if (b.label2) b.label2 = tr(b.label2);
  });
  return out;
}

// ---------------------------------------------------------------- place
/** Pictures (data URLs) of a file that still have to be uploaded to the deck. */
export function fileImages(tpl) {
  const out = new Set();
  eachImage(tpl.profile, tpl.theme, (v) => out.add(v));
  return [...out];
}

/**
 * Builds the new profile. `uid(prefix)` makes ids, `profiles` are the existing ones, `home` is the id of
 * the profile that "back" buttons (profile "__home") lead to, `uploads` maps data URL → address on the deck.
 */
export function placeProfile(tpl, { uid, profiles = [], home = null, uploads = {} }) {
  const { profile: src, theme: srcTheme } = clone({ profile: tpl.profile, theme: tpl.theme });
  eachImage(src, srcTheme, (v, setTo) => setTo(uploads[v] || null));
  const names = new Set(profiles.map((p) => p.name));
  let name = src.name;
  for (let i = 2; names.has(name); i += 1) name = `${src.name.slice(0, 36)} ${i}`;
  const pageIds = new Map(src.pages.map((p) => [p.id, uid('p')]));
  src.pages.forEach((p) => { p.id = pageIds.get(p.id); });
  eachButton(src, (b) => { b.id = uid('b'); });
  eachAction(src, (a) => {
    if (a.type === 'page' && !SPECIAL_PAGES.includes(a.page)) a.page = pageIds.get(a.page) || '__home';
    if (a.type === 'profile') {
      if (a.profile === '__home' && home) a.profile = home;
      else delete a.profile;
    }
  });
  // a program already assigned elsewhere keeps its profile
  const taken = new Set(profiles.flatMap((p) => (p.apps || []).map((a) => a.toLowerCase())));
  const skippedApps = src.apps.filter((a) => taken.has(a.toLowerCase()));
  const theme = srcTheme ? { ...srcTheme, id: uid('theme-'), builtin: false } : null;
  return {
    profile: { ...src, id: uid('prof-'), name, theme: theme ? theme.id : src.theme, apps: src.apps.filter((a) => !skippedApps.includes(a)) },
    theme, skippedApps,
  };
}
