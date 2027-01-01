// Shared building blocks for the deck (Pi) and the editor (PC):
// icon rendering, themes → CSS variables, live states and the button grid.
import { html, useEffect, useState, useMemo } from '../vendor/preact-htm.js';
import { t as tr, locale as loc } from './i18n.js';

export * from '../vendor/preact-htm.js';

// ------------------------------------------------------------------ icons
let mdiPromise = null;
let mdiCache = null;
export function loadMdi() {
  if (!mdiPromise) {
    mdiPromise = fetch('/shared/icons/mdi.json')
      .then((r) => r.json())
      .then((d) => (mdiCache = d))
      .catch(() => (mdiCache = {}));
  }
  return mdiPromise;
}

export function useMdi() {
  const [icons, setIcons] = useState(mdiCache);
  useEffect(() => {
    // always: the file may have arrived between the first render and this effect
    loadMdi().then(setIcons);
  }, []);
  return icons;
}

export function Icon({ icon, color }) {
  const icons = useMdi();
  if (!icon || !icon.value) return null;
  const style = color ? { color } : undefined;
  switch (icon.type) {
    case 'mdi': {
      const d = icons && icons[icon.value];
      return html`<div class="rd-icon" style=${style}>
        ${d ? html`<svg viewBox="0 0 24 24" aria-hidden="true"><path d=${d} /></svg>` : null}
      </div>`;
    }
    case 'image':
      return html`<div class="rd-icon rd-icon-img"><img src=${icon.value} alt="" draggable="false" /></div>`;
    case 'emoji':
      return html`<div class="rd-icon rd-icon-emoji">${icon.value}</div>`;
    case 'text':
      return html`<div class="rd-icon rd-icon-text" style=${style}>${icon.value}</div>`;
    default:
      return null;
  }
}

// ----------------------------------------------------------------- themes
export const FONT_STACKS = {
  Inter: "'Inter', system-ui, sans-serif",
  System: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  Mono: "'DejaVu Sans Mono', 'JetBrains Mono', Consolas, monospace",
  Serif: "Georgia, 'DejaVu Serif', serif",
  Rounded: "'Nunito', 'Varela Round', 'Arial Rounded MT Bold', system-ui, sans-serif",
};

export function themeVars(theme) {
  const b = theme.button || {};
  return {
    '--accent': theme.accent,
    '--active-bg': theme.activeBg || theme.accent,
    '--active-fg': theme.activeFg || '#fff',
    '--btn-bg': b.bg,
    '--btn-fg': b.fg,
    '--btn-border': b.border || 'transparent',
    '--btn-bw': `${b.borderWidth ?? 1}px`,
    '--btn-radius': `${b.radius ?? 16}px`,
    '--font': FONT_STACKS[theme.font] || FONT_STACKS.Inter,
    '--font-weight': theme.fontWeight || 600,
    '--label-size': `${theme.labelSize || 15}px`,
    '--icon-scale': theme.iconScale || 1,
  };
}

export function backgroundCss(bg) {
  if (!bg) return '#111';
  const dim = bg.dim ? `linear-gradient(rgba(0,0,0,${bg.dim / 100}), rgba(0,0,0,${bg.dim / 100})), ` : '';
  if (bg.type === 'gradient') return `${dim}linear-gradient(${bg.angle ?? 160}deg, ${bg.color}, ${bg.color2 || bg.color})`;
  if (bg.type === 'image' && bg.image) return `${dim}url("${bg.image}") center / cover no-repeat, ${bg.color || '#000'}`;
  return `${dim}${bg.color || '#111'}`.replace(/, $/, '');
}

export function allThemes(config) {
  return [...(config?.builtinThemes || []), ...(config?.themes || [])];
}

export function findTheme(config, id) {
  const list = allThemes(config);
  return list.find((t) => t.id === id) || list[0] || {};
}

// ------------------------------------------------------------ live states
// Mirror of status_key() in server/raspdeck/controls.py – keep both in sync.
const PC_KEYS = ['volume', 'mute', 'mic', 'media', 'load', 'display', 'output'];
const WIDGET_KEYS = { media: 'pc:media', pcload: 'pc:load', display: 'pc:display', weather: 'weather', calendar: 'calendar' };
const OBS_KEYS = ['record', 'stream', 'pause', 'scene'];
const MEDIA_KEYS = { playpause: 'pc:media', mute: 'pc:mute', volup: 'pc:volume', voldown: 'pc:volume' };

/** 'Discord.exe' → 'discord', like app_id() in server/raspdeck/pc.py */
export function appId(name) {
  return String(name || '').trim().split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
}

// volume and mute: microphone, a single program or the speakers
function soundKey(a, speaker) {
  if (a.target === 'app') return a.app ? `pc:app:${appId(a.app)}` : null;
  return a.target === 'mic' ? 'pc:mic' : speaker;
}

export function actionKey(a) {
  if (!a) return null;
  if (a.type === 'ha' && a.entity && a.op !== 'service') return `ha:${a.entity}`;
  if (a.type === 'hue' && a.op !== 'scene' && a.target?.id) return `hue:${a.target.type || 'grouped_light'}:${a.target.id}`;
  if (a.type === 'pc') {
    if (a.op === 'media') return MEDIA_KEYS[a.media || 'playpause'] || null;
    if (a.op === 'volume') return soundKey(a, 'pc:volume');
    if (a.op === 'mute') return soundKey(a, 'pc:mute');
    if (a.op === 'output') return a.outputs?.length === 1 ? `pc:output:${a.outputs[0].id}` : 'pc:output';
    if (a.op === 'display') return 'pc:display';
  }
  if (a.type === 'obs') {
    if (a.op === 'scene') return a.index ? `obs:scene#${a.index}` : a.scene ? `obs:scene:${a.scene}` : null;
    return OBS_KEYS.includes(a.op) ? `obs:${a.op}` : null;
  }
  if (a.type === 'deck' && String(a.op || '').startsWith('brightness')) return 'deck:brightness';
  return null;
}

export function sliderKey(w) {
  if (w.source === 'hue' && w.target?.id) return `hue:${w.target.type || 'grouped_light'}:${w.target.id}`;
  if (w.source === 'ha' && w.entity) return `ha:${w.entity}`;
  if (w.source === 'pc') return soundKey(w, 'pc:volume');
  if (w.source === 'deck') return 'deck:brightness';
  return null;
}

export function statusKey(button) {
  const st = button.status;
  if (st && st.source === 'none') return null;
  if (st && st.source === 'ha' && st.entity) return `ha:${st.entity}`;
  if (st && st.source === 'hue' && st.target?.id) return `hue:${st.target.type || 'grouped_light'}:${st.target.id}`;
  if (st && st.source === 'pc' && PC_KEYS.includes(st.key)) return `pc:${st.key}`;
  if (st && st.source === 'obs' && OBS_KEYS.includes(st.key)) return `obs:${st.key}`;
  const w = button.widget;
  if (w && w.type === 'sensor' && w.entity) return `ha:${w.entity}`;
  if (w && w.type === 'slider') return sliderKey(w);
  if (w && WIDGET_KEYS[w.type]) return WIDGET_KEYS[w.type];
  const key = actionKey(button.action);
  if (key) return key;
  if (button.mode === 'toggle') return `toggle:${button.id}`;
  return null;
}

// Slider range: Home Assistant numbers/thermostats bring their own, everything else is 0–100 %.
export function sliderRange(widget, state) {
  const lo = Number(state?.min ?? widget?.min ?? 0);
  let hi = Number(state?.max ?? widget?.max ?? 100);
  const step = Number(state?.step ?? widget?.step ?? 1) || 1;
  if (!(hi > lo)) hi = lo + 100;
  const pct = state?.min == null && state?.max == null;
  return { lo, hi, step, pct, unit: pct ? '%' : (state?.unit || '') };
}

export function snapValue(v, r) {
  const n = Math.round((Math.max(r.lo, Math.min(r.hi, v)) - r.lo) / r.step) * r.step + r.lo;
  return Math.round(n * 1000) / 1000;
}

export function formatValue(v, r, lang) {
  if (v == null || Number.isNaN(v)) return '–';
  const digits = r.step < 1 ? Math.min(2, String(r.step).split('.')[1]?.length || 1) : 0;
  const txt = Number(v).toLocaleString(loc(lang), { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return r.unit === '%' ? `${txt} %` : `${txt}${r.unit ? (r.unit === '°' ? '°' : ` ${r.unit}`) : ''}`;
}

// ----------------------------------------------------------------- timers
// Countdown / stopwatch widgets run on the deck itself and survive a reload.
const TIMER_STORE = 'raspdeck.timers';
let timers = {};
try { timers = JSON.parse(localStorage.getItem(TIMER_STORE) || '{}') || {}; } catch { timers = {}; }
const timerSubs = new Set();
function saveTimers() {
  try { localStorage.setItem(TIMER_STORE, JSON.stringify(timers)); } catch { /* private mode */ }
  timerSubs.forEach((fn) => fn({ ...timers }));
}
export function timerOf(id) {
  return timers[id] || { running: false, acc: 0, startedAt: 0, done: false };
}
export function timerElapsed(t, now = Date.now()) {
  return (t.acc || 0) + (t.running ? now - t.startedAt : 0);
}
export function timerToggle(id) {
  const t = timerOf(id);
  if (t.done) {
    delete timers[id];
  } else if (t.running) {
    timers[id] = { ...t, running: false, acc: timerElapsed(t), startedAt: 0 };
  } else {
    timers[id] = { ...t, running: true, startedAt: Date.now() };
  }
  saveTimers();
}
export function timerReset(id) {
  delete timers[id];
  saveTimers();
}
export function timerFinish(id, durationMs) {
  timers[id] = { running: false, acc: durationMs, startedAt: 0, done: true };
  saveTimers();
}
export function useTimers() {
  const [state, setState] = useState(timers);
  useEffect(() => {
    timerSubs.add(setState);
    return () => timerSubs.delete(setState);
  }, []);
  return state;
}

// --------------------------------------------------------------- widgets
function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function ClockWidget({ widget, lang }) {
  const now = useNow(1000);
  const time = now.toLocaleTimeString(loc(lang), { hour: '2-digit', minute: '2-digit', hour12: widget?.h12 || false });
  return html`<div class="rd-widget rd-clock">
    <div class="rd-clock-time">${time}${widget?.seconds ? html`<span class="rd-clock-sec">:${String(now.getSeconds()).padStart(2, '0')}</span>` : null}</div>
    <div class="rd-clock-date">${now.toLocaleDateString(loc(lang), { weekday: 'long', day: 'numeric', month: 'long' })}</div>
  </div>`;
}

export function DateWidget({ lang }) {
  const now = useNow(30000);
  return html`<div class="rd-widget rd-date">
    <div class="rd-date-day">${now.getDate()}</div>
    <div class="rd-date-rest">
      <div>${now.toLocaleDateString(loc(lang), { weekday: 'long' })}</div>
      <div class="rd-dim">${now.toLocaleDateString(loc(lang), { month: 'long', year: 'numeric' })}</div>
    </div>
  </div>`;
}

const mdi = (value) => ({ type: 'mdi', value });

// Squares and tall buttons slide vertically, wide ones horizontally.
export function sliderVertical(button) {
  const o = button.widget?.orientation;
  if (o === 'h') return false;
  if (o === 'v') return true;
  return (button.h || 1) >= (button.w || 1);
}

function SliderFace({ button, state, local, lang, labelPos }) {
  const w = button.widget || {};
  const r = sliderRange(w, state);
  const live = state?.value != null ? Number(state.value) : null;
  const value = local != null ? local : live;
  const frac = value == null ? 0 : (value - r.lo) / (r.hi - r.lo);
  const pct = `${Math.max(0, Math.min(1, frac)) * 100}%`;
  const vertical = sliderVertical(button);
  const muted = state?.muted && local == null;
  let text = value == null ? '–' : formatValue(value, r, lang);
  if (muted) text = state.text;
  const icon = button.icon?.value ? button.icon : mdi(w.source === 'pc' ? (muted ? 'volume-off' : 'volume-high')
    : w.source === 'deck' ? 'brightness-6' : 'tune-vertical');
  return html`<div class=${`rd-slider ${vertical ? 'is-v' : 'is-h'}${value == null ? ' is-unknown' : ''}${muted ? ' is-muted' : ''}`}>
    <div class="rd-slider-fill" style=${vertical ? { height: pct } : { width: pct }}></div>
    <div class="rd-slider-body">
      <${Icon} icon=${icon} color=${button.style?.iconColor} />
      <div class="rd-slider-text">
        ${labelPos !== 'hidden' && button.label ? html`<div class="rd-label">${button.label}</div>` : null}
        <div class="rd-slider-value">${text}</div>
      </div>
    </div>
  </div>`;
}

function MediaWidget({ state }) {
  if (!state) {
    return html`<div class="rd-widget rd-media is-empty"><${Icon} icon=${mdi('monitor-off')} /><div class="rd-dim">${tr('PC nicht verbunden')}</div></div>`;
  }
  if (state.idle) {
    return html`<div class="rd-widget rd-media is-empty"><${Icon} icon=${mdi('music-note')} /><div class="rd-dim">${state.text}</div></div>`;
  }
  return html`<div class=${`rd-widget rd-media${state.cover ? ' has-cover' : ''}${state.playing ? ' is-playing' : ''}`}>
    ${state.cover ? html`<div class="rd-media-bg" style=${{ backgroundImage: `url("${state.cover}")` }}></div>
      <img class="rd-media-cover" src=${state.cover} alt="" draggable="false" />`
    : html`<div class="rd-media-cover rd-media-nocover"><${Icon} icon=${mdi('music')} /></div>`}
    <div class="rd-media-info">
      <div class="rd-media-title">${state.title}</div>
      ${state.artist ? html`<div class="rd-media-artist">${state.artist}</div>` : null}
      ${state.app ? html`<div class="rd-media-app">${state.app}</div>` : null}
    </div>
    <div class="rd-media-state"><${Icon} icon=${mdi(state.playing ? 'pause' : 'play')} /></div>
  </div>`;
}

function LoadWidget({ state, lang }) {
  const gb = (v) => Number(v).toLocaleString(loc(lang), { maximumFractionDigits: 1 });
  if (!state) {
    return html`<div class="rd-widget rd-load is-empty"><${Icon} icon=${mdi('monitor-off')} /><div class="rd-dim">${tr('PC nicht verbunden')}</div></div>`;
  }
  const rows = [['CPU', state.cpu], ['RAM', state.ram], ['GPU', state.gpu]].filter(([, v]) => v != null);
  return html`<div class="rd-widget rd-load">
    ${rows.map(([k, v]) => html`<div class=${`rd-load-row${v >= 85 ? ' is-high' : ''}`}>
      <span class="rd-load-name">${k}</span>
      <span class="rd-load-bar"><i style=${{ width: `${v}%` }}></i></span>
      <span class="rd-load-val">${v}%</span>
    </div>`)}
    ${state.ramTotalGb ? html`<div class="rd-load-ram">${gb(state.ramUsedGb)} / ${gb(state.ramTotalGb)} GB</div>` : null}
  </div>`;
}

function WeatherWidget({ state, lang }) {
  if (!state) {
    return html`<div class="rd-widget rd-weather is-empty"><${Icon} icon=${mdi('weather-partly-cloudy')} />
      <div class="rd-dim">${tr('Ort im Editor wählen')}</div></div>`;
  }
  const days = (state.days || []).slice(1, 4);
  return html`<div class="rd-widget rd-weather">
    <div class="rd-weather-now">
      <${Icon} icon=${mdi(state.icon)} />
      <div>
        <div class="rd-weather-temp">${state.temp ?? '–'}°</div>
        <div class="rd-weather-desc">${state.desc}</div>
        ${state.place ? html`<div class="rd-weather-place">${state.place}</div>` : null}
      </div>
    </div>
    ${days.length ? html`<div class="rd-weather-days">${days.map((d) => html`<div class="rd-weather-day">
      <span>${new Date(`${d.date}T12:00:00`).toLocaleDateString(loc(lang), { weekday: 'short' })}</span>
      <${Icon} icon=${mdi(d.icon)} />
      <span>${d.max ?? '–'}° <em>${d.min ?? '–'}°</em></span>
    </div>`)}</div>` : null}
  </div>`;
}

function fmtDuration(ms, withHours) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h || withHours ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function TimerWidget({ button, timer, lang }) {
  const w = button.widget || {};
  const t = timer || { running: false, acc: 0 };
  const [, tick] = useState(0);
  useEffect(() => {
    if (!t.running) return undefined;
    const iv = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(iv);
  }, [t.running]);
  const elapsed = timerElapsed(t);
  const countdown = w.mode !== 'stopwatch';
  const duration = Math.max(1, Number(w.seconds) || 300) * 1000;
  const shown = countdown ? duration - elapsed : elapsed;
  const fresh = !t.running && !elapsed;
  const label = button.label || (countdown ? (lang === 'en' ? 'Timer' : 'Timer') : (lang === 'en' ? 'Stopwatch' : 'Stoppuhr'));
  return html`<div class=${`rd-widget rd-timer${t.running ? ' is-running' : ''}${t.done ? ' is-done' : ''}${!t.running && elapsed && !t.done ? ' is-paused' : ''}`}>
    ${countdown && html`<div class="rd-timer-ring" style=${{ '--p': `${Math.min(1, elapsed / duration) * 360}deg` }}></div>`}
    <div class="rd-timer-time">${fmtDuration(shown, duration >= 3600000)}</div>
    <div class="rd-timer-label">${t.done ? (lang === 'en' ? 'Done!' : 'Abgelaufen!') : label}</div>
    <div class="rd-timer-hint"><${Icon} icon=${mdi(t.done ? 'restart' : t.running ? 'pause' : fresh ? 'play' : 'play')} /></div>
  </div>`;
}

function dayLabel(date, lang) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const diff = Math.round((d - today) / 86400000);
  if (diff === 0) return lang === 'en' ? 'Today' : 'Heute';
  if (diff === 1) return lang === 'en' ? 'Tomorrow' : 'Morgen';
  return d.toLocaleDateString(loc(lang), { weekday: 'short', day: 'numeric', month: 'numeric' });
}

function CalendarWidget({ state, lang, button }) {
  const now = useNow(60000);
  if (!state) {
    return html`<div class="rd-widget rd-cal is-empty"><${Icon} icon=${mdi('calendar-month')} />
      <div class="rd-dim">${tr('Kalender im Editor verbinden')}</div></div>`;
  }
  const events = (state.events || []).filter((e) => e.end > now.getTime()).slice(0, 12);
  let lastDay = null;
  return html`<div class="rd-widget rd-cal">
    ${button.label ? html`<div class="rd-cal-head">${button.label}</div>` : null}
    ${events.length === 0 ? html`<div class="rd-dim rd-cal-none">${lang === 'en' ? 'No appointments' : 'Keine Termine'}</div>` : null}
    ${events.map((e) => {
    const start = e.allDay ? new Date(`${e.date}T00:00:00`) : new Date(e.start);
    const day = e.allDay && start < now ? new Date(now) : start;
    const label = dayLabel(day, lang);
    const head = label !== lastDay ? html`<div class="rd-cal-day">${label}</div>` : null;
    lastDay = label;
    const time = e.allDay ? (lang === 'en' ? 'all day' : 'ganztägig') : start.toLocaleTimeString(loc(lang), { hour: '2-digit', minute: '2-digit' });
    return html`${head}<div class=${`rd-cal-ev${!e.allDay && e.start <= now.getTime() ? ' is-now' : ''}`}>
      <i style=${e.color ? { background: e.color } : undefined}></i><span class="rd-cal-time">${time}</span><span class="rd-cal-title">${e.title}</span>
    </div>`;
  })}
  </div>`;
}

// The live picture only exists on the deck itself (web/deck/display.js), the editor shows this.
function DisplayPlaceholder({ button, state, lang }) {
  return html`<div class="rd-widget rd-display is-empty"><${Icon} icon=${mdi('monitor-share')} />
    <div class="rd-display-name">${button.label || (lang === 'en' ? 'PC screen' : 'PC-Bildschirm')}</div>
    ${state?.on ? html`<div class="rd-dim">${lang === 'en' ? 'Running on the deck' : 'Läuft auf dem Deck'}</div>` : null}</div>`;
}

// ---------------------------------------------------------------- button
export function DeckButton({ button, state, theme, lang, pressed, feedback, selected, editing, local, timer, dragging, renderDisplay, handlers = {} }) {
  const s = button.style || {};
  const on = !!(state && state.on) && s.highlight !== false;
  const alt = button.mode === 'toggle' && !!state?.on;
  const icon = alt && button.icon2?.value ? button.icon2 : button.icon;
  const labelText = alt && button.label2 ? button.label2 : button.label;
  const vars = {};
  if (s.bg) vars['--b-bg'] = s.bg;
  if (s.fg) vars['--b-fg'] = s.fg;
  if (s.border) vars['--b-border'] = s.border;
  if (s.activeBg) vars['--b-active-bg'] = s.activeBg;
  if (s.labelSize) vars['--label-size'] = `${s.labelSize}px`;
  if (s.iconScale) vars['--icon-scale'] = s.iconScale;
  const labelPos = s.labelPosition || theme.labelPosition || 'bottom';
  const widget = button.widget?.type;
  const display = button.display || (widget === 'sensor' ? 'value' : 'icon');
  const isWidget = ['slider', 'media', 'pcload', 'weather', 'timer', 'calendar', 'display'].includes(widget);
  const cls = [
    'rd-btn',
    widget && `w-${widget}`,
    `style-${theme.button?.style || 'flat'}`,
    `label-${labelPos}`,
    on && !['slider', 'media', 'display'].includes(widget) && 'is-on',
    on && state.onair && 'is-onair',
    pressed && 'is-pressed',
    dragging && 'is-dragging',
    feedback && `fb-${feedback}`,
    selected && 'is-selected',
    editing && 'is-editing',
    !labelText && 'no-label',
    icon?.type === 'image' && icon.fit === 'cover' && 'img-cover',
    s.bgImage && 'has-bg-image',
  ].filter(Boolean).join(' ');

  let body;
  if (widget === 'clock') body = html`<${ClockWidget} widget=${button.widget} lang=${lang} />`;
  else if (widget === 'date') body = html`<${DateWidget} lang=${lang} />`;
  else if (widget === 'slider') body = html`<${SliderFace} button=${button} state=${state} local=${local} lang=${lang} labelPos=${labelPos} />`;
  else if (widget === 'media') body = html`<${MediaWidget} state=${state} />`;
  else if (widget === 'pcload') body = html`<${LoadWidget} state=${state} lang=${lang} />`;
  else if (widget === 'weather') body = html`<${WeatherWidget} state=${state} lang=${lang} />`;
  else if (widget === 'timer') body = html`<${TimerWidget} button=${button} timer=${timer} lang=${lang} />`;
  else if (widget === 'calendar') body = html`<${CalendarWidget} state=${state} lang=${lang} button=${button} />`;
  else if (widget === 'display') body = renderDisplay ? renderDisplay(button) : html`<${DisplayPlaceholder} button=${button} state=${state} lang=${lang} />`;
  else {
    const showValue = state && state.text != null && (display === 'value' || (s.showState ?? (state.onair || state.showText))); // running time of a recording, name of the audio output
    const bar = state?.bar != null ? state.bar : (state?.on && state?.brightness != null ? state.brightness : null);
    body = html`
      ${display === 'value' && state?.text != null
        ? html`<div class="rd-bigvalue">${state.text}</div>`
        : html`<${Icon} icon=${icon} color=${s.iconColor} />`}
      ${labelPos !== 'hidden' && labelText ? html`<div class="rd-label">${labelText}</div>` : null}
      ${display !== 'value' && showValue ? html`<div class="rd-value">${state.text}</div>` : null}
      ${bar != null && s.showBar !== false && button.action?.type !== 'none'
        ? html`<div class="rd-bar" style=${{ width: `${bar}%` }}></div>` : null}`;
  }
  const style = {
    ...vars,
    gridColumn: `${button.x + 1} / span ${button.w || 1}`,
    gridRow: `${button.y + 1} / span ${button.h || 1}`,
  };
  if (s.bgImage) style.backgroundImage = `url("${s.bgImage}")`;
  return html`<div class=${cls} style=${style} data-id=${button.id} ...${handlers}>
    <div class=${`rd-face${isWidget ? ' rd-face-widget' : ''}`}>${body}</div>
  </div>`;
}

// ------------------------------------------------------------------ grid
export function DeckGrid({ profile, page, theme, states = {}, lang, pressedId, feedbacks = {}, selectedId,
  editing = false, buttonHandlers, renderEmpty, locals = {}, draggingId = null, renderDisplay, children }) {
  const timerStates = useTimers();
  const grid = profile.grid || { cols: 5, rows: 3, gap: 12, padding: 14 };
  const style = {
    '--cols': grid.cols,
    '--rows': grid.rows,
    '--gap': `${grid.gap}px`,
    '--pad': `${grid.padding ?? 14}px`,
  };
  const occupied = useMemo(() => {
    const set = new Set();
    for (const b of page?.buttons || []) {
      for (let x = b.x; x < b.x + (b.w || 1); x++) for (let y = b.y; y < b.y + (b.h || 1); y++) set.add(`${x},${y}`);
    }
    return set;
  }, [page]);
  const empties = [];
  if (renderEmpty) {
    for (let y = 0; y < grid.rows; y++) for (let x = 0; x < grid.cols; x++) {
      if (!occupied.has(`${x},${y}`)) empties.push(renderEmpty(x, y));
    }
  }
  return html`<div class=${`rd-grid press-${theme.press || 'scale'}`} style=${style}>
    ${empties}
    ${(page?.buttons || []).map((b) => html`<${DeckButton}
      key=${b.id}
      button=${b}
      theme=${theme}
      lang=${lang}
      state=${states[statusKey(b)]}
      pressed=${pressedId === b.id}
      feedback=${feedbacks[b.id]}
      selected=${selectedId === b.id}
      editing=${editing}
      local=${locals[b.id]}
      dragging=${draggingId === b.id}
      renderDisplay=${renderDisplay}
      timer=${b.widget?.type === 'timer' ? timerStates[b.id] : undefined}
      handlers=${buttonHandlers ? buttonHandlers(b) : undefined} />`)}
    ${children}
  </div>`;
}

export function DeckSurface({ theme, children, className = '' }) {
  return html`<div class=${`rd-surface ${className}`} style=${{ ...themeVars(theme), background: backgroundCss(theme.background) }}>
    ${children}
  </div>`;
}

// ------------------------------------------------------------------ misc
export function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

export function uid(prefix = '') {
  return prefix + Math.random().toString(16).slice(2, 10);
}
