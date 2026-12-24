// RaspDeck editor – configure the deck from the PC (browser or desktop app).
import { html, render, useState, useEffect, loadMdi } from '../../shared/js/core.js';
import { t, setLang } from '../../shared/js/i18n.js';
import {
  S, set, useStore, api, connectWs, loadToken, saveToken, clearToken, isDesktop, desk,
} from './store.js';
import { Button, TextInput, I } from './ui.js';
import { ButtonsView } from './buttons.js';
import { ThemesView } from './themes.js';
import { IntegrationsView } from './integrations.js';
import { ScheduleView } from './schedule.js';
import { DeviceView } from './device.js';

loadMdi();
// until the deck tells its language
setLang(navigator.language?.startsWith('de') ? 'de' : 'en');
if (isDesktop) document.documentElement.classList.add('is-desktop');

// RaspDeck is free and ad-free: a small, always-visible way to support it.
const SPONSOR_URL = 'https://github.com/sponsors/ModPascii';

const NAV = [
  { value: 'buttons', label: 'Knöpfe', icon: 'view-grid-outline' },
  { value: 'themes', label: 'Designs', icon: 'palette-outline' },
  { value: 'integrations', label: 'Integrationen', icon: 'puzzle-outline' },
  { value: 'schedule', label: 'Zeitpläne', icon: 'calendar-clock' },
  { value: 'device', label: 'Gerät', icon: 'tablet' },
];

async function boot() {
  try {
    const info = await fetch('/api/info').then((r) => r.json());
    set({ info });
    if (info.language) setLang(info.language);
    const tk = await loadToken(info.id);
    const me = await fetch('/api/info', { headers: tk ? { Authorization: `Bearer ${tk}` } : {} }).then((r) => r.json());
    if (me.paired) {
      set({ auth: 'ok' });
      connectWs();
    } else {
      set({ auth: 'needed' });
    }
  } catch (e) {
    set({ auth: 'error' });
  }
}

function App() {
  useStore();
  if (S.auth === 'unknown') return html`<div class="boot"><img src="/brand/raspdeck-mark.svg" alt="" /></div>`;
  if (S.auth === 'error') return html`<div class="boot"><img src="/brand/raspdeck-mark.svg" alt="" /><p>${t('Deck nicht erreichbar.')}</p>
    <${Button} onClick=${() => location.reload()}>${t('Erneut versuchen')}<//></div>`;
  if (S.auth === 'needed') return html`<${PairScreen} />`;
  if (!S.config) return html`<div class="boot"><img src="/brand/raspdeck-mark.svg" alt="" /><p>${t('Verbinde …')}</p></div>`;
  return html`<div class="shell">
    <${Sidebar} />
    <main class="main">
      ${S.conn !== 'open' && html`<div class="conn-banner">${I('lan-disconnect')} ${t('Verbindung zum Deck unterbrochen – verbinde neu …')}</div>`}
      ${S.view === 'buttons' && html`<${ButtonsView} />`}
      ${S.view === 'themes' && html`<${ThemesView} />`}
      ${S.view === 'integrations' && html`<${IntegrationsView} />`}
      ${S.view === 'schedule' && html`<${ScheduleView} />`}
      ${S.view === 'device' && html`<${DeviceView} />`}
    </main>
    ${S.toast && html`<div class=${`toast toast-${S.toast.level}`} key=${S.toast.id}>${S.toast.text}</div>`}
  </div>`;
}

function Sidebar() {
  const rt = S.runtime || {};
  const savingLabel = { pending: t('Änderungen …'), saving: t('Speichert …'), saved: t('Gespeichert'), error: t('Nicht gespeichert'), idle: t('Synchron') }[S.saving];
  const integrationIssue = ['error'].includes(rt.ha?.status) || ['error'].includes(rt.hue?.status);
  return html`<nav class="sidebar">
    <div class="brand"><img src="/brand/raspdeck-logo-dark.svg" alt="RaspDeck" /></div>
    <div class="nav">
      ${NAV.map((n) => html`<button type="button" class=${S.view === n.value ? 'is-on' : ''} onClick=${() => set({ view: n.value })}>
        ${I(n.icon)}<span>${t(n.label)}</span>
        ${n.value === 'device' && rt.update?.available && html`<i class="dot" title=${t('Update verfügbar')}></i>`}
        ${n.value === 'integrations' && integrationIssue && html`<i class="dot dot-bad"></i>`}
      </button>`)}
    </div>
    <div class="spacer"></div>
    <div class="deck-card">
      <div class="deck-card-top">
        <span class=${`conn-dot conn-${S.conn}`}></span>
        <div class="grow"><strong>${S.config.deck.name}</strong><small>${S.info?.hostname || ''} · v${rt.version || ''}</small></div>
      </div>
      <div class="deck-card-meta">
        <span title=${t('Deck-Display online')}>${I('tablet')}${rt.decksOnline ? t('Display an') : t('Display aus')}</span>
        <span class=${`save-state save-${S.saving}`}>${I(S.saving === 'error' ? 'alert-circle-outline' : S.saving === 'saved' || S.saving === 'idle' ? 'cloud-check-outline' : 'cloud-sync-outline')}${savingLabel}</span>
      </div>
      ${isDesktop && desk.disconnect && html`<button type="button" class="link-btn" onClick=${() => desk.disconnect()}>${I('swap-horizontal')}${t('Anderes Deck')}</button>`}
    </div>
    <a class="sponsor-link" href=${SPONSOR_URL} target="_blank" rel="noopener"
      title=${t('RaspDeck ist kostenlos und ohne Werbung. Mit einer Spende unterstützt du die Weiterentwicklung.')}>
      ${I('hand-heart-outline')}<span class="sponsor-text">${t('RaspDeck unterstützen')}</span></a>
  </nav>`;
}

function PairScreen() {
  const [step, setStep] = useState('start');
  const [name, setName] = useState(isDesktop ? (desk.computerName || 'PC') : 'Browser');
  const [code, setCode] = useState('');
  const [rid, setRid] = useState(null);
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { clearToken(S.info?.id); }, []);

  const start = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await api('POST', '/api/pair/start', { name: name.trim() || 'Browser', kind: isDesktop ? 'desktop' : 'browser' });
      setRid(res.requestId);
      setStep('code');
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  const finish = async (c = code) => {
    if (c.replace(/\D/g, '').length !== 6) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api('POST', '/api/pair/finish', { requestId: rid, code: c });
      saveToken(res.deckId, res.token);
      if (desk?.saveToken) await desk.saveToken(res.deckId, res.token);
      set({ auth: 'ok' });
      connectWs();
    } catch (e) {
      setErr(e.message);
      if (e.status === 410) setStep('start'); // expired or too many attempts
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  return html`<div class="pair-screen">
    <div class="pair-box">
      <img src="/brand/raspdeck-logo-dark.svg" alt="RaspDeck" class="pair-logo" />
      <h1>${t('Mit „{name}“ verbinden', { name: S.info?.name || 'RaspDeck' })}</h1>
      ${step === 'start' ? html`
        <p>${t('Zum Schutz deines Decks muss jedes Gerät einmalig gekoppelt werden. Auf dem Display erscheint gleich ein 6-stelliger Code.')}</p>
        <label class="ui-field"><span class="ui-label">${t('Name dieses Geräts')}</span><${TextInput} value=${name} onInput=${setName} /></label>
        <${Button} kind="primary" icon="link-variant" busy=${busy} onClick=${start}>${t('Code auf dem Deck anzeigen')}<//>`
    : html`
        <p>${t('Gib den Code ein, der jetzt auf dem Display deines RaspDecks angezeigt wird:')}</p>
        <input class="code-input" inputmode="numeric" autoFocus maxlength="7" value=${code} placeholder="000 000"
          onInput=${(e) => { const v = e.currentTarget.value.replace(/\D/g, '').slice(0, 6); setCode(v); if (v.length === 6) finish(v); }} />
        <div class="row gap center">
          <${Button} kind="primary" busy=${busy} disabled=${code.length !== 6} onClick=${() => finish()}>${t('Koppeln')}<//>
          <${Button} kind="ghost" onClick=${() => { setStep('start'); setCode(''); }}>${t('Neuer Code')}<//>
        </div>`}
      ${err && html`<div class="notice">${I('alert-circle-outline')}<div>${err}</div></div>`}
    </div>
  </div>`;
}

render(html`<${App} />`, document.getElementById('app'));
boot();
