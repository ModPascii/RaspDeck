// Editor state: connection, config (with debounced saving + undo), selection.
import { useEffect, useReducer, clone } from '../../shared/js/core.js';
import { setLang, t } from '../../shared/js/i18n.js';

const desk = window.raspdeckDesktop || null;
export const isDesktop = !!desk;
export { desk };

const listeners = new Set();
export const S = {
  auth: 'unknown',        // unknown | ok | needed
  info: null,             // /api/info
  conn: 'connecting',     // connecting | open | closed
  config: null,
  runtime: null,
  states: {},
  view: 'buttons',        // buttons | themes | integrations | device
  sel: { profile: null, page: null, button: null },
  saving: 'idle',         // idle | pending | saving | saved | error
  toast: null,
  followDeck: false,
};

export function notify() {
  listeners.forEach((fn) => fn());
}

export function set(patch) {
  Object.assign(S, patch);
  notify();
}

export function useStore() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    listeners.add(force);
    return () => listeners.delete(force);
  }, []);
  return S;
}

export function toast(text, level = 'info') {
  const id = Date.now();
  set({ toast: { text, level, id } });
  setTimeout(() => { if (S.toast?.id === id) set({ toast: null }); }, level === 'error' ? 5000 : 2800);
}

// ------------------------------------------------------------------ token
const tokenKey = (deckId) => `raspdeck.token.${deckId || 'default'}`;
let token = null;
export async function loadToken(deckId) {
  if (desk?.getToken) token = await desk.getToken();
  if (!token) token = localStorage.getItem(tokenKey(deckId)) || localStorage.getItem(tokenKey());
  return token;
}
export function saveToken(deckId, value) {
  token = value;
  localStorage.setItem(tokenKey(deckId), value);
}
export function clearToken(deckId) {
  token = null;
  localStorage.removeItem(tokenKey(deckId));
}

// -------------------------------------------------------------------- api
export async function api(method, path, body, { raw = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(path, { method, headers, body: payload });
  if (res.status === 401) {
    set({ auth: 'needed' });
    throw new Error(t('Nicht gekoppelt'));
  }
  if (raw) return res;
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw Object.assign(new Error(data?.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

// --------------------------------------------------------------- websocket
let ws = null;
let wsTimer = null;
export function connectWs() {
  if (ws) return;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}/ws?role=editor${token ? `&token=${encodeURIComponent(token)}` : ''}`;
  let delay = 800;
  const open = () => {
    set({ conn: 'connecting' });
    ws = new WebSocket(url);
    ws.onopen = () => { delay = 800; set({ conn: 'open' }); };
    ws.onmessage = (ev) => {
      try { onMessage(JSON.parse(ev.data)); } catch (e) { console.error(e); }
    };
    ws.onclose = (ev) => {
      ws = null;
      set({ conn: 'closed' });
      if (ev.code === 4001) {
        set({ auth: 'needed' });
        return;
      }
      wsTimer = setTimeout(open, delay);
      delay = Math.min(delay * 1.6, 6000);
    };
  };
  open();
}

export function wsSend(msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function onMessage(msg) {
  switch (msg.type) {
    case 'hello':
      acceptConfig(msg.config, true);
      set({ runtime: msg.runtime, states: msg.states || {} });
      break;
    case 'config':
      acceptConfig(msg.config);
      break;
    case 'runtime':
      set({ runtime: msg.runtime });
      if (S.followDeck && msg.runtime?.deckView?.page) followDeck(msg.runtime.deckView);
      break;
    case 'states': {
      const n = { ...S.states };
      for (const [k, v] of Object.entries(msg.states)) {
        if (v == null) delete n[k];
        else n[k] = v;
      }
      set({ states: n });
      break;
    }
    case 'update':
      if (S.runtime) set({ runtime: { ...S.runtime, update: msg.update } });
      break;
    case 'feedback':
      if (!msg.ok && msg.error) toast(msg.error, 'error');
      break;
    default:
  }
}

function followDeck(dv) {
  if (dv.profile !== S.sel.profile || dv.page !== S.sel.page) {
    set({ sel: { profile: dv.profile, page: dv.page, button: null } });
  }
}

// -------------------------------------------------------------- config
const dirty = new Set();
let saveTimer = null;
let saving = false;

function acceptConfig(cfg, force = false) {
  if (!force && (dirty.size || saving)) return; // local edits win until saved
  setLang(cfg?.deck?.language);
  S.config = cfg;
  fixSelection();
  notify();
}

function fixSelection() {
  const cfg = S.config;
  if (!cfg) return;
  const sel = { ...S.sel };
  const prof = cfg.profiles.find((p) => p.id === sel.profile)
    || cfg.profiles.find((p) => p.id === cfg.deck.activeProfile) || cfg.profiles[0];
  sel.profile = prof.id;
  const page = prof.pages.find((p) => p.id === sel.page) || prof.pages[0];
  sel.page = page.id;
  if (sel.button && !page.buttons.some((b) => b.id === sel.button)) sel.button = null;
  S.sel = sel;
}

// undo stack: snapshots of whole top-level keys
const undoStack = [];
let lastUndoPush = { key: null, t: 0 };

export function update(key, fn, { coalesce = false } = {}) {
  const now = Date.now();
  if (!(coalesce && lastUndoPush.key === key && now - lastUndoPush.t < 900)) {
    undoStack.push({ key, value: clone(S.config[key]) });
    if (undoStack.length > 60) undoStack.shift();
  }
  lastUndoPush = { key, t: now };
  const draft = clone(S.config[key]);
  const res = fn(draft);
  S.config = { ...S.config, [key]: res === undefined ? draft : res };
  if (key === 'deck') setLang(S.config.deck.language);
  fixSelection();
  markDirty(key);
  notify();
}

export function canUndo() {
  return undoStack.length > 0;
}

export function undo() {
  const snap = undoStack.pop();
  if (!snap) return;
  S.config = { ...S.config, [snap.key]: snap.value };
  fixSelection();
  markDirty(snap.key);
  notify();
}

function markDirty(key) {
  dirty.add(key);
  S.saving = 'pending';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 350);
}

async function flush() {
  if (saving) {
    saveTimer = setTimeout(flush, 200);
    return;
  }
  if (!dirty.size) return;
  const patch = {};
  for (const k of dirty) patch[k] = S.config[k];
  dirty.clear();
  saving = true;
  set({ saving: 'saving' });
  try {
    await api('PATCH', '/api/config', patch);
    saving = false;
    set({ saving: dirty.size ? 'pending' : 'saved' });
  } catch (e) {
    saving = false;
    for (const k of Object.keys(patch)) dirty.add(k);
    set({ saving: 'error' });
    toast(t('Speichern fehlgeschlagen: {error}', { error: e.message }), 'error');
    saveTimer = setTimeout(flush, 3000);
  }
}

// ------------------------------------------------------------- selection
export function currentProfile() {
  return S.config?.profiles.find((p) => p.id === S.sel.profile) || S.config?.profiles[0];
}
export function currentPage() {
  const prof = currentProfile();
  return prof?.pages.find((p) => p.id === S.sel.page) || prof?.pages[0];
}
export function currentButton() {
  return currentPage()?.buttons.find((b) => b.id === S.sel.button) || null;
}
export function select(patch) {
  set({ sel: { ...S.sel, ...patch } });
  if ((patch.page || patch.profile) && S.followDeck) {
    wsSend({ type: 'nav', profile: S.sel.profile, page: S.sel.page });
  }
}

/** Mutates the currently selected button (or a button by id) inside profiles. */
export function updateButton(buttonId, fn, opts) {
  update('profiles', (profiles) => {
    for (const prof of profiles) {
      for (const page of prof.pages) {
        const b = page.buttons.find((x) => x.id === buttonId);
        if (b) fn(b, page, prof);
      }
    }
  }, opts);
}

export function updatePage(fn, opts) {
  const { profile, page } = S.sel;
  update('profiles', (profiles) => {
    const prof = profiles.find((p) => p.id === profile);
    const pg = prof?.pages.find((p) => p.id === page);
    if (pg) fn(pg, prof);
  }, opts);
}

export function updateProfile(fn, opts) {
  const { profile } = S.sel;
  update('profiles', (profiles) => {
    const prof = profiles.find((p) => p.id === profile);
    if (prof) fn(prof, profiles);
  }, opts);
}
