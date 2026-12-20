// "Integrationen" view: Philips Hue, Home Assistant and connected PCs.
import { html, useState, useEffect, useRef } from '../../shared/js/core.js';
import { S, api, toast, isDesktop } from './store.js';
import { Card, Button, Field, TextInput, StatusPill, I } from './ui.js';
import { loadHue, loadHa } from './actions.js';

const STATUS_LABEL = { connected: 'Verbunden', connecting: 'Verbinde …', error: 'Fehler', unconfigured: 'Nicht eingerichtet' };

export function IntegrationsView() {
  return html`<div class="page-view">
    <header class="view-head"><div><h1>Integrationen</h1>
      <p>Verbinde RaspDeck mit deinem Smart Home. Die Verbindungen laufen direkt vom Raspberry Pi aus – Knöpfe funktionieren also auch, wenn der PC aus ist.</p></div></header>
    <div class="cards">
      <${HueCard} />
      <${HaCard} />
      <${PcCard} />
    </div>
  </div>`;
}

// ------------------------------------------------------------------ Hue
function HueCard() {
  const hue = S.runtime?.hue || {};
  const [bridges, setBridges] = useState(null);
  const [searching, setSearching] = useState(false);
  const [manual, setManual] = useState('');
  const [pairing, setPairing] = useState(null); // {ip, left}
  const stop = useRef(false);

  useEffect(() => () => { stop.current = true; }, []);
  useEffect(() => { if (hue.status === 'connected') loadHue(true); }, [hue.status, hue.counts?.light]);

  const search = async () => {
    setSearching(true);
    try {
      const res = await api('GET', '/api/hue/discover');
      setBridges(res.bridges);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setSearching(false);
    }
  };

  const pair = async (ip) => {
    stop.current = false;
    const deadline = Date.now() + 45000;
    setPairing({ ip, left: 45 });
    while (!stop.current && Date.now() < deadline) {
      try {
        const res = await api('POST', '/api/hue/pair', { ip });
        if (res.status === 'ok') {
          toast('Hue Bridge verbunden', 'ok');
          setPairing(null);
          setBridges(null);
          return;
        }
        if (res.status === 'error') {
          toast(res.error, 'error');
          setPairing(null);
          return;
        }
      } catch (e) {
        toast(e.message, 'error');
        setPairing(null);
        return;
      }
      setPairing({ ip, left: Math.round((deadline - Date.now()) / 1000) });
      await new Promise((r) => setTimeout(r, 2000));
    }
    if (!stop.current) toast('Zeit abgelaufen – Link-Knopf nicht gedrückt?', 'error');
    setPairing(null);
  };

  const unpair = async () => {
    if (!confirm('Verbindung zur Hue Bridge trennen? Knöpfe mit Hue-Aktionen funktionieren dann nicht mehr.')) return;
    await api('DELETE', '/api/hue');
  };

  const configured = hue.status && hue.status !== 'unconfigured';
  return html`<${Card} title="Philips Hue" icon="lightbulb-group"
    status=${html`<${StatusPill} status=${hue.status} label=${STATUS_LABEL[hue.status] || '–'} />`}
    actions=${configured && html`<${Button} small kind="ghost" icon="link-variant-off" onClick=${unpair}>Trennen<//>`}>
    ${configured ? html`
      <dl class="kv">
        <dt>Bridge</dt><dd>${hue.bridge?.name} <span class="muted">(${hue.bridge?.ip})</span></dd>
        <dt>Gefunden</dt><dd>${hue.counts?.light || 0} Lampen · ${(hue.counts?.room || 0) + (hue.counts?.zone || 0)} Räume/Zonen · ${hue.counts?.scene || 0} Szenen</dd>
        ${hue.error && html`<dt>Fehler</dt><dd class="text-bad">${hue.error}</dd>`}
      </dl>
      <p class="hint">Neue Lampen oder Szenen aus der Hue-App erscheinen automatisch.</p>`
    : pairing ? html`<div class="pairing-hue">
        <div class="hue-bridge-art">${I('router-wireless')}<span class="pulse"></span></div>
        <div><strong>Drücke jetzt den runden Link-Knopf auf deiner Hue Bridge.</strong>
          <p class="muted">Warte auf Bestätigung … noch ${pairing.left} s</p>
          <${Button} small kind="ghost" onClick=${() => { stop.current = true; setPairing(null); }}>Abbrechen<//></div>
      </div>`
    : html`
      <p>Steuere Lampen, Räume, Zonen und Szenen direkt über die Bridge im lokalen Netz – mit Live-Status auf den Knöpfen.</p>
      <div class="row gap">
        <${Button} kind="primary" icon="magnify" busy=${searching} onClick=${search}>Bridge suchen<//>
      </div>
      ${bridges && html`<div class="found-list">
        ${bridges.length ? bridges.map((b) => html`<div class="found-item">${I('router-wireless')}
          <div class="grow"><strong>${b.name}</strong><small>${b.ip}${b.id ? ` · ${b.id}` : ''}</small></div>
          <${Button} small kind="primary" onClick=${() => pair(b.ip)}>Koppeln<//></div>`)
    : html`<p class="muted">Keine Bridge gefunden. Gib die IP-Adresse manuell ein (steht in der Hue-App unter Einstellungen → Bridges).</p>`}
      </div>`}
      <div class="row gap manual">
        <${TextInput} value=${manual} onInput=${setManual} placeholder="IP-Adresse manuell, z. B. 192.168.1.20" mono />
        <${Button} disabled=${!manual.trim()} onClick=${() => pair(manual.trim())}>Koppeln<//>
      </div>`}
  <//>`;
}

// -------------------------------------------------------- Home Assistant
function HaCard() {
  const ha = S.runtime?.ha || {};
  const conf = S.config.integrations.homeassistant;
  const [url, setUrl] = useState(conf.url || '');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [edit, setEdit] = useState(!conf.url);

  useEffect(() => { if (ha.status === 'connected') loadHa(true); }, [ha.status, ha.entityCount]);

  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await api('POST', '/api/ha/test', { url, token }));
    } catch (e) {
      setResult({ ok: false, error: e.message });
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      await api('PUT', '/api/ha', { url, token });
      toast('Home Assistant gespeichert', 'ok');
      setToken('');
      setEdit(false);
      setResult(null);
    } catch (e) {
      setResult({ ok: false, error: e.message });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!confirm('Home Assistant trennen und Zugangsdaten löschen?')) return;
    await api('DELETE', '/api/ha');
    setUrl('');
    setEdit(true);
  };

  const configured = ha.status && ha.status !== 'unconfigured';
  return html`<${Card} title="Home Assistant" icon="home-assistant"
    status=${html`<${StatusPill} status=${ha.status} label=${STATUS_LABEL[ha.status] || '–'} />`}
    actions=${configured && !edit && html`<${Button} small kind="ghost" icon="pencil-outline" onClick=${() => setEdit(true)}>Ändern<//>
      <${Button} small kind="ghost" icon="link-variant-off" onClick=${remove}>Trennen<//>`}>
    ${configured && !edit ? html`<dl class="kv">
        <dt>Adresse</dt><dd>${ha.url}</dd>
        <dt>Version</dt><dd>${ha.version || '–'}</dd>
        <dt>Entitäten</dt><dd>${ha.entityCount}</dd>
        ${ha.error && html`<dt>Fehler</dt><dd class="text-bad">${ha.error}</dd>`}
      </dl>`
    : html`
      <p>Schalte Geräte, starte Szenen und Skripte und zeige Sensorwerte live auf dem Deck.</p>
      <${Field} label="Adresse"><${TextInput} mono value=${url} onInput=${setUrl} placeholder="http://homeassistant.local:8123" /><//>
      <${Field} label="Long-Lived Access Token" hint=${html`In Home Assistant: Profil (unten links) → Sicherheit → <em>Langlebige Zugangstokens</em> → Token erstellen.`}>
        <${TextInput} type="password" mono value=${token} onInput=${setToken} placeholder=${conf.hasToken ? '•••••• (gespeichert – leer lassen zum Behalten)' : 'eyJhbGciOi…'} /><//>
      ${result && html`<div class=${`notice ${result.ok ? 'notice-ok' : ''}`}>${I(result.ok ? 'check-circle-outline' : 'alert-circle-outline')}
        <div>${result.ok ? `Verbindung klappt – Home Assistant ${result.version}` : result.error}</div></div>`}
      <div class="row gap">
        <${Button} icon="lan-check" busy=${busy} disabled=${!url || (!token && !conf.hasToken)} onClick=${test}>Testen<//>
        <${Button} kind="primary" icon="content-save-outline" busy=${busy} disabled=${!url || (!token && !conf.hasToken)} onClick=${save}>Speichern & verbinden<//>
        ${configured && html`<${Button} kind="ghost" onClick=${() => setEdit(false)}>Abbrechen<//>`}
      </div>`}
  <//>`;
}

// ------------------------------------------------------------------ PC
function PcCard() {
  const agents = S.runtime?.agents || [];
  return html`<${Card} title="PC-Aktionen" icon="monitor"
    status=${html`<${StatusPill} status=${agents.length ? 'connected' : 'off'} label=${agents.length ? `${agents.length} verbunden` : 'Kein PC online'} />`}>
    <p>Tastenkürzel, Programme, Medien & Co. werden von der <strong>RaspDeck Desktop-App</strong> auf deinem Windows-PC ausgeführt. Sie läuft unauffällig im Infobereich.</p>
    ${agents.length ? html`<div class="found-list">${agents.map((a) => html`<div class="found-item">${I('monitor')}
      <div class="grow"><strong>${a.name}</strong><small>${a.platform === 'win32' ? 'Windows' : a.platform || ''}${a.version ? ` · App ${a.version}` : ''}</small></div>
      <span class="ui-pill ui-pill-ok"><i></i>online</span></div>`)}</div>`
    : html`<div class="notice notice-soft">${I('download')}
        <div>${isDesktop ? 'Diese App verbindet sich automatisch als PC – bitte kurz warten.'
    : html`Lade die Desktop-App von <a href="https://github.com/ModPascii/RaspDeck/releases/latest" target="_blank" rel="noreferrer">GitHub Releases</a> (RaspDeck-Setup.exe).`}</div></div>`}
  <//>`;
}
