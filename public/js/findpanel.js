// Панель «Поиск» в левой колонке (задача 23): поле, совпадения по файлам — строка и кусок текста с подсветкой найденного.
// Ищет сервер (GET /api/search, в демо — в памяти); щелчок по совпадению открывает файл и выделяет найденное (main.js).
import { h } from './dom.js';
import { fold } from './shared/search.js';

/**
 * cb: search(q) → { files, total, shown, truncated }; open(path, hit | null, q); titleOf(path); files() — файлы дерева
 * [{ path, title }] (совпадения в названиях); escape() — Esc в поле: вернуться к работе.
 */
export function createFindPanel(el, cb) {
  let timer = 0, seq = 0, last = '', rows = [], cur = -1;
  const input = h('input', { type: 'search', class: 'find-input', placeholder: 'Найти в проекте', spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Найти в тексте всех файлов проекта' });
  const clear = h('button', { class: 'find-clear', type: 'button', 'data-tip': 'Очистить', 'aria-label': 'Очистить', hidden: true, onclick: () => { input.value = ''; run(); input.focus(); } });
  const status = h('div', { class: 'find-status' });
  const list = h('div', { class: 'find-list' });
  el.append(h('div', { class: 'find-box' }, h('span', { class: 'ico search' }), input, clear), status, list);

  const mark = (x) => h('span', { class: 'find-snip' }, x.before, h('mark', { text: x.match }), x.after);
  const word = (n, one, few, many) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20) ? few : many; };

  function select(i) {
    rows[cur]?.classList.remove('cur');
    cur = Math.max(-1, Math.min(rows.length - 1, i));
    rows[cur]?.classList.add('cur');
    rows[cur]?.scrollIntoView({ block: 'nearest' });
  }
  function render(q, res) {
    rows = []; cur = -1;
    list.replaceChildren();
    if (!q || fold(q).length < 2) { status.textContent = q ? 'Наберите хотя бы 2 знака' : 'Поиск по тексту всех документов проекта. Ctrl+Shift+F'; return; }
    // совпадения в названиях файлов — сверху, отдельно: файл с таким названием мог не содержать слова в тексте
    const fq = fold(q);
    const named = cb.files().filter((f) => fold(f.title).includes(fq) || fold(f.path).includes(fq)).slice(0, 20);
    const row = (cls, kids, run, tip) => { const r = h('div', { class: cls, 'data-tip': tip, onclick: run }, ...kids); rows.push(r); return r; };
    if (named.length) {
      list.append(h('div', { class: 'find-group', text: 'Название' }));
      for (const f of named) list.append(row('find-file named', [h('span', { class: 'ico md' }), h('span', { class: 'find-title', text: f.title })], () => cb.open(f.path, null, q), f.path));
    }
    if (res.files.length) list.append(h('div', { class: 'find-group', text: 'Текст' }));
    for (const f of res.files) {
      list.append(row('find-file', [h('span', { class: 'ico md' }), h('span', { class: 'find-title', text: cb.titleOf(f.path) }), h('span', { class: 'find-count', text: f.count })],
        () => cb.open(f.path, f.hits[0], q), f.path));
      for (const x of f.hits) list.append(row('find-hit', [h('span', { class: 'find-line', text: x.line }), mark(x)], () => cb.open(f.path, x, q), `${f.path}, строка ${x.line}`));
      if (f.hits.length < f.count) list.append(h('div', { class: 'find-more', text: `ещё ${f.count - f.hits.length} в этом файле` }));
    }
    const n = res.files.length;
    status.textContent = res.total
      ? `${res.total} ${word(res.total, 'совпадение', 'совпадения', 'совпадений')} в ${n} ${word(n, 'файле', 'файлах', 'файлах')}${res.truncated ? ' · показаны не все — уточните запрос' : ''}`
      : named.length ? 'В тексте не найдено' : 'Ничего не найдено';
  }
  async function run() {
    clearTimeout(timer);
    const q = input.value.trim();
    clear.hidden = !input.value;
    last = q;
    const my = ++seq;
    if (fold(q).length < 2) return render(q, { files: [] });
    status.textContent = 'Поиск…';
    try {
      const res = await cb.search(q);
      if (my === seq) render(q, res);
    } catch (e) { if (my === seq) { list.replaceChildren(); status.textContent = `Не удалось: ${e.message}`; } }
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
    /** Показать поле: фокус, текст выделен; text — подставить (выделенное в документе). */
    focus(text) {
      if (text && text !== input.value) { input.value = text; run(); }
      input.focus(); input.select();
    },
    /** Повторить поиск (файлы поменялись), если в поле что-то есть. */
    refresh() { if (input.value.trim()) { clearTimeout(timer); timer = setTimeout(run, 400); } },
  };
}
