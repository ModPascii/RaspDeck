// "Knöpfe" view: profile/page toolbar, live deck preview with drag & drop, inspector.
import {
  html, useState, useEffect, useRef, useLayoutEffect, useCallback,
  DeckGrid, DeckSurface, findTheme, allThemes, uid, clone, statusKey,
} from '../../shared/js/core.js';
import { t } from '../../shared/js/i18n.js';
import {
  S, update, updateButton, updatePage, updateProfile, select, currentProfile, currentPage, currentButton,
  wsSend, toast, undo, canUndo, set,
} from './store.js';
import {
  Button, IconButton, Field, TextInput, Select, Segmented, Toggle, Slider, ColorField, Section, I, Modal, NumberInput,
} from './ui.js';
import { ActionEditor, testAction, EntityCombo, useHue, describeAction } from './actions.js';
import { TemplatesModal, ShareModal } from './templates.js';
import { IconPicker, IconPreview, uploadImage } from './iconpicker.js';
import {
  WIDGET_TYPES, WIDE_WIDGETS, NO_ACTION_WIDGETS, ICON_WIDGETS, NO_LABEL_WIDGETS, widgetDefaults, defaultLabel,
  WidgetSettings, ToggleSettings, ConfirmSettings,
} from './widgets.js';

const DEFAULT_VIEWPORT = { w: 800, h: 480 };
let clipboard = null;

function occupiedCells(page, exceptId) {
  const set = new Map();
  for (const b of page.buttons) {
    if (b.id === exceptId) continue;
    for (let x = b.x; x < b.x + b.w; x++) for (let y = b.y; y < b.y + b.h; y++) set.set(`${x},${y}`, b);
  }
  return set;
}

function fits(page, grid, rect, exceptId) {
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > grid.cols || rect.y + rect.h > grid.rows) return false;
  const occ = occupiedCells(page, exceptId);
  for (let x = rect.x; x < rect.x + rect.w; x++) for (let y = rect.y; y < rect.y + rect.h; y++) if (occ.has(`${x},${y}`)) return false;
  return true;
}

function firstFree(page, grid, w = 1, h = 1) {
  for (let y = 0; y < grid.rows; y++) for (let x = 0; x < grid.cols; x++) {
    if (fits(page, grid, { x, y, w, h })) return { x, y };
  }
  return null;
}

export function newButton(x, y, extra = {}) {
  return { id: uid('b'), x, y, w: 1, h: 1, label: 'Knopf', icon: { type: 'mdi', value: 'gesture-tap-button' },
    style: {}, action: { type: 'none' }, ...extra };
}

// ================================================================ view
export function ButtonsView() {
  const prof = currentProfile();
  const page = currentPage();
  if (!prof || !page) return null;
  return html`<div class="buttons-view">
    <div class="bv-main">
      <${Toolbar} prof=${prof} page=${page} />
      <${PageTabs} prof=${prof} page=${page} />
      <${Canvas} prof=${prof} page=${page} />
    </div>
    <aside class="inspector">
      ${currentButton() ? html`<${ButtonInspector} key=${S.sel.button} button=${currentButton()} prof=${prof} page=${page} />`
    : html`<${PageInspector} prof=${prof} page=${page} />`}
    </aside>
  </div>`;
}

// ------------------------------------------------------------- toolbar
function Toolbar({ prof, page }) {
  const [modal, setModal] = useState(null);
  const themes = allThemes(S.config);
  const grid = prof.grid;
  const setGrid = (p) => updateProfile((pr) => { pr.grid = { ...pr.grid, ...p }; }, { coalesce: true });
  const shrinkWouldDrop = (p) => {
    const g = { ...grid, ...p };
    return prof.pages.some((pg) => pg.buttons.some((b) => b.x + b.w > g.cols || b.y + b.h > g.rows));
  };
  const changeGrid = (p) => {
    if (shrinkWouldDrop(p) && !confirm('Einige Knöpfe liegen außerhalb des neuen Rasters und werden entfernt bzw. verkleinert. Fortfahren?')) return;
    setGrid(p);
  };
  const dv = S.runtime?.deckView;
  const onDeck = !!S.runtime?.decksOnline && dv?.profile === prof.id && dv?.page === page.id;
  return html`<div class="toolbar">
    <div class="tb-group">
      <span class="tb-label">Profil</span>
      <${Select} value=${prof.id} onChange=${(v) => select({ profile: v, page: null, button: null })}
        options=${S.config.profiles.map((p) => ({ value: p.id, label: p.name }))} />
      <${IconButton} icon="dots-horizontal" title="Profil verwalten" onClick=${() => setModal('profile')} />
      <${Button} small icon="view-grid-plus-outline" onClick=${() => setModal('templates')}>${t('Vorlagen')}<//>
    </div>
    <div class="tb-group">
      <span class="tb-label">Design</span>
      <${Select} value=${prof.theme} onChange=${(v) => updateProfile((p) => { p.theme = v; })}
        options=${themes.map((t) => ({ value: t.id, label: t.name }))} />
    </div>
    <div class="tb-group tb-grid" title="Raster">
      ${I('grid')}
      <${Stepper} value=${grid.cols} min=${1} max=${12} onChange=${(v) => changeGrid({ cols: v })} />
      <span class="tb-x">×</span>
      <${Stepper} value=${grid.rows} min=${1} max=${8} onChange=${(v) => changeGrid({ rows: v })} />
    </div>
    <div class="spacer"></div>
    <${IconButton} icon="undo" title="Rückgängig (Strg+Z)" disabled=${!canUndo()} onClick=${undo} />
    <${IconButton} icon=${S.followDeck ? 'link-variant' : 'link-variant-off'} active=${S.followDeck}
      title="Deck synchron: Seitenwechsel im Editor und auf dem Deck folgen einander" onClick=${() => {
        set({ followDeck: !S.followDeck });
        if (S.followDeck) wsSend({ type: 'nav', profile: prof.id, page: page.id });
      }} />
    <${IconButton} icon=${onDeck ? 'cast-connected' : 'cast'} active=${onDeck} disabled=${!S.runtime?.decksOnline}
      title=${!S.runtime?.decksOnline ? 'Deck-Display ist nicht verbunden' : onDeck ? 'Diese Seite wird gerade auf dem Deck angezeigt' : 'Diese Seite auf dem Deck anzeigen'}
      onClick=${() => wsSend({ type: 'nav', profile: prof.id, page: page.id })} />
    ${modal === 'profile' && html`<${ProfileModal} prof=${prof} onClose=${() => setModal(null)} onShare=${() => setModal('share')} />`}
    ${modal === 'templates' && html`<${TemplatesModal} onClose=${() => setModal(null)} />`}
    ${modal === 'share' && html`<${ShareModal} prof=${prof} onClose=${() => setModal(null)} />`}
  </div>`;
}

function Stepper({ value, min, max, onChange }) {
  return html`<div class="stepper">
    <button type="button" disabled=${value <= min} onClick=${() => onChange(value - 1)}>−</button>
    <span>${value}</span>
    <button type="button" disabled=${value >= max} onClick=${() => onChange(value + 1)}>+</button>
  </div>`;
}

function ProfileModal({ prof, onClose, onShare }) {
  const [name, setName] = useState(prof.name);
  const addProfile = (copyFrom) => {
    const id = uid('prof-');
    update('profiles', (profiles) => {
      const base = copyFrom ? clone(copyFrom) : {
        name: 'Neues Profil', theme: prof.theme, grid: { ...prof.grid },
        pages: [{ id: uid('p'), name: 'Start', buttons: [] }],
      };
      base.id = id;
      base.name = copyFrom ? `${copyFrom.name} (Kopie)` : 'Neues Profil';
      base.pages.forEach((p) => { p.buttons.forEach((b) => { b.id = uid('b'); }); });
      profiles.push(base);
    });
    select({ profile: id, page: null, button: null });
    onClose();
  };
  const remove = () => {
    if (S.config.profiles.length < 2) return toast('Das letzte Profil kann nicht gelöscht werden', 'error');
    if (!confirm(`Profil „${prof.name}“ mit allen Seiten löschen?`)) return undefined;
    update('profiles', (profiles) => profiles.filter((p) => p.id !== prof.id));
    select({ profile: null, page: null, button: null });
    return onClose();
  };
  return html`<${Modal} title="Profile" onClose=${onClose}>
    <p class="muted">Profile sind komplette Layouts mit eigenen Seiten, Raster und Design – z. B. „Streaming“, „Arbeit“, „Wohnzimmer“. Wechseln per Knopf-Aktion „Profil wechseln“.</p>
    <${Field} label="Name dieses Profils">
      <div class="row gap"><${TextInput} value=${name} onInput=${setName} />
      <${Button} kind="primary" disabled=${!name.trim() || name === prof.name}
        onClick=${() => { updateProfile((p) => { p.name = name.trim(); }); onClose(); }}>Umbenennen<//></div>
    <//>
    <${ProfileApps} prof=${prof} />
    <div class="row gap wrap">
      <${Button} icon="plus" onClick=${() => addProfile(null)}>Neues Profil<//>
      <${Button} icon="content-copy" onClick=${() => addProfile(prof)}>Duplizieren<//>
      <${Button} icon="share-variant-outline" onClick=${onShare}>${t('Teilen')} …<//>
      <${Button} icon="star-outline" disabled=${S.config.deck.activeProfile === prof.id}
        onClick=${() => { update('deck', (d) => { d.activeProfile = prof.id; }); onClose(); }}>Als Start-Profil<//>
      <div class="spacer"></div>
      <${Button} icon="delete-outline" kind="danger" onClick=${remove}>Löschen<//>
    </div>
  <//>`;
}

// Programs that switch the deck to this profile when they come to the front on the PC.
function ProfileApps({ prof }) {
  const [text, setText] = useState('');
  const apps = prof.apps || [];
  const norm = (v) => v.trim().replace(/\\/g, '/').split('/').pop().replace(/\.exe$/i, '').slice(0, 60);
  const has = (v) => apps.some((a) => a.toLowerCase() === v.toLowerCase());
  const add = (v) => {
    const n = norm(v);
    if (!n || has(n)) return;
    updateProfile((p) => { p.apps = [...(p.apps || []), n]; });
    setText('');
  };
  const remove = (v) => updateProfile((p) => { p.apps = (p.apps || []).filter((a) => a !== v); });
  const owner = (v) => S.config.profiles.find((p) => p.id !== prof.id && (p.apps || []).some((a) => a.toLowerCase() === v.toLowerCase()));
  const recent = (S.runtime?.pc?.recentApps || []).filter((r) => !has(r.id)).slice(0, 12);
  const auto = S.config.deck.autoProfile !== false;
  return html`<div class="profile-apps">
    <${Field} label="Automatisch aktivieren, wenn dieses Programm vorne ist"
      hint="Wechselt das Deck zu diesem Profil, sobald das Programm am PC im Vordergrund ist – und zurück, wenn es wieder weg ist.">
      <div class="chips">
        ${apps.map((a) => html`<span class="chip">${I('application-outline')}${a}
          ${owner(a) && html`<small class="text-bad" title="Auch einem anderen Profil zugeordnet">auch „${owner(a).name}“</small>`}
          <button type="button" title="Entfernen" onClick=${() => remove(a)}>${I('close')}</button></span>`)}
        <input class="ui-input chip-input" value=${text} placeholder=${apps.length ? 'weiteres Programm …' : 'z. B. obs64 oder spotify'}
          onInput=${(e) => setText(e.currentTarget.value)}
          onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); add(text); } }} />
        ${text.trim() && html`<${Button} small icon="plus" onClick=${() => add(text)}>Hinzufügen<//>`}
      </div>
    <//>
    ${recent.length ? html`<div class="recent-apps"><span class="muted">Zuletzt am PC benutzt:</span>
      ${recent.map((r) => html`<button type="button" class="chip chip-add" title=${r.exe} onClick=${() => add(r.id)}>${I('plus')}${r.desc || r.id}</button>`)}</div>`
    : html`<p class="hint">${(S.runtime?.agents || []).length ? 'Wechsle am PC kurz in das gewünschte Programm – es erscheint dann hier als Vorschlag.'
      : 'Ist die Desktop-App verbunden, erscheinen hier die zuletzt benutzten Programme als Vorschlag.'}</p>`}
    ${!auto && apps.length > 0 && html`<div class="notice notice-soft">${I('information-outline')}<div>Der automatische Profilwechsel ist unter Gerät → Deck ausgeschaltet.</div></div>`}
  </div>`;
}

// ------------------------------------------------------------ page tabs
function PageTabs({ prof, page }) {
  const [editing, setEditing] = useState(null);
  const [menu, setMenu] = useState(null);
  const addPage = () => {
    const id = uid('p');
    updateProfile((p) => { p.pages.push({ id, name: `Seite ${p.pages.length + 1}`, buttons: [] }); });
    select({ page: id, button: null });
  };
  const rename = (id, name) => {
    updateProfile((p) => { const pg = p.pages.find((x) => x.id === id); if (pg && name.trim()) pg.name = name.trim().slice(0, 40); });
    setEditing(null);
  };
  const act = (what, pg) => {
    setMenu(null);
    const idx = prof.pages.findIndex((p) => p.id === pg.id);
    if (what === 'rename') setEditing(pg.id);
    if (what === 'dup') {
      const id = uid('p');
      updateProfile((p) => {
        const c = clone(pg);
        c.id = id;
        c.name = `${pg.name} (Kopie)`;
        c.buttons.forEach((b) => { b.id = uid('b'); });
        p.pages.splice(idx + 1, 0, c);
      });
      select({ page: id, button: null });
    }
    if (what === 'left' || what === 'right') {
      updateProfile((p) => {
        const [x] = p.pages.splice(idx, 1);
        p.pages.splice(idx + (what === 'left' ? -1 : 1), 0, x);
      });
    }
    if (what === 'delete') {
      if (prof.pages.length < 2) return toast('Ein Profil braucht mindestens eine Seite', 'error');
      if (pg.buttons.length && !confirm(`Seite „${pg.name}“ mit ${pg.buttons.length} Knöpfen löschen?`)) return undefined;
      updateProfile((p) => { p.pages = p.pages.filter((x) => x.id !== pg.id); });
      select({ page: null, button: null });
    }
    return undefined;
  };
  return html`<div class="page-tabs">
    ${prof.pages.map((pg, i) => html`<div class=${`page-tab${pg.id === page.id ? ' is-on' : ''}`} key=${pg.id}>
      ${editing === pg.id
    ? html`<input class="page-tab-input" autoFocus value=${pg.name}
          onBlur=${(e) => rename(pg.id, e.currentTarget.value)}
          onKeyDown=${(e) => { if (e.key === 'Enter') rename(pg.id, e.currentTarget.value); if (e.key === 'Escape') setEditing(null); }} />`
    : html`<button type="button" onClick=${() => select({ page: pg.id, button: null })} onDblClick=${() => setEditing(pg.id)}>
          <span class="page-num">${i + 1}</span>${pg.name}</button>`}
      ${pg.id === page.id && editing !== pg.id && html`<button type="button" class="page-tab-menu" onClick=${() => setMenu(menu ? null : pg.id)}>${I('chevron-down')}</button>`}
      ${menu === pg.id && html`<div class="menu" onMouseLeave=${() => setMenu(null)}>
        <button onClick=${() => act('rename', pg)}>${I('pencil-outline')}Umbenennen</button>
        <button onClick=${() => act('dup', pg)}>${I('content-copy')}Duplizieren</button>
        <button disabled=${i === 0} onClick=${() => act('left', pg)}>${I('arrow-left')}Nach links</button>
        <button disabled=${i === prof.pages.length - 1} onClick=${() => act('right', pg)}>${I('arrow-right')}Nach rechts</button>
        <button class="danger" onClick=${() => act('delete', pg)}>${I('delete-outline')}Löschen</button>
      </div>`}
    </div>`)}
    <button type="button" class="page-add" onClick=${addPage} title="Neue Seite">${I('plus')}</button>
  </div>`;
}

// --------------------------------------------------------------- canvas
function Canvas({ prof, page }) {
  const wrapRef = useRef();
  const [box, setBox] = useState({ w: 800, h: 480 });
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);
  const vp = S.runtime?.deckView?.viewport || DEFAULT_VIEWPORT;
  const theme = findTheme(S.config, prof.theme);
  const grid = prof.grid;
  const selected = currentButton();

  useLayoutEffect(() => {
    const el = wrapRef.current;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = Math.max(0.3, Math.min((box.w - 40) / vp.w, (box.h - 40) / vp.h, 1.6));

  const gridEl = () => wrapRef.current?.querySelector('.rd-grid');
  const cellAt = (cx, cy) => {
    const el = gridEl();
    const r = el.getBoundingClientRect();
    const k = r.width / el.offsetWidth;
    const cs = getComputedStyle(el);
    const pl = parseFloat(cs.paddingLeft) * k;
    const pr = parseFloat(cs.paddingRight) * k;
    const pt = parseFloat(cs.paddingTop) * k;
    const pb = parseFloat(cs.paddingBottom) * k;
    const gap = grid.gap * k;
    const cw = (r.width - pl - pr - (grid.cols - 1) * gap) / grid.cols;
    const ch = (r.height - pt - pb - (grid.rows - 1) * gap) / grid.rows;
    const x = Math.floor((cx - r.left - pl + gap / 2) / (cw + gap));
    const y = Math.floor((cy - r.top - pt + gap / 2) / (ch + gap));
    return { x: Math.max(0, Math.min(grid.cols - 1, x)), y: Math.max(0, Math.min(grid.rows - 1, y)) };
  };

  const startDrag = (e, b, mode) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    select({ button: b.id });
    const c = cellAt(e.clientX, e.clientY);
    dragRef.current = { id: b.id, mode, sx: e.clientX, sy: e.clientY, started: false,
      origin: { x: b.x, y: b.y, w: b.w, h: b.h }, grab: { x: c.x - b.x, y: c.y - b.y } };
    const onMove = (ev) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.started && Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) < 6) return;
      d.started = true;
      const cell = cellAt(ev.clientX, ev.clientY);
      let rect;
      if (d.mode === 'move') {
        rect = { ...d.origin,
          x: Math.max(0, Math.min(grid.cols - d.origin.w, cell.x - d.grab.x)),
          y: Math.max(0, Math.min(grid.rows - d.origin.h, cell.y - d.grab.y)) };
      } else {
        rect = { ...d.origin, w: Math.max(1, cell.x - d.origin.x + 1), h: Math.max(1, cell.y - d.origin.y + 1) };
      }
      const pg = currentPage();
      let kind = fits(pg, grid, rect, d.id) ? 'ok' : 'bad';
      let swapWith = null;
      if (kind === 'bad' && d.mode === 'move') {
        const occ = occupiedCells(pg, d.id);
        const hits = new Set();
        for (let x = rect.x; x < rect.x + rect.w; x++) for (let y = rect.y; y < rect.y + rect.h; y++) if (occ.has(`${x},${y}`)) hits.add(occ.get(`${x},${y}`));
        const [other] = hits;
        if (hits.size === 1 && other.w === rect.w && other.h === rect.h && other.x === rect.x && other.y === rect.y) {
          kind = 'swap';
          swapWith = other.id;
        }
      }
      d.target = { rect, kind, swapWith };
      setDrag({ ...d.target, mode: d.mode });
    };
    const onUp = () => {
      removeEventListener('pointermove', onMove);
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!d?.started || !d.target || d.target.kind === 'bad') return;
      const { rect, kind, swapWith } = d.target;
      updatePage((pg) => {
        const b = pg.buttons.find((x) => x.id === d.id);
        if (kind === 'swap') {
          const o = pg.buttons.find((x) => x.id === swapWith);
          o.x = d.origin.x;
          o.y = d.origin.y;
        }
        Object.assign(b, { x: rect.x, y: rect.y, w: rect.w, h: rect.h });
      });
    };
    addEventListener('pointermove', onMove);
    addEventListener('pointerup', onUp, { once: true });
  };

  const buttonHandlers = (b) => ({
    onPointerDown: (e) => startDrag(e, b, e.target.closest('.resize-handle') ? 'resize' : 'move'),
    onDblClick: () => wsSend({ type: 'press', button: b.id, profile: prof.id }),
    title: `${b.label || ''} – ${describeAction(b.action)}\nDoppelklick: auf dem Deck auslösen`,
  });

  const addAt = (x, y) => {
    const b = newButton(x, y);
    updatePage((pg) => { pg.buttons.push(b); });
    select({ button: b.id });
  };

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest('input, textarea, select, [contenteditable], .ui-modal-backdrop, .hotkey-field')) return;
      const ctrl = e.ctrlKey || e.metaKey;
      const b = currentButton();
      if (ctrl && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
      if (!b) {
        if (ctrl && e.key.toLowerCase() === 'v' && clipboard) { e.preventDefault(); paste(); }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeButton(b.id); }
      else if (ctrl && e.key.toLowerCase() === 'c') { clipboard = clone(b); toast('Knopf kopiert'); }
      else if (ctrl && e.key.toLowerCase() === 'v' && clipboard) { e.preventDefault(); paste(); }
      else if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicate(b); }
      else if (e.key === 'Escape') select({ button: null });
      else if (e.key.startsWith('Arrow')) {
        e.preventDefault();
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        const rect = { x: b.x + d[0], y: b.y + d[1], w: b.w, h: b.h };
        if (fits(currentPage(), currentProfile().grid, rect, b.id)) updateButton(b.id, (x) => { x.x = rect.x; x.y = rect.y; });
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  // drop image files from the desktop onto a button or an empty cell
  const onDrop = async (e) => {
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.rd-btn');
    const cell = cellAt(e.clientX, e.clientY);
    try {
      const res = await uploadImage(file);
      if (target) {
        updateButton(target.dataset.id, (b) => { b.icon = { type: 'image', value: res.url, fit: 'contain' }; });
        select({ button: target.dataset.id });
      } else if (fits(currentPage(), grid, { ...cell, w: 1, h: 1 })) {
        const b = newButton(cell.x, cell.y, { label: file.name.replace(/\.[^.]+$/, '').slice(0, 20), icon: { type: 'image', value: res.url, fit: 'contain' } });
        updatePage((pg) => { pg.buttons.push(b); });
        select({ button: b.id });
      }
    } catch (err) {
      toast(`Upload fehlgeschlagen: ${err.message}`, 'error');
    }
  };

  return html`<div class=${`canvas-wrap${drag ? ' is-dragging' : ''}`} ref=${wrapRef}
    onPointerDown=${(e) => { if (e.target === e.currentTarget) select({ button: null }); }}
    onDragOver=${(e) => e.preventDefault()} onDrop=${onDrop}>
    <div class="device-frame" style=${{ width: `${vp.w * scale}px`, height: `${vp.h * scale}px` }}>
      <div class="device-screen" style=${{ width: `${vp.w}px`, height: `${vp.h}px`, transform: `scale(${scale})` }}>
        <${DeckSurface} theme=${theme} className=${S.config.deck.statusBar ? 'with-status' : ''}>
          <div class="deck-root">
            ${S.config.deck.statusBar && html`<div class="statusbar"><div class="sb-title">${page.name}</div>
              <div class="sb-right">${new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}</div></div>`}
            <div class="deck-page">
              <${DeckGrid} profile=${prof} page=${page} theme=${theme} states=${S.states} lang=${S.config.deck.language}
                editing selectedId=${S.sel.button} buttonHandlers=${buttonHandlers}
                renderEmpty=${(x, y) => html`<button type="button" class="rd-empty" key=${`e${x},${y}`}
                  style=${{ gridColumn: `${x + 1}`, gridRow: `${y + 1}` }} onClick=${() => addAt(x, y)} title="Knopf anlegen">${I('plus')}</button>`}>
                ${selected && !drag && html`<div class="sel-box" style=${{ gridColumn: `${selected.x + 1} / span ${selected.w}`, gridRow: `${selected.y + 1} / span ${selected.h}` }}>
                  <div class="resize-handle" title="Größe ändern" onPointerDown=${(e) => startDrag(e, selected, 'resize')}></div></div>`}
                ${drag && html`<div class=${`ghost ghost-${drag.kind}`} style=${{ gridColumn: `${drag.rect.x + 1} / span ${drag.rect.w}`, gridRow: `${drag.rect.y + 1} / span ${drag.rect.h}` }}></div>`}
              <//>
            </div>
          </div>
        <//>
      </div>
    </div>
    <div class="canvas-hint">
      ${I('gesture-tap')} Leeres Feld anklicken = neuer Knopf · Ziehen = verschieben/tauschen · Ecke ziehen = Größe · Doppelklick = auf dem Deck auslösen · Bilder hierher ziehen
    </div>
  </div>`;
}

function removeButton(id) {
  updatePage((pg) => { pg.buttons = pg.buttons.filter((b) => b.id !== id); });
  select({ button: null });
}

function duplicate(b) {
  const prof = currentProfile();
  const page = currentPage();
  const spot = firstFree(page, prof.grid, b.w, b.h) || firstFree(page, prof.grid);
  if (!spot) return toast('Kein freier Platz auf dieser Seite', 'error');
  const c = { ...clone(b), id: uid('b'), ...spot };
  if (!fits(page, prof.grid, c)) { c.w = 1; c.h = 1; }
  updatePage((pg) => { pg.buttons.push(c); });
  select({ button: c.id });
  return undefined;
}

function paste() {
  if (!clipboard) return;
  duplicate(clipboard);
}

// ------------------------------------------------------------ inspector
function PageInspector({ prof, page }) {
  const grid = prof.grid;
  const setGrid = (p) => updateProfile((pr) => { pr.grid = { ...pr.grid, ...p }; }, { coalesce: true });
  return html`<div class="insp">
    <div class="insp-head"><div class="insp-icon">${I('file-outline')}</div>
      <div><div class="insp-kicker">Seite</div><h2>${page.name}</h2></div></div>
    <${Section} title="Seite" icon="file-document-outline">
      <${Field} label="Name"><${TextInput} value=${page.name} onInput=${(v) => updatePage((p) => { p.name = v.slice(0, 40); }, { coalesce: true })} /><//>
      <p class="hint">${page.buttons.length} Knöpfe · Wische auf dem Deck nach links/rechts, um zwischen Seiten zu wechseln.</p>
    <//>
    <${Section} title="Raster (gilt für das ganze Profil)" icon="grid">
      <div class="row gap">
        <${Field} label="Spalten"><${NumberInput} value=${grid.cols} min=${1} max=${12} onInput=${(v) => setGrid({ cols: Math.max(1, Math.min(12, v)) })} /><//>
        <${Field} label="Zeilen"><${NumberInput} value=${grid.rows} min=${1} max=${8} onInput=${(v) => setGrid({ rows: Math.max(1, Math.min(8, v)) })} /><//>
      </div>
      <${Field} label="Abstand zwischen Knöpfen"><${Slider} value=${grid.gap} min=${0} max=${40} suffix=" px" onInput=${(v) => setGrid({ gap: v })} /><//>
      <${Field} label="Rand"><${Slider} value=${grid.padding} min=${0} max=${48} suffix=" px" onInput=${(v) => setGrid({ padding: v })} /><//>
      <div class="presets">
        ${[[3, 2], [4, 3], [5, 3], [6, 4], [8, 4]].map(([c, r]) => html`<button type="button" class=${grid.cols === c && grid.rows === r ? 'is-on' : ''}
          onClick=${() => setGrid({ cols: c, rows: r })}><span class="preset-grid" style=${{ '--c': c, '--r': r }}>${Array.from({ length: c * r }, () => html`<i></i>`)}</span>${c}×${r}</button>`)}
      </div>
    <//>
    <${Section} title="Tastenkürzel" icon="keyboard-outline" open=${false}>
      <dl class="shortcuts">
        <dt>Entf</dt><dd>Knopf löschen</dd><dt>Strg + C / V</dt><dd>Kopieren / Einfügen</dd>
        <dt>Strg + D</dt><dd>Duplizieren</dd><dt>Strg + Z</dt><dd>Rückgängig</dd><dt>Pfeiltasten</dt><dd>Verschieben</dd>
      </dl>
    <//>
  </div>`;
}

function ButtonInspector({ button: b, prof, page }) {
  const [picker, setPicker] = useState(false);
  const up = useCallback((fn, coalesce = false) => updateButton(b.id, fn, { coalesce }), [b.id]);
  const style = b.style || {};
  const setStyle = (p) => up((x) => {
    x.style = { ...(x.style || {}), ...p };
    for (const k of Object.keys(x.style)) if (x.style[k] == null || x.style[k] === '') delete x.style[k];
  }, true);
  const wtype = b.widget?.type || 'button';
  const setWidget = (v) => up((x) => {
    const prev = x.widget?.type || 'button';
    if (v === prev) return;
    const oldDefault = prev === 'button' ? 'Knopf' : defaultLabel(prev, x.widget || {});
    if (v === 'button') delete x.widget;
    else x.widget = widgetDefaults(v, x);
    if (v !== 'button' && v !== 'sensor') { delete x.mode; delete x.action2; delete x.label2; delete x.icon2; }
    if (!x.label || x.label === oldDefault) x.label = v === 'button' ? 'Knopf' : defaultLabel(v, x.widget);
    // media, weather and calendar want room: grow when there is space next to / below the button
    if (WIDE_WIDGETS.includes(v) && x.w === 1 && fits(page, prof.grid, { x: x.x, y: x.y, w: 2, h: x.h }, x.id)) x.w = 2;
    if (v === 'calendar' && x.h === 1 && fits(page, prof.grid, { x: x.x, y: x.y, w: x.w, h: 2 }, x.id)) x.h = 2;
    if (v === 'display') {
      // a picture needs room: take the largest usual size that is free
      const size = [[3, 3], [3, 2], [2, 2], [2, 1]].find(([w, h]) => w * h > x.w * x.h && fits(page, prof.grid, { x: x.x, y: x.y, w, h }, x.id));
      if (size) [x.w, x.h] = size;
      delete x.action;
      delete x.longAction;
      delete x.confirm;
    }
    if (v === 'media' && (!x.action || x.action.type === 'none')) x.action = { type: 'pc', op: 'media', media: 'playpause' };
    if (v === 'slider' && (!x.action || x.action.type === 'none')) {
      const w = x.widget;
      if (w.source === 'hue' && w.target) x.action = { type: 'hue', op: 'toggle', target: w.target };
      else if (w.source === 'pc') x.action = { type: 'pc', op: 'mute', target: w.target || 'speaker', mode: 'toggle' };
    }
  });
  const showAction = !NO_ACTION_WIDGETS.includes(wtype);
  const twoStates = wtype === 'button' || wtype === 'sensor';
  const makeFolder = () => {
    const id = uid('p');
    const name = b.label && b.label !== 'Knopf' ? b.label : `Ordner ${prof.pages.length}`;
    updateProfile((p) => {
      p.pages.push({ id, name, buttons: [newButton(0, 0, { label: 'Zurück', icon: { type: 'mdi', value: 'arrow-left' },
        action: { type: 'page', page: '__back' } })] });
      const btn = p.pages.find((pg) => pg.id === page.id).buttons.find((x) => x.id === b.id);
      btn.action = { type: 'page', page: id };
      if (!btn.icon || btn.icon.value === 'gesture-tap-button') btn.icon = { type: 'mdi', value: 'folder-outline' };
      if (btn.label === 'Knopf') btn.label = name;
    });
    toast(`Seite „${name}“ angelegt`, 'ok');
  };
  const hasLong = b.longAction && b.longAction.type !== 'none';
  const statusSource = b.status?.source || 'auto';
  const onAir = ['obs:record', 'obs:stream'].includes(statusKey(b)); // these show their running time by default

  return html`<div class="insp">
    <div class="insp-head">
      <${IconPreview} icon=${b.icon} color=${style.iconColor} />
      <div class="grow"><div class="insp-kicker">Knopf · ${b.w}×${b.h}</div><h2>${b.label || (wtype !== 'button' && WIDGET_TYPES.find((x) => x.value === wtype)?.label) || '(ohne Beschriftung)'}</h2></div>
      <${IconButton} icon="play-circle-outline" title="Testen (führt die Aktion aus)" disabled=${wtype === 'display'} onClick=${() => testAction(b.action)} />
      <${IconButton} icon="content-copy" title="Duplizieren (Strg+D)" onClick=${() => duplicate(b)} />
      <${IconButton} icon="delete-outline" danger title="Löschen (Entf)" onClick=${() => removeButton(b.id)} />
    </div>

    <${Section} title="Inhalt" icon="text-box-outline">
      <div class="action-types widget-types">
        ${WIDGET_TYPES.map((x) => html`<button type="button" class=${wtype === x.value ? 'is-on' : ''} onClick=${() => setWidget(x.value)}
          title=${x.label}>${I(x.icon)}<span>${x.label}</span></button>`)}
      </div>
      ${!NO_LABEL_WIDGETS.includes(wtype) && html`<${Field} label=${wtype === 'calendar' ? 'Überschrift' : 'Beschriftung'}>
        <${TextInput} value=${b.label} placeholder=${wtype === 'button' ? 'z. B. Licht Wohnzimmer' : ''}
        onInput=${(v) => up((x) => { x.label = v.slice(0, 48); }, true)} /><//>`}
      ${ICON_WIDGETS.includes(wtype) ? html`<${Field} label="Symbol">
        <div class="row gap">
          <button type="button" class="icon-choose" onClick=${() => setPicker(true)}>
            <${IconPreview} icon=${b.icon} color=${style.iconColor} /><span>${b.icon?.value ? 'Ändern …' : 'Symbol wählen …'}</span></button>
          ${b.icon && html`<${IconButton} icon="close" title="Symbol entfernen" onClick=${() => up((x) => { x.icon = null; })} />`}
        </div><//>` : null}
      ${wtype === 'sensor' && html`<${Field} label="Home-Assistant-Entität" hint="Zeigt den aktuellen Wert groß an, z. B. Temperatur.">
        <${EntityCombo} value=${b.widget?.entity} onChange=${(v) => up((x) => { x.widget = { ...x.widget, entity: v }; })} /><//>`}
      ${wtype === 'clock' && html`<${Toggle} label="Sekunden anzeigen" value=${b.widget?.seconds} onChange=${(v) => up((x) => { x.widget = { ...x.widget, seconds: v }; })} />`}
      <${WidgetSettings} b=${b} up=${up} />
    <//>

    ${showAction && html`<${Section} title=${wtype === 'slider' ? 'Aktion beim Antippen' : 'Aktion'} icon="lightning-bolt-outline"
      right=${html`<${Button} small icon="play" onClick=${() => testAction(b.action)}>Testen<//>`}>
      <${ActionEditor} action=${b.action} onChange=${(a) => up((x) => { x.action = a; }, true)} />
      ${wtype === 'button' && (!b.action || b.action.type === 'none' || b.action.type === 'page') && html`<${Button} small icon="folder-plus-outline" onClick=${makeFolder}>Als Ordner anlegen (neue Seite)<//>`}
    <//>`}

    ${twoStates && html`<${Section} title="Zwei Zustände" icon="toggle-switch-outline" open=${b.mode === 'toggle'}>
      <${ToggleSettings} b=${b} up=${up} onPickIcon=${() => setPicker('icon2')} />
    <//>`}

    ${wtype !== 'slider' && wtype !== 'display' && html`<${Section} title="Lang drücken" icon="gesture-tap-hold" open=${hasLong}>
      ${wtype === 'timer' ? html`<p class="hint">Beim Timer setzt langes Drücken die Zeit zurück.</p>` : html`
      <${Toggle} label="Eigene Aktion beim langen Drücken" value=${hasLong}
        onChange=${(v) => up((x) => { if (v) x.longAction = { type: 'page', page: '__home' }; else delete x.longAction; })} />
      ${b.longAction && html`<${ActionEditor} action=${b.longAction} onChange=${(a) => up((x) => { x.longAction = a; }, true)} />`}`}
    <//>`}

    ${showAction && html`<${Section} title="Sicherheitsabfrage" icon="shield-lock-outline" open=${!!b.confirm}>
      <${ConfirmSettings} b=${b} up=${up} />
    <//>`}

    <${Section} title="Aussehen" icon="palette-outline" open=${false}>
      <div class="grid2">
        <${Field} label="Hintergrund"><${ColorField} alpha allowEmpty value=${style.bg} onInput=${(v) => setStyle({ bg: v })} /><//>
        <${Field} label="Text"><${ColorField} allowEmpty value=${style.fg} onInput=${(v) => setStyle({ fg: v })} /><//>
        <${Field} label="Symbolfarbe"><${ColorField} allowEmpty value=${style.iconColor} onInput=${(v) => setStyle({ iconColor: v })} /><//>
        <${Field} label=${wtype === 'slider' ? 'Füllfarbe' : 'Farbe wenn „an“'}><${ColorField} allowEmpty value=${style.activeBg} onInput=${(v) => setStyle({ activeBg: v })} /><//>
      </div>
      <${Field} label="Beschriftung">
        <${Segmented} value=${style.labelPosition || ''} onChange=${(v) => setStyle({ labelPosition: v || null })} options=${[
          { value: '', label: 'Design' }, { value: 'bottom', label: 'Unten' }, { value: 'top', label: 'Oben' },
          { value: 'center', label: 'Nur Text' }, { value: 'hidden', label: 'Aus' }]} /><//>
      <${Field} label="Symbolgröße"><${Slider} value=${Math.round((style.iconScale || 1) * 100)} min=${50} max=${160} suffix=" %"
        onInput=${(v) => setStyle({ iconScale: v === 100 ? null : v / 100 })} /><//>
      <${Field} label="Schriftgröße"><${Slider} value=${style.labelSize || 0} min=${0} max=${40} suffix=${style.labelSize ? ' px' : ' (Design)'}
        onInput=${(v) => setStyle({ labelSize: v || null })} /><//>
      <${Field} label="Größe im Raster">
        <div class="row gap">
          <${NumberInput} value=${b.w} min=${1} max=${prof.grid.cols} suffix="breit" onInput=${(v) => resize(b, page, prof, { w: v })} />
          <${NumberInput} value=${b.h} min=${1} max=${prof.grid.rows} suffix="hoch" onInput=${(v) => resize(b, page, prof, { h: v })} />
        </div><//>
    <//>

    ${(wtype === 'button' || wtype === 'sensor') && html`<${Section} title="Status-Anzeige" icon="eye-outline" open=${false}>
      <p class="hint">Knöpfe zeigen den Zustand von Lampen/Geräten live an – automatisch aus der Aktion oder von einer anderen Quelle.</p>
      <${Field} label="Quelle"><${Select} value=${statusSource} onChange=${(v) => up((x) => { if (v === 'auto') delete x.status; else x.status = v === 'pc' ? { source: v, key: 'mic' } : v === 'obs' ? { source: v, key: 'record' } : { source: v }; })}
        options=${[{ value: 'auto', label: 'Automatisch (aus der Aktion)' }, { value: 'ha', label: 'Home-Assistant-Entität' },
          { value: 'hue', label: 'Hue Raum/Lampe' }, { value: 'pc', label: 'PC (Ton, Mikro, Wiedergabe)' }, { value: 'obs', label: 'OBS Studio' }, { value: 'none', label: 'Keine' }]} /><//>
      ${statusSource === 'ha' && html`<${Field} label="Entität"><${EntityCombo} value=${b.status?.entity}
        onChange=${(v) => up((x) => { x.status = { source: 'ha', entity: v }; })} /><//>`}
      ${statusSource === 'hue' && html`<${HueStatusPicker} value=${b.status?.target} onChange=${(t) => up((x) => { x.status = { source: 'hue', target: t }; })} />`}
      ${statusSource === 'pc' && html`<${Field} label="Wert"><${Select} value=${b.status?.key || 'mic'}
        onChange=${(v) => up((x) => { x.status = { source: 'pc', key: v }; })} options=${[
          { value: 'mic', label: 'Mikrofon stumm' }, { value: 'mute', label: 'Lautsprecher stumm' }, { value: 'volume', label: 'Lautstärke' },
          { value: 'media', label: 'Wiedergabe läuft' }, { value: 'load', label: 'CPU-Auslastung' }, { value: 'display', label: 'Zweiter Bildschirm aktiv' }]} /><//>`}
      ${statusSource === 'obs' && html`<${Field} label="Wert"><${Select} value=${b.status?.key || 'record'}
        onChange=${(v) => up((x) => { x.status = { source: 'obs', key: v }; })} options=${[
          { value: 'record', label: 'Aufnahme läuft' }, { value: 'stream', label: 'Stream läuft' },
          { value: 'pause', label: 'Aufnahme pausiert' }, { value: 'scene', label: 'Name der aktiven Szene' }]} /><//>`}
      <${Toggle} label="Wert unter der Beschriftung anzeigen" hint="z. B. „An“, „65 %“, „21,4 °C“" value=${style.showState ?? onAir} onChange=${(v) => setStyle({ showState: v === onAir ? null : v })} />
      <${Toggle} label="Hervorheben, wenn eingeschaltet" value=${style.highlight !== false} onChange=${(v) => setStyle({ highlight: v ? null : false })} />
      <${Toggle} label="Helligkeitsbalken" value=${style.showBar !== false} onChange=${(v) => setStyle({ showBar: v ? null : false })} />
    <//>`}
    ${picker && html`<${IconPicker} icon=${picker === 'icon2' ? (b.icon2 || b.icon) : b.icon}
      onChange=${(icon) => up((x) => { if (picker === 'icon2') x.icon2 = icon; else x.icon = icon; })} onClose=${() => setPicker(false)} />`}
  </div>`;
}

function HueStatusPicker({ value, onChange }) {
  const hue = useHue();
  const items = [...(hue?.groups || []).map((g) => ({ value: `grouped_light:${g.id}`, label: g.name })),
    ...(hue?.lights || []).map((l) => ({ value: `light:${l.id}`, label: l.name }))];
  return html`<${Field} label="Raum oder Lampe"><${Select} value=${value ? `${value.type}:${value.id}` : ''} placeholder="Auswählen"
    onChange=${(v) => { const [type, id] = v.split(':'); onChange({ type, id }); }} options=${items} /><//>`;
}

function resize(b, page, prof, p) {
  const rect = { x: b.x, y: b.y, w: p.w ?? b.w, h: p.h ?? b.h };
  if (!fits(page, prof.grid, rect, b.id)) {
    toast('Dafür ist kein Platz – andere Knöpfe im Weg oder Rasterende erreicht', 'error');
    return;
  }
  updateButton(b.id, (x) => { x.w = rect.w; x.h = rect.h; });
}

