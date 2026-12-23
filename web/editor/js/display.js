// The deck as second PC screen: driver setup (only in the Windows app) and shared settings.
import { html, useState } from '../../shared/js/core.js';
import { t } from '../../shared/js/i18n.js';
import { S, desk, toast } from './store.js';
import { Card, Button, Field, Segmented, Select, StatusPill, I } from './ui.js';

/** ready | missing | unsupported | old (app too old) | offline (no PC connected) */
export function displayStatus() {
  const agents = S.runtime?.agents || [];
  if (!agents.length) return 'offline';
  const all = agents.map((a) => a.display);
  return ['ready', 'missing', 'unsupported'].find((s) => all.includes(s)) || 'old';
}

const TEXTS = {
  missing: 'Der Bildschirm-Treiber ist noch nicht installiert.',
  unsupported: 'Auf diesem System gibt es den zweiten Bildschirm nicht, nur unter Windows.',
  old: 'Die RaspDeck-App am PC ist zu alt dafür. Bitte aktualisieren.',
  offline: 'Gerade ist kein PC verbunden. Das Bild kommt von der RaspDeck-Desktop-App.',
};

function DriverButton({ remove }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const res = await (remove ? desk.displayUninstall() : desk.displayInstall());
      if (res?.ok) toast(res.reboot ? t('Fertig. Bitte den PC einmal neu starten.') : remove ? t('Treiber entfernt') : t('Bildschirm-Treiber installiert'), 'ok');
      else if (!res?.cancelled) toast(res?.error || t('Das hat nicht geklappt'), 'error');
    } finally {
      setBusy(false);
    }
  };
  return html`<${Button} kind=${remove ? 'ghost' : 'primary'} icon=${remove ? 'monitor-off' : 'download'} busy=${busy} onClick=${run}>
    ${remove ? t('Treiber entfernen') : t('Bildschirm-Treiber installieren')}<//>`;
}

/** Only visible while something is missing. */
export function DisplayNotice() {
  const st = displayStatus();
  if (st === 'ready') return null;
  return html`<div class="notice notice-soft">${I('monitor-share')}<div>${t(TEXTS[st])}
    ${st === 'missing' && (desk?.displayInstall ? html`<div style="margin-top:8px"><${DriverButton} /></div>`
    : html`<div>${t('Öffne dazu die RaspDeck-App am PC: Gerät → Zweiter Bildschirm.')}</div>`)}</div></div>`;
}

export function DisplayFields({ value, onChange }) {
  const devices = S.config.devices.filter((d) => d.kind === 'desktop');
  return html`
    <${Field} label=${t('Größe der Inhalte')}><${Segmented} value=${value.space || 'normal'} onChange=${(v) => onChange({ space: v === 'normal' ? undefined : v })}
      options=${[{ value: 'normal', label: t('Gut lesbar') }, { value: 'large', label: t('Mehr Platz') }]} /><//>
    <p class="hint">${t('„Gut lesbar“ passt für Videos und einzelne Fenster. „Mehr Platz“ zeigt mehr auf einmal, dafür kleiner.')}</p>
    ${devices.length > 1 && html`<${Field} label=${t('Welcher PC?')}><${Select} value=${value.device || 'any'} onChange=${(v) => onChange({ device: v })}
      options=${[{ value: 'any', label: t('Der verbundene PC') }, ...devices.map((d) => ({ value: d.id, label: d.name }))]} /><//>`}`;
}

export function DisplayCard() {
  const st = displayStatus();
  const pill = { ready: ['ok', t('Bereit')], missing: ['off', t('Treiber fehlt')], old: ['off', t('App aktualisieren')], unsupported: ['off', t('Nur Windows')], offline: ['off', t('Kein PC')] }[st];
  return html`<${Card} title=${t('Zweiter Bildschirm')} icon="monitor-share" status=${html`<${StatusPill} status=${pill[0]} label=${pill[1]} />`}>
    <p>${t('Dein Deck wird zum echten zweiten Monitor: Windows bekommt einen zusätzlichen Bildschirm, auf den du Fenster ziehst, z. B. ein YouTube-Video. Der Ton bleibt am PC.')}</p>
    ${st === 'ready' ? html`<p class="hint">${t('Unter Knöpfe wählst du als Inhalt „PC-Bildschirm“ (Bild in einem Feld, daneben bleiben Knöpfe) oder als PC-Aktion „Zweiter Bildschirm“ (Vollbild). Tippen auf dem Deck klickt, mit zwei Fingern scrollst du. Der Bildschirm ist in Windows nur da, solange das Deck ihn zeigt.')}</p>
      ${desk?.displayUninstall && html`<${DriverButton} remove />`}`
    : html`<${DisplayNotice} />
      ${st === 'missing' && html`<p class="hint">${t('Einmalig nötig: der kostenlose, quelloffene „Virtual Display Driver“. Windows fragt nach Administrator-Rechten. Kopiergeschützte Videos (z. B. Netflix) bleiben auf dem Deck schwarz.')}</p>`}`}
  <//>`;
}
