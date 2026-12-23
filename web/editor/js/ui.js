// Small UI kit for the editor.
import { html, useState, useEffect, useRef, Icon } from '../../shared/js/core.js';
import { t } from '../../shared/js/i18n.js';

export function I(name, cls = '') {
  return html`<span class=${`ui-ico ${cls}`}><${Icon} icon=${{ type: 'mdi', value: name }} /></span>`;
}

export function Button({ icon, children, kind = 'default', small, onClick, disabled, title, type = 'button', busy }) {
  return html`<button type=${type} class=${`ui-btn ui-btn-${kind}${small ? ' ui-btn-sm' : ''}${busy ? ' is-busy' : ''}`}
    onClick=${onClick} disabled=${disabled || busy} title=${title}>
    ${icon && I(icon)}${children && html`<span>${children}</span>`}
  </button>`;
}

export function IconButton({ icon, title, onClick, active, danger, disabled }) {
  return html`<button type="button" class=${`ui-iconbtn${active ? ' is-active' : ''}${danger ? ' is-danger' : ''}`}
    title=${title} aria-label=${title} onClick=${onClick} disabled=${disabled}>${I(icon)}</button>`;
}

export function Field({ label, hint, children, inline }) {
  return html`<label class=${`ui-field${inline ? ' ui-field-inline' : ''}`}>
    ${label && html`<span class="ui-label">${label}</span>`}
    ${children}
    ${hint && html`<span class="ui-hint">${hint}</span>`}
  </label>`;
}

export function TextInput({ value, onInput, placeholder, type = 'text', mono, autoFocus, list, onKeyDown, onBlur }) {
  return html`<input class=${`ui-input${mono ? ' mono' : ''}`} type=${type} value=${value ?? ''}
    placeholder=${placeholder} list=${list} autoFocus=${autoFocus}
    onInput=${(e) => onInput(e.currentTarget.value)} onKeyDown=${onKeyDown} onBlur=${onBlur} />`;
}

export function TextArea({ value, onInput, placeholder, rows = 4, mono = true }) {
  return html`<textarea class=${`ui-input ui-textarea${mono ? ' mono' : ''}`} rows=${rows} placeholder=${placeholder}
    value=${value ?? ''} onInput=${(e) => onInput(e.currentTarget.value)} spellcheck="false"></textarea>`;
}

export function NumberInput({ value, onInput, min, max, step = 1, suffix }) {
  return html`<div class="ui-number">
    <input class="ui-input" type="number" value=${value ?? ''} min=${min} max=${max} step=${step}
      onInput=${(e) => { const v = e.currentTarget.valueAsNumber; if (!Number.isNaN(v)) onInput(v); }} />
    ${suffix && html`<span class="ui-suffix">${suffix}</span>`}
  </div>`;
}

export function Select({ value, onChange, options, placeholder }) {
  return html`<div class="ui-select">
    <select class="ui-input" value=${value ?? ''} onChange=${(e) => onChange(e.currentTarget.value)}>
      ${placeholder && html`<option value="" disabled selected=${!value}>${placeholder}</option>`}
      ${options.map((o) => (o.group
    ? html`<optgroup label=${o.group}>${o.options.map((x) => html`<option value=${x.value} selected=${x.value === value}>${x.label}</option>`)}</optgroup>`
    : html`<option value=${o.value} selected=${o.value === value}>${o.label}</option>`))}
    </select>
    ${I('chevron-down', 'ui-select-caret')}
  </div>`;
}

export function Segmented({ value, onChange, options }) {
  return html`<div class="ui-seg">
    ${options.map((o) => html`<button type="button" class=${o.value === value ? 'is-on' : ''}
      onClick=${() => onChange(o.value)} title=${o.title || o.label}>${o.icon ? I(o.icon) : null}${o.label && html`<span>${o.label}</span>`}</button>`)}
  </div>`;
}

export function Toggle({ value, onChange, label, hint }) {
  return html`<label class="ui-toggle">
    <input type="checkbox" checked=${!!value} onChange=${(e) => onChange(e.currentTarget.checked)} />
    <span class="ui-switch"></span>
    <span class="ui-toggle-text">${label}${hint && html`<small>${hint}</small>`}</span>
  </label>`;
}

export function Slider({ value, onInput, min = 0, max = 100, step = 1, suffix = '' }) {
  return html`<div class="ui-slider">
    <input type="range" min=${min} max=${max} step=${step} value=${value ?? min}
      onInput=${(e) => onInput(e.currentTarget.valueAsNumber)} />
    <span class="ui-slider-val">${value ?? '–'}${suffix}</span>
  </div>`;
}

function splitColor(c) {
  if (!c || typeof c !== 'string' || !c.startsWith('#')) return { hex: '#000000', alpha: 100 };
  let h = c.slice(1);
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  const hex = `#${h.slice(0, 6)}`;
  const alpha = h.length === 8 ? Math.round((parseInt(h.slice(6, 8), 16) / 255) * 100) : 100;
  return { hex, alpha };
}

function joinColor(hex, alpha) {
  if (alpha >= 100) return hex.toUpperCase();
  return (hex + Math.round((alpha / 100) * 255).toString(16).padStart(2, '0')).toUpperCase();
}

export function ColorField({ value, onInput, alpha = false, allowEmpty = false, placeholder }) {
  const { hex, alpha: a } = splitColor(value);
  const empty = !value;
  return html`<div class=${`ui-color${empty ? ' is-empty' : ''}`}>
    <span class="ui-color-swatch" style=${{ '--c': value || 'transparent' }}>
      <input type="color" value=${hex} onInput=${(e) => onInput(joinColor(e.currentTarget.value, empty ? 100 : a))} />
    </span>
    <input class="ui-input mono" value=${value || ''} placeholder=${placeholder || (allowEmpty ? t('Standard') : '#RRGGBB')}
      onChange=${(e) => { const v = e.currentTarget.value.trim(); onInput(v ? (v.startsWith('#') ? v : `#${v}`) : (allowEmpty ? null : value)); }} />
    ${alpha && !empty && html`<input class="ui-color-alpha" type="range" min="0" max="100" value=${a}
      title=${t('Deckkraft')} onInput=${(e) => onInput(joinColor(hex, e.currentTarget.valueAsNumber))} />`}
    ${allowEmpty && !empty && html`<button type="button" class="ui-color-reset" title=${t('Zurücksetzen')} onClick=${() => onInput(null)}>${I('close')}</button>`}
  </div>`;
}

export function Section({ title, icon, children, open: initial = true, right }) {
  const [open, setOpen] = useState(initial);
  return html`<section class=${`ui-section${open ? ' is-open' : ''}`}>
    <header onClick=${() => setOpen(!open)}>
      ${icon && I(icon)}<h3>${title}</h3><span class="ui-sec-right" onClick=${(e) => e.stopPropagation()}>${right}</span>
      ${I('chevron-down', 'ui-sec-caret')}
    </header>
    ${open && html`<div class="ui-section-body">${children}</div>`}
  </section>`;
}

export function Card({ title, icon, status, children, actions }) {
  return html`<div class="ui-card">
    <div class="ui-card-head">${icon && html`<div class="ui-card-icon">${I(icon)}</div>`}
      <div class="ui-card-title"><h3>${title}</h3>${status}</div>
      <div class="ui-card-actions">${actions}</div></div>
    <div class="ui-card-body">${children}</div>
  </div>`;
}

export function StatusPill({ status, label }) {
  const map = { connected: 'ok', ok: 'ok', connecting: 'warn', error: 'bad', unconfigured: 'off', off: 'off' };
  return html`<span class=${`ui-pill ui-pill-${map[status] || 'off'}`}><i></i>${label}</span>`;
}

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return html`<div class="ui-modal-backdrop" onMouseDown=${(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div class=${`ui-modal${wide ? ' ui-modal-wide' : ''}`} role="dialog">
      <header><h2>${title}</h2><${IconButton} icon="close" title=${t('Schließen')} onClick=${onClose} /></header>
      <div class="ui-modal-body">${children}</div>
      ${footer && html`<footer>${footer}</footer>`}
    </div>
  </div>`;
}

export function Tabs({ value, onChange, tabs }) {
  return html`<div class="ui-tabs" role="tablist">
    ${tabs.map((tb) => html`<button type="button" role="tab" class=${tb.value === value ? 'is-on' : ''}
      onClick=${() => onChange(tb.value)}>${tb.icon && I(tb.icon)}${tb.label}</button>`)}
  </div>`;
}

export function Empty({ icon, title, children }) {
  return html`<div class="ui-empty">${icon && I(icon)}<strong>${title}</strong><div>${children}</div></div>`;
}

/** Searchable list – used for HA entities, Hue targets, etc. */
export function Combo({ value, onChange, items, placeholder = t('Suchen …'), render, emptyText = t('Nichts gefunden') }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const ref = useRef();
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    addEventListener('mousedown', close);
    return () => removeEventListener('mousedown', close);
  }, [open]);
  const sel = items.find((i) => i.value === value);
  const ql = q.trim().toLowerCase();
  const filtered = ql ? items.filter((i) => `${i.label} ${i.sub || ''} ${i.value}`.toLowerCase().includes(ql)) : items;
  return html`<div class="ui-combo" ref=${ref}>
    <button type="button" class="ui-input ui-combo-btn" onClick=${() => setOpen(!open)}>
      <span class=${sel ? '' : 'ui-placeholder'}>${sel ? sel.label : (value || t('Auswählen …'))}</span>
      ${sel?.sub && html`<small>${sel.sub}</small>`}
      ${I('chevron-down', 'ui-select-caret')}
    </button>
    ${open && html`<div class="ui-combo-pop">
      <input class="ui-input" autoFocus placeholder=${placeholder} value=${q} onInput=${(e) => setQ(e.currentTarget.value)} />
      <div class="ui-combo-list">
        ${filtered.slice(0, 200).map((i) => html`<button type="button" class=${i.value === value ? 'is-on' : ''}
          onClick=${() => { onChange(i.value, i); setOpen(false); setQ(''); }}>
          ${render ? render(i) : html`<span>${i.label}</span>${i.sub && html`<small>${i.sub}</small>`}`}
        </button>`)}
        ${!filtered.length && html`<div class="ui-combo-empty">${emptyText}</div>`}
      </div>
    </div>`}
  </div>`;
}
