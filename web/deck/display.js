// Second PC screen on the deck: receives the picture via WebRTC, shows it full screen or in a
// field of the grid, and sends touches back as mouse input.
import { html, useEffect, useLayoutEffect, useRef, useState, Icon } from '../shared/js/core.js';
import { t } from '../shared/js/i18n.js';

const CONNECT_TIMEOUT = 10000;
const MAX_TRIES = 3;
const mdi = (value) => ({ type: 'mdi', value });

// off → starting (PC switches the screen on) → connecting → live
const OFF = { status: 'off', session: null, stream: null, full: false, request: null };
const subs = new Set();
let state = OFF;
let send = () => {};
let onError = () => {};
let pc = null;
let tries = 0;
let watchdog = null;
let pending = [];

function set(patch) {
  state = { ...state, ...patch };
  subs.forEach((fn) => fn(state));
}

export function useDisplay() {
  const [s, setS] = useState(state);
  useEffect(() => {
    subs.add(setS);
    setS(state);
    return () => subs.delete(setS);
  }, []);
  return s;
}
export const displayState = () => state;

export function initDisplay(opts) {
  ({ send, onError } = opts);
}

function closePeer() {
  clearTimeout(watchdog);
  if (pc) pc.close();
  pc = null;
  pending = [];
}

/** request: { aspect, space, device }, full: cover the whole display */
export function startDisplay(request, full) {
  closePeer();
  tries = 0;
  set({ status: 'starting', session: null, stream: null, full, request });
  send({ type: 'display', op: 'start', ...request });
}

export function stopDisplay() {
  if (state.session) send({ type: 'display', op: 'stop', session: state.session });
  closePeer();
  set(OFF);
}

/** Switch between full screen and field. The PC screen gets a new shape if it differs clearly. */
export function resizeDisplay(full, aspect) {
  const old = state.request?.aspect;
  if (aspect && old && Math.abs(Math.log(aspect / old)) > 0.1) startDisplay({ ...state.request, aspect }, full);
  else set({ full });
}

/** Hide the full-screen view, the PC screen stays on. */
export function hideDisplay() {
  set({ full: false });
}

function fail(text) {
  if (state.session) send({ type: 'display', op: 'stop', session: state.session });
  closePeer();
  set(OFF);
  if (text) onError(text);
}

// -------------------------------------------------------------- WebRTC
function connect() {
  closePeer();
  tries += 1;
  if (tries > MAX_TRIES) {
    fail(t('Keine Bildverbindung zum PC. Sind beide im selben Netzwerk und lässt die Firewall RaspDeck zu?'));
    return;
  }
  set({ status: 'connecting', stream: null });
  const conn = new RTCPeerConnection();
  const { session } = state;
  pc = conn;
  const signal = (data) => { if (pc === conn) send({ type: 'display', op: 'signal', session, data }); };
  conn.onicecandidate = (e) => { if (e.candidate) signal({ candidate: e.candidate.toJSON() }); };
  conn.ontrack = (e) => {
    if (pc !== conn) return;
    // show new frames at once instead of buffering for smoothness
    if ('jitterBufferTarget' in e.receiver) e.receiver.jitterBufferTarget = 0;
    set({ stream: e.streams[0] || new MediaStream([e.track]) });
  };
  conn.onconnectionstatechange = () => {
    if (pc !== conn) return;
    if (conn.connectionState === 'connected') {
      clearTimeout(watchdog);
      tries = 0;
      set({ status: 'live' });
    } else if (conn.connectionState === 'failed') {
      connect();
    }
  };
  watchdog = setTimeout(() => { if (pc === conn) connect(); }, CONNECT_TIMEOUT);
  signal({ ready: true });
}

let chain = Promise.resolve();
function onSignal(data) {
  chain = chain.then(async () => {
    const conn = pc;
    if (!conn || !data) return;
    if (data.sdp) {
      await conn.setRemoteDescription(data.sdp);
      await conn.setLocalDescription(await conn.createAnswer());
      if (pc !== conn) return;
      send({ type: 'display', op: 'signal', session: state.session, data: { sdp: conn.localDescription.toJSON() } });
      for (const c of pending) await conn.addIceCandidate(c).catch(() => {});
      pending = [];
    } else if (data.candidate) {
      if (conn.remoteDescription) await conn.addIceCandidate(data.candidate).catch(() => {});
      else pending.push(data.candidate);
    }
  }).catch((err) => console.warn(err));
}

/** Messages of type "display" (except "show", which the app handles). */
export function onDisplayMessage(msg) {
  if (msg.op === 'open') {
    const request = state.request || { aspect: innerWidth / innerHeight, space: 'normal', device: 'any' };
    tries = 0;
    set({ session: msg.session, request });
    connect();
  } else if (msg.op === 'error') {
    fail(msg.error);
  } else if (msg.session === state.session && state.session) {
    if (msg.op === 'signal') {
      onSignal(msg.data);
    } else if (msg.op === 'closed') {
      closePeer();
      set(OFF);
      if (msg.error) onError(msg.error);
    }
  }
}

// --------------------------------------------------------------- touch
// One finger is the mouse (tap = click, drag = drag), two fingers scroll.
function useTouch(videoRef) {
  const ref = useRef({ fingers: new Map(), mode: null, wheel: 0, wheelAt: 0 });

  const place = (e) => {
    const v = videoRef.current;
    if (!v?.videoWidth) return null;
    const box = v.getBoundingClientRect();
    const scale = Math.min(box.width / v.videoWidth, box.height / v.videoHeight);
    const w = v.videoWidth * scale;
    const h = v.videoHeight * scale;
    const x = (e.clientX - box.left - (box.width - w) / 2) / w;
    const y = (e.clientY - box.top - (box.height - h) / 2) / h;
    return { x, y, inside: x >= 0 && x <= 1 && y >= 0 && y <= 1, scale };
  };
  const input = (kind, p, dy) => send({ type: 'display', op: 'input', session: state.session, kind,
    x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)), ...(dy ? { dy } : {}) });
  const press = (s) => {
    clearTimeout(s.timer);
    s.timer = null;
    if (s.mode === 'wait') {
      s.mode = 'mouse';
      input('down', s.start);
    }
  };

  useEffect(() => () => {
    const s = ref.current;
    clearTimeout(s.timer);
    if (s.mode === 'mouse') input('up', s.last);
  }, []);

  const finish = (e, released) => {
    const s = ref.current;
    if (!s.fingers.delete(e.pointerId)) return;
    if (s.mode === 'scroll') {
      if (!s.fingers.size) {
        input('up', s.last); // gives the mouse back
        s.mode = null;
      }
      return;
    }
    if (e.pointerId !== s.id) return;
    if (released) press(s);
    clearTimeout(s.timer);
    if (s.mode === 'mouse') input('up', s.last);
    s.mode = null;
  };

  return {
    onPointerDown: (e) => {
      e.stopPropagation();
      const s = ref.current;
      const p = place(e);
      if (!p || (!p.inside && !s.fingers.size)) return;
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      s.fingers.set(e.pointerId, e.clientY);
      if (s.fingers.size === 1) {
        Object.assign(s, { mode: 'wait', id: e.pointerId, start: p, last: p, x: e.clientX, y: e.clientY });
        // wait a moment: with a second finger this becomes scrolling instead of a click
        s.timer = setTimeout(() => press(s), 80);
      } else if (s.mode === 'wait') {
        clearTimeout(s.timer);
        s.mode = 'scroll';
        s.wheel = 0;
      }
    },
    onPointerMove: (e) => {
      const s = ref.current;
      if (!s.fingers.has(e.pointerId)) return;
      e.stopPropagation();
      const p = place(e);
      if (!p) return;
      if (s.mode === 'scroll') {
        s.wheel += (e.clientY - s.fingers.get(e.pointerId)) / s.fingers.size / p.scale;
        s.fingers.set(e.pointerId, e.clientY);
        const now = Date.now();
        const dy = Math.round(s.wheel * 1.2);
        if (dy && now - s.wheelAt > 40) {
          s.wheel = 0;
          s.wheelAt = now;
          input('wheel', s.last, dy);
        }
        return;
      }
      if (e.pointerId !== s.id) return;
      if (s.mode === 'wait' && Math.hypot(e.clientX - s.x, e.clientY - s.y) > 8) press(s);
      s.last = p;
      if (s.mode === 'mouse') input('move', p);
    },
    onPointerUp: (e) => {
      e.stopPropagation();
      finish(e, true);
    },
    onPointerCancel: (e) => finish(e, false),
  };
}

// ---------------------------------------------------------------- views
const stopEvents = {
  onPointerDown: (e) => e.stopPropagation(),
  onPointerUp: (e) => e.stopPropagation(),
};

/** buttons: [{ icon, label, onTap }] – folded into a small handle at the left edge after a moment. */
function Controls({ buttons }) {
  const [open, setOpen] = useState(true);
  const [n, bump] = useState(0);
  useEffect(() => {
    if (!open) return undefined;
    const tm = setTimeout(() => setOpen(false), 4000);
    return () => clearTimeout(tm);
  }, [open, n]);
  const tap = (fn) => (e) => { e.stopPropagation(); fn(); };
  return html`<div class=${`pcd-controls${open ? ' is-open' : ''}`} ...${stopEvents}>
    ${open ? buttons.map((b) => html`<button onPointerUp=${tap(() => { bump(n + 1); b.onTap(); })} aria-label=${b.label}>
        <${Icon} icon=${mdi(b.icon)} /><span>${b.label}</span></button>`)
    : html`<button class="pcd-handle" onPointerUp=${tap(() => setOpen(true))} aria-label=${t('Menü')}><${Icon} icon=${mdi('chevron-right')} /></button>`}
  </div>`;
}

function Screen({ buttons, className }) {
  const s = useDisplay();
  const video = useRef(null);
  const touch = useTouch(video);
  useLayoutEffect(() => {
    if (video.current && video.current.srcObject !== s.stream) {
      video.current.srcObject = s.stream;
      if (s.stream) video.current.play().catch(() => {});
    }
  }, [s.stream]);
  const live = s.status === 'live';
  return html`<div class=${`pcd ${className}`} ...${touch}>
    <video ref=${video} muted autoplay playsinline></video>
    ${!live && html`<div class="pcd-wait"><i></i><span>${s.status === 'starting' ? t('PC schaltet den Bildschirm ein …') : t('Verbinde …')}</span></div>`}
    <${Controls} buttons=${buttons} />
  </div>`;
}

export function DisplayFull({ onShrink, shrinkLabel }) {
  return html`<${Screen} className="pcd-full" buttons=${[
    { icon: 'arrow-collapse', label: shrinkLabel, onTap: onShrink },
    { icon: 'close', label: t('Beenden'), onTap: stopDisplay }]} />`;
}

/** The picture inside a grid field. */
export function DisplayField({ button, onStart, onFull }) {
  const s = useDisplay();
  if (s.status === 'off' || s.full) {
    return html`<div class="rd-widget rd-display is-empty" ...${{ ...stopEvents,
      onPointerUp: (e) => { e.stopPropagation(); if (s.status === 'off') onStart(e.currentTarget); } }}>
      <${Icon} icon=${mdi('monitor-share')} />
      <div class="rd-display-name">${button.label || t('PC-Bildschirm')}</div>
      <div class="rd-dim">${t('Antippen zum Starten')}</div></div>`;
  }
  return html`<${Screen} className="pcd-field" buttons=${[
    { icon: 'arrow-expand', label: t('Vollbild'), onTap: onFull },
    { icon: 'close', label: t('Beenden'), onTap: stopDisplay }]} />`;
}
