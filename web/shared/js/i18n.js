// Tiny i18n: German is the source language, English translations are keyed by the German text (en.js).
// server/tests/test_i18n.py checks that every text in t('…') / tx('…') has an English version.
import EN from './en.js';

const TR = { de: (s) => s, en: (s) => EN[s] ?? s };
let lang = 'de';

export function setLang(l) {
  lang = l === 'en' ? 'en' : 'de';
  document.documentElement.lang = lang;
}
export function getLang() {
  return lang;
}
/** Locale for dates and numbers. */
export function locale(l = lang) {
  return l === 'en' ? 'en-GB' : 'de-DE';
}

/** t('Seite {n}', { n: 2 }) → "Seite 2" / "Page 2" */
export function t(s, vars) {
  const text = TR[lang](s);
  return vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text;
}

/** Like t(), but the variables may be elements: returns a list of children for a template. */
export function tx(s, vars) {
  return TR[lang](s).split(/(\{\w+\})/).map((part) => {
    const k = /^\{(\w+)\}$/.exec(part)?.[1];
    return k && k in vars ? vars[k] : part;
  });
}

/** Translated copy of an option list with { label, … }. */
export function tl(options) {
  return options.map((o) => ({ ...o, label: t(o.label) }));
}

/** Is `text` the given default text, in any language? (The language may have changed since.) */
export function isText(text, source) {
  return Object.values(TR).some((tr) => tr(source) === text);
}
