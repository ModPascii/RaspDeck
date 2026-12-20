// "Designs" view: built-in and custom themes with a live theme editor.
import { html, useState, DeckGrid, DeckSurface, allThemes, uid, clone } from '../../shared/js/core.js';
import { S, update, updateProfile, currentProfile, currentPage, toast } from './store.js';
import { Button, Field, TextInput, Select, Segmented, Slider, ColorField, Section, I, IconButton } from './ui.js';
import { uploadImage } from './iconpicker.js';

const SAMPLE_PAGE = {
  id: 'sample',
  name: 'Vorschau',
  buttons: [
    { id: 's1', x: 0, y: 0, w: 1, h: 1, label: 'Licht', icon: { type: 'mdi', value: 'lightbulb' }, style: {}, action: { type: 'none' } },
    { id: 's2', x: 1, y: 0, w: 1, h: 1, label: 'Musik', icon: { type: 'mdi', value: 'music' }, style: {}, action: { type: 'none' } },
    { id: 's3', x: 2, y: 0, w: 1, h: 1, label: 'Kaffee', icon: { type: 'emoji', value: '☕' }, style: {}, action: { type: 'none' } },
  ],
};
const SAMPLE_PROFILE = { grid: { cols: 3, rows: 1, gap: 10, padding: 12 } };
const SAMPLE_STATES = { on: { on: true, text: 'An' } };

function MiniPreview({ theme }) {
  const page = clone(SAMPLE_PAGE);
  page.buttons[0].status = { source: 'ha', entity: '__demo' };
  return html`<div class="theme-mini">
    <${DeckSurface} theme=${theme}>
      <${DeckGrid} profile=${SAMPLE_PROFILE} page=${page} theme=${theme} states=${{ 'ha:__demo': SAMPLE_STATES.on }} />
    <//>
  </div>`;
}

export function ThemesView() {
  const [editing, setEditing] = useState(null);
  const prof = currentProfile();
  const themes = allThemes(S.config);
  const usage = (id) => S.config.profiles.filter((p) => p.theme === id).map((p) => p.name);

  const duplicate = (t) => {
    const id = uid('theme-');
    const c = { ...clone(t), id, name: `${t.name} (eigenes)`, builtin: false };
    update('themes', (list) => { list.push(c); });
    setEditing(id);
  };
  const remove = (t) => {
    const used = usage(t.id);
    if (!confirm(`Design „${t.name}“ löschen?${used.length ? `\nProfile, die es nutzen, wechseln zu „Midnight“.` : ''}`)) return;
    update('themes', (list) => list.filter((x) => x.id !== t.id));
    if (used.length) {
      update('profiles', (profiles) => { profiles.forEach((p) => { if (p.theme === t.id) p.theme = 'midnight'; }); });
    }
  };

  const editTheme = editing && S.config.themes.find((t) => t.id === editing);
  if (editTheme) return html`<${ThemeEditor} theme=${editTheme} onBack=${() => setEditing(null)} />`;

  return html`<div class="page-view">
    <header class="view-head">
      <div><h1>Designs</h1><p>Wähle ein Design für das Profil <strong>${prof.name}</strong> oder gestalte ein eigenes. Einzelne Knöpfe kannst du zusätzlich im Inspektor einfärben.</p></div>
    </header>
    <div class="theme-grid">
      ${themes.map((t) => {
    const used = usage(t.id);
    const active = prof.theme === t.id;
    return html`<div class=${`theme-card${active ? ' is-active' : ''}`} key=${t.id}>
          <button type="button" class="theme-card-preview" onClick=${() => updateProfile((p) => { p.theme = t.id; })} title="Für dieses Profil verwenden">
            <${MiniPreview} theme=${t} />
          </button>
          <div class="theme-card-meta">
            <div class="grow"><strong>${t.name}</strong>
              <small>${t.builtin ? 'Mitgeliefert' : 'Eigenes Design'}${used.length ? ` · ${used.join(', ')}` : ''}</small></div>
            ${active ? html`<span class="badge">${I('check')}Aktiv</span>` : html`<${Button} small onClick=${() => updateProfile((p) => { p.theme = t.id; })}>Verwenden<//>`}
          </div>
          <div class="theme-card-actions">
            ${!t.builtin && html`<${Button} small icon="pencil-outline" onClick=${() => setEditing(t.id)}>Bearbeiten<//>`}
            <${Button} small kind="ghost" icon="content-copy" onClick=${() => duplicate(t)}>${t.builtin ? 'Anpassen' : 'Duplizieren'}<//>
            ${!t.builtin && html`<${IconButton} icon="delete-outline" danger title="Löschen" onClick=${() => remove(t)} />`}
          </div>
        </div>`;
  })}
    </div>
  </div>`;
}

function ThemeEditor({ theme, onBack }) {
  const prof = currentProfile();
  const page = currentPage();
  const set = (fn) => update('themes', (list) => { const t = list.find((x) => x.id === theme.id); fn(t); }, { coalesce: true });
  const bg = theme.background || {};
  const btn = theme.button || {};
  const setBg = (p) => set((t) => { t.background = { ...t.background, ...p }; });
  const setBtn = (p) => set((t) => { t.button = { ...t.button, ...p }; });
  const previewProfile = { ...prof, grid: prof.grid };
  const onBgUpload = async (file) => {
    if (!file) return;
    try {
      const res = await uploadImage(file);
      setBg({ type: 'image', image: res.url });
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  return html`<div class="theme-editor">
    <div class="te-form">
      <header class="te-head">
        <${IconButton} icon="arrow-left" title="Zurück" onClick=${onBack} />
        <${TextInput} value=${theme.name} onInput=${(v) => set((t) => { t.name = v.slice(0, 40); })} />
      </header>
      <${Section} title="Hintergrund" icon="image-filter-hdr">
        <${Segmented} value=${bg.type || 'solid'} onChange=${(v) => setBg({ type: v })} options=${[
          { value: 'solid', label: 'Farbe' }, { value: 'gradient', label: 'Verlauf' }, { value: 'image', label: 'Bild' }]} />
        <div class="grid2">
          <${Field} label=${bg.type === 'gradient' ? 'Farbe 1' : 'Farbe'}><${ColorField} value=${bg.color} onInput=${(v) => setBg({ color: v })} /><//>
          ${bg.type === 'gradient' && html`<${Field} label="Farbe 2"><${ColorField} value=${bg.color2} onInput=${(v) => setBg({ color2: v })} /><//>`}
        </div>
        ${bg.type === 'gradient' && html`<${Field} label="Winkel"><${Slider} value=${bg.angle ?? 160} min=${0} max=${360} suffix="°" onInput=${(v) => setBg({ angle: v })} /><//>`}
        ${bg.type === 'image' && html`<${Field} label="Bild">
          <label class="ui-btn">${I('upload')}<span>${bg.image ? 'Anderes Bild …' : 'Bild hochladen …'}</span>
            <input type="file" accept="image/*" hidden onChange=${(e) => onBgUpload(e.currentTarget.files[0])} /></label><//>`}
        <${Field} label="Abdunkeln"><${Slider} value=${bg.dim || 0} min=${0} max=${90} suffix=" %" onInput=${(v) => setBg({ dim: v })} /><//>
      <//>
      <${Section} title="Knöpfe" icon="gesture-tap-button">
        <${Field} label="Stil"><${Segmented} value=${btn.style || 'flat'} onChange=${(v) => setBtn({ style: v })} options=${[
          { value: 'flat', label: 'Flach' }, { value: 'raised', label: 'Erhaben' }, { value: 'glass', label: 'Glas' },
          { value: 'outline', label: 'Kontur' }, { value: 'neon', label: 'Neon' }]} /><//>
        <div class="grid2">
          <${Field} label="Hintergrund"><${ColorField} alpha value=${btn.bg} onInput=${(v) => setBtn({ bg: v })} /><//>
          <${Field} label="Text & Symbole"><${ColorField} value=${btn.fg} onInput=${(v) => setBtn({ fg: v })} /><//>
          <${Field} label="Rahmen"><${ColorField} alpha value=${btn.border} onInput=${(v) => setBtn({ border: v })} /><//>
          <${Field} label="Rahmenbreite"><${Slider} value=${btn.borderWidth ?? 1} min=${0} max=${6} suffix=" px" onInput=${(v) => setBtn({ borderWidth: v })} /><//>
        </div>
        <${Field} label="Ecken"><${Slider} value=${btn.radius ?? 16} min=${0} max=${60} suffix=" px" onInput=${(v) => setBtn({ radius: v })} /><//>
      <//>
      <${Section} title="Akzent & Zustand „an“" icon="toggle-switch-outline">
        <div class="grid2">
          <${Field} label="Akzentfarbe"><${ColorField} value=${theme.accent} onInput=${(v) => set((t) => { t.accent = v; })} /><//>
          <${Field} label="Hintergrund „an“"><${ColorField} alpha value=${theme.activeBg} onInput=${(v) => set((t) => { t.activeBg = v; })} /><//>
          <${Field} label="Text „an“"><${ColorField} value=${theme.activeFg} onInput=${(v) => set((t) => { t.activeFg = v; })} /><//>
        </div>
        <${Field} label="Effekt beim Drücken"><${Segmented} value=${theme.press || 'scale'} onChange=${(v) => set((t) => { t.press = v; })} options=${[
          { value: 'scale', label: 'Eindrücken' }, { value: 'glow', label: 'Leuchten' }, { value: 'flash', label: 'Blitz' }, { value: 'none', label: 'Dezent' }]} /><//>
      <//>
      <${Section} title="Schrift & Symbole" icon="format-font">
        <div class="grid2">
          <${Field} label="Schriftart"><${Select} value=${theme.font || 'Inter'} onChange=${(v) => set((t) => { t.font = v; })}
            options=${['Inter', 'System', 'Rounded', 'Mono', 'Serif'].map((f) => ({ value: f, label: f }))} /><//>
          <${Field} label="Stärke"><${Select} value=${String(theme.fontWeight || 600)} onChange=${(v) => set((t) => { t.fontWeight = +v; })}
            options=${[['400', 'Normal'], ['500', 'Medium'], ['600', 'Halbfett'], ['700', 'Fett'], ['800', 'Extrafett']].map(([v, l]) => ({ value: v, label: l }))} /><//>
        </div>
        <${Field} label="Beschriftungsgröße"><${Slider} value=${theme.labelSize || 15} min=${9} max=${32} suffix=" px" onInput=${(v) => set((t) => { t.labelSize = v; })} /><//>
        <${Field} label="Symbolgröße"><${Slider} value=${Math.round((theme.iconScale || 1) * 100)} min=${50} max=${160} suffix=" %" onInput=${(v) => set((t) => { t.iconScale = v / 100; })} /><//>
        <${Field} label="Beschriftung"><${Segmented} value=${theme.labelPosition || 'bottom'} onChange=${(v) => set((t) => { t.labelPosition = v; })} options=${[
          { value: 'bottom', label: 'Unten' }, { value: 'top', label: 'Oben' }, { value: 'hidden', label: 'Aus' }]} /><//>
      <//>
      <div class="row gap te-foot">
        <${Button} kind="primary" icon="check" onClick=${() => { updateProfile((p) => { p.theme = theme.id; }); onBack(); }}>Für „${prof.name}“ verwenden<//>
        <${Button} kind="ghost" onClick=${onBack}>Fertig<//>
      </div>
    </div>
    <div class="te-preview">
      <div class="te-preview-label">Live-Vorschau · ${page.name}</div>
      <div class="te-device">
        <${DeckSurface} theme=${theme}>
          <${DeckGrid} profile=${previewProfile} page=${page.buttons.length ? page : SAMPLE_PAGE} theme=${theme} states=${S.states} lang=${S.config.deck.language} />
        <//>
      </div>
      <p class="hint">Änderungen werden sofort gespeichert und – wenn dieses Design aktiv ist – direkt auf dem Deck angezeigt.</p>
    </div>
  </div>`;
}
