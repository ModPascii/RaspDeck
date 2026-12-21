// Local start page: find decks in the network or enter an address.
const api = window.raspdeckStart;
const $ = (id) => document.getElementById(id);
const DECK_ICON = '<svg viewBox="0 0 24 24"><path d="M4 4h4v4H4V4m6 0h4v4h-4V4m6 0h4v4h-4V4M4 10h4v4H4v-4m6 0h4v4h-4v-4m6 0h4v4h-4v-4M4 16h4v4H4v-4m6 0h4v4h-4v-4m6 0h4v4h-4v-4Z"/></svg>';

let state = null;
let busy = false;

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function deckItem(d, { known = false } = {}) {
  const li = el('li', 'deck');
  const ico = el('div', 'ico');
  ico.innerHTML = DECK_ICON;
  const meta = el('div', 'meta');
  const name = el('div', 'name', d.name || 'RaspDeck');
  name.append(el('span', d.paired ? 'badge' : 'badge new', d.paired ? 'Gekoppelt' : 'Neu'));
  const sub = [d.hostname && d.hostname !== d.host ? d.hostname : null, `${d.host}:${d.port}`, d.version ? `v${d.version}` : null].filter(Boolean).join(' · ');
  meta.append(name, el('div', 'sub', sub));
  li.append(ico, meta);
  if (known) {
    const del = el('button', 'icon-btn', 'Entfernen');
    del.type = 'button';
    del.title = 'Deck vergessen';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      await api.forget(d.id);
      await refreshState();
    });
    li.append(del);
  }
  li.addEventListener('click', () => connect({ host: d.host, port: d.port }));
  return li;
}

async function connect(address) {
  if (busy) return;
  busy = true;
  $('error').hidden = true;
  document.body.style.cursor = 'progress';
  const res = await api.connect(address);
  busy = false;
  document.body.style.cursor = '';
  if (!res.ok) {
    $('error').textContent = res.error || 'Verbindung fehlgeschlagen';
    $('error').hidden = false;
  }
}

let found = [];
async function scan() {
  const btn = $('scan');
  btn.disabled = true;
  btn.querySelector('.spinner').hidden = false;
  btn.querySelector('.label').textContent = 'Suche …';
  $('empty').hidden = true;
  found = await api.discover();
  btn.disabled = false;
  btn.querySelector('.spinner').hidden = true;
  btn.querySelector('.label').textContent = 'Erneut suchen';
  renderFound();
  renderKnown();
}

function renderFound() {
  const list = $('decks');
  list.replaceChildren(...found.map((d) => deckItem(d)));
  $('empty').hidden = found.length > 0;
}

function renderKnown() {
  const ids = new Set(found.map((d) => d.id));
  const known = (state?.decks || []).filter((d) => !ids.has(d.id)).sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
  $('known').replaceChildren(...known.map((d) => deckItem(d, { known: true })));
  $('known-wrap').hidden = known.length === 0;
}

function renderUpdate(u) {
  const text = {
    dev: 'Entwicklungsversion',
    checking: 'Suche nach Updates …',
    none: 'Aktuell',
    downloading: `Update ${u.version || ''} wird geladen${u.progress ? ` (${u.progress} %)` : ''} …`,
    downloaded: `Update ${u.version} bereit – wird beim Beenden installiert`,
    error: 'Update-Suche fehlgeschlagen',
    store: 'Updates kommen automatisch über den Microsoft Store',
  }[u.state] || '';
  $('update-text').textContent = text;
  $('update').hidden = !state?.packaged || state?.store;
  $('update').disabled = u.state === 'checking' || u.state === 'downloading';
}

async function refreshState() {
  state = await api.state();
  $('version').textContent = `v${state.version}`;
  $('autostart').checked = state.autostart;
  // Store version: Windows manages the startup task (Settings → Apps → Startup)
  $('autostart').closest('label').hidden = !!state.store;
  renderKnown();
  renderUpdate(state.update || {});
}

async function init() {
  const params = new URLSearchParams(location.search);
  await refreshState();
  const offlineId = params.get('offline');
  if (offlineId) {
    const d = state.decks.find((x) => x.id === offlineId);
    $('offline').hidden = false;
    if (d) $('offline-text').textContent = `„${d.name}“ unter ${d.host}:${d.port} antwortet nicht. RaspDeck sucht es im Netzwerk …`;
    $('retry').addEventListener('click', () => d && connect({ host: d.host, port: d.port }));
  }
  $('scan').addEventListener('click', scan);
  $('manual').addEventListener('submit', (e) => {
    e.preventDefault();
    connect($('address').value);
  });
  $('autostart').addEventListener('change', (e) => api.setAutostart(e.currentTarget.checked));
  $('update').addEventListener('click', async () => renderUpdate((await api.checkUpdates()) || {}));
  api.onUpdate(renderUpdate);
  await scan();
  // The deck we lost is reachable again (maybe under a new address) → reconnect automatically.
  if (offlineId) {
    const d = found.find((x) => x.id === offlineId);
    if (d) connect({ host: d.host, port: d.port });
  }
}

init();
