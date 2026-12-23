// "Designs" view: built-in and custom themes with a live theme editor.
import { html, useState, DeckGrid, DeckSurface, allThemes, uid, clone } from '../../shared/js/core.js';
import { t, tx } from '../../shared/js/i18n.js';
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
  page.buttons.forEach((b) => { b.label = t(b.label); });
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

  const duplicate = (th) => {
    const id = uid('theme-');
    const c = { ...clone(th), id, name: t('{name} (eigenes)', { name: th.name }), builtin: false };
    update('themes', (list) => { list.push(c); });
    setEditing(id);
  };
  const remove = (th) => {
    const used = usage(th.id);
    if (!confirm(`${t('Design „{name}“ löschen?', { name: th.name })}${used.length ? `\n${t('Profile, die es nutzen, wechseln zu „Midnight“.')}` : ''}`)) return;
    update('themes', (list) => list.filter((x) => x.id !== th.id));
    if (used.length) {
      update('profiles', (profiles) => { profiles.forEach((p) => { if (p.theme === th.id) p.theme = 'midnight'; }); });
    }
  };

  const editTheme = editing && S.config.themes.find((th) => th.id === editing);
  if (editTheme) return html`<${ThemeEditor} theme=${editTheme} onBack=${() => setEditing(null)} />`;

  return html`<div class="page-view">
    <header class="view-head">
      <div><h1>${t('Designs')}</h1><p>${tx('Wähle ein Design für das Profil {name} oder gestalte ein eigenes. Einzelne Knöpfe kannst du zusätzlich im Inspektor einfärben.', { name: html`<strong>${prof.name}</strong>` })}</p></div>
    </header>
    <div class="theme-grid">
      ${themes.map((th) => {
    const used = usage(th.id);
    const active = prof.theme === th.id;
    return html`<div class=${`theme-card${active ? ' is-active' : ''}`} key=${th.id}>
          <button type="button" class="theme-card-preview" onClick=${() => updateProfile((p) => { p.theme = th.id; })} title=${t('Für dieses Profil verwenden')}>
            <${MiniPreview} theme=${th} />
          </button>
          <div class="theme-card-meta">
            <div class="grow"><strong>${th.name}</strong>
              <small>${th.builtin ? t('Mitgeliefert') : t('Eigenes Design')}${used.length ? ` · ${used.join(', ')}` : ''}</small></div>
            ${active ? html`<span class="badge">${I('check')}${t('Aktiv')}</span>` : html`<${Button} small onClick=${() => updateProfile((p) => { p.theme = th.id; })}>${t('Verwenden')}<//>`}
          </div>
          <div class="theme-card-actions">
            ${!th.builtin && html`<${Button} small icon="pencil-outline" onClick=${() => setEditing(th.id)}>${t('Bearbeiten')}<//>`}
            <${Button} small kind="ghost" icon="content-copy" onClick=${() => duplicate(th)}>${th.builtin ? t('Anpassen') : t('Duplizieren')}<//>
            ${!th.builtin && html`<${IconButton} icon="delete-outline" danger title=${t('Löschen')} onClick=${() => remove(th)} />`}
          </div>
        </div>`;
  })}
    </div>
  </div>`;
}

function ThemeEditor({ theme, onBack }) {
  const prof = currentProfile();
  const page = currentPage();
  const set = (fn) => update('themes', (list) => { const th = list.find((x) => x.id === theme.id); fn(th); }, { coalesce: true });
  const bg = theme.background || {};
  const btn = theme.button || {};
  const setBg = (p) => set((th) => { th.background = { ...th.background, ...p }; });
  const setBtn = (p) => set((th) => { th.button = { ...th.button, ...p }; });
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
        <${IconButton} icon="arrow-left" title=${t('Zurück')} onClick=${onBack} />
        <${TextInput} value=${theme.name} onInput=${(v) => set((th) => { th.name = v.slice(0, 40); })} />
      </header>
      <${Section} title=${t('Hintergrund')} icon="image-filter-hdr">
        <${Segmented} value=${bg.type || 'solid'} onChange=${(v) => setBg({ type: v })} options=${[
          { value: 'solid', label: t('Farbe') }, { value: 'gradient', label: t('Verlauf') }, { value: 'image', label: t('Bild') }]} />
        <div class="grid2">
          <${Field} label=${bg.type === 'gradient' ? t('Farbe 1') : t('Farbe')}><${ColorField} value=${bg.color} onInput=${(v) => setBg({ color: v })} /><//>
          ${bg.type === 'gradient' && html`<${Field} label=${t('Farbe 2')}><${ColorField} value=${bg.color2} onInput=${(v) => setBg({ color2: v })} /><//>`}
        </div>
        ${bg.type === 'gradient' && html`<${Field} label=${t('Winkel')}><${Slider} value=${bg.angle ?? 160} min=${0} max=${360} suffix="°" onInput=${(v) => setBg({ angle: v })} /><//>`}
        ${bg.type === 'image' && html`<${Field} label=${t('Bild')}>
          <label class="ui-btn">${I('upload')}<span>${bg.image ? t('Anderes Bild …') : t('Bild hochladen …')}</span>
            <input type="file" accept="image/*" hidden onChange=${(e) => onBgUpload(e.currentTarget.files[0])} /></label><//>`}
        <${Field} label=${t('Abdunkeln')}><${Slider} value=${bg.dim || 0} min=${0} max=${90} suffix=" %" onInput=${(v) => setBg({ dim: v })} /><//>
      <//>
      <${Section} title=${t('Knöpfe')} icon="gesture-tap-button">
        <${Field} label=${t('Stil')}><${Segmented} value=${btn.style || 'flat'} onChange=${(v) => setBtn({ style: v })} options=${[
          { value: 'flat', label: t('Flach') }, { value: 'raised', label: t('Erhaben') }, { value: 'glass', label: t('Glas') },
          { value: 'outline', label: t('Kontur') }, { value: 'neon', label: 'Neon' }]} /><//>
        <div class="grid2">
          <${Field} label=${t('Hintergrund')}><${ColorField} alpha value=${btn.bg} onInput=${(v) => setBtn({ bg: v })} /><//>
          <${Field} label=${t('Text & Symbole')}><${ColorField} value=${btn.fg} onInput=${(v) => setBtn({ fg: v })} /><//>
          <${Field} label=${t('Rahmen')}><${ColorField} alpha value=${btn.border} onInput=${(v) => setBtn({ border: v })} /><//>
          <${Field} label=${t('Rahmenbreite')}><${Slider} value=${btn.borderWidth ?? 1} min=${0} max=${6} suffix=" px" onInput=${(v) => setBtn({ borderWidth: v })} /><//>
        </div>
        <${Field} label=${t('Ecken')}><${Slider} value=${btn.radius ?? 16} min=${0} max=${60} suffix=" px" onInput=${(v) => setBtn({ radius: v })} /><//>
      <//>
      <${Section} title=${t('Akzent & Zustand „an“')} icon="toggle-switch-outline">
        <div class="grid2">
          <${Field} label=${t('Akzentfarbe')}><${ColorField} value=${theme.accent} onInput=${(v) => set((th) => { th.accent = v; })} /><//>
          <${Field} label=${t('Hintergrund „an“')}><${ColorField} alpha value=${theme.activeBg} onInput=${(v) => set((th) => { th.activeBg = v; })} /><//>
          <${Field} label=${t('Text „an“')}><${ColorField} value=${theme.activeFg} onInput=${(v) => set((th) => { th.activeFg = v; })} /><//>
        </div>
        <${Field} label=${t('Effekt beim Drücken')}><${Segmented} value=${theme.press || 'scale'} onChange=${(v) => set((th) => { th.press = v; })} options=${[
          { value: 'scale', label: t('Eindrücken') }, { value: 'glow', label: t('Leuchten') }, { value: 'flash', label: t('Blitz') }, { value: 'none', label: t('Dezent') }]} /><//>
      <//>
      <${Section} title=${t('Schrift & Symbole')} icon="format-font">
        <div class="grid2">
          <${Field} label=${t('Schriftart')}><${Select} value=${theme.font || 'Inter'} onChange=${(v) => set((th) => { th.font = v; })}
            options=${['Inter', 'System', 'Rounded', 'Mono', 'Serif'].map((f) => ({ value: f, label: f }))} /><//>
          <${Field} label=${t('Stärke')}><${Select} value=${String(theme.fontWeight || 600)} onChange=${(v) => set((th) => { th.fontWeight = +v; })}
            options=${[['400', 'Normal'], ['500', 'Medium'], ['600', t('Halbfett')], ['700', t('Fett')], ['800', t('Extrafett')]].map(([v, l]) => ({ value: v, label: l }))} /><//>
        </div>
        <${Field} label=${t('Beschriftungsgröße')}><${Slider} value=${theme.labelSize || 15} min=${9} max=${32} suffix=" px" onInput=${(v) => set((th) => { th.labelSize = v; })} /><//>
        <${Field} label=${t('Symbolgröße')}><${Slider} value=${Math.round((theme.iconScale || 1) * 100)} min=${50} max=${160} suffix=" %" onInput=${(v) => set((th) => { th.iconScale = v / 100; })} /><//>
        <${Field} label=${t('Beschriftung')}><${Segmented} value=${theme.labelPosition || 'bottom'} onChange=${(v) => set((th) => { th.labelPosition = v; })} options=${[
          { value: 'bottom', label: t('Unten') }, { value: 'top', label: t('Oben') }, { value: 'hidden', label: t('Aus') }]} /><//>
      <//>
      <div class="row gap te-foot">
        <${Button} kind="primary" icon="check" onClick=${() => { updateProfile((p) => { p.theme = theme.id; }); onBack(); }}>${t('Für „{name}“ verwenden', { name: prof.name })}<//>
        <${Button} kind="ghost" onClick=${onBack}>${t('Fertig')}<//>
      </div>
    </div>
    <div class="te-preview">
      <div class="te-preview-label">${t('Live-Vorschau')} · ${page.name}</div>
      <div class="te-device">
        <${DeckSurface} theme=${theme}>
          <${DeckGrid} profile=${previewProfile} page=${page.buttons.length ? page : SAMPLE_PAGE} theme=${theme} states=${S.states} lang=${S.config.deck.language} />
        <//>
      </div>
      <p class="hint">${t('Änderungen werden sofort gespeichert und – wenn dieses Design aktiv ist – direkt auf dem Deck angezeigt.')}</p>
    </div>
  </div>`;
}
