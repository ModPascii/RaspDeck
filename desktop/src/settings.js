// Persistent app settings (userData/settings.json). Tokens are encrypted with
// Electron's safeStorage (DPAPI on Windows).
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const DEFAULTS = { decks: {}, current: null, autostart: true, hideNoticeShown: false };
let data = null;

function file() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function load() {
  try {
    data = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file(), 'utf8')) };
  } catch {
    data = { ...DEFAULTS, firstRun: true };
  }
  return data;
}

function save() {
  const tmp = `${file()}.tmp`;
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file());
}

function get() {
  return data || load();
}

function set(patch) {
  Object.assign(get(), patch);
  save();
}

function currentDeck() {
  const d = get();
  return d.current ? d.decks[d.current] || null : null;
}

function upsertDeck(info) {
  const d = get();
  const prev = d.decks[info.id] || {};
  d.decks[info.id] = { ...prev, id: info.id, name: info.name, host: info.host, port: info.port, lastSeen: Date.now() };
  save();
  return d.decks[info.id];
}

function setCurrent(id) {
  set({ current: id });
}

function forgetDeck(id) {
  const d = get();
  delete d.decks[id];
  if (d.current === id) d.current = null;
  save();
}

function encrypt(text) {
  if (safeStorage.isEncryptionAvailable()) return `enc:${safeStorage.encryptString(text).toString('base64')}`;
  return `b64:${Buffer.from(text).toString('base64')}`;
}

function decrypt(value) {
  if (!value) return null;
  try {
    if (value.startsWith('enc:')) return safeStorage.decryptString(Buffer.from(value.slice(4), 'base64'));
    if (value.startsWith('b64:')) return Buffer.from(value.slice(4), 'base64').toString();
  } catch {
    return null;
  }
  return null;
}

function tokenFor(id) {
  return decrypt(get().decks[id]?.token);
}

function setToken(id, token) {
  const d = get();
  d.decks[id] = { ...(d.decks[id] || { id }), token: token ? encrypt(token) : undefined };
  save();
}

module.exports = { load, get, set, currentDeck, upsertDeck, setCurrent, forgetDeck, tokenFor, setToken };
