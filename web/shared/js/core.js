// Shared building blocks for the deck (Pi) and the editor (PC):
// icon rendering, themes → CSS variables, live states and the button grid.
import { html, useEffect, useState, useMemo } from '../vendor/preact-htm.js';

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
    if (!mdiCache) loadMdi().then(setIcons);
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
export function statusKey(button) {
  const st = button.status;
  if (st && st.source === 'none') return null;
  if (st && st.source === 'ha' && st.entity) return `ha:${st.entity}`;
  if (st && st.source === 'hue' && st.target?.id) return `hue:${st.target.type || 'grouped_light'}:${st.target.id}`;
  const w = button.widget;
  if (w && w.type === 'sensor' && w.entity) return `ha:${w.entity}`;
  const a = button.action || {};
  if (a.type === 'ha' && a.entity && a.op !== 'service') return `ha:${a.entity}`;
  if (a.type === 'hue' && a.op !== 'scene' && a.target?.id) return `hue:${a.target.type || 'grouped_light'}:${a.target.id}`;
  return null;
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
  const loc = lang === 'en' ? 'en-GB' : 'de-DE';
  const time = now.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', hour12: widget?.h12 || false });
  return html`<div class="rd-widget rd-clock">
    <div class="rd-clock-time">${time}${widget?.seconds ? html`<span class="rd-clock-sec">:${String(now.getSeconds()).padStart(2, '0')}</span>` : null}</div>
    <div class="rd-clock-date">${now.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
  </div>`;
}

export function DateWidget({ lang }) {
  const now = useNow(30000);
  const loc = lang === 'en' ? 'en-GB' : 'de-DE';
  return html`<div class="rd-widget rd-date">
    <div class="rd-date-day">${now.getDate()}</div>
    <div class="rd-date-rest">
      <div>${now.toLocaleDateString(loc, { weekday: 'long' })}</div>
      <div class="rd-dim">${now.toLocaleDateString(loc, { month: 'long', year: 'numeric' })}</div>
    </div>
  </div>`;
}

// ---------------------------------------------------------------- button
export function DeckButton({ button, state, theme, lang, pressed, feedback, selected, editing, handlers = {} }) {
  const s = button.style || {};
  const on = !!(state && state.on) && s.highlight !== false;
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
  const cls = [
    'rd-btn',
    `style-${theme.button?.style || 'flat'}`,
    `label-${labelPos}`,
    on && 'is-on',
    pressed && 'is-pressed',
    feedback && `fb-${feedback}`,
    selected && 'is-selected',
    editing && 'is-editing',
    !button.label && 'no-label',
    button.icon?.type === 'image' && button.icon.fit === 'cover' && 'img-cover',
    s.bgImage && 'has-bg-image',
  ].filter(Boolean).join(' ');

  let body;
  if (widget === 'clock') body = html`<${ClockWidget} widget=${button.widget} lang=${lang} />`;
  else if (widget === 'date') body = html`<${DateWidget} lang=${lang} />`;
  else {
    const showValue = state && state.text != null && (display === 'value' || s.showState);
    body = html`
      ${display === 'value' && state?.text != null
        ? html`<div class="rd-bigvalue">${state.text}</div>`
        : html`<${Icon} icon=${button.icon} color=${s.iconColor} />`}
      ${labelPos !== 'hidden' && button.label ? html`<div class="rd-label">${button.label}</div>` : null}
      ${display !== 'value' && showValue ? html`<div class="rd-value">${state.text}</div>` : null}
      ${state && state.brightness != null && state.on && s.showBar !== false && button.action?.type !== 'none'
        ? html`<div class="rd-bar" style=${{ width: `${state.brightness}%` }}></div>` : null}`;
  }
  const style = {
    ...vars,
    gridColumn: `${button.x + 1} / span ${button.w || 1}`,
    gridRow: `${button.y + 1} / span ${button.h || 1}`,
  };
  if (s.bgImage) style.backgroundImage = `url("${s.bgImage}")`;
  return html`<div class=${cls} style=${style} data-id=${button.id} ...${handlers}>
    <div class="rd-face">${body}</div>
  </div>`;
}

// ------------------------------------------------------------------ grid
export function DeckGrid({ profile, page, theme, states = {}, lang, pressedId, feedbacks = {}, selectedId,
  editing = false, buttonHandlers, renderEmpty, children }) {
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
