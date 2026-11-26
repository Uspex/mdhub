// Настройки этого устройства (localStorage `mdhub:settings`): орфография, языки словаря окна MDhub, размер и ширина текста.
// Применяются сразу: CSS-переменные на <html> и событие `mdhub:settings`, по которому редакторы обновляют проверку.
import { h } from './dom.js';
import { openOverlay } from './dialogs.js';

const KEY = 'mdhub:settings';
/** Языки словаря, которые можно выбрать для окна MDhub (коды Edge). */
export const SPELL_LANGS = [['ru', 'Русский'], ['en-US', 'English (US)'], ['uk', 'Українська'], ['de', 'Deutsch']];
const FONTS = [13, 14, 15, 16, 17, 18, 20];
const WIDTHS = [['720px', 'Узкая'], ['880px', 'Обычная'], ['1100px', 'Широкая'], ['none', 'Во всё окно']];
const DEFAULTS = { spell: true, font: 15, width: '880px' };

export const prefs = load();
function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* испорченная запись — по умолчанию */ }
  const p = { ...DEFAULTS, ...saved };
  if (!FONTS.includes(p.font)) p.font = DEFAULTS.font;
  if (!WIDTHS.some(([v]) => v === p.width)) p.width = DEFAULTS.width;
  p.spell = p.spell !== false;
  return p;
}
function store() { localStorage.setItem(KEY, JSON.stringify({ spell: prefs.spell, font: prefs.font, width: prefs.width })); }

/**
 * Своя проверка орфографии (словари Windows, MDhub на ПК) — main.js включает её при запуске. С ней браузер текст не
 * подчёркивает (он в длинном тексте размечает только у курсора и дублировал бы); без неё — подчёркивает браузер.
 */
let ownSpell = false;
export function useOwnSpell(on) { ownSpell = !!on; }
export const hasOwnSpell = () => ownSpell;
/** Атрибут spellcheck для текста документа: подчёркивание браузера. */
export const spellAttr = () => (prefs.spell && !ownSpell ? 'true' : 'false');
/** Сменить настройку извне (кнопка «Орфография» на панели) — с сохранением и применением. */
export function setPref(k, v) { prefs[k] = v; store(); applySettings(); }

/** Применить настройки к странице: размеры — переменными CSS, проверку — атрибутом у полей, что уже открыты. */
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
 * Окно «Настройки». win — { langs, apply(langs) } для MDhub на ПК: языки словаря Windows для проверки орфографии;
 * иначе null: в браузере и на телефоне словари выбираются их настройками.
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
        if (!chosen.size) { chosen.add(code); box.checked = true; return note('Нужен хотя бы один язык.', true); }
        try { await win.apply(SPELL_LANGS.map(([c]) => c).filter((c) => chosen.has(c))); note(''); } catch (e) { note(e.message, true); }
      });
      return h('label', { class: 'set-lang' }, box, name);
    }));
  }
  const spellBox = toggle(prefs.spell, (v) => change('spell', v));
  // переключили кнопкой на панели, пока окно открыто, — флажок следом
  const sync = () => { spellBox.checked = prefs.spell; };
  addEventListener('mdhub:settings', sync);
  const dialog = h('div', { class: 'dialog settings' },
    h('h2', { text: 'Настройки' }),
    h('div', { class: 'body' },
      h('div', { class: 'set-group', text: 'Орфография' }),
      row('Проверка орфографии', spellBox),
      win ? row('Языки словаря', h('div', {}, langsBox, langsNote)) : null,
      h('div', { class: 'set-group', text: 'Редактор' }),
      row('Размер текста', select(FONTS.map((f) => [f, `${f} px`]), prefs.font, (v) => change('font', Number(v)))),
      row('Ширина текста', select(WIDTHS, prefs.width, (v) => change('width', v)))),
    h('div', { class: 'btns' }, h('button', { class: 'tb accent', text: 'Готово', onclick: () => close() })));
  const close = openOverlay(dialog, () => removeEventListener('mdhub:settings', sync));
  dialog.querySelector('input, select')?.focus();
}
