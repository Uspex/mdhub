// Settings of this device (localStorage `mdhub:settings`): spelling, MDhub window dictionary languages, text size and width.
// Applied immediately: CSS variables on <html> and the `mdhub:settings` event, on which editors update the check.
import { h } from './dom.js';
import { openOverlay } from './dialogs.js';
import { UPLOAD_EXT } from './shared/upload.js';
import { t, langSetting, setLang, LANGS, LANG_NAMES } from './i18n.js';

const KEY = 'mdhub:settings';
/** Dictionary languages selectable for the MDhub window (Edge codes). */
// language names are written in their own language — not translated
export const SPELL_LANGS = [['ru', 'Русский'], ['en-US', 'English (US)'], ['uk', 'Українська'], ['de', 'Deutsch']]; // i18n-ok
const FONTS = [13, 14, 15, 16, 17, 18, 20];
const WIDTHS = [['720px', 'Narrow'], ['880px', 'Normal'], ['1100px', 'Wide'], ['none', 'Full window']];
const DEFAULTS = { spell: true, font: 15, width: '880px' };

export const prefs = load();
function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* corrupted entry — use defaults */ }
  const p = { ...DEFAULTS, ...saved };
  if (!FONTS.includes(p.font)) p.font = DEFAULTS.font;
  if (!WIDTHS.some(([v]) => v === p.width)) p.width = DEFAULTS.width;
  p.spell = p.spell !== false;
  return p;
}
function store() { localStorage.setItem(KEY, JSON.stringify({ spell: prefs.spell, font: prefs.font, width: prefs.width })); }

/**
 * Own spell check (Windows dictionaries, MDhub on the PC) — main.js enables it at startup. With it the browser doesn't
 * underline text (in long text it marks only near the caret and would duplicate); without it the browser underlines.
 */
let ownSpell = false;
export function useOwnSpell(on) { ownSpell = !!on; }
export const hasOwnSpell = () => ownSpell;
/** The spellcheck attribute for document text: browser underlining. */
export const spellAttr = () => (prefs.spell && !ownSpell ? 'true' : 'false');
/** Change a setting from outside (the «Орфография» button on the toolbar) — saving and applying it. */
export function setPref(k, v) { prefs[k] = v; store(); applySettings(); }

/** Apply settings to the page: sizes via CSS variables, the check via an attribute on fields already open. */
export function applySettings() {
  const root = document.documentElement.style;
  root.setProperty('--ed-font', `${prefs.font}px`);
  root.setProperty('--ed-width', prefs.width);
  for (const el of document.querySelectorAll('.ed-plain, .cm-md-tablebox [contenteditable=true]')) el.setAttribute('spellcheck', spellAttr());
  dispatchEvent(new Event('mdhub:settings'));
}

const row = (label, control, hint) => h('div', { class: 'set-row' }, h('div', { class: 'set-label' }, label, hint ? h('div', { class: 'hint', text: hint }) : null), control);
function select(options, value, onchange) {
  const el = h('select', { class: 'set-select', onchange: () => onchange(el.value) }, options.map(([v, t]) => h('option', { value: String(v), text: t })));
  el.value = String(value);
  return el;
}
function toggle(on, onchange) {
  const el = h('input', { type: 'checkbox', class: 'set-check', onchange: () => onchange(el.checked) });
  el.checked = on;
  return el;
}

/**
 * The «Настройки» (settings) dialog. win — { langs, apply(langs) } for MDhub on the PC: Windows dictionary languages for
 * spell checking; otherwise null: in a browser and on a phone dictionaries are chosen in their own settings.
 */
export function openSettings(win) {
  const change = setPref;
  let langsBox = null, langsNote = null;
  if (win) {
    const chosen = new Set(win.langs ?? []);
    langsNote = h('div', { class: 'hint' });
    const note = (text, err) => { langsNote.textContent = text; langsNote.classList.toggle('err', !!err); };
    langsBox = h('div', { class: 'set-langs' }, SPELL_LANGS.map(([code, name]) => {
      const box = toggle(chosen.has(code), async (on) => {
        if (on) chosen.add(code); else chosen.delete(code);
        if (!chosen.size) { chosen.add(code); box.checked = true; return note(t('At least one language is needed.'), true); }
        try { await win.apply(SPELL_LANGS.map(([c]) => c).filter((c) => chosen.has(c))); note(''); } catch (e) { note(e.message, true); }
      });
      return h('label', { class: 'set-lang' }, box, name);
    }));
  }
  const spellBox = toggle(prefs.spell, (v) => change('spell', v));
  // toggled by the toolbar button while the dialog is open — the checkbox follows
  const sync = () => { spellBox.checked = prefs.spell; };
  addEventListener('mdhub:settings', sync);
  const dialog = h('div', { class: 'dialog settings' },
    h('h2', { text: t('Settings') }),
    h('div', { class: 'body' },
      h('div', { class: 'set-group', text: t('Interface') }),
      row(t('Language'), select([...LANGS.map((l) => [l, LANG_NAMES[l]]), ['auto', t('Auto (browser language)')]], langSetting(), (v) => setLang(v))),
      h('div', { class: 'set-group', text: t('Spelling') }),
      row(t('Spell check'), spellBox),
      win ? row(t('Dictionary languages'), h('div', {}, langsBox, langsNote)) : null,
      h('div', { class: 'set-group', text: t('Editor') }),
      row(t('Text size'), select(FONTS.map((f) => [f, `${f} px`]), prefs.font, (v) => change('font', Number(v)))),
      row(t('Text width'), select(WIDTHS.map(([v, name]) => [v, t(name)]), prefs.width, (v) => change('width', v))),
      // what can be in a project and be transferred into it (shared/upload.js)
      h('div', { class: 'set-group', text: t('Supported files') }),
      h('div', { class: 'set-exts' }, UPLOAD_EXT.map((x) => h('span', { class: 'set-ext', text: `.${x}` })))),
    h('div', { class: 'btns' }, h('button', { class: 'tb accent', text: t('Done'), onclick: () => close() })));
  const close = openOverlay(dialog, () => removeEventListener('mdhub:settings', sync));
  dialog.querySelector('input, select')?.focus();
}
