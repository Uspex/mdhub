// First start on a device: the language is asked once (no `mdhub:lang` in localStorage yet), so nobody has to edit a
// config. The choice goes to localStorage via setLang(); main.js then also saves it as MDHUB_LANG on a PC (local mode).
import { h } from './dom.js';
import { openOverlay } from './dialogs.js';
import { LANGS, LANG_NAMES, langChosen, setLang } from './i18n.js';

/** Show the picker if this device has never chosen a language. preselect — the language to focus (instance setting). */
export function askLanguageOnce(preselect) {
  if (langChosen()) return;
  const pick = (l) => { close(); setLang(l); };
  const buttons = LANGS.map((l) => h('button', { class: `tb lang-choice${l === preselect ? ' accent' : ''}`, text: LANG_NAMES[l], onclick: () => pick(l) }));
  const dialog = h('div', { class: 'dialog lang-pick' },
    // both languages at once: the reader doesn't know either yet
    h('h2', { text: 'Choose your language · Выберите язык' }), // i18n-ok
    h('div', { class: 'body' }, h('div', { class: 'lang-choices' }, buttons)));
  // closing without a choice (Esc, click outside) keeps English and doesn't ask again
  const close = openOverlay(dialog, (v) => { if (v === null && !langChosen()) setLang('en'); });
  (buttons.find((b) => b.classList.contains('accent')) ?? buttons[0]).focus();
}
