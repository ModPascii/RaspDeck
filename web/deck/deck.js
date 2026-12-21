// RaspDeck touch deck – runs fullscreen (Chromium kiosk) on the Raspberry Pi display.
import {
  html, render, useEffect, useRef, useState, useCallback,
  DeckGrid, DeckSurface, findTheme, loadMdi, Icon,
} from '../shared/js/core.js';
import { t, setLang } from '../shared/js/i18n.js';

const params = new URLSearchParams(location.search);
const TOKEN = params.get('token');
const IS_KIOSK = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && !params.has('cursor');
if (IS_KIOSK) document.documentElement.classList.add('kiosk');
document.addEventListener('contextmenu', (e) => e.preventDefault());
loadMdi();

// ----------------------------------------------------------- connection
const listeners = new Set();
let ws = null;
let wsOpen = false;
function connect(onStatus) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${proto}://${location.host}/ws?role=deck${TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : ''}`;
  let delay = 800;
  const open = () => {
    onStatus('connecting');
    ws = new WebSocket(url);
    ws.onopen = () => { wsOpen = true; delay = 800; onStatus('open'); };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      listeners.forEach((fn) => fn(msg));
    };
    ws.onclose = () => {
      wsOpen = false;
      onStatus('closed');
      setTimeout(open, delay);
      delay = Math.min(delay * 1.6, 5000);
    };
  };
  open();
}
function send(msg) {
  if (ws && wsOpen) ws.send(JSON.stringify(msg));
}

// ------------------------------------------------------------------ app
function App() {
  const [conn, setConn] = useState('connecting');
  const [config, setConfig] = useState(null);
  const [runtime, setRuntime] = useState(null);
  const [states, setStates] = useState({});
  const [view, setView] = useState({ profile: null, page: null, dir: 0 });
  const [pressedId, setPressedId] = useState(null);
  const [feedbacks, setFeedbacks] = useState({});
  const [pair, setPair] = useState(null);
  const [info, setInfo] = useState(null);
  const [toast, setToast] = useState(null);
  const [sleeping, setSleeping] = useState(false);
  const [update, setUpdate] = useState(null);
  const [showOffline, setShowOffline] = useState(false);

  const cfgRef = useRef(null);
  const viewRef = useRef(view);
  const historyRef = useRef([]);
  const pressRef = useRef(null);
  const swipeRef = useRef(null);
  const lastActivity = useRef(Date.now());
  const sleepingRef = useRef(false);
  const versionRef = useRef(null);
  cfgRef.current = config;
  viewRef.current = view;
  sleepingRef.current = sleeping;

  // ------------------------------------------------ derived view
  const profiles = config?.profiles || [];
  const profile = profiles.find((p) => p.id === view.profile)
    || profiles.find((p) => p.id === config?.deck?.activeProfile) || profiles[0];
  const page = profile?.pages.find((p) => p.id === view.page) || profile?.pages[0];
  const theme = config ? findTheme(config, profile?.theme) : null;
  const lang = config?.deck?.language || 'de';

  // ------------------------------------------------ messages
  const showToast = useCallback((text, level = 'info') => {
    setToast({ text, level, id: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const tm = setTimeout(() => setToast(null), toast.level === 'error' ? 4500 : 2600);
    return () => clearTimeout(tm);
  }, [toast]);

  const goSleep = useCallback(() => {
    const mode = cfgRef.current?.deck?.screensaver?.mode || 'clock';
    setSleeping(true);
    send({ type: 'screen', state: mode === 'off' ? 'off' : 'dim' });
  }, []);

  const wake = useCallback(() => {
    lastActivity.current = Date.now();
    if (sleepingRef.current) {
      setSleeping(false);
      send({ type: 'screen', state: 'on' });
    }
  }, []);

  const navTo = useCallback((target) => {
    const cfg = cfgRef.current;
    const cur = viewRef.current;
    const prof = cfg.profiles.find((p) => p.id === cur.profile)
      || cfg.profiles.find((p) => p.id === cfg.deck?.activeProfile) || cfg.profiles[0];
    const pages = prof.pages;
    const idx = Math.max(0, pages.findIndex((p) => p.id === (cur.page || pages[0].id)));
    let next = null;
    let dir = 1;
    if (target === '__back') {
      next = historyRef.current.pop() || pages[0].id;
      dir = -1;
    } else if (target === '__home') {
      historyRef.current = [];
      next = pages[0].id;
      dir = -1;
    } else if (target === '__next') {
      next = pages[(idx + 1) % pages.length].id;
    } else if (target === '__prev') {
      next = pages[(idx - 1 + pages.length) % pages.length].id;
      dir = -1;
    } else if (pages.some((p) => p.id === target)) {
      if (target !== pages[idx].id) historyRef.current.push(pages[idx].id);
      next = target;
    }
    if (next) setView({ profile: prof.id, page: next, dir });
  }, []);

  const switchProfile = useCallback((pid) => {
    const cfg = cfgRef.current;
    const prof = cfg.profiles.find((p) => p.id === pid);
    if (!prof) return;
    historyRef.current = [];
    setView({ profile: prof.id, page: prof.pages[0].id, dir: 1 });
  }, []);

  useEffect(() => {
    const onMsg = (msg) => {
      switch (msg.type) {
        case 'hello':
          if (versionRef.current && versionRef.current !== msg.version) {
            location.reload();
            return;
          }
          versionRef.current = msg.version;
          setConfig(msg.config);
          setRuntime(msg.runtime);
          setStates(msg.states || {});
          setPair(msg.pair || null);
          setUpdate(msg.runtime?.update || null);
          setLang(msg.config?.deck?.language);
          break;
        case 'config': {
          // Another profile was activated (editor, setup script) → show it.
          const prev = cfgRef.current?.deck?.activeProfile;
          const next = msg.config?.deck?.activeProfile;
          setConfig(msg.config);
          setLang(msg.config?.deck?.language);
          if (prev && next && prev !== next && viewRef.current.profile && viewRef.current.profile !== next) {
            historyRef.current = [];
            setView({ profile: next, page: null, dir: 1 });
          }
          break;
        }
        case 'runtime':
          setRuntime(msg.runtime);
          setUpdate(msg.runtime?.update || null);
          break;
        case 'states':
          setStates((s) => {
            const n = { ...s };
            for (const [k, v] of Object.entries(msg.states)) {
              if (v == null) delete n[k];
              else n[k] = v;
            }
            return n;
          });
          break;
        case 'feedback':
          setFeedbacks((f) => ({ ...f, [msg.button]: msg.ok ? 'ok' : 'err' }));
          setTimeout(() => setFeedbacks((f) => {
            const n = { ...f };
            delete n[msg.button];
            return n;
          }), msg.ok ? 450 : 900);
          if (!msg.ok && msg.error) showToast(msg.error, 'error');
          break;
        case 'nav':
          wake();
          if (msg.profile) switchProfile(msg.profile);
          if (msg.page) navTo(msg.page);
          break;
        case 'pair':
          setPair(msg.pair);
          if (msg.pair) wake();
          break;
        case 'toast':
          showToast(msg.text, msg.level);
          break;
        case 'sleep':
          goSleep();
          break;
        case 'info':
          fetch('/api/system').then((r) => r.json()).then(setInfo).catch(() => setInfo({}));
          break;
        case 'reload':
          location.reload();
          break;
        case 'update':
          setUpdate(msg.update);
          break;
        default:
      }
    };
    listeners.add(onMsg);
    connect(setConn);
    return () => listeners.delete(onMsg);
  }, []);

  // offline overlay only after a short grace period (restarts are quick)
  useEffect(() => {
    if (conn === 'open') {
      setShowOffline(false);
      return undefined;
    }
    const tm = setTimeout(() => setShowOffline(true), 2500);
    return () => clearTimeout(tm);
  }, [conn]);

  // tell the server what is on screen (the editor follows along)
  useEffect(() => {
    if (!profile || !page) return;
    send({ type: 'view', profile: profile.id, page: page.id, viewport: { w: innerWidth, h: innerHeight } });
  }, [profile?.id, page?.id, conn]);

  // screensaver
  useEffect(() => {
    const tm = setInterval(() => {
      const ss = cfgRef.current?.deck?.screensaver;
      if (!ss?.enabled || sleepingRef.current || pair) return;
      if (Date.now() - lastActivity.current > (ss.timeout || 300) * 1000) goSleep();
    }, 2000);
    return () => clearInterval(tm);
  }, [pair]);

  // ------------------------------------------------ touch handling
  const trigger = (b, long) => {
    const action = long ? b.longAction : b.action;
    if (!action || action.type === 'none') return;
    if (action.type === 'page') navTo(action.page);
    else if (action.type === 'profile') switchProfile(action.profile);
    else send({ type: 'press', button: b.id, profile: profile.id, long });
  };

  const cancelPress = () => {
    const p = pressRef.current;
    if (p?.timer) clearTimeout(p.timer);
    pressRef.current = null;
    setPressedId(null);
  };

  const buttonHandlers = (b) => ({
    onPointerDown: (e) => {
      lastActivity.current = Date.now();
      const longMs = cfgRef.current?.deck?.longPressMs || 550;
      const p = { id: b.id, x: e.clientX, y: e.clientY, long: false };
      if (b.longAction && b.longAction.type !== 'none') {
        p.timer = setTimeout(() => {
          p.long = true;
          setPressedId(null);
          trigger(b, true);
        }, longMs);
      }
      pressRef.current = p;
      setPressedId(b.id);
    },
    onPointerMove: (e) => {
      const p = pressRef.current;
      if (p && p.id === b.id && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 16) cancelPress();
    },
    onPointerUp: () => {
      const p = pressRef.current;
      if (p && p.id === b.id) {
        if (p.timer) clearTimeout(p.timer);
        if (!p.long) trigger(b, false);
      }
      pressRef.current = null;
      setPressedId(null);
    },
    onPointerCancel: cancelPress,
    onPointerLeave: () => { if (pressRef.current?.id === b.id) cancelPress(); },
  });

  const onSurfaceDown = (e) => {
    lastActivity.current = Date.now();
    swipeRef.current = { x: e.clientX, y: e.clientY, t: Date.now() };
  };
  const onSurfaceUp = (e) => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s || !profile || profile.pages.length < 2) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) > 70 && Math.abs(dy) < 80 && Date.now() - s.t < 900) {
      cancelPress();
      navTo(dx < 0 ? '__next' : '__prev');
    }
  };

  // ------------------------------------------------ render
  if (!config || !theme) {
    return html`<div class="splash"><img src="/brand/raspdeck-mark.svg" alt="" /><div>${t('Verbinde …')}</div></div>`;
  }

  const pageIdx = profile.pages.findIndex((p) => p.id === page.id);
  const statusBar = config.deck.statusBar;
  const ssMode = config.deck.screensaver?.mode || 'clock';
  const busyUpdate = update && ['downloading', 'installing', 'restarting'].includes(update.state);

  return html`
    <${DeckSurface} theme=${theme} className=${statusBar ? 'with-status' : ''}>
      <div class="deck-root" onPointerDown=${onSurfaceDown} onPointerUp=${onSurfaceUp}>
        ${statusBar && html`<${StatusBar} profile=${profile} page=${page} runtime=${runtime}
          config=${config} lang=${lang} multiProfile=${profiles.length > 1} />`}
        <div class=${`deck-page dir-${view.dir < 0 ? 'back' : 'fwd'}`} key=${`${profile.id}/${page.id}`}>
          <${DeckGrid} profile=${profile} page=${page} theme=${theme} states=${states} lang=${lang}
            pressedId=${pressedId} feedbacks=${feedbacks} buttonHandlers=${buttonHandlers} />
          ${page.buttons.length === 0 && html`<div class="empty-hint">
            <img src="/brand/raspdeck-mark.svg" alt="" />
            <strong>${t('Diese Seite ist noch leer')}</strong>
            <span>${t('Lege Knöpfe in der RaspDeck-App auf deinem PC an.')}</span>
          </div>`}
        </div>
        ${profile.pages.length > 1 && html`<div class="dots">
          ${profile.pages.map((p, i) => html`<button class=${i === pageIdx ? 'on' : ''}
            onPointerUp=${(e) => { e.stopPropagation(); navTo(p.id); }} aria-label=${p.name}></button>`)}
        </div>`}
      </div>
    <//>
    ${toast && html`<div class=${`toast toast-${toast.level}`} key=${toast.id}>${toast.text}</div>`}
    ${info && html`<${InfoOverlay} info=${info} config=${config} runtime=${runtime} onClose=${() => setInfo(null)} />`}
    ${pair && html`<${PairOverlay} pair=${pair} onCancel=${() => send({ type: 'pairCancel', requestId: pair.requestId })} />`}
    ${busyUpdate && html`<${UpdateOverlay} update=${update} />`}
    ${sleeping && html`<div class=${`sleep sleep-${ssMode}`} onPointerDown=${(e) => { e.stopPropagation(); e.preventDefault(); wake(); }}>
      ${ssMode === 'clock' && html`<${SleepClock} lang=${lang} />`}
    </div>`}
    ${showOffline && !busyUpdate && html`<div class="offline">
      <img src="/brand/raspdeck-mark.svg" alt="" />
      <div>${t('Verbinde …')}</div>
      <small>${t('Keine Verbindung zum RaspDeck-Dienst')}</small>
    </div>`}
  `;
}

// ------------------------------------------------------------ components
function useClock(ms = 1000) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const tm = setInterval(() => setNow(new Date()), ms);
    return () => clearInterval(tm);
  }, [ms]);
  return now;
}

const STATUS_ICONS = { pc: 'monitor', ha: 'home-assistant', hue: 'lightbulb-group' };

function StatusBar({ profile, page, runtime, config, lang, multiProfile }) {
  const now = useClock(5000);
  const items = [];
  if (runtime?.agents?.length) items.push(['pc', 'ok']);
  const ha = runtime?.ha?.status;
  if (ha && ha !== 'unconfigured') items.push(['ha', ha === 'connected' ? 'ok' : 'bad']);
  const hue = runtime?.hue?.status;
  if (hue && hue !== 'unconfigured') items.push(['hue', hue === 'connected' ? 'ok' : 'bad']);
  if (runtime?.update?.available) items.push(['update', 'ok']);
  return html`<div class="statusbar">
    <div class="sb-title">${multiProfile ? html`<span class="sb-dim">${profile.name} · </span>` : null}${page.name}</div>
    <div class="sb-right">
      ${items.map(([k, s]) => html`<span class=${`sb-ico sb-${s}`} title=${k}>
        <${Icon} icon=${{ type: 'mdi', value: k === 'update' ? 'arrow-up-circle' : STATUS_ICONS[k] }} /></span>`)}
      <span class="sb-clock">${now.toLocaleTimeString(lang === 'en' ? 'en-GB' : 'de-DE', { hour: '2-digit', minute: '2-digit' })}</span>
    </div>
  </div>`;
}

function SleepClock({ lang }) {
  const now = useClock(1000);
  const loc = lang === 'en' ? 'en-GB' : 'de-DE';
  return html`<div class="saver-clock">
    <div class="sc-time">${now.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' })}</div>
    <div class="sc-date">${now.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
  </div>`;
}

function PairOverlay({ pair, onCancel }) {
  const [left, setLeft] = useState(Math.max(0, pair.expires - Date.now() / 1000));
  useEffect(() => {
    const tm = setInterval(() => setLeft(Math.max(0, pair.expires - Date.now() / 1000)), 500);
    return () => clearInterval(tm);
  }, [pair.expires]);
  const code = pair.code || '';
  return html`<div class="modal-backdrop" onPointerDown=${(e) => e.stopPropagation()}>
    <div class="modal pair">
      <div class="modal-kicker">${t('Kopplungsanfrage')}</div>
      <p><strong>${pair.name}</strong> ${t('möchte sich mit diesem RaspDeck verbinden. Gib diesen Code am PC ein:')}</p>
      <div class="pair-code">${code.slice(0, 3)}<span></span>${code.slice(3)}</div>
      <div class="pair-timer"><div style=${{ width: `${(left / 180) * 100}%` }}></div></div>
      <button class="btn-ghost" onPointerUp=${onCancel}>${t('Abbrechen')}</button>
    </div>
  </div>`;
}

function InfoOverlay({ info, config, runtime, onClose }) {
  const port = location.port || '8080';
  const ips = info.ips || [];
  return html`<div class="modal-backdrop" onPointerDown=${(e) => e.stopPropagation()} onPointerUp=${onClose}>
    <div class="modal info" onPointerUp=${(e) => e.stopPropagation()}>
      <img class="info-logo" src="/brand/raspdeck-logo-dark.svg" alt="RaspDeck" />
      <p>${t('Öffne die RaspDeck-App auf deinem PC und verbinde dich mit diesem Deck.')}</p>
      <dl>
        <dt>Name</dt><dd>${config.deck.name}</dd>
        <dt>${t('Adresse')}</dt><dd>${ips.length ? ips.map((ip) => html`<div>${ip}:${port}</div>`) : '–'}
          ${info.hostname ? html`<div class="sb-dim">${info.hostname}.local:${port}</div>` : null}</dd>
        <dt>${t('Version')}</dt><dd>${runtime?.version}${runtime?.update?.available ? html` <span class="pill">→ ${runtime.update.latest}</span>` : null}</dd>
        ${info.cpuTemp != null ? html`<dt>CPU</dt><dd>${info.cpuTemp} °C</dd>` : null}
      </dl>
      <button class="btn-ghost" onPointerUp=${onClose}>${t('Schließen')}</button>
    </div>
  </div>`;
}

function UpdateOverlay({ update }) {
  const label = update.state === 'downloading' ? t('Update wird heruntergeladen …')
    : update.state === 'restarting' ? t('RaspDeck startet neu …') : t('Update wird installiert …');
  return html`<div class="modal-backdrop solid">
    <div class="modal update">
      <img src="/brand/raspdeck-mark.svg" alt="" class="spin-soft" />
      <div class="modal-kicker">${update.latest ? `v${update.latest}` : ''}</div>
      <p>${label}</p>
      <div class="progress"><div style=${{ width: `${update.state === 'downloading' ? update.progress : 100}%` }}></div></div>
    </div>
  </div>`;
}

render(html`<${App} />`, document.getElementById('app'));
