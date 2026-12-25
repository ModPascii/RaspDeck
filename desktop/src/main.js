// RaspDeck Desktop – main process: window, tray, deck connection, PC agent, updates.
const {
  app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, Notification, nativeImage, session,
} = require('electron');
const os = require('os');
const path = require('path');
const settings = require('./settings');
const { discover } = require('./discovery');
const { Agent } = require('./agent');
const pc = require('./pcactions');
const { PcMonitor } = require('./pcstate');
const { DisplayShare } = require('./display');
const { ObsLink } = require('./obs');
const { setupDriver } = require('./displaysetup');
const { t, setLang, getLang, EN } = require('./i18n');

const APP_ID = 'io.github.modpascii.raspdeck';
const START_PAGE = path.join(__dirname, 'start', 'index.html');
const ICON = path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const DEFAULT_PORT = 8080;

let win = null;
let tray = null;
let agent = null;
let quitting = false;
let displayShare = null;
let updater = null;
let updateState = { state: app.isPackaged ? 'idle' : 'dev', version: null };

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// The deck connects directly to this PC for the second screen. By default Chromium hides the
// local address behind a random .local name, which the Pi often cannot resolve.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');

// --------------------------------------------------------------- helpers
const deckOrigin = (deck) => (deck ? `http://${deck.host}:${deck.port}` : null);
const editorUrl = (deck) => `${deckOrigin(deck)}/editor/`;

function senderIsCurrentDeck(event) {
  const deck = settings.currentDeck();
  try {
    return !!deck && new URL(event.senderFrame.url).origin === deckOrigin(deck);
  } catch {
    return false;
  }
}

function parseAddress(input) {
  let s = String(input || '').trim();
  if (!s) throw new Error(t('Bitte eine Adresse eingeben'));
  s = s.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  const m = s.match(/^([^:\s]+)(?::(\d{1,5}))?$/);
  if (!m) throw new Error(t('Ungültige Adresse'));
  return { host: m[1], port: m[2] ? Number(m[2]) : DEFAULT_PORT };
}

async function probe(host, port) {
  const res = await fetch(`http://${host}:${port}/api/info`, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(t('Antwort {status}', { status: res.status }));
  const info = await res.json();
  if (info.app !== 'raspdeck') throw new Error(t('Das ist kein RaspDeck'));
  return info;
}

function notify(title, body, onClick) {
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON, silent: true });
  if (onClick) n.on('click', onClick);
  n.show();
}

// ---------------------------------------------------------------- window
function createWindow(show) {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    backgroundColor: '#0f1016',
    title: 'RaspDeck',
    icon: ICON,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.removeMenu();
  win.once('ready-to-show', () => { if (show) win.show(); });

  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!settings.get().hideNoticeShown) {
      settings.set({ hideNoticeShown: true });
      notify(t('RaspDeck läuft weiter'), t('Die PC-Aktionen bleiben aktiv. Über das Symbol im Infobereich öffnest du RaspDeck wieder.'));
    }
  });

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    const deck = settings.currentDeck();
    let allowed = false;
    try {
      const u = new URL(url);
      allowed = u.protocol === 'file:' ? url.startsWith(`file://`) && decodeURIComponent(u.pathname).endsWith('start/index.html')
        : !!deck && u.origin === deckOrigin(deck);
    } catch { /* not allowed */ }
    if (!allowed) {
      e.preventDefault();
      if (/^https?:/i.test(url)) shell.openExternal(url);
    }
  });
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3) return; // -3 = aborted (navigation replaced)
    const deck = settings.currentDeck();
    if (deck && url.startsWith(deckOrigin(deck))) {
      showStart({ offline: deck.id });
      rediscover(deck.id);
    }
  });
  wc.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && !app.isPackaged) wc.toggleDevTools();
  });
  return win;
}

function showWindow() {
  if (!win || win.isDestroyed()) createWindow(true);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function showStart(query = {}) {
  if (!win || win.isDestroyed()) createWindow(false);
  win.loadFile(START_PAGE, { query });
}

function showEditor() {
  const deck = settings.currentDeck();
  if (!deck) return showStart();
  if (!win || win.isDestroyed()) createWindow(false);
  return win.loadURL(editorUrl(deck));
}

// -------------------------------------------------------------- language
// The deck decides; until the first connection the app follows Windows.
function useLanguage(lang) {
  if (lang !== 'de' && lang !== 'en') return;
  if (settings.get().language !== lang) settings.set({ language: lang });
  if (lang === getLang()) return;
  setLang(lang);
  updateTray();
}

// ----------------------------------------------------------------- agent
function startAgent() {
  stopAgent();
  const deck = settings.currentDeck();
  const token = deck && settings.tokenFor(deck.id);
  if (!deck || !token) {
    updateTray();
    return;
  }
  agent = new Agent({ host: deck.host, port: deck.port, token, version: app.getVersion(), execute: pc.execute,
    monitor: new PcMonitor(), display: displayShare, obs: new ObsLink() });
  agent.on('status', (s) => {
    if (s === 'unpaired') {
      settings.setToken(deck.id, null);
      notify(t('RaspDeck: Kopplung aufgehoben'), t('Dieser PC wurde von „{name}“ entfernt. Bitte neu koppeln.', { name: deck.name }), showWindow);
      if (win && !win.isDestroyed() && win.webContents.getURL().startsWith(deckOrigin(deck))) win.webContents.reload();
    }
    updateTray();
  });
  agent.on('language', useLanguage);
  agent.on('lost', () => rediscover(deck.id));
  agent.on('action', (action, err) => {
    if (err) console.warn(`[pc] ${action?.op} failed: ${err.message}`);
  });
  agent.start();
  pc.warmUp();
  updateTray();
}

function stopAgent() {
  if (agent) {
    agent.removeAllListeners();
    agent.stop();
    agent = null;
  }
}

let rediscovering = false;
async function rediscover(deckId) {
  if (rediscovering) return;
  rediscovering = true;
  try {
    const found = (await discover(3000)).find((d) => d.id === deckId);
    const deck = settings.currentDeck();
    if (!found || !deck || deck.id !== deckId) return;
    if (found.host === deck.host && found.port === deck.port) return;
    const wasOnDeck = win && !win.isDestroyed() && win.webContents.getURL().startsWith(deckOrigin(deck));
    const wasOffline = win && !win.isDestroyed() && win.webContents.getURL().startsWith('file:');
    settings.upsertDeck(found);
    if (agent) agent.retarget(found.host, found.port);
    if (wasOnDeck || wasOffline) showEditor();
  } finally {
    rediscovering = false;
  }
}

// ------------------------------------------------------------------ tray
function statusLabel() {
  const deck = settings.currentDeck();
  if (!deck) return t('Kein Deck ausgewählt');
  const { name } = deck;
  if (!settings.tokenFor(deck.id)) return t('{name}: nicht gekoppelt', { name });
  const s = agent?.status || 'offline';
  return {
    connected: `● ${t('Verbunden mit {name}', { name })}`,
    connecting: t('Verbinde mit {name} …', { name }),
    offline: t('{name} nicht erreichbar', { name }),
    unpaired: t('{name}: nicht gekoppelt', { name }),
  }[s] || s;
}

function autostartEnabled() {
  return app.getLoginItemSettings({ args: ['--hidden'] }).openAtLogin;
}

function setAutostart(on) {
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] });
  settings.set({ autostart: !!on });
}

function updateTray() {
  if (!tray) return;
  const label = statusLabel();
  tray.setToolTip(`RaspDeck – ${label.replace(/^● /, '')}`);
  const updateItem = updateState.state === 'downloaded'
    ? { label: t('Update {version} installieren', { version: updateState.version }), click: () => installUpdate() }
    : { label: t('Nach Updates suchen'), enabled: app.isPackaged && updateState.state !== 'checking', click: () => checkUpdates(true) };
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('RaspDeck öffnen'), click: showWindow },
    { type: 'separator' },
    { label, enabled: false },
    { label: t('Deck wechseln …'), click: () => { disconnect(); showWindow(); } },
    { type: 'separator' },
    { label: t('Mit Windows starten'), type: 'checkbox', checked: app.isPackaged ? autostartEnabled() : !!settings.get().autostart, click: (item) => setAutostart(item.checked) },
    updateItem,
    { type: 'separator' },
    { label: t('Beenden'), click: () => { quitting = true; app.quit(); } },
  ]));
}

function createTray() {
  const img = nativeImage.createFromPath(ICON);
  tray = new Tray(process.platform === 'win32' ? img : img.resize({ width: 18, height: 18 }));
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  updateTray();
}

// --------------------------------------------------------------- updates
function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  if (win && !win.isDestroyed()) win.webContents.send('update:status', updateState);
  updateTray();
}

function initUpdater() {
  if (!app.isPackaged) return;
  try {
    ({ autoUpdater: updater } = require('electron-updater'));
  } catch {
    return;
  }
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => setUpdateState({ state: 'checking', error: null }));
  updater.on('update-not-available', () => setUpdateState({ state: 'none' }));
  updater.on('update-available', (info) => setUpdateState({ state: 'downloading', version: info.version }));
  updater.on('download-progress', (p) => setUpdateState({ state: 'downloading', progress: Math.round(p.percent) }));
  updater.on('error', (err) => setUpdateState({ state: 'error', error: String(err?.message || err).slice(0, 200) }));
  updater.on('update-downloaded', (info) => {
    setUpdateState({ state: 'downloaded', version: info.version });
    notify(t('RaspDeck-Update bereit'), t('Version {version} wird beim Beenden installiert – oder klicke hier, um jetzt neu zu starten.', { version: info.version }), installUpdate);
  });
  setTimeout(() => checkUpdates(false), 20000);
  setInterval(() => checkUpdates(false), 6 * 3600 * 1000);
}

async function checkUpdates(manual) {
  if (!updater) return updateState;
  try {
    await updater.checkForUpdates();
  } catch (err) {
    setUpdateState({ state: 'error', error: String(err?.message || err).slice(0, 200) });
    if (manual) notify(t('RaspDeck-Update'), t('Die Suche nach Updates ist fehlgeschlagen.'));
  }
  if (manual && updateState.state === 'none') notify(t('RaspDeck ist aktuell'), t('Du verwendest die neueste Version ({version}).', { version: app.getVersion() }));
  return updateState;
}

function installUpdate() {
  if (!updater) return;
  quitting = true;
  updater.quitAndInstall(false, true);
}

// ------------------------------------------------------------------- IPC
function disconnect() {
  stopAgent();
  settings.setCurrent(null);
  showStart();
  updateTray();
}

ipcMain.on('sys:computerName', (e) => { e.returnValue = os.hostname(); });

ipcMain.handle('token:get', (e) => {
  if (!senderIsCurrentDeck(e)) return null;
  return settings.tokenFor(settings.currentDeck().id);
});

ipcMain.handle('token:save', (e, deckId, token) => {
  if (!senderIsCurrentDeck(e) || typeof token !== 'string' || !token) return false;
  const deck = settings.currentDeck();
  if (deckId && deckId !== deck.id) return false;
  settings.setToken(deck.id, token);
  startAgent();
  return true;
});

ipcMain.handle('dialog:pickFile', async (e) => {
  if (!senderIsCurrentDeck(e)) return null;
  const res = await dialog.showOpenDialog(win, {
    title: t('Programm oder Datei auswählen'),
    properties: ['openFile'],
    filters: process.platform === 'win32'
      ? [{ name: t('Programme & Verknüpfungen'), extensions: ['exe', 'lnk', 'bat', 'cmd', 'url'] }, { name: t('Alle Dateien'), extensions: ['*'] }]
      : [{ name: t('Alle Dateien'), extensions: ['*'] }],
  });
  return res.canceled ? null : res.filePaths[0];
});

ipcMain.handle('deck:disconnect', (e) => {
  if (!senderIsCurrentDeck(e)) return false;
  disconnect();
  return true;
});

ipcMain.handle('display:status', async (e) => (senderIsCurrentDeck(e) ? displayShare.status() : null));

let setupRunning = false;
async function runDriverSetup(e, mode) {
  if (!senderIsCurrentDeck(e) || setupRunning) return { ok: false, error: t('Die Einrichtung läuft schon') };
  setupRunning = true;
  try {
    // The page comes from the deck: ask here, so that only the user can start this.
    const install = mode === 'install';
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      title: 'RaspDeck',
      message: install ? t('Bildschirm-Treiber installieren?') : t('Bildschirm-Treiber entfernen?'),
      detail: install
        ? t('RaspDeck richtet den kostenlosen „Virtual Display Driver“ ein. Windows fragt gleich nach Administrator-Rechten und danach, ob du der Software von „SignPath Foundation“ vertraust. Der Bildschirm kann dabei kurz flackern.')
        : t('Danach gibt es den zweiten Bildschirm nicht mehr. Windows fragt gleich nach Administrator-Rechten.'),
      buttons: [install ? t('Installieren') : t('Entfernen'), t('Abbrechen')],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    if (response !== 0) return { ok: false, cancelled: true };
    await displayShare.stop();
    const res = await setupDriver(mode, path.join(app.getPath('userData'), 'display-driver'));
    // Windows switches a new screen on by itself; it should only be there while the deck shows it.
    if (install && !res.foreign) {
      await new Promise((r) => { setTimeout(r, 3000); });
      await displayShare.stop(true);
    }
    return { ok: true, reboot: res.reboot };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  } finally {
    setupRunning = false;
    if (agent) agent.reportDisplay();
  }
}
ipcMain.handle('display:install', (e) => runDriverSetup(e, 'install'));
ipcMain.handle('display:uninstall', (e) => runDriverSetup(e, 'uninstall'));

function fromStartPage(e) {
  return (e.senderFrame?.url || '').startsWith('file:');
}

ipcMain.handle('start:state', (e) => {
  if (!fromStartPage(e)) return null;
  const s = settings.get();
  return {
    version: app.getVersion(),
    packaged: app.isPackaged,
    autostart: app.isPackaged ? autostartEnabled() : !!s.autostart,
    platform: process.platform,
    decks: Object.values(s.decks).map((d) => ({ id: d.id, name: d.name, host: d.host, port: d.port, paired: !!d.token, lastSeen: d.lastSeen })),
    update: updateState,
    language: getLang(),
    texts: getLang() === 'en' ? EN : {},
  };
});

ipcMain.handle('start:discover', async (e) => {
  if (!fromStartPage(e)) return [];
  const known = settings.get().decks;
  return (await discover(2500)).map((d) => ({ ...d, paired: !!known[d.id]?.token }));
});

ipcMain.handle('start:connect', async (e, address) => {
  if (!fromStartPage(e)) return { ok: false };
  try {
    const { host, port } = typeof address === 'object' && address ? { host: String(address.host), port: Number(address.port) || DEFAULT_PORT } : parseAddress(address);
    const info = await probe(host, port);
    settings.upsertDeck({ id: info.id, name: info.name, host, port });
    useLanguage(info.language);
    settings.setCurrent(info.id);
    startAgent();
    await showEditor();
    return { ok: true };
  } catch (err) {
    const msg = err?.name === 'TimeoutError' || /fetch failed|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/.test(String(err?.message) + String(err?.cause?.code))
      ? t('Deck nicht erreichbar. Läuft der Pi und ist er im selben Netzwerk?')
      : String(err?.message || err);
    return { ok: false, error: msg };
  }
});

ipcMain.handle('start:forget', (e, id) => {
  if (!fromStartPage(e)) return false;
  settings.forgetDeck(String(id));
  updateTray();
  return true;
});

ipcMain.handle('start:autostart', (e, on) => {
  if (!fromStartPage(e)) return false;
  setAutostart(on);
  updateTray();
  return true;
});

ipcMain.handle('start:checkUpdates', async (e) => {
  if (!fromStartPage(e)) return null;
  return checkUpdates(true);
});

// ------------------------------------------------------------- lifecycle
app.on('second-instance', showWindow);
app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => { /* keep running in the tray */ });
app.on('will-quit', (e) => {
  if (!displayShare?.active) {
    stopAgent();
    pc.shutdown();
    return;
  }
  // Switch the second screen off before the helper goes, otherwise windows stay on it.
  e.preventDefault();
  const share = displayShare;
  displayShare = null;
  stopAgent();
  Promise.race([share.stop(), new Promise((r) => { setTimeout(r, 4000); })]).finally(() => {
    pc.shutdown();
    app.quit();
  });
});

app.whenReady().then(() => {
  app.setAppUserModelId(APP_ID);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
  const s = settings.load();
  setLang(s.language || (app.getLocale().startsWith('de') ? 'de' : 'en'));
  if (s.firstRun) {
    settings.set({ firstRun: false });
    setAutostart(true);
  }
  const hidden = process.argv.includes('--hidden');
  displayShare = new DisplayShare(pc.secondScreen, {
    get: () => !!settings.get().displayOn,
    set: (on) => settings.set({ displayOn: !!on }),
  });
  displayShare.stop(); // left over from a crash or restart
  createTray();
  createWindow(!hidden);
  if (settings.currentDeck()) {
    startAgent();
    showEditor();
  } else {
    showStart();
  }
  initUpdater();
});
