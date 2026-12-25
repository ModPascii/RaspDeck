// "Integrationen" view: Philips Hue, Home Assistant and connected PCs.
import { html, useState, useEffect, useRef } from '../../shared/js/core.js';
import { t } from '../../shared/js/i18n.js';
import { S, api, toast, isDesktop, update } from './store.js';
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
      <${ObsCard} />
      <${WeatherCard} />
      <${CalendarCard} />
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

// ------------------------------------------------------------------ OBS
const OBS_STATUS = {
  connected: ['connected', 'Verbunden'], closed: ['off', 'OBS nicht geöffnet'], disabled: ['connecting', 'In OBS einschalten'],
  auth: ['error', 'Passwort abgelehnt'], missing: ['off', 'Nicht gefunden'],
};

function ObsCard() {
  const obs = S.runtime?.obs || {};
  const agents = S.runtime?.agents || [];
  const [pill, label] = OBS_STATUS[obs.status] || ['off', agents.length ? 'App aktualisieren' : 'Kein PC online'];
  let body;
  if (obs.status === 'connected') {
    body = html`<dl class="kv">
      <dt>${t('PC')}</dt><dd>${obs.pc}</dd>
      <dt>${t('Szenen')}</dt><dd>${obs.scenes.join(', ') || '–'}</dd>
    </dl>`;
  } else if (obs.status === 'closed') {
    body = html`<p class="hint">${t('Sobald du OBS am PC öffnest, verbindet sich RaspDeck von selbst.')}</p>`;
  } else if (obs.status === 'auth') {
    body = html`<p class="hint">${t('Starte OBS einmal neu, damit das Passwort aus den OBS-Einstellungen gilt.')}</p>`;
  } else if (obs.status) {
    body = html`<p class="hint">${t('Einmalig in OBS (ab Version 28) am PC:')} <strong>${t('Werkzeuge → WebSocket-Servereinstellungen → WebSocket-Server aktivieren')}</strong>${t(', dann OK.')}
      ${' '}${t('Das Passwort liest die RaspDeck-App selbst aus. Es bleibt auf dem PC.')}</p>`;
  } else {
    body = html`<p class="hint">${agents.length ? t('Die RaspDeck-App auf dem PC ist zu alt für OBS. Bitte aktualisieren.')
      : t('Die Verbindung läuft über die RaspDeck-App auf dem PC, auf dem OBS installiert ist.')}</p>`;
  }
  return html`<${Card} title="OBS Studio" icon="video-outline" status=${html`<${StatusPill} status=${pill} label=${t(label)} />`}>
    <p>${t('Szenen wechseln, Aufnahme und Stream starten und live sehen, was gerade läuft.')}</p>
    ${body}
  <//>`;
}

// -------------------------------------------------------------- weather
function WeatherCard() {
  const loc = S.config.deck.weather;
  const err = S.runtime?.weather?.error;
  const now = S.states?.weather;
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(!loc);
  const search = async () => {
    if (q.trim().length < 2) return;
    setBusy(true);
    try {
      setResults((await api('GET', `/api/weather/search?q=${encodeURIComponent(q.trim())}`)).results);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const choose = (r) => {
    update('deck', (d) => { d.weather = { name: r.name, admin: r.admin, country: r.country, lat: r.lat, lon: r.lon }; });
    setResults(null);
    setQ('');
    setEdit(false);
    toast(`Wetter für ${r.name}`, 'ok');
  };
  const refresh = async () => {
    try { await api('POST', '/api/weather/refresh'); toast('Wetter aktualisiert', 'ok'); } catch (e) { toast(e.message, 'error'); }
  };
  return html`<${Card} title="Wetter" icon="weather-partly-cloudy"
    status=${html`<${StatusPill} status=${!loc ? 'off' : err ? 'error' : 'ok'} label=${!loc ? 'Kein Ort' : err ? 'Fehler' : 'Aktiv'} />`}
    actions=${loc && !edit && html`<${Button} small kind="ghost" icon="refresh" onClick=${refresh}>Aktualisieren<//>
      <${Button} small kind="ghost" icon="pencil-outline" onClick=${() => setEdit(true)}>Ort ändern<//>`}>
    <p>Für das Wetter-Widget. Die Daten kommen kostenlos und ohne Konto von Open-Meteo und werden alle 15 Minuten aktualisiert.</p>
    ${loc && html`<dl class="kv">
      <dt>Ort</dt><dd>${loc.name}${loc.admin ? `, ${loc.admin}` : ''}${loc.country ? ` (${loc.country})` : ''}</dd>
      ${now && html`<dt>Jetzt</dt><dd>${now.temp ?? '–'} °C · ${now.desc}</dd>`}
      ${err && html`<dt>Fehler</dt><dd class="text-bad">${err}</dd>`}
    </dl>`}
    ${edit && html`
      <div class="row gap">
        <${TextInput} value=${q} onInput=${setQ} placeholder="Ort oder PLZ suchen, z. B. Zürich"
          onKeyDown=${(e) => { if (e.key === 'Enter') search(); }} />
        <${Button} kind="primary" icon="magnify" busy=${busy} disabled=${q.trim().length < 2} onClick=${search}>Suchen<//>
        ${loc && html`<${Button} kind="ghost" onClick=${() => { setEdit(false); setResults(null); }}>Abbrechen<//>`}
      </div>
      ${results && html`<div class="found-list">
        ${results.length ? results.map((r) => html`<div class="found-item">${I('map-marker-outline')}
          <div class="grow"><strong>${r.name}</strong><small>${[r.admin, r.country].filter(Boolean).join(', ')}</small></div>
          <${Button} small kind="primary" onClick=${() => choose(r)}>Wählen<//></div>`)
    : html`<p class="muted">Nichts gefunden – anders schreiben oder einen größeren Ort in der Nähe probieren.</p>`}
      </div>`}`}
    ${loc && !edit && html`<${Button} small kind="ghost" icon="delete-outline"
      onClick=${() => { if (confirm('Wetter-Ort entfernen?')) update('deck', (d) => { d.weather = null; }); }}>Ort entfernen<//>`}
  <//>`;
}

// ------------------------------------------------------------- calendar
const CAL_COLORS = ['#FF3D7F', '#4FC3F7', '#66BB6A', '#FFB74D', '#BA68C8', '#F06292', '#90A4AE'];

function feedList() {
  return (S.config.integrations?.calendar?.feeds || []).map((f) => ({ id: f.id, name: f.name, color: f.color }));
}

function CalendarCard() {
  const feeds = S.config.integrations?.calendar?.feeds || [];
  const status = S.runtime?.calendar?.feeds || {};
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [color, setColor] = useState(CAL_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const reset = () => { setAdding(false); setName(''); setUrl(''); setResult(null); };
  const save = async (list) => {
    setBusy(true);
    try {
      await api('PUT', '/api/calendar', { feeds: list });
      return true;
    } catch (e) {
      toast(e.message, 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await api('POST', '/api/calendar/test', { url }));
    } catch (e) {
      setResult({ ok: false, error: e.message });
    } finally {
      setBusy(false);
    }
  };
  const add = async () => {
    const ok = await save([...feedList(), { name: name.trim() || 'Kalender', url: url.trim(), color }]);
    if (ok) { toast('Kalender hinzugefügt', 'ok'); reset(); }
  };
  const remove = async (f) => {
    if (!confirm(`Kalender „${f.name}“ entfernen?`)) return;
    await save(feedList().filter((x) => x.id !== f.id));
  };
  const recolor = (f, c) => save(feedList().map((x) => (x.id === f.id ? { ...x, color: c } : x)));
  const refresh = async () => {
    try { await api('POST', '/api/calendar/refresh'); toast('Kalender aktualisiert', 'ok'); } catch (e) { toast(e.message, 'error'); }
  };
  const anyError = feeds.some((f) => status[f.id] && !status[f.id].ok);
  return html`<${Card} title="Kalender" icon="calendar-month-outline"
    status=${html`<${StatusPill} status=${!feeds.length ? 'off' : anyError ? 'error' : 'ok'}
      label=${!feeds.length ? 'Nicht eingerichtet' : anyError ? 'Fehler' : `${feeds.length} verbunden`} />`}
    actions=${feeds.length > 0 && html`<${Button} small kind="ghost" icon="refresh" onClick=${refresh}>Aktualisieren<//>`}>
    <p>Zeigt die nächsten Termine im Termine-Widget. Funktioniert mit jedem Kalender, der eine iCal-Adresse (.ics) anbietet; aktualisiert alle 15 Minuten.</p>
    ${feeds.length > 0 && html`<div class="found-list">${feeds.map((f) => {
      const st = status[f.id];
      return html`<div class="found-item">
        <span class="cal-dot" style=${{ background: f.color || CAL_COLORS[0] }}></span>
        <div class="grow"><strong>${f.name}</strong>
          <small class=${st && !st.ok ? 'text-bad' : ''}>${!st ? 'wird geladen …' : st.ok ? `${st.count} Termine in den nächsten Wochen` : st.error}</small></div>
        <div class="swatches swatches-sm">${CAL_COLORS.map((c) => html`<button type="button" style=${{ background: c }} title=${c}
          class=${(f.color || CAL_COLORS[0]) === c ? 'is-on' : ''} onClick=${() => recolor(f, c)}></button>`)}</div>
        <${Button} small kind="ghost" icon="delete-outline" onClick=${() => remove(f)}>Entfernen<//>
      </div>`;
    })}</div>`}
    ${adding ? html`
      <div class="row gap">
        <div style="width:180px"><${Field} label="Name"><${TextInput} value=${name} onInput=${setName} placeholder="z. B. Familie" /><//></div>
        <div class="grow"><${Field} label="iCal-Adresse"><${TextInput} mono value=${url} onInput=${(v) => { setUrl(v); setResult(null); }}
          placeholder="https://… .ics oder webcal://…" /><//></div>
      </div>
      <${Field} label="Farbe"><div class="swatches">${CAL_COLORS.map((c) => html`<button type="button" style=${{ background: c }} title=${c}
        class=${color === c ? 'is-on' : ''} onClick=${() => setColor(c)}></button>`)}</div><//>
      ${result && html`<div class=${`notice ${result.ok ? 'notice-ok' : ''}`}>${I(result.ok ? 'check-circle-outline' : 'alert-circle-outline')}
        <div>${result.ok ? `Klappt – ${result.events} Einträge, davon ${result.upcoming} in den nächsten Wochen.` : result.error}</div></div>`}
      <div class="row gap">
        <${Button} icon="lan-check" busy=${busy} disabled=${!url.trim()} onClick=${test}>Testen<//>
        <${Button} kind="primary" icon="content-save-outline" busy=${busy} disabled=${!url.trim()} onClick=${add}>Hinzufügen<//>
        <${Button} kind="ghost" onClick=${reset}>Abbrechen<//>
      </div>
      <details class="notes"><summary>Wo finde ich die iCal-Adresse?</summary>
        <ul class="help-list">
          <li><strong>Google:</strong> calendar.google.com → Einstellungen → Kalender anklicken → „Privatadresse im iCal-Format“.</li>
          <li><strong>Outlook / Microsoft 365:</strong> Einstellungen → Kalender → Freigegebene Kalender → „Kalender veröffentlichen“ → ICS-Link.</li>
          <li><strong>iCloud:</strong> Kalender-App → Kalender teilen → „Öffentlicher Kalender“ → Link kopieren (webcal://…).</li>
          <li><strong>Nextcloud:</strong> Kalender → ⋯ → „Link zum Abonnieren kopieren“ bzw. Export-Link.</li>
        </ul>
        <p class="hint">Die Adresse ist wie ein Passwort: Sie wird nur auf dem Pi gespeichert und nicht wieder angezeigt.</p>
      </details>`
    : html`<${Button} icon="calendar-plus" kind=${feeds.length ? 'default' : 'primary'} disabled=${feeds.length >= 10}
        onClick=${() => { setAdding(true); setColor(CAL_COLORS[feeds.length % CAL_COLORS.length]); }}>Kalender hinzufügen<//>`}
  <//>`;
}
