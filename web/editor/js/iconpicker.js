// Icon picker: Material Design Icons, emoji, uploaded images and short text.
import { html, useState, useEffect, useMemo, useMdi, Icon } from '../../shared/js/core.js';
import { t } from '../../shared/js/i18n.js';
import { Modal, Tabs, TextInput, Button, Segmented, I } from './ui.js';
import { api, toast } from './store.js';

const POPULAR = [
  'lightbulb', 'lightbulb-outline', 'lightbulb-group', 'ceiling-light', 'floor-lamp', 'lamp', 'led-strip-variant',
  'power', 'power-sleep', 'home', 'home-assistant', 'sofa', 'bed', 'television', 'speaker', 'thermometer',
  'water-percent', 'fan', 'air-conditioner', 'radiator', 'window-shutter', 'garage', 'door', 'lock', 'lock-open',
  'cctv', 'robot-vacuum', 'coffee', 'washing-machine', 'play', 'pause', 'play-pause', 'skip-next', 'skip-previous',
  'stop', 'volume-high', 'volume-low', 'volume-off', 'microphone', 'microphone-off', 'video', 'video-off',
  'camera', 'record-rec', 'monitor', 'monitor-screenshot', 'keyboard', 'mouse', 'content-copy', 'content-paste',
  'content-save', 'undo', 'redo', 'magnify', 'web', 'email', 'calendar', 'clock-outline', 'timer-outline',
  'alarm', 'music', 'spotify', 'youtube', 'twitch', 'discord', 'microsoft-teams', 'github', 'console',
  'code-braces', 'application', 'folder', 'folder-outline', 'file-document', 'calculator', 'cog', 'tune',
  'brightness-7', 'brightness-5', 'weather-night', 'weather-sunny', 'star', 'heart', 'bell', 'flash',
  'rocket-launch', 'gamepad-variant', 'headset', 'chat', 'account', 'arrow-left', 'arrow-right', 'arrow-up',
  'arrow-down', 'chevron-left', 'chevron-right', 'information-outline', 'alert', 'check', 'close', 'plus', 'minus',
];

const EMOJI = {
  'Häufig': '💡 🔌 🏠 🛋️ 🛏️ 📺 🔊 🎵 🎧 🎮 🖥️ 💻 ⌨️ 🖱️ 🎙️ 📷 🎬 ☕ 🍿 🌙 ☀️ ⭐ ❤️ 🔥 ⚡ ✅ ❌ 🔒 🔓 🚪 🌡️ 💧 🌬️ 🧹 🚀 👋 👍 🎉',
  'Smileys': '😀 😃 😄 😁 😆 😅 😂 🙂 😉 😊 😇 🥰 😍 😎 🤓 🧐 🤔 🤫 😴 🥱 😮 😱 🤯 🥳 😤 😡 🤬 🤖 👻 💀 👽 💩',
  'Gesten': '👋 🤚 ✋ 🖐️ 👌 🤌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 👏 🙌 🙏 💪 🫶',
  'Haus': '🏠 🏡 🛋️ 🛏️ 🚿 🛁 🚽 🧺 🧹 🧯 🔦 💡 🕯️ 🪔 🔌 🔋 🌡️ 🪟 🚪 🔑 🗝️ 🔒 🔓 🛎️ 🧸 🪴',
  'Medien': '▶️ ⏸️ ⏯️ ⏹️ ⏺️ ⏭️ ⏮️ ⏩ ⏪ 🔀 🔁 🔂 🔇 🔈 🔉 🔊 📢 🎵 🎶 🎤 🎧 📻 🎷 🎸 🎹 🥁 📺 🎬 📽️ 📷 📸 🎥',
  'Arbeit': '💻 🖥️ 🖨️ ⌨️ 🖱️ 💾 📁 📂 📄 📝 📋 📌 📎 ✂️ 🗑️ 📅 📆 ⏰ ⏱️ ⌛ 📈 📊 📧 📨 💬 🗨️ 📞 ☎️ 🔍 🔗 ⚙️ 🛠️ 🧰',
  'Natur': '☀️ 🌤️ ⛅ 🌥️ ☁️ 🌧️ ⛈️ 🌩️ ❄️ ☃️ 🌈 🌙 ⭐ 🌟 ✨ ⚡ 🔥 💧 🌊 🌱 🌿 🍀 🌸 🌻 🍁 🌍',
  'Essen': '☕ 🍵 🧃 🥤 🍺 🍷 🍸 🍹 🍕 🍔 🍟 🌭 🌮 🍿 🍩 🍪 🎂 🍰 🍫 🍎 🍌 🍓 🍇 🍉 🥑 🥐 🍝 🍣',
  'Symbole': '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 ✅ ☑️ ❌ ⭕ ❗ ❓ ⚠️ 🚫 ⛔ 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🔺 🔻 ➕ ➖ ✖️ 💯 🆗 🆕 🔝',
};

export function IconPreview({ icon, color }) {
  return html`<div class="icon-preview" style=${color ? { color } : null}>
    ${icon?.value ? html`<${Icon} icon=${icon} />` : I('image-off-outline', 'muted')}
  </div>`;
}

export function IconPicker({ icon, onChange, onClose }) {
  const [tab, setTab] = useState(icon?.type === 'emoji' ? 'emoji' : icon?.type === 'image' ? 'image'
    : icon?.type === 'text' ? 'text' : 'mdi');
  return html`<${Modal} title=${t('Symbol wählen')} onClose=${onClose} wide
    footer=${html`<${Button} kind="ghost" icon="delete-outline" onClick=${() => { onChange(null); onClose(); }}>${t('Kein Symbol')}<//>`}>
    <${Tabs} value=${tab} onChange=${setTab} tabs=${[
      { value: 'mdi', label: 'Icons', icon: 'shape-outline' },
      { value: 'emoji', label: 'Emoji', icon: 'emoticon-outline' },
      { value: 'image', label: t('Bild'), icon: 'image-outline' },
      { value: 'text', label: 'Text', icon: 'format-text' },
    ]} />
    <div class="picker-body">
      ${tab === 'mdi' && html`<${MdiTab} icon=${icon} onPick=${(v) => { onChange({ type: 'mdi', value: v }); onClose(); }} />`}
      ${tab === 'emoji' && html`<${EmojiTab} onPick=${(v) => { onChange({ type: 'emoji', value: v }); onClose(); }} />`}
      ${tab === 'image' && html`<${ImageTab} icon=${icon} onPick=${(v, fit) => { onChange({ type: 'image', value: v, fit }); onClose(); }} />`}
      ${tab === 'text' && html`<${TextTab} icon=${icon} onPick=${(v) => { onChange({ type: 'text', value: v }); onClose(); }} />`}
    </div>
  <//>`;
}

function MdiTab({ icon, onPick }) {
  const icons = useMdi();
  const [q, setQ] = useState('');
  const names = useMemo(() => (icons ? Object.keys(icons) : []), [icons]);
  const results = useMemo(() => {
    const ql = q.trim().toLowerCase().replace(/\s+/g, '-');
    if (!ql) return POPULAR.filter((n) => icons?.[n]);
    const starts = [];
    const contains = [];
    for (const n of names) {
      if (n.startsWith(ql)) starts.push(n);
      else if (n.includes(ql)) contains.push(n);
      if (starts.length > 300) break;
    }
    return [...starts, ...contains].slice(0, 300);
  }, [q, names]);
  return html`<div>
    <div class="picker-search">${I('magnify')}<${TextInput} autoFocus value=${q} onInput=${setQ}
      placeholder=${t('{n} Icons durchsuchen (englisch, z. B. light, volume, play) …', { n: names.length || 7000 })} /></div>
    <div class="picker-grid">
      ${results.map((n) => html`<button type="button" title=${n} class=${icon?.type === 'mdi' && icon.value === n ? 'is-on' : ''}
        onClick=${() => onPick(n)}><svg viewBox="0 0 24 24"><path d=${icons[n]} /></svg></button>`)}
    </div>
    ${q && !results.length && html`<p class="muted center">${t('Kein Icon gefunden.')}</p>`}
  </div>`;
}

function EmojiTab({ onPick }) {
  const [custom, setCustom] = useState('');
  return html`<div class="emoji-tab">
    ${Object.entries(EMOJI).map(([cat, list]) => html`<div class="emoji-cat">
      <h4>${t(cat)}</h4>
      <div class="emoji-grid">${list.split(' ').map((e) => html`<button type="button" onClick=${() => onPick(e)}>${e}</button>`)}</div>
    </div>`)}
    <div class="row gap">
      <${TextInput} value=${custom} onInput=${setCustom} placeholder=${t('Eigenes Emoji einfügen (Win + .)')} />
      <${Button} disabled=${!custom.trim()} onClick=${() => onPick(custom.trim())}>${t('Übernehmen')}<//>
    </div>
  </div>`;
}

function ImageTab({ icon, onPick }) {
  const [files, setFiles] = useState(null);
  const [fit, setFit] = useState(icon?.fit || 'contain');
  const [busy, setBusy] = useState(false);
  const load = () => api('GET', '/api/uploads').then((d) => setFiles(d.files)).catch(() => setFiles([]));
  useEffect(() => { load(); }, []);
  const upload = async (file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    setBusy(true);
    try {
      const res = await api('POST', '/api/uploads', fd);
      await load();
      onPick(res.url, fit);
    } catch (e) {
      toast(t('Upload fehlgeschlagen: {error}', { error: e.message }), 'error');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (name) => {
    await api('DELETE', `/api/uploads/${encodeURIComponent(name)}`);
    load();
  };
  return html`<div class="image-tab">
    <div class="row gap wrap">
      <label class=${`ui-btn ui-btn-primary${busy ? ' is-busy' : ''}`}>${I('upload')}<span>${t('Bild hochladen')}</span>
        <input type="file" accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml" hidden
          onChange=${(e) => upload(e.currentTarget.files[0])} /></label>
      <span class="muted">${t('PNG, JPG, GIF, WEBP oder SVG – max. 5 MB. Tipp: Bilder auch per Drag & Drop auf einen Knopf ziehen.')}</span>
      <div class="spacer"></div>
      <${Segmented} value=${fit} onChange=${setFit} options=${[
        { value: 'contain', label: t('Als Symbol') }, { value: 'cover', label: t('Ganzer Knopf') }]} />
    </div>
    <div class="image-grid">
      ${(files || []).map((f) => html`<div class=${`image-item${icon?.value === f.url ? ' is-on' : ''}`}>
        <button type="button" onClick=${() => onPick(f.url, fit)}><img src=${f.url} alt="" /></button>
        <button type="button" class="image-del" title=${t('Löschen')} onClick=${() => remove(f.name)}>${I('delete-outline')}</button>
      </div>`)}
    </div>
    ${files && !files.length && html`<p class="muted center">${t('Noch keine Bilder hochgeladen.')}</p>`}
  </div>`;
}

function TextTab({ icon, onPick }) {
  const [v, setV] = useState(icon?.type === 'text' ? icon.value : '');
  return html`<div class="text-tab">
    <p class="muted">${t('Kurzer Text statt Symbol, z. B. „F1“, „OBS“ oder „42“ (max. 6 Zeichen).')}</p>
    <div class="row gap">
      <${TextInput} autoFocus value=${v} onInput=${(x) => setV(x.slice(0, 6))} placeholder="Text" />
      <${Button} kind="primary" disabled=${!v.trim()} onClick=${() => onPick(v.trim())}>${t('Übernehmen')}<//>
    </div>
  </div>`;
}

export async function uploadImage(file) {
  const fd = new FormData();
  fd.append('file', file);
  return api('POST', '/api/uploads', fd);
}
