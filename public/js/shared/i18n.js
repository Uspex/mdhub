// Interface languages, shared by the client and the server. Source strings in the code are English; translations live in
// locales/<lang>/ as { 'English source': 'Translation' }. Placeholders — {name}, filled from params.
// Counted strings: translateN(lang, n, '{n} file', '{n} files') — English picks one/other; a translation of the "other"
// form is an array of plural forms ([one, few, many] for Russian).
import ru from './locales/ru/index.js';

export const LANGS = ['en', 'ru'];
export const LANG_NAMES = { en: 'English', ru: 'Русский' }; // i18n-ok
const DICTS = { ru };

/** A supported language from any tag (`ru-RU`, `en`, `ru,en;q=0.8`); unknown — English. */
export function pickLang(tag) {
  const first = String(tag || '').toLowerCase().split(',')[0].trim().split(/[-_;]/)[0];
  return LANGS.includes(first) ? first : 'en';
}

const fill = (s, params) => (params ? s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : s);

export function translate(lang, text, params) {
  const tr = lang !== 'en' ? DICTS[lang]?.[text] : undefined;
  return fill(typeof tr === 'string' ? tr : text, params);
}

/** Plural form index: English 0/1 (one/other), Russian 0/1/2 (one/few/many). */
function pluralIndex(lang, n) {
  const a = Math.abs(Math.trunc(Number(n) || 0));
  if (lang === 'ru') {
    const d = a % 10, dd = a % 100;
    if (d === 1 && dd !== 11) return 0;
    if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 1;
    return 2;
  }
  return a === 1 ? 0 : 1;
}

export function translateN(lang, n, one, other, params) {
  const p = { n, ...params };
  const tr = lang !== 'en' ? DICTS[lang]?.[other] : undefined;
  if (Array.isArray(tr)) return fill(tr[Math.min(pluralIndex(lang, n), tr.length - 1)], p);
  return fill(pluralIndex('en', n) === 0 ? one : other, p);
}
