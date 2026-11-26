// Диалоги: форма с полями, подтверждение, выбор файла по названию.
import { h, $ } from './dom.js';
import { slugify } from './shared/slug.js';

/** Показать dialog в общем слое окон; возвращает close(value). Esc и щелчок по затемнению закрывают с null. */
export function openOverlay(dialog, onClose) { return open(dialog, onClose); }
function open(dialog, onClose) {
  const ov = $('#overlay');
  ov.replaceChildren(dialog);
  ov.hidden = false;
  const close = (value) => { ov.hidden = true; ov.replaceChildren(); removeEventListener('keydown', onKey, true); onClose(value); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } };
  addEventListener('keydown', onKey, true);
  ov.onpointerdown = (e) => { if (e.target === ov) close(null); };
  return close;
}

/**
 * Форма. fields: [{name, label, value, hint, placeholder, type}]; onInput(values, inputs, changedName) — связать поля.
 * submit(values) может бросить ошибку — она покажется в диалоге, диалог останется открыт.
 */
export function formDialog({ title, fields, okLabel = 'Готово', onInput, submit, danger, focus }) {
  return new Promise((resolve) => {
    const inputs = {}, hints = {};
    const err = h('div', { class: 'err' });
    const values = () => Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value.trim()]));
    const body = h('div', { class: 'body' }, fields.map((f) => {
      inputs[f.name] = h('input', { type: f.type || 'text', value: f.value ?? '', placeholder: f.placeholder, spellcheck: 'false', autocomplete: 'off',
        oninput: () => { err.textContent = ''; onInput?.(values(), inputs, f.name, hints); } });
      hints[f.name] = h('div', { class: 'hint', text: f.hint ?? '' });
      return h('label', {}, f.label, inputs[f.name], hints[f.name]);
    }), err);
    const ok = h('button', { class: `tb ${danger ? 'danger' : 'accent'}`, text: okLabel });
    const form = h('form', { class: 'dialog' }, h('h2', { text: title }), body,
      h('div', { class: 'btns' }, h('button', { class: 'tb', type: 'button', text: 'Отмена', onclick: () => close(null) }), ok));
    const close = open(form, resolve);
    form.onsubmit = async (e) => {
      e.preventDefault();
      ok.disabled = true;
      try { close((await submit?.(values())) ?? values()); } catch (ex) { err.textContent = ex.message; ok.disabled = false; }
    };
    onInput?.(values(), inputs, null, hints);
    const first = inputs[focus] ?? Object.values(inputs)[0]; // focus — имя поля, с которого начать
    first?.focus(); first?.select();
  });
}

export function confirmDialog({ title, text, okLabel = 'Да', danger }) {
  return new Promise((resolve) => {
    const ok = h('button', { class: `tb ${danger ? 'danger' : 'accent'}`, text: okLabel, onclick: () => close(true) });
    const close = open(h('div', { class: 'dialog' }, h('h2', { text: title }), h('div', { class: 'body' }, h('div', { class: 'text', text })),
      h('div', { class: 'btns' }, h('button', { class: 'tb', text: 'Отмена', onclick: () => close(null) }), ok)), (v) => resolve(!!v));
    ok.focus();
  });
}

/** Выбор файла по названию. files: [{path, title}]. Возвращает файл или null. */
export function pickFile({ title, files }) {
  return new Promise((resolve) => {
    let shown = [], cur = 0;
    const list = h('div', { class: 'pick-list' });
    const input = h('input', { type: 'text', placeholder: 'Начните вводить название или путь…', spellcheck: 'false', autocomplete: 'off' });
    const render = () => {
      const q = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      shown = files.filter((f) => { const s = `${f.title} ${f.path}`.toLowerCase(); return q.every((w) => s.includes(w)); }).slice(0, 60);
      cur = Math.min(cur, Math.max(0, shown.length - 1));
      list.replaceChildren(...shown.map((f, i) => h('div', { class: `pick-item${i === cur ? ' cur' : ''}`, onclick: () => close(f) },
        h('span', { text: f.title }), h('span', { class: 'p', text: f.path }))));
      list.children[cur]?.scrollIntoView({ block: 'nearest' });
    };
    input.oninput = () => { cur = 0; render(); };
    input.onkeydown = (e) => {
      if (e.key === 'ArrowDown') { cur = Math.min(cur + 1, shown.length - 1); render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { cur = Math.max(cur - 1, 0); render(); e.preventDefault(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown[cur]) close(shown[cur]); }
    };
    const close = open(h('div', { class: 'dialog' }, h('h2', { text: title }), h('div', { class: 'body' }, input, list)), resolve);
    render();
    input.focus();
  });
}

/**
 * Окно «Ссылка» — адрес в интернете или файл проекта в одном поле. Под полем «Адрес или файл» — файлы проекта,
 * отобранные по набранному; ↑ ↓ и Enter или щелчок выбирают файл, иначе Enter вставляет набранный адрес.
 * files: [{path, title}]. Возвращает { text, href } (href — как набран) или { text, file } или null.
 */
export function linkDialog({ title, okLabel, text = '', href = '', exists, files }) {
  return new Promise((resolve) => {
    let shown = [], cur = -1, typed = false;
    const err = h('div', { class: 'err' });
    const textIn = h('input', { type: 'text', value: text, placeholder: 'Что будет видно в документе', spellcheck: 'false', autocomplete: 'off' });
    const hrefIn = h('input', { type: 'text', value: href, placeholder: 'Название файла или https://…', spellcheck: 'false', autocomplete: 'off' });
    const list = h('div', { class: 'link-files' });
    const isUrl = (s) => /^(https?:\/\/|www\.|mailto:)/i.test(s) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s);
    const render = () => {
      const raw = hrefIn.value.trim(), q = typed ? raw.toLowerCase().split(/\s+/).filter(Boolean) : []; // до набора — все файлы
      shown = isUrl(raw) && typed ? [] : files.filter((f) => { const s = `${f.title} ${f.path}`.toLowerCase(); return q.every((w) => s.includes(w) || s.includes(slugify(w))); }).slice(0, 50); // «эконом» найдёт и economy.md
      if (!typed || !raw) cur = -1; else cur = Math.min(Math.max(cur, 0), shown.length - 1);
      list.replaceChildren(...(shown.length ? shown.map((f, i) => h('div', { class: `pick-item${i === cur ? ' cur' : ''}`, onmousedown: (e) => e.preventDefault(), onclick: () => pick(f) },
        h('span', { class: 'ico md' }), h('span', { text: f.title }), h('span', { class: 'p', text: f.path })))
        : [h('div', { class: 'link-none', text: raw && isUrl(raw) ? 'Адрес в интернете — Enter, чтобы вставить.' : 'Файлов с таким названием нет.' })]));
      list.children[cur]?.scrollIntoView({ block: 'nearest' });
    };
    const pick = (f) => close({ text: textIn.value.trim(), file: f });
    hrefIn.oninput = () => { typed = true; err.textContent = ''; cur = 0; render(); };
    hrefIn.onkeydown = (e) => {
      if (e.key === 'ArrowDown' && shown.length) { cur = Math.min(cur + 1, shown.length - 1); typed = true; render(); e.preventDefault(); }
      else if (e.key === 'ArrowUp' && shown.length) { cur = Math.max(cur - 1, 0); render(); e.preventDefault(); }
      else if (e.key === 'Enter' && cur >= 0 && shown[cur]) { e.preventDefault(); pick(shown[cur]); }
    };
    const ok = h('button', { class: 'tb accent', text: okLabel });
    const form = h('form', { class: 'dialog link-dialog' }, h('h2', { text: title }),
      h('div', { class: 'body' },
        h('label', {}, 'Адрес или файл', hrefIn, h('div', { class: 'hint', text: exists ? 'Пустой адрес — убрать ссылку, текст останется. Щелчок по ссылке в тексте — перейти, значок над ней — изменить.' : 'Начните вводить название файла проекта или вставьте адрес из интернета.' })),
        list,
        h('label', {}, 'Текст', textIn, h('div', { class: 'hint', text: 'Пустой текст — будет показано название файла или сам адрес.' })),
        err),
      h('div', { class: 'btns' }, h('button', { class: 'tb', type: 'button', text: 'Отмена', onclick: () => close(null) }), ok));
    const close = open(form, resolve);
    form.onsubmit = (e) => {
      e.preventDefault();
      const v = hrefIn.value.trim();
      if (!v && !exists) { err.textContent = 'Введите адрес или выберите файл.'; return; }
      // не адрес и не путь — значит, искали файл и не нашли: не вставлять ссылку в никуда
      if (v && !isUrl(v) && !/[/.#]/.test(v)) { err.textContent = 'Файла с таким названием нет. Выберите файл из списка или введите адрес.'; return; }
      close({ text: textIn.value.trim(), href: v });
    };
    render();
    hrefIn.focus(); hrefIn.select();
  });
}
