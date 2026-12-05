// Dialogs: form with fields, confirmation, file picker by title.
import { h, $ } from './dom.js';
import { slugify } from './shared/slug.js';
import { t } from './i18n.js';

/** Show a dialog in the shared window layer; returns close(value). Esc and a click on the backdrop close with null. */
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
 * Form. fields: [{name, label, value, hint, placeholder, type, browse}]; onInput(values, inputs, changedName) — link fields.
 * submit(values) may throw — the error is shown in the dialog and the dialog stays open.
 * aside: { label, run } — one more button on the left of the bottom row: closes the dialog (null) and runs run().
 */
export function formDialog({ title, fields, okLabel = t('Done'), onInput, submit, danger, focus, aside }) {
  return new Promise((resolve) => {
    const inputs = {}, hints = {};
    const err = h('div', { class: 'err' });
    const values = () => Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value.trim()]));
    const body = h('div', { class: 'body' }, fields.map((f) => {
      const oninput = () => { err.textContent = ''; onInput?.(values(), inputs, f.name, hints); };
      // options: [{ value, label }] — a drop-down list instead of a text field;
      // choices: [{ value, label, icon, note }] — a row of cards, one is picked (← → move the choice)
      inputs[f.name] = f.choices ? choiceRow(f.choices, f.value ?? f.choices[0].value, oninput)
        : f.options
          ? h('select', { onchange: oninput }, f.options.map((o) => h('option', { value: o.value, text: o.label, selected: o.value === f.value ? '' : null })))
          : h('input', { type: f.type || 'text', value: f.value ?? '', placeholder: f.placeholder, spellcheck: 'false', autocomplete: 'off', oninput });
      hints[f.name] = h('div', { class: 'hint', text: f.hint ?? '' });
      // browse: async () → value | null — a «Browse…» button next to the field (a folder from the system dialog)
      if (f.browse) {
        const pick = async () => { try { const v = await f.browse(); if (v) { inputs[f.name].value = v; oninput(); } } catch (ex) { err.textContent = ex.message; } };
        return h('div', { class: 'field' }, f.label,
          h('div', { class: 'field-row' }, inputs[f.name], h('button', { class: 'tb', type: 'button', text: t('Browse…'), onclick: pick })), hints[f.name]);
      }
      // a row of cards is not a field: inside <label> a click on a card would also «click» the first card
      return h(f.choices ? 'div' : 'label', { class: f.choices ? 'field' : null }, f.label, inputs[f.name], hints[f.name]);
    }), err);
    const ok = h('button', { class: `tb ${danger ? 'danger' : 'accent'}`, text: okLabel });
    const form = h('form', { class: 'dialog' }, h('h2', { text: title }), body,
      h('div', { class: 'btns' }, aside ? h('button', { class: 'tb aside', type: 'button', text: aside.label, onclick: () => { close(null); aside.run(); } }) : null,
        h('button', { class: 'tb', type: 'button', text: t('Cancel'), onclick: () => close(null) }), ok));
    const close = open(form, resolve);
    form.onsubmit = async (e) => {
      e.preventDefault();
      ok.disabled = true;
      try { close((await submit?.(values())) ?? values()); } catch (ex) { err.textContent = ex.message; ok.disabled = false; }
    };
    onInput?.(values(), inputs, null, hints);
    const first = inputs[focus] ?? Object.values(inputs)[0]; // focus — name of the field to start with
    first?.focus(); first?.select?.();
  });
}

/** Cards to pick one of: the element has value, like a field. */
function choiceRow(choices, value, onchange) {
  const row = h('div', { class: 'choices', role: 'radiogroup' });
  const pick = (v, focus) => {
    row.value = v;
    for (const b of row.children) { const on = b.dataset.value === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); }
  };
  row.append(...choices.map((c) => h('button', { class: 'choice', type: 'button', role: 'radio', 'data-value': c.value,
    onclick: () => { pick(c.value); onchange(); } },
  c.icon ? h('span', { class: `ico ${c.icon}` }) : null, h('span', { class: 'choice-name', text: c.label }), c.note ? h('span', { class: 'choice-note', text: c.note }) : null)));
  row.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const i = choices.findIndex((c) => c.value === row.value);
    pick(choices[(i + d + choices.length) % choices.length].value, true);
    onchange();
  });
  pick(value);
  return row;
}

export function confirmDialog({ title, text, okLabel = t('Yes'), danger }) {
  return new Promise((resolve) => {
    const ok = h('button', { class: `tb ${danger ? 'danger' : 'accent'}`, text: okLabel, onclick: () => close(true) });
    const close = open(h('div', { class: 'dialog' }, h('h2', { text: title }), h('div', { class: 'body' }, h('div', { class: 'text', text })),
      h('div', { class: 'btns' }, h('button', { class: 'tb', text: t('Cancel'), onclick: () => close(null) }), ok)), (v) => resolve(!!v));
    ok.focus();
  });
}

/** File picker by title. files: [{path, title}]. Returns the file or null. */
export function pickFile({ title, files }) {
  return new Promise((resolve) => {
    let shown = [], cur = 0;
    const list = h('div', { class: 'pick-list' });
    const input = h('input', { type: 'text', placeholder: t('Start typing a title or path…'), spellcheck: 'false', autocomplete: 'off' });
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
 * The «Ссылка» (link) dialog — a web address or a project file in a single field. Below the «Адрес или файл» field —
 * project files filtered by what was typed; ↑ ↓ and Enter or a click pick a file, otherwise Enter inserts the typed
 * address. files: [{path, title}]. Returns { text, href } (href as typed) or { text, file } or null.
 */
export function linkDialog({ title, okLabel, text = '', href = '', exists, files }) {
  return new Promise((resolve) => {
    let shown = [], cur = -1, typed = false;
    const err = h('div', { class: 'err' });
    const textIn = h('input', { type: 'text', value: text, placeholder: t('What the document will show'), spellcheck: 'false', autocomplete: 'off' });
    const hrefIn = h('input', { type: 'text', value: href, placeholder: t('File title or https://…'), spellcheck: 'false', autocomplete: 'off' });
    const list = h('div', { class: 'link-files' });
    const isUrl = (s) => /^(https?:\/\/|www\.|mailto:)/i.test(s) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s);
    const render = () => {
      const raw = hrefIn.value.trim(), q = typed ? raw.toLowerCase().split(/\s+/).filter(Boolean) : []; // before typing — all files
      shown = isUrl(raw) && typed ? [] : files.filter((f) => { const s = `${f.title} ${f.path}`.toLowerCase(); return q.every((w) => s.includes(w) || s.includes(slugify(w))); }).slice(0, 50); // «эконом» also finds economy.md
      if (!typed || !raw) cur = -1; else cur = Math.min(Math.max(cur, 0), shown.length - 1);
      list.replaceChildren(...(shown.length ? shown.map((f, i) => h('div', { class: `pick-item${i === cur ? ' cur' : ''}`, onmousedown: (e) => e.preventDefault(), onclick: () => pick(f) },
        h('span', { class: 'ico md' }), h('span', { text: f.title }), h('span', { class: 'p', text: f.path })))
        : [h('div', { class: 'link-none', text: raw && isUrl(raw) ? t('A web address — press Enter to insert.') : t('No files with this title.') })]));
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
        h('label', {}, t('Address or file'), hrefIn, h('div', { class: 'hint', text: exists ? t('Empty address — remove the link, the text stays. Click a link in the text — follow it, the icon above it — edit it.') : t('Start typing a project file title or paste a web address.') })),
        list,
        h('label', {}, t('Text'), textIn, h('div', { class: 'hint', text: t('Empty text — the file title or the address itself is shown.') })),
        err),
      h('div', { class: 'btns' }, h('button', { class: 'tb', type: 'button', text: t('Cancel'), onclick: () => close(null) }), ok));
    const close = open(form, resolve);
    form.onsubmit = (e) => {
      e.preventDefault();
      const v = hrefIn.value.trim();
      if (!v && !exists) { err.textContent = t('Enter an address or choose a file.'); return; }
      // neither an address nor a path — so a file was searched for and not found: don't insert a link to nowhere
      if (v && !isUrl(v) && !/[/.#]/.test(v)) { err.textContent = t('There is no file with this title. Choose a file from the list or enter an address.'); return; }
      close({ text: textIn.value.trim(), href: v });
    };
    render();
    hrefIn.focus(); hrefIn.select();
  });
}
