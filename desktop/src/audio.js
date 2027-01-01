// Which audio output comes next? Kept apart from pcactions.js, so plain Node can test it.
const { t } = require('./i18n');

/** 'C:\\…\\Discord.exe' / 'Discord.exe' / 'Discord' → 'discord', like app_id() in server/raspdeck/pc.py */
function appId(name) {
  return String(name || '').trim().split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
}

/**
 * The output to switch to.
 * outputs: connected ones [{ id, name }], current: id of the default, wanted: the ones chosen for the
 * button. One = exactly this one, several = one after the other, none = all connected ones in turn.
 */
function nextOutput(outputs, current, wanted) {
  if (!outputs.length) throw new Error(t('Kein Audiogerät gefunden'));
  const list = Array.isArray(wanted) ? wanted.filter((w) => w && (w.id || w.name)) : [];
  // Windows gives a device a new id after a driver update or on another USB port – then the name counts
  const find = (w) => outputs.find((o) => o.id === w.id) || outputs.find((o) => w.name && o.name === w.name);
  const pool = list.length ? [...new Set(list.map(find).filter(Boolean))] : outputs;
  if (!pool.length || (list.length > 1 && pool.length === 1 && pool[0].id === current)) {
    const gone = list.find((w) => !find(w)) || list[1];
    throw new Error(t('„{name}“ ist nicht angeschlossen', { name: gone.name || gone.id }));
  }
  return pool[(pool.findIndex((o) => o.id === current) + 1) % pool.length];
}

module.exports = { appId, nextOutput };
