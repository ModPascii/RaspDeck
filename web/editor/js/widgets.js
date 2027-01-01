// Inspector parts for widgets (slider, media, weather, timer, …), two-state buttons and confirmation.
import { html } from '../../shared/js/core.js';
import { t, tl, tx, isText } from '../../shared/js/i18n.js';
import { S, set } from './store.js';
import { Field, Segmented, Toggle, NumberInput, Combo, I } from './ui.js';
import { EntityCombo, useHue, ActionEditor, SoundAppField, AUDIO_TARGETS, soundAppName } from './actions.js';
import { IconPreview } from './iconpicker.js';
import { DisplayNotice, DisplayFields } from './display.js';

export const WIDGET_TYPES = [
  { value: 'button', label: 'Knopf', icon: 'gesture-tap-button' },
  { value: 'slider', label: 'Regler', icon: 'tune-vertical' },
  { value: 'media', label: 'Wiedergabe', icon: 'music-box-outline' },
  { value: 'pcload', label: 'PC-Auslastung', icon: 'chip' },
  { value: 'display', label: 'PC-Bildschirm', icon: 'monitor-share' },
  { value: 'weather', label: 'Wetter', icon: 'weather-partly-cloudy' },
  { value: 'timer', label: 'Timer', icon: 'timer-outline' },
  { value: 'calendar', label: 'Termine', icon: 'calendar-month-outline' },
  { value: 'clock', label: 'Uhr', icon: 'clock-outline' },
  { value: 'date', label: 'Datum', icon: 'calendar' },
  { value: 'sensor', label: 'Sensorwert', icon: 'gauge' },
];

// Widgets that are best at two cells wide (and the calendar two cells high).
export const WIDE_WIDGETS = ['media', 'weather', 'calendar'];
// Widgets that use the tap for themselves or show nothing an action could change.
export const NO_ACTION_WIDGETS = ['timer', 'display'];
// Widgets that show no label on their face.
export const NO_LABEL_WIDGETS = ['media', 'pcload', 'weather'];
// Widgets whose face shows an icon the user may pick.
export const ICON_WIDGETS = ['button', 'sensor', 'slider'];

const SLIDER_DOMAINS = ['light', 'cover', 'media_player', 'fan', 'input_number', 'number', 'climate'];

/** Sensible settings when a button becomes a widget, taken from what it already does. */
export function widgetDefaults(type, b) {
  const a = b.action || {};
  if (type === 'slider') {
    if (a.type === 'hue' && a.op !== 'scene' && a.target?.id) {
      return { type, source: 'hue', target: { type: a.target.type, id: a.target.id, name: a.target.name } };
    }
    if (a.type === 'ha' && a.entity && SLIDER_DOMAINS.includes(a.entity.split('.')[0])) return { type, source: 'ha', entity: a.entity };
    if (a.type === 'pc' && (a.op === 'volume' || a.op === 'mute')) {
      return { type, source: 'pc', target: a.target || 'speaker', ...(a.target === 'app' ? { app: a.app, appName: a.appName } : {}) };
    }
    return { type, source: 'pc', target: 'speaker' };
  }
  if (type === 'timer') return { type, mode: 'countdown', seconds: 300 };
  if (type === 'sensor') return { type, entity: b.widget?.entity };
  if (type === 'clock') return { type, seconds: !!b.widget?.seconds };
  return { type };
}

/** Default label as { text } (to translate) or { name } (chosen by the user). */
function labelSource(type, widget) {
  if (type === 'slider') {
    if (widget.source === 'pc' && widget.target === 'app') return { name: soundAppName(widget) };
    if (widget.source === 'pc') return { text: widget.target === 'mic' ? 'Mikrofon' : 'Lautstärke' };
    if (widget.source === 'deck') return { text: 'Display' };
    return { name: widget.target?.name || '' };
  }
  return { text: { timer: 'Timer', calendar: 'Termine' }[type] ?? '' };
}
export function defaultLabel(type, widget) {
  const { text, name } = labelSource(type, widget);
  return name ?? t(text);
}
export function isDefaultLabel(label, type, widget) {
  const { text, name } = labelSource(type, widget);
  return text === undefined ? label === name : isText(label, text);
}

function goTo(view) {
  return (e) => { e.preventDefault(); set({ view }); };
}

// -------------------------------------------------------------- widgets
export function WidgetSettings({ b, up }) {
  const w = b.widget || {};
  const patchW = (p, coalesce = false) => up((x) => { x.widget = { ...x.widget, ...p }; }, coalesce);
  switch (w.type) {
    case 'slider': return html`<${SliderSettings} b=${b} w=${w} patchW=${patchW} up=${up} />`;
    case 'timer': return html`<${TimerSettings} w=${w} patchW=${patchW} />`;
    case 'media': return html`<p class="hint">${t('Zeigt Titel, Interpret und Cover der Wiedergabe am PC (Spotify, Browser, Musik-App …). Tippen löst die Aktion unten aus – voreingestellt: Play/Pause.')}</p>
      ${!(S.runtime?.agents || []).length && html`<${PcHint} />`}`;
    case 'pcload': return html`<p class="hint">${t('Zeigt CPU-, Arbeitsspeicher- und Grafikkarten-Auslastung des PCs live an.')}</p>
      ${!(S.runtime?.agents || []).length && html`<${PcHint} />`}`;
    case 'display': return html`<${DisplayNotice} />
      <p class="hint">${t('Zeigt den zusätzlichen Windows-Bildschirm live in diesem Feld, daneben bleiben deine Knöpfe. Ziehe das Feld an der Ecke so groß, wie du möchtest: Der Bildschirm nimmt die passende Form an. Antippen startet ihn, danach klickst du damit direkt am PC.')}</p>
      <${DisplayFields} value=${w} onChange=${patchW} />`;
    case 'weather': return html`<${WeatherHint} />`;
    case 'calendar': return html`<${CalendarHint} />`;
    default: return null;
  }
}

function PcHint() {
  return html`<div class="notice notice-soft">${I('monitor-off')}
    <div>${t('Gerade ist kein PC verbunden. Die Werte kommen von der RaspDeck-Desktop-App.')}</div></div>`;
}

function WeatherHint() {
  const loc = S.config.deck.weather;
  const err = S.runtime?.weather?.error;
  return html`<div class=${`notice ${loc && !err ? 'notice-ok' : 'notice-soft'}`}>${I(loc ? 'map-marker-outline' : 'map-marker-question-outline')}
    <div>${loc ? html`${t('Ort')}: <strong>${loc.name}</strong>${loc.admin ? `, ${loc.admin}` : ''}` : t('Noch kein Ort gewählt.')}
      ${err && html`<div class="text-bad">${err}</div>`}
      <div>${tx('{link} unter Integrationen → Wetter. Daten: Open-Meteo, ohne Konto.', {
    link: html`<a href="#" onClick=${goTo('integrations')}>${loc ? t('Ort ändern') : t('Ort festlegen')}</a>` })}</div></div></div>
    <p class="hint">${t('Breit (2×1) zeigt die nächsten Tage, quadratisch nur das aktuelle Wetter.')}</p>`;
}

function CalendarHint() {
  const feeds = S.config.integrations?.calendar?.feeds || [];
  return html`<div class=${`notice ${feeds.length ? 'notice-ok' : 'notice-soft'}`}>${I('calendar-sync')}
    <div>${feeds.length ? t('{n} Kalender verbunden: {names}', { n: feeds.length, names: feeds.map((f) => f.name).join(', ') }) : t('Noch kein Kalender verbunden.')}
      <div>${tx('{link} unter Integrationen (Google, Outlook, iCloud, Nextcloud – über die iCal-Adresse).', {
    link: html`<a href="#" onClick=${goTo('integrations')}>${feeds.length ? t('Kalender verwalten') : t('Kalender hinzufügen')}</a>` })}</div></div></div>
    <p class="hint">${t('Die Beschriftung erscheint als Überschrift. Je größer das Feld, desto mehr Termine passen hinein.')}</p>`;
}

function SliderSettings({ b, w, patchW, up }) {
  const src = w.source || 'pc';
  const setSource = (v) => up((x) => {
    const old = x.widget || {};
    x.widget = { type: 'slider', orientation: old.orientation, source: v, ...(v === 'pc' ? { target: 'speaker' } : {}) };
    if (!old.orientation) delete x.widget.orientation;
    if (!x.label || isDefaultLabel(x.label, 'slider', old) || isText(x.label, 'Knopf')) x.label = defaultLabel('slider', x.widget);
  });
  // The label and a "mute" on tap follow the slider, as long as they still belong to it.
  const patchSound = (p) => up((x) => {
    const old = x.widget;
    const wasDefault = isDefaultLabel(x.label, 'slider', old);
    x.widget = { ...old, ...p };
    if (x.widget.target !== 'app') { delete x.widget.app; delete x.widget.appName; }
    if (!x.label || wasDefault) x.label = defaultLabel('slider', x.widget);
    const a = x.action;
    if (a?.type === 'pc' && a.op === 'mute' && (a.target || 'speaker') === (old.target || 'speaker') && (a.app || '') === (old.app || '')) {
      x.action = { ...a, target: x.widget.target, app: x.widget.app, appName: x.widget.appName };
    }
  }, 'app' in p);
  return html`
    <${Field} label=${t('Was wird geregelt?')}><${Segmented} value=${src} onChange=${setSource} options=${[
      { value: 'pc', label: t('PC-Ton'), icon: 'volume-high' }, { value: 'hue', label: 'Hue', icon: 'lightbulb-group' },
      { value: 'ha', label: 'HA', title: 'Home Assistant', icon: 'home-assistant' }, { value: 'deck', label: 'Display', icon: 'brightness-6' }]} /><//>
    ${src === 'pc' && html`<${Field} label=${t('Gerät')}><${Segmented} value=${w.target || 'speaker'}
      onChange=${(v) => patchSound({ target: v })} options=${tl(AUDIO_TARGETS)} /><//>
      ${w.target === 'app' && html`<${SoundAppField} value=${w} onChange=${patchSound} />`}
      ${!(S.runtime?.agents || []).length && html`<${PcHint} />`}`}
    ${src === 'hue' && html`<${HueTargetField} value=${w.target} onChange=${(target) => up((x) => {
      const wasDefault = isDefaultLabel(x.label, 'slider', x.widget);
      x.widget = { ...x.widget, target };
      if (!x.label || wasDefault || isText(x.label, 'Knopf')) x.label = target.name || '';
    })} />`}
    ${src === 'ha' && html`<${Field} label=${t('Entität')} hint=${t('Lampen (Helligkeit), Rollläden (Position), Mediaplayer (Lautstärke), Ventilatoren, Thermostate und Zahlenwerte.')}>
      <${EntityCombo} value=${w.entity} filter=${(e) => SLIDER_DOMAINS.includes(e.id.split('.')[0])}
        onChange=${(v, it) => up((x) => {
          x.widget = { ...x.widget, entity: v };
          if (!x.label || isText(x.label, 'Knopf')) x.label = it.label;
        })} /><//>`}
    ${src === 'deck' && html`<p class="hint">${t('Regelt die Helligkeit dieses Displays.')}</p>`}
    <${Field} label=${t('Richtung')}><${Segmented} value=${w.orientation || 'auto'} onChange=${(v) => patchW({ orientation: v === 'auto' ? undefined : v })}
      options=${[{ value: 'auto', label: t('Automatisch') }, { value: 'v', label: t('Senkrecht'), icon: 'arrow-up-down' },
        { value: 'h', label: t('Waagrecht'), icon: 'arrow-left-right' }]} /><//>
    <p class="hint">${t('Auf dem Deck mit dem Finger ziehen. Kurzes Antippen ohne Ziehen löst die Aktion unten aus – z. B. Licht an/aus oder stumm schalten.')}
      ${(b.h || 1) < 2 && (b.w || 1) < 2 ? ` ${t('Tipp: Als 1×2 oder 2×1 lässt er sich feiner bedienen.')}` : ''}</p>`;
}

export function HueTargetField({ value, onChange, label = t('Raum, Zone oder Lampe') }) {
  const hue = useHue();
  const items = [
    ...(hue?.groups || []).map((g) => ({ value: `grouped_light:${g.id}`, label: g.name,
      sub: g.kind === 'zone' ? t('Zone') : g.kind === 'home' ? t('Alle') : t('Raum') })),
    ...(hue?.lights || []).map((l) => ({ value: `light:${l.id}`, label: l.name, sub: t('Lampe') })),
  ];
  return html`<${Field} label=${label}><${Combo} value=${value ? `${value.type}:${value.id}` : ''}
    onChange=${(v, it) => { const [type, id] = v.split(':'); onChange({ type, id, name: it.label }); }}
    items=${items} emptyText=${t('Keine Lampen gefunden – ist Hue verbunden?')} /><//>`;
}

function TimerSettings({ w, patchW }) {
  const countdown = w.mode !== 'stopwatch';
  const secs = Math.max(1, Number(w.seconds) || 300);
  const setTime = (m, s) => patchW({ seconds: Math.max(1, Math.min(86400, Math.round(m) * 60 + Math.round(s))) }, true);
  return html`
    <${Field} label=${t('Art')}><${Segmented} value=${countdown ? 'countdown' : 'stopwatch'} onChange=${(v) => patchW({ mode: v })}
      options=${[{ value: 'countdown', label: 'Countdown', icon: 'timer-sand' }, { value: 'stopwatch', label: t('Stoppuhr'), icon: 'timer-outline' }]} /><//>
    ${countdown && html`<${Field} label=${t('Dauer')}>
      <div class="row gap">
        <${NumberInput} value=${Math.floor(secs / 60)} min=${0} max=${1440} suffix=${t('Min')} onInput=${(v) => setTime(v, secs % 60)} />
        <${NumberInput} value=${secs % 60} min=${0} max=${59} suffix=${t('Sek')} onInput=${(v) => setTime(Math.floor(secs / 60), v)} />
      </div><//>
      <div class="presets presets-text">${[[60, t('1 Min')], [180, t('3 Min')], [300, t('5 Min')], [600, t('10 Min')], [900, t('15 Min')], [1800, t('30 Min')], [3600, t('1 Std')]]
    .map(([v, l]) => html`<button type="button" class=${secs === v ? 'is-on' : ''} onClick=${() => patchW({ seconds: v })}>${l}</button>`)}</div>`}
    <p class="hint">${[t('Tippen startet und pausiert, lang drücken setzt zurück.'),
      countdown && t('Ist die Zeit um, blinkt der Knopf, das Deck piept und wacht aus dem Bildschirmschoner auf.'),
      t('Der Timer läuft direkt auf dem Deck – auch ohne PC.')].filter(Boolean).join(' ')}</p>`;
}

// ------------------------------------------------------- two states
export function ToggleSettings({ b, up, onPickIcon }) {
  const on = b.mode === 'toggle';
  const hasAction2 = !!b.action2 && b.action2.type !== 'none';
  return html`
    <${Toggle} label=${t('Knopf mit zwei Zuständen')} hint=${t('z. B. Mikro an/aus, Aufnahme starten/stoppen')} value=${on}
      onChange=${(v) => up((x) => { if (v) x.mode = 'toggle'; else { delete x.mode; delete x.action2; } })} />
    ${on && html`
      <p class="hint">${t('Der Zustand kommt von der Status-Quelle (Lampe an, Mikro stumm …). Gibt es keine, merkt sich RaspDeck den Zustand selbst und wechselt bei jedem Tippen.')}</p>
      <${Field} label=${t('Beschriftung im Zustand „an“')}><input class="ui-input" value=${b.label2 || ''} placeholder=${b.label || t('gleich wie normal')}
        onInput=${(e) => { const v = e.currentTarget.value.slice(0, 48); up((x) => { if (v) x.label2 = v; else delete x.label2; }, true); }} /><//>
      <${Field} label=${t('Symbol im Zustand „an“')}>
        <div class="row gap">
          <button type="button" class="icon-choose" onClick=${onPickIcon}>
            <${IconPreview} icon=${b.icon2?.value ? b.icon2 : b.icon} color=${b.style?.iconColor} />
            <span>${b.icon2?.value ? t('Ändern …') : t('Gleiches Symbol – ändern …')}</span></button>
          ${b.icon2?.value && html`<button type="button" class="ui-iconbtn" title=${t('Entfernen')} onClick=${() => up((x) => { delete x.icon2; })}>${I('close')}</button>`}
        </div><//>
      <${Toggle} label=${t('Andere Aktion im Zustand „an“')} hint=${t('Sonst wird jedes Mal die normale Aktion ausgeführt.')}
        value=${hasAction2} onChange=${(v) => up((x) => { if (v) x.action2 = { type: 'pc', op: 'hotkey', keys: [] }; else delete x.action2; })} />
      ${hasAction2 && html`<${ActionEditor} action=${b.action2} onChange=${(a) => up((x) => { x.action2 = a; }, true)} />`}`}`;
}

// ---------------------------------------------------------- confirm
export function ConfirmSettings({ b, up }) {
  const v = b.confirm || 'none';
  const hasPin = !!S.config.deck.hasPin;
  return html`
    <${Segmented} value=${v} onChange=${(c) => up((x) => { if (c === 'none') delete x.confirm; else x.confirm = c; })} options=${[
      { value: 'none', label: t('Sofort') }, { value: 'ask', label: t('Nachfragen'), icon: 'help-circle-outline' },
      { value: 'pin', label: 'PIN', icon: 'lock-outline' }]} />
    ${v === 'ask' && html`<p class="hint">${t('Vor dem Ausführen fragt das Deck „Wirklich ausführen?“ – gut gegen versehentliches Antippen.')}</p>`}
    ${v === 'pin' && (hasPin
    ? html`<p class="hint">${t('Auf dem Deck muss zuerst die PIN eingegeben werden. Nach 5 Fehlversuchen ist 60 Sekunden Pause.')}</p>`
    : html`<div class="notice notice-soft">${I('lock-alert-outline')}<div>${t('Es ist noch keine PIN festgelegt – bis dahin fragt das Deck nur nach.')}
        <div>${tx('{link} unter Gerät.', { link: html`<a href="#" onClick=${goTo('device')}>${t('PIN festlegen')}</a>` })}</div></div></div>`)}`;
}
