// "Gerät" view: deck settings, screensaver, updates, paired devices, system, backup.
import { html, useState, useEffect } from '../../shared/js/core.js';
import { t, locale } from '../../shared/js/i18n.js';
import { S, api, update, toast } from './store.js';
import { Card, Button, Field, TextInput, Select, Slider, Toggle, StatusPill, I, Segmented } from './ui.js';
import { DisplayCard } from './display.js';

function fmtUptime(s) {
  if (!s && s !== 0) return '–';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d ? t('{d} T {h} Std', { d, h }) : h ? t('{h} Std {m} Min', { h, m }) : t('{m} Min', { m });
}

function fmtDate(ts) {
  return ts ? new Date(ts * 1000).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short' }) : '–';
}

export function DeviceView() {
  return html`<div class="page-view">
    <header class="view-head"><div><h1>${t('Gerät')}</h1><p>${t('Einstellungen des Raspberry Pi und seines Displays.')}</p></div></header>
    <div class="cards">
      <${DeckCard} />
      <${ScreensaverCard} />
      <${DisplayCard} />
      <${PinCard} />
      <${UpdateCard} />
      <${DevicesCard} />
      <${SystemCard} />
      <${BackupCard} />
    </div>
  </div>`;
}

function DeckCard() {
  const d = S.config.deck;
  const set = (p, coalesce = true) => update('deck', (x) => { Object.assign(x, p); }, { coalesce });
  return html`<${Card} title="Deck" icon="tablet">
    <${Field} label="Name" hint=${t('Erscheint in der Desktop-App, wenn mehrere Decks im Netz sind.')}><${TextInput} value=${d.name} onInput=${(v) => set({ name: v.slice(0, 40) })} /><//>
    <${Field} label=${t('Sprache (Language)')}><${Segmented} value=${d.language} onChange=${(v) => set({ language: v }, false)}
      options=${[{ value: 'de', label: 'Deutsch' }, { value: 'en', label: 'English' }]} /><//>
    <${Field} label=${t('Display-Helligkeit')}><${Slider} value=${d.brightness} min=${5} max=${100} suffix=" %" onInput=${(v) => set({ brightness: v })} /><//>
    ${S.runtime?.schedule?.night && html`<p class="hint">${t('Gerade gilt die Nacht-Helligkeit aus „Zeitpläne“. Dieser Wert greift wieder am Morgen.')}</p>`}
    <${Toggle} label=${t('Statusleiste')} hint=${t('Seitenname, Uhrzeit und Verbindungsstatus oben auf dem Deck')} value=${d.statusBar} onChange=${(v) => set({ statusBar: v }, false)} />
    <${Field} label=${t('Dauer für „Lang drücken“')}><${Slider} value=${d.longPressMs || 550} min=${300} max=${1500} step=${50} suffix=" ms" onInput=${(v) => set({ longPressMs: v })} /><//>
    <${Toggle} label=${t('Profil automatisch wechseln')} hint=${t('Passend zum Programm, das am PC gerade vorne ist (einstellbar pro Profil unter Knöpfe → Profil verwalten)')}
      value=${d.autoProfile !== false} onChange=${(v) => set({ autoProfile: v }, false)} />
    ${S.runtime?.pc?.focus && html`<p class="hint">${t('Gerade vorne am PC')}: <strong>${S.runtime.pc.focus.desc || S.runtime.pc.focus.exe}</strong>
      ${S.runtime.pc.autoProfile ? ` → ${t('Profil „{name}“', { name: S.config.profiles.find((p) => p.id === S.runtime.pc.autoProfile)?.name || '?' })}` : ''}</p>`}
  <//>`;
}

function PinCard() {
  const has = !!S.config.deck.hasPin;
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [edit, setEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const valid = /^\d{4,8}$/.test(pin) && pin === pin2;
  const save = async (value) => {
    setBusy(true);
    try {
      await api('PUT', '/api/deck/pin', { pin: value });
      toast(value ? t('PIN gespeichert') : t('PIN entfernt'), 'ok');
      setPin('');
      setPin2('');
      setEdit(false);
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  const used = S.config.profiles.reduce((n, p) => n + p.pages.reduce((m, pg) => m + pg.buttons.filter((b) => b.confirm === 'pin').length, 0), 0);
  const digits = (v) => v.replace(/\D/g, '').slice(0, 8);
  return html`<${Card} title=${t('PIN für geschützte Knöpfe')} icon="lock-outline"
    status=${html`<${StatusPill} status=${has ? 'ok' : 'off'} label=${has ? t('Festgelegt') : t('Keine PIN')} />`}>
    <p>${t('Knöpfe mit der Sicherheitsabfrage „PIN“ fragen auf dem Deck zuerst nach diesem Code – z. B. für „PC herunterfahren“ oder die Haustür.')}
      ${used ? ` ${t('Derzeit geschützt: {n}.', { n: used })}` : ''}</p>
    ${has && !edit ? html`<div class="row gap">
        <${Button} icon="pencil-outline" onClick=${() => setEdit(true)}>${t('PIN ändern')}<//>
        <${Button} kind="ghost" icon="lock-open-outline" busy=${busy}
          onClick=${() => { if (confirm(t('PIN entfernen? Geschützte Knöpfe fragen dann nur noch „Wirklich ausführen?“.'))) save(''); }}>${t('Entfernen')}<//>
      </div>`
    : html`<div class="row gap">
        <${Field} label=${t('Neue PIN (4–8 Ziffern)')}><input class="ui-input mono" type="password" inputmode="numeric" autocomplete="new-password"
          value=${pin} onInput=${(e) => setPin(digits(e.currentTarget.value))} /><//>
        <${Field} label=${t('Wiederholen')}><input class="ui-input mono" type="password" inputmode="numeric" autocomplete="new-password"
          value=${pin2} onInput=${(e) => setPin2(digits(e.currentTarget.value))}
          onKeyDown=${(e) => { if (e.key === 'Enter' && valid) save(pin); }} /><//>
      </div>
      ${pin2.length >= 4 && pin !== pin2 && html`<p class="hint text-bad">${t('Die beiden Eingaben stimmen nicht überein.')}</p>`}
      <div class="row gap">
        <${Button} kind="primary" icon="content-save-outline" disabled=${!valid} busy=${busy} onClick=${() => save(pin)}>${t('PIN speichern')}<//>
        ${has && html`<${Button} kind="ghost" onClick=${() => { setEdit(false); setPin(''); setPin2(''); }}>${t('Abbrechen')}<//>`}
      </div>`}
    <p class="hint">${t('Die PIN liegt auf dem Pi nur als Hash, nie im Klartext. Nach 5 Fehlversuchen sperrt das Deck 60 Sekunden. Im Editor kannst du geschützte Knöpfe ohne PIN testen.')}</p>
  <//>`;
}

function ScreensaverCard() {
  const ss = S.config.deck.screensaver || {};
  const set = (p) => update('deck', (x) => { x.screensaver = { ...x.screensaver, ...p }; }, { coalesce: true });
  return html`<${Card} title=${t('Bildschirmschoner')} icon="power-sleep">
    <${Toggle} label=${t('Aktiv')} value=${ss.enabled} onChange=${(v) => set({ enabled: v })} />
    ${ss.enabled && html`
      <${Field} label=${t('Starten nach')}><${Select} value=${String(ss.timeout || 300)} onChange=${(v) => set({ timeout: +v })}
        options=${[[30, t('30 Sekunden')], [60, t('1 Minute')], [120, t('2 Minuten')], [300, t('5 Minuten')], [600, t('10 Minuten')], [1800, t('30 Minuten')], [3600, t('1 Stunde')]]
    .map(([v, l]) => ({ value: String(v), label: l }))} /><//>
      <${Field} label=${t('Modus')}><${Segmented} value=${ss.mode || 'clock'} onChange=${(v) => set({ mode: v })} options=${[
        { value: 'clock', label: t('Uhr'), icon: 'clock-outline' }, { value: 'dim', label: t('Abdunkeln'), icon: 'brightness-4' },
        { value: 'off', label: t('Display aus'), icon: 'monitor-off' }]} /><//>
      ${ss.mode !== 'off' && html`<${Field} label=${t('Helligkeit im Schoner')}><${Slider} value=${S.config.deck.dimBrightness ?? 10} min=${0} max=${60} suffix=" %"
        onInput=${(v) => update('deck', (x) => { x.dimBrightness = v; }, { coalesce: true })} /><//>`}
      <p class="hint">${t('Die erste Berührung weckt das Deck nur auf und löst keinen Knopf aus.')}</p>`}
  <//>`;
}

function UpdateCard() {
  const u = S.runtime?.update || {};
  const prefs = S.config.updates || {};
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    try { await api('POST', '/api/update/check'); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const install = async () => {
    if (!confirm(t('RaspDeck {version} installieren? Das Deck startet dabei kurz neu.', { version: u.latest }))) return;
    try { await api('POST', '/api/update/install'); } catch (e) { toast(e.message, 'error'); }
  };
  const working = ['downloading', 'installing', 'restarting', 'checking'].includes(u.state);
  return html`<${Card} title="Updates" icon="update"
    status=${u.available ? html`<${StatusPill} status="connecting" label=${t('Version {version} verfügbar', { version: u.latest })} />` : html`<${StatusPill} status="ok" label=${t('Aktuell')} />`}>
    <dl class="kv">
      <dt>${t('Installiert')}</dt><dd>${u.current || S.runtime?.version}</dd>
      <dt>${t('Neueste')}</dt><dd>${u.latest || '–'}</dd>
      <dt>${t('Zuletzt geprüft')}</dt><dd>${fmtDate(u.lastCheck)}</dd>
    </dl>
    ${u.rolledBack && html`<div class="notice">${I('backup-restore')}<div>${t('Version {version} ließ sich nicht starten – RaspDeck ist automatisch zur vorherigen Version zurückgekehrt.', { version: u.rolledBack })}</div></div>`}
    ${u.error && html`<div class="notice">${I('alert-circle-outline')}<div>${u.error}</div></div>`}
    ${u.available && u.notes && html`<details class="notes"><summary>${t('Was ist neu in {version}?', { version: u.latest })}</summary><pre>${u.notes}</pre></details>`}
    ${working && html`<div class="progress-line"><div style=${{ width: `${u.state === 'downloading' ? u.progress : 100}%` }}></div>
      <span>${{ checking: t('Prüfe …'), downloading: t('Lade herunter … {p}%', { p: u.progress }), installing: t('Installiere …'), restarting: t('Starte neu …') }[u.state]}</span></div>`}
    <div class="row gap wrap">
      <${Button} icon="refresh" busy=${busy || u.state === 'checking'} onClick=${check}>${t('Nach Updates suchen')}<//>
      ${u.available && html`<${Button} kind="primary" icon="download" disabled=${!u.managed || working} onClick=${install}>${t('Jetzt installieren')}<//>`}
    </div>
    ${u.available && !u.managed && html`<p class="hint">${t('Automatische Updates funktionieren nur bei Installation über das RaspDeck-Installationsskript.')}</p>`}
    <${Toggle} label=${t('Updates automatisch installieren')} value=${prefs.auto} onChange=${(v) => update('updates', (x) => { x.auto = v; })} />
    <${Toggle} label=${t('Vorabversionen (Beta) erhalten')} value=${prefs.prerelease} onChange=${(v) => update('updates', (x) => { x.prerelease = v; })} />
  <//>`;
}

function DevicesCard() {
  const devices = S.config.devices || [];
  const online = new Set((S.runtime?.agents || []).map((a) => a.deviceId));
  const remove = async (d) => {
    if (!confirm(t('„{name}“ entfernen? Das Gerät muss danach neu gekoppelt werden.', { name: d.name }))) return;
    try { await api('DELETE', `/api/devices/${d.id}`); } catch (e) { toast(e.message, 'error'); }
  };
  return html`<${Card} title=${t('Gekoppelte Geräte')} icon="devices">
    ${devices.length ? html`<div class="found-list">${devices.map((d) => html`<div class="found-item">
      ${I(d.kind === 'desktop' ? 'monitor' : 'web')}
      <div class="grow"><strong>${d.name}</strong><small>${d.kind === 'desktop' ? t('Desktop-App') : 'Browser'} · ${t('gekoppelt {date}', { date: fmtDate(d.created) })}</small></div>
      ${online.has(d.id) && html`<span class="ui-pill ui-pill-ok"><i></i>online</span>`}
      <${Button} small kind="ghost" icon="link-variant-off" onClick=${() => remove(d)}>${t('Entfernen')}<//>
    </div>`)}</div>` : html`<p class="muted">${t('Noch keine Geräte gekoppelt.')}</p>`}
  <//>`;
}

function SystemCard() {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    const load = () => api('GET', '/api/system').then(setInfo).catch(() => {});
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);
  const restart = async () => {
    if (!confirm(t('RaspDeck-Dienst neu starten?'))) return;
    await api('POST', '/api/system/restart');
  };
  return html`<${Card} title="System" icon="raspberry-pi"
    actions=${html`<${Button} small kind="ghost" icon="restart" onClick=${restart}>${t('Neu starten')}<//>`}>
    ${info ? html`<dl class="kv">
      <dt>${t('Modell')}</dt><dd>${info.model}</dd>
      <dt>System</dt><dd>${info.os}</dd>
      <dt>Hostname</dt><dd>${info.hostname}</dd>
      <dt>${t('IP-Adresse')}</dt><dd>${(info.ips || []).join(', ') || '–'}</dd>
      <dt>${t('CPU-Temperatur')}</dt><dd>${info.cpuTemp != null ? `${info.cpuTemp} °C` : '–'}</dd>
      <dt>${t('Arbeitsspeicher')}</dt><dd>${info.memTotalMb ? t('{free} / {total} MB frei', { free: info.memAvailMb, total: info.memTotalMb }) : '–'}</dd>
      <dt>${t('Laufzeit')}</dt><dd>${fmtUptime(info.uptime)}</dd>
      <dt>${t('Display-Helligkeit')}</dt><dd>${info.backlight ? t('steuerbar') : t('nicht steuerbar (kein Backlight gefunden)')}</dd>
    </dl>` : html`<p class="muted">${t('Lade …')}</p>`}
  <//>`;
}

function BackupCard() {
  const exportCfg = () => {
    const { deck, profiles, themes, updates, schedules } = S.config;
    const data = { app: 'raspdeck', exported: new Date().toISOString(), version: S.runtime?.version,
      deck: { ...deck, id: undefined }, profiles, themes, updates, schedules };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `raspdeck-${(deck.name || 'deck').replace(/\W+/g, '-').toLowerCase()}-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const importCfg = async (file) => {
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.app !== 'raspdeck' || !Array.isArray(data.profiles)) throw new Error(t('Keine RaspDeck-Sicherung'));
      if (!confirm(t('Alle Profile, Seiten, Designs und Zeitpläne durch die Sicherung ersetzen?'))) return;
      const patch = { profiles: data.profiles, themes: data.themes || [] };
      if (Array.isArray(data.schedules)) patch.schedules = data.schedules;
      if (data.deck) { const { id, ...deck } = data.deck; patch.deck = deck; }
      await api('PATCH', '/api/config', patch);
      toast(t('Sicherung wiederhergestellt'), 'ok');
    } catch (e) {
      toast(t('Import fehlgeschlagen: {error}', { error: e.message }), 'error');
    }
  };
  return html`<${Card} title=${t('Sicherung')} icon="backup-restore">
    <p>${t('Exportiere alle Profile, Seiten, Knöpfe, Designs und Zeitpläne als Datei – z. B. vor größeren Umbauten oder zum Übertragen auf ein zweites Deck. Zugangsdaten (Hue, Home Assistant) sind nicht enthalten.')}</p>
    <div class="row gap">
      <${Button} icon="download" onClick=${exportCfg}>${t('Exportieren')}<//>
      <label class="ui-btn">${I('upload')}<span>${t('Importieren …')}</span><input type="file" accept="application/json,.json" hidden onChange=${(e) => importCfg(e.currentTarget.files[0])} /></label>
    </div>
  <//>`;
}
