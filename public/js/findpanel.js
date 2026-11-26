// The «Поиск» (search) panel in the left column (task 23): a field, matches by file — line and snippet, match highlighted.
// The server searches (GET /api/search, in the demo — in memory); clicking a match opens the file and selects it (main.js).
import { h } from './dom.js';
import { fold } from './shared/search.js';
import { t, tn } from './i18n.js';

/**
 * cb: search(q) → { files, total, shown, truncated }; open(path, hit | null, q); titleOf(path); files() — tree files
 * [{ path, title }] (title matches); escape() — Esc in the field: go back to work.
 */
export function createFindPanel(el, cb) {
  let timer = 0, seq = 0, last = '', rows = [], cur = -1;
  const input = h('input', { type: 'search', class: 'find-input', placeholder: t('Find in project'), spellcheck: 'false', autocomplete: 'off', 'aria-label': t('Find in the text of all project files') });
  const clear = h('button', { class: 'find-clear', type: 'button', 'data-tip': t('Clear'), 'aria-label': t('Clear'), hidden: true, onclick: () => { input.value = ''; run(); input.focus(); } });
  const status = h('div', { class: 'find-status' });
  const list = h('div', { class: 'find-list' });
  el.append(h('div', { class: 'find-box' }, h('span', { class: 'ico search' }), input, clear), status, list);

  const mark = (x) => h('span', { class: 'find-snip' }, x.before, h('mark', { text: x.match }), x.after);

  function select(i) {
    rows[cur]?.classList.remove('cur');
    cur = Math.max(-1, Math.min(rows.length - 1, i));
    rows[cur]?.classList.add('cur');
    rows[cur]?.scrollIntoView({ block: 'nearest' });
  }
  function render(q, res) {
    rows = []; cur = -1;
    list.replaceChildren();
    if (!q || fold(q).length < 2) { status.textContent = q ? t('Type at least 2 characters') : t('Search the text of all project documents. Ctrl+Shift+F'); return; }
    // matches in file titles — on top, separately: a file with such a title might not contain the words in its text
    const fq = fold(q);
    const named = cb.files().filter((f) => fold(f.title).includes(fq) || fold(f.path).includes(fq)).slice(0, 20);
    const row = (cls, kids, run, tip) => { const r = h('div', { class: cls, 'data-tip': tip, onclick: run }, ...kids); rows.push(r); return r; };
    if (named.length) {
      list.append(h('div', { class: 'find-group', text: t('Title') }));
      for (const f of named) list.append(row('find-file named', [h('span', { class: 'ico md' }), h('span', { class: 'find-title', text: f.title })], () => cb.open(f.path, null, q), f.path));
    }
    if (res.files.length) list.append(h('div', { class: 'find-group', text: t('Text') }));
    for (const f of res.files) {
      list.append(row('find-file', [h('span', { class: 'ico md' }), h('span', { class: 'find-title', text: cb.titleOf(f.path) }), h('span', { class: 'find-count', text: f.count })],
        () => cb.open(f.path, f.hits[0], q), f.path));
      for (const x of f.hits) list.append(row('find-hit', [h('span', { class: 'find-line', text: x.line }), mark(x)], () => cb.open(f.path, x, q), t('{path}, line {line}', { path: f.path, line: x.line })));
      if (f.hits.length < f.count) list.append(h('div', { class: 'find-more', text: t('{n} more in this file', { n: f.count - f.hits.length }) }));
    }
    const n = res.files.length;
    status.textContent = res.total
      ? `${tn(res.total, '{n} match', '{n} matches')} ${tn(n, 'in {n} file', 'in {n} files')}${res.truncated ? ` · ${t('not all shown — refine the query')}` : ''}`
      : named.length ? t('Not found in the text') : t('Nothing found');
  }
  async function run() {
    clearTimeout(timer);
    const q = input.value.trim();
    clear.hidden = !input.value;
    last = q;
    const my = ++seq;
    if (fold(q).length < 2) return render(q, { files: [] });
    status.textContent = t('Searching…');
    try {
      const res = await cb.search(q);
      if (my === seq) render(q, res);
    } catch (e) { if (my === seq) { list.replaceChildren(); status.textContent = t('Failed: {error}', { error: e.message }); } }
  }
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 250); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); select(cur + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); select(cur - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (input.value.trim() !== last) run(); else (rows[cur] ?? rows.find((r) => r.classList.contains('find-hit')) ?? rows[0])?.click(); }
    else if (e.key === 'Escape') { e.preventDefault(); cb.escape(); }
  });
  render('', { files: [] });

  return {
    /** Show the field: focus, text selected; text — prefill (the selection in the document). */
    focus(text) {
      if (text && text !== input.value) { input.value = text; run(); }
      input.focus(); input.select();
    },
    /** Repeat the search (files changed) if the field is not empty. */
    refresh() { if (input.value.trim()) { clearTimeout(timer); timer = setTimeout(run, 400); } },
  };
}
