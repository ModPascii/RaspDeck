// "Zeitpläne" view: darker display at night and actions at fixed times.
import { html, useState } from '../../shared/js/core.js';
import { getLang, t } from '../../shared/js/i18n.js';
import { S, update, toast } from './store.js';
import {
  Button, Card, Combo, Empty, Field, I, IconButton, Slider, StatusPill, TextInput, Toggle,
} from './ui.js';
import { ActionEditor, describeAction, testAction } from './actions.js';

const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const ALL = [0, 1, 2, 3, 4, 5, 6];
const MAX = 50;
// pages belong to a profile, and nobody knows which one is open at that time
const NOT_SCHEDULED = ['page'];

const hasAction = (a) => !!a && a.type !== 'none';

function describeDays(days) {
  const key = days.join('');
  if (!days.length) return t('Kein Tag ausgewählt');
  const known = { '0123456': 'Täglich', '01234': 'Montag bis Freitag', 56: 'Am Wochenende' }[key];
  return known ? t(known) : days.map((d) => t(DAYS[d])).join(', ');
}

function TimeInput({ value, onInput }) {
  // an unfinished entry is empty – keep the last valid time until then
  return html`<input class="ui-input time-input" type="time" value=${value} required
    onInput=${(e) => { if (e.currentTarget.value) onInput(e.currentTarget.value.slice(0, 5)); }} />`;
}

export function ScheduleView() {
  return html`<div class="page-view">
    <header class="view-head"><div><h1>${t('Zeitpläne')}</h1><p>${t('Das Deck dunkelt nachts von selbst ab und führt Aktionen zu festen Zeiten aus.')}</p></div></header>
    <${ClockNotice} />
    <div class="schedule-view">
      <${NightCard} />
      <${ScheduleList} />
    </div>
  </div>`;
}

function ClockNotice() {
  const offset = S.runtime?.schedule?.utcOffset;
  if (offset == null || offset === -new Date().getTimezoneOffset()) return null;
  const there = new Date(Date.now() + offset * 60000).toISOString().slice(11, 16);
  return html`<div class="notice">${I('clock-alert-outline')}
    <div><strong>${t('Auf dem Raspberry Pi ist eine andere Zeitzone eingestellt.')}</strong>
      <div>${t('Alle Zeitpläne richten sich nach der Uhrzeit des Pi. Dort ist es gerade:')} <strong>${there}</strong></div>
      <div>${t('Zeitzone auf dem Pi ändern:')} <kbd>sudo raspi-config</kbd> → Localisation Options → Timezone</div></div></div>`;
}

function NightCard() {
  const n = S.config.deck.night;
  const set = (p) => update('deck', (d) => { d.night = { ...d.night, ...p }; }, { coalesce: true });
  const active = !!S.runtime?.schedule?.night;
  return html`<${Card} title=${t('Nachts dunkler')} icon="weather-night"
    status=${n.enabled && html`<${StatusPill} status=${active ? 'ok' : 'off'} label=${t(active ? 'Gerade aktiv' : 'Wartet')} />`}>
    <${Toggle} label=${t('Display nachts automatisch abdunkeln')} value=${n.enabled} onChange=${(v) => set({ enabled: v })} />
    ${n.enabled && html`
      <div class="grid2">
        <${Field} label=${t('Von')}><${TimeInput} value=${n.start} onInput=${(v) => set({ start: v })} /><//>
        <${Field} label=${t('Bis')}><${TimeInput} value=${n.end} onInput=${(v) => set({ end: v })} /><//>
      </div>
      ${n.start === n.end && html`<p class="hint text-bad">${t('Beginn und Ende sind gleich, deshalb wird nicht abgedunkelt.')}</p>`}
      <${Field} label=${t('Helligkeit in der Nacht')}><${Slider} value=${n.brightness} min=${1} max=${100} suffix=" %" onInput=${(v) => set({ brightness: v })} /><//>
      <p class="hint">${t('Tagsüber gilt die Display-Helligkeit unter „Gerät“. Stellst du das Display nachts am Deck heller oder dunkler, gilt das nur bis zum Morgen. Auch der Bildschirmschoner wird nachts nicht heller als dieser Wert.')}</p>`}
  <//>`;
}

function ScheduleList() {
  const list = S.config.schedules || [];
  const [open, setOpen] = useState(null);
  const add = () => {
    const id = `s${Math.random().toString(16).slice(2, 10)}`;
    update('schedules', (all) => { all.push({ id, name: '', enabled: true, time: '22:00', days: ALL, action: { type: 'none' } }); });
    setOpen(id);
  };
  const sorted = [...list].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  return html`<${Card} title=${t('Aktionen zu festen Zeiten')} icon="calendar-clock"
    actions=${list.length > 0 && list.length < MAX && html`<${Button} small icon="plus" onClick=${add}>${t('Neuer Zeitplan')}<//>`}>
    ${!list.length && html`<${Empty} icon="calendar-clock" title=${t('Noch keine Zeitpläne')}>
      <p>${t('Schalte zum Beispiel jeden Abend das Licht aus oder öffne morgens ein Programm am PC.')}</p>
      <${Button} kind="primary" icon="plus" onClick=${add}>${t('Neuer Zeitplan')}<//><//>`}
    <div class="schedules">
      ${sorted.map((s) => html`<${ScheduleItem} key=${s.id} s=${s} open=${open === s.id}
        onOpen=${() => setOpen(open === s.id ? null : s.id)} />`)}
    </div>
  <//>`;
}

function LastRun({ id }) {
  const r = S.runtime?.schedule?.results?.[id];
  if (!r) return null;
  const at = new Date(r.ts * 1000).toLocaleString(getLang() === 'en' ? 'en-GB' : 'de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return html`<small class=${r.ok ? '' : 'text-bad'}>${r.ok ? `${t('Zuletzt ausgeführt')}: ${at}` : `${t('Fehlgeschlagen')} (${at}): ${r.error}`}</small>`;
}

function buttonActions() {
  return S.config.profiles.flatMap((p) => p.pages.flatMap((pg) => pg.buttons
    .filter((b) => hasAction(b.action) && !NOT_SCHEDULED.includes(b.action.type))
    .map((b) => ({ value: b.id, label: b.label || describeAction(b.action), sub: `${p.name} · ${pg.name}`, button: b }))));
}

function ScheduleItem({ s, open, onOpen }) {
  const set = (p, coalesce = true) => update('schedules', (all) => { Object.assign(all.find((x) => x.id === s.id), p); }, { coalesce });
  const ready = hasAction(s.action) && s.days.length > 0;
  const toggleDay = (d) => set({ days: s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d].sort() }, false);
  const remove = () => {
    if (!confirm(`${t('Diesen Zeitplan löschen?')}\n${s.time} ${s.name}`)) return;
    update('schedules', (all) => all.filter((x) => x.id !== s.id));
  };
  const takeOver = (_id, item) => {
    set({ action: JSON.parse(JSON.stringify(item.button.action)), name: s.name || (item.button.label || '').slice(0, 40) }, false);
    toast(t('Aktion übernommen'), 'ok');
  };
  const buttons = open ? buttonActions() : [];
  return html`<div class=${`schedule${open ? ' is-open' : ''}${s.enabled ? '' : ' is-off'}`}>
    <div class="schedule-head">
      <button type="button" class="schedule-main" aria-expanded=${open} onClick=${onOpen}>
        <span class="schedule-time">${s.time}</span>
        <span class="grow"><strong>${s.name || describeAction(s.action)}</strong>
          <small>${describeDays(s.days)}${s.name && hasAction(s.action) ? ` · ${describeAction(s.action)}` : ''}</small>
          ${!ready && html`<small class="text-bad">${t(hasAction(s.action) ? 'Läuft erst, wenn ein Tag ausgewählt ist' : 'Läuft erst, wenn eine Aktion gewählt ist')}</small>`}
          <${LastRun} id=${s.id} /></span>
      </button>
      <${Toggle} value=${s.enabled} onChange=${(v) => set({ enabled: v }, false)} label=${html`<span class="sr-only">${t('Zeitplan aktiv')}</span>`} />
      <${IconButton} icon=${open ? 'chevron-up' : 'chevron-down'} title=${t(open ? 'Zuklappen' : 'Bearbeiten')} onClick=${onOpen} />
    </div>
    ${open && html`<div class="schedule-body">
      <div class="row gap schedule-basics">
        <${Field} label=${t('Uhrzeit')}><${TimeInput} value=${s.time} onInput=${(v) => set({ time: v })} /><//>
        <div class="grow"><${Field} label=${t('Name (optional)')}><${TextInput} value=${s.name} placeholder=${t('z. B. Feierabend')} onInput=${(v) => set({ name: v.slice(0, 40) })} /><//></div>
      </div>
      <div class="ui-field"><span class="ui-label">${t('Tage')}</span>
        <div class="day-picker">${DAYS.map((label, d) => html`<button type="button" class=${s.days.includes(d) ? 'is-on' : ''}
          aria-pressed=${s.days.includes(d)} onClick=${() => toggleDay(d)}>${t(label)}</button>`)}</div></div>
      ${buttons.length > 0 && html`<div class="ui-field"><span class="ui-label">${t('Aktion von einem Knopf übernehmen')}</span>
        <${Combo} value="" items=${buttons} onChange=${takeOver} placeholder=${t('Knopf suchen …')} />
        <span class="ui-hint">${t('Kopiert die Aktion. Spätere Änderungen am Knopf ändern den Zeitplan nicht.')}</span></div>`}
      <div class="ui-field"><span class="ui-label">${t('Aktion')}</span></div>
      <${ActionEditor} action=${s.action} exclude=${NOT_SCHEDULED} onChange=${(action) => set({ action })} />
      <div class="row gap">
        <${Button} icon="play" disabled=${!hasAction(s.action)} onClick=${() => testAction(s.action)}>${t('Jetzt testen')}<//>
        <${Button} kind="ghost" icon="delete-outline" onClick=${remove}>${t('Löschen')}<//>
      </div>
    </div>`}
  </div>`;
}
