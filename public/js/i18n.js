// Interface language on the client: `mdhub:lang` in localStorage — 'en' (default), 'ru' or 'auto' (by the browser).
// t('English source', params) / tn(n, one, other, params) — translated strings; applyDom() — static markup:
//   data-i18n="text" (textContent), data-i18n-tip, data-i18n-label (aria-label), data-i18n-ph (placeholder),
//   data-i18n-title (title). The language is resolved once at load; changing it reloads the page (main.js saves first).
import { LANGS, LANG_NAMES, pickLang, translate, translateN } from './shared/i18n.js';

const KEY = 'mdhub:lang';
export { LANGS, LANG_NAMES };

export function langSetting() {
  const v = localStorage.getItem(KEY);
  return LANGS.includes(v) || v === 'auto' ? v : 'en';
}
/** The browser language list in order of preference; the first supported one wins. */
function browserLang() {
  for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const l = String(tag || '').toLowerCase().split('-')[0];
    if (LANGS.includes(l)) return l;
  }
  return pickLang('');
}
export const lang = langSetting() === 'auto' ? browserLang() : langSetting();
document.documentElement.lang = lang;

export const t = (text, params) => translate(lang, text, params);
export const tn = (n, one, other, params) => translateN(lang, n, one, other, params);

/** Has this device ever chosen a language (first start asks once — langpick.js). */
export const langChosen = () => localStorage.getItem(KEY) !== null;

/**
 * Save the choice. The `mdhub:lang` event (detail: { value, lang, reload }) lets main.js save unsaved edits and store the
 * language on the server before reloading; without a listener the page reloads at once if the language changed.
 */
export function setLang(value) {
  localStorage.setItem(KEY, value);
  const next = value === 'auto' ? browserLang() : value;
  const ev = new CustomEvent('mdhub:lang', { cancelable: true, detail: { value, lang: next, reload: next !== lang } });
  if (dispatchEvent(ev) && next !== lang) location.reload();
}

const ATTRS = [['i18nTip', 'data-tip'], ['i18nLabel', 'aria-label'], ['i18nPh', 'placeholder'], ['i18nTitle', 'title']];
/** Translate static markup marked with data-i18n* attributes (their values are the English source strings). */
export function applyDom(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const [key, attr] of ATTRS) {
    const sel = `[data-${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`;
    for (const el of root.querySelectorAll(sel)) el.setAttribute(attr, t(el.dataset[key]));
  }
  const title = document.querySelector('title[data-i18n-doc]');
  if (title) document.title = t(title.dataset.i18nDoc);
}
