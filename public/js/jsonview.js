// JSON tab (task 29): three views of one file — «Дерево» (Tree), «Таблица» (Table, an array of objects) and «Текст»
// (Text). The text is the single source of truth (jsontext-*.js); the tree and the table change only the piece of text
// they edit (shared/jsondoc.js), so the file keeps its indents and key order, and Ctrl+Z works across the views.
// Outwardly — the same shape as the editor (el, value, reset, focus, shown…), so main.js keeps it in the tab list.
import { h, showMenu, toast } from './dom.js';
import { icon } from './toolbar.js';
import { t, tn } from './i18n.js';
import { formDialog, confirmDialog } from './dialogs.js';
import * as J from './shared/jsondoc.js';

const PAGE = 200, ROWS = 300, AUTO_OPEN = 400;
const key = (path) => JSON.stringify(path);
const isBox = (n) => n?.type === 'object' || n?.type === 'array';
const size = (n) => (n.type === 'object' ? n.props.length : n.items.length);
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * text — the file text; createText — the text field (jsontext-cm.js or jsontext-plain.js);
 * hooks: change() — the text changed; status() — redraw the status bar; copy(text); viewKey — where to remember the view.
 */
export function createJsonTab(text, createText, hooks) {
  let root = null, error = null, view = 'tree', sel = [], tablePath = null, sortBy = null, editing = null;
  const open = new Set([key([])]), more = new Map();
  let rowsShown = ROWS, renderQueued = false;
  const txt = createText(text, { change: onText, caret: () => hooks.status() });

  // ---------- toolbar ----------
  const keep = (e) => e.preventDefault();
  const btn = (ico, tip, fn, label = '') => h('button', { class: `tbtn${label ? ' wide' : ''}`, type: 'button', 'data-tip': tip, 'aria-label': label || tip, onmousedown: keep, onclick: fn },
    h('span', { class: 'tbox' }, icon(ico)), label ? h('span', { class: 'tlabel keep', text: label }) : null);
  const views = {
    tree: btn('jtree', t('Tree: nested values, edit by clicking'), () => setView('tree'), t('Tree')),
    table: btn('table', t('Table: an array of objects as rows'), () => setView('table'), t('Table')),
    text: btn('code', t('Text: the file as is'), () => setView('text'), t('Text')),
  };
  const group = (cls, ...kids) => h('div', { class: `tgroup ${cls}` }, ...kids);
  const treeActs = group('', btn('expand', t('Expand all'), () => { expandAll(); render(); }), btn('collapse', t('Collapse all'), () => { open.clear(); open.add(key([])); render(); }));
  const tableActs = group('', btn('plus', t('Add a row at the end'), () => addRow(), t('Row')));
  const textActs = group('', btn('braces', t('Format: one value per line, the file\'s indent'), () => format(), t('Format')));
  const bar = h('div', { class: 'imgbar jv-bar' }, h('div', { class: 'tbar' }, group('', views.tree, views.table, views.text), treeActs, tableActs, textActs));

  const treeEl = h('div', { class: 'jv-pane jv-tree', tabindex: '0' });
  const tableEl = h('div', { class: 'jv-pane jv-table', tabindex: '-1' });
  const errEl = h('div', { class: 'jv-pane jv-error' });
  const body = h('div', { class: 'jv-body' }, treeEl, tableEl, errEl, txt.el);
  const el = h('div', { class: 'ed jsontab' }, bar, body);

  // ---------- parsing and views ----------
  function reparse() {
    try { root = J.parseJson(txt.value); error = null; } catch (e) { root = null; error = e; }
  }
  /** The table opens at: the root if it is an array of objects, otherwise the first such property of the root. */
  function defaultTable() {
    if (J.isArrayOfObjects(root)) return [];
    const p = root?.type === 'object' && root.props.find((x) => J.isArrayOfObjects(x.value));
    return p ? [p.key] : null;
  }
  function setView(v, remember = true) {
    if (editing) editing.cancel();
    if (v !== 'text') reparse();
    if (v === 'table' && !tablePath) tablePath = defaultTable();
    view = v;
    if (remember) try { localStorage.setItem(hooks.viewKey, v); } catch { /* storage unavailable */ }
    render();
    focus();
  }
  function onText() {
    hooks.change();
    if (view === 'text') { reparse(); hooks.status(); return; }
    if (!renderQueued) { renderQueued = true; queueMicrotask(() => { renderQueued = false; reparse(); render(); }); }
  }
  /** A change from the tree or the table goes into the text — and back into the views through onText. */
  function apply(ch) { txt.apply(ch); }

  function render() {
    if (view !== 'text') reparse();
    for (const [v, b] of Object.entries(views)) { b.classList.toggle('on', v === view); b.setAttribute('aria-pressed', String(v === view)); }
    views.tree.disabled = !!error;
    views.table.disabled = !!error || !(tablePath && J.isArrayOfObjects(J.nodeAt(root, tablePath))) && !defaultTable();
    treeActs.hidden = view !== 'tree'; tableActs.hidden = view !== 'table'; textActs.hidden = view !== 'text';
    const showErr = view !== 'text' && error;
    errEl.hidden = !showErr;
    treeEl.hidden = view !== 'tree' || !!showErr;
    tableEl.hidden = view !== 'table' || !!showErr;
    txt.el.hidden = view !== 'text';
    if (view === 'text') txt.shown();
    if (showErr) renderError();
    else if (view === 'tree') renderTree();
    else if (view === 'table') renderTable();
    hooks.status();
  }
  function errorText() {
    if (!error) return '';
    const { line, col } = J.lineCol(txt.value, error.pos);
    return t('JSON error: line {line}, col {col} — {msg}', { line, col, msg: t(error.message, error.params) });
  }
  function renderError() {
    errEl.replaceChildren(h('div', { class: 'jv-errbox' }, h('div', { text: errorText() }),
      h('button', { class: 'tb accent', text: t('Go to the error'), onclick: () => { setView('text', false); txt.select(error.pos); } })));
  }

  // ---------- tree ----------
  function expandAll() {
    let n = 0;
    const walk = (node, path) => {
      if (!isBox(node) || n++ > 5000) return;
      open.add(key(path));
      if (node.type === 'object') node.props.forEach((p) => walk(p.value, [...path, p.key])); else node.items.forEach((x, i) => walk(x, [...path, i]));
    };
    walk(root, []);
  }
  const preview = (n) => (n.type === 'object'
    ? n.props.slice(0, 4).map((p) => p.key).join(', ') + (n.props.length > 4 ? ', …' : '')
    : tn(n.items.length, '{n} item', '{n} items'));
  function valueEl(node) {
    if (isBox(node)) {
      const b = node.type === 'object' ? ['{', '}'] : ['[', ']'];
      return h('span', { class: 'jv-val box' }, h('span', { class: 'jv-count', text: `${b[0]}${size(node)}${b[1]}` }), h('span', { class: 'jv-prev', text: preview(node) }));
    }
    const s = node.type === 'string' ? JSON.stringify(node.value).slice(0, 300) : String(node.value);
    return h('span', { class: `jv-val ${node.type}`, text: s });
  }
  function rowEl(node, path, label, depth, parent) {
    const box = isBox(node), opened = box && open.has(key(path));
    const r = h('div', { class: `jv-row${key(path) === key(sel) ? ' sel' : ''}`, 'data-path': key(path), style: `--d:${depth}` },
      h('span', { class: `jv-tg${box ? (opened ? ' open' : '') : ' none'}` }, box ? icon('chev') : null),
      label == null ? h('span', { class: 'jv-key root', text: t('root') })
        : typeof label === 'number' ? h('span', { class: 'jv-key idx', text: String(label) })
          : h('span', { class: 'jv-key', text: label }),
      h('span', { class: 'jv-colon', text: ':' }),
      valueEl(node),
      h('button', { class: 'jv-more', type: 'button', 'aria-label': t('Actions'), text: '⋯' }));
    r._node = node; r._path = path; r._parent = parent;
    return r;
  }
  function renderTree() {
    if (!root) return treeEl.replaceChildren();
    const rows = [];
    const walk = (node, path, label, depth, parent) => {
      rows.push(rowEl(node, path, label, depth, parent));
      if (!isBox(node) || !open.has(key(path))) return;
      const list = node.type === 'object' ? node.props.map((p) => [p.value, p.key]) : node.items.map((x, i) => [x, i]);
      const limit = more.get(key(path)) ?? PAGE;
      for (const [child, k] of list.slice(0, limit)) walk(child, [...path, k], k, depth + 1, node);
      if (list.length > limit) {
        rows.push(h('div', { class: 'jv-row jv-page', style: `--d:${depth + 1}`, onclick: () => { more.set(key(path), limit + PAGE); render(); } },
          h('span', { class: 'jv-tg none' }), h('span', { text: t('Show {n} more (of {total})', { n: Math.min(PAGE, list.length - limit), total: list.length }) })));
      }
    };
    walk(root, [], null, 0, null);
    treeEl.replaceChildren(...rows);
    treeEl.querySelector('.jv-row.sel')?.scrollIntoView({ block: 'nearest' });
  }
  const rowOf = (path) => [...treeEl.children].find((r) => r.dataset.path === key(path));
  function select(path, scroll = true) {
    sel = path;
    for (const r of treeEl.querySelectorAll('.jv-row.sel')) r.classList.remove('sel');
    const r = rowOf(path);
    r?.classList.add('sel');
    if (scroll) r?.scrollIntoView({ block: 'nearest' });
    hooks.status();
  }
  function toggle(path) {
    const k = key(path);
    if (open.has(k)) open.delete(k); else open.add(k);
    renderTree();
  }
  /** Open the way to a node and show it in the tree (from the table). */
  function reveal(path) {
    for (let i = 0; i < path.length; i++) open.add(key(path.slice(0, i)));
    sel = path;
    setView('tree');
  }

  treeEl.addEventListener('click', (e) => {
    const r = e.target.closest('.jv-row');
    if (!r || r.classList.contains('jv-page') || e.target.closest('input')) return;
    const { _node: node, _path: path, _parent: parent } = r;
    select(path, false);
    if (e.target.closest('.jv-more')) { const b = e.target.getBoundingClientRect(); return rowMenu(path, node, parent, b.left, b.bottom); }
    if (e.target.closest('.jv-tg') || (isBox(node) && e.target.closest('.jv-val'))) return toggle(path);
    if (e.target.closest('.jv-key') && parent?.type === 'object') return editKey(path, parent);
    if (e.target.closest('.jv-val')) return editValue(path, node, e.target.closest('.jv-val'));
  });
  treeEl.addEventListener('contextmenu', (e) => {
    const r = e.target.closest('.jv-row');
    if (!r || r.classList.contains('jv-page')) return;
    e.preventDefault();
    select(r._path, false);
    rowMenu(r._path, r._node, r._parent, e.clientX, e.clientY);
  });
  treeEl.addEventListener('keydown', (e) => {
    if (e.target !== treeEl) return;
    const rows = [...treeEl.querySelectorAll('.jv-row:not(.jv-page)')], i = rows.findIndex((r) => r.dataset.path === key(sel));
    const cur = rows[i];
    const go = (r) => { if (r) { e.preventDefault(); select(r._path); } };
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) txt.redo(); else txt.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); txt.redo(); return; }
    if (e.key === 'ArrowDown') go(rows[Math.min(rows.length - 1, i + 1)] ?? rows[0]);
    else if (e.key === 'ArrowUp') go(rows[Math.max(0, i - 1)] ?? rows[0]);
    else if (!cur) return;
    else if (e.key === 'ArrowRight' && isBox(cur._node)) { e.preventDefault(); if (!open.has(key(cur._path))) toggle(cur._path); else go(rows[i + 1]); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (isBox(cur._node) && open.has(key(cur._path))) toggle(cur._path); else if (cur._path.length) select(cur._path.slice(0, -1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (isBox(cur._node)) toggle(cur._path); else editValue(cur._path, cur._node, cur.querySelector('.jv-val')); }
    else if (e.key === 'F2' && cur._parent?.type === 'object') { e.preventDefault(); editKey(cur._path, cur._parent); }
    else if (e.key === 'Delete' && cur._path.length) { e.preventDefault(); remove(cur._path); }
  });

  // ---------- editing in place ----------
  /** An input over a piece of a row or cell: commit(value) on Enter or leaving the field, Esc — cancel. */
  function inlineInput(host, value, commit) {
    editing?.cancel();
    const input = h('input', { class: 'jv-input', value, spellcheck: 'false', autocomplete: 'off' });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true; editing = null;
      if (ok && input.value !== value) { try { commit(input.value); return; } catch (e) { toast(t(e.message, e.params), true); } }
      render();
    };
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); (view === 'tree' ? treeEl : tableEl).focus(); }
      if (e.key === 'Escape') { e.preventDefault(); finish(false); (view === 'tree' ? treeEl : tableEl).focus(); }
    };
    input.onblur = () => finish(true);
    host.replaceChildren(input);
    input.focus(); input.select();
    editing = { cancel: () => { done = true; editing = null; } };
  }
  function editValue(path, node, host) {
    if (node.type === 'boolean') return apply(J.setValue(node, String(!node.value)));
    const raw = node.type === 'string' ? node.value : txt.value.slice(node.from, node.to);
    inlineInput(host, raw, (v) => apply(J.setValue(J.nodeAt(root, path), J.literalOf(v, node.type))));
  }
  function editKey(path, parent) {
    const prop = parent.props.find((p) => p.key === path[path.length - 1]);
    const host = rowOf(path)?.querySelector('.jv-key');
    if (!prop || !host) return;
    inlineInput(host, prop.key, (v) => {
      if (parent.props.some((p) => p !== prop && p.key === v)) throw new J.JsonError('The key "{key}" already exists here', 0, { key: v });
      const from = key(path), to = key([...path.slice(0, -1), v]);
      remapOpen((k) => (k === from ? to : k.startsWith(from.slice(0, -1) + ',') ? to.slice(0, -1) + k.slice(from.length - 1) : k));
      sel = [...path.slice(0, -1), v];
      apply(J.renameKey(J.nodeAt(root, path.slice(0, -1)).props.find((p) => p.key === prop.key), v));
    });
  }
  function remapOpen(fn) { const next = [...open].map(fn); open.clear(); next.forEach((k) => open.add(k)); }
  /** Array indices shifted after an insert or removal at position at of array path — the open rows move with them. */
  function shiftIndex(arrPath, at, delta) {
    const n = arrPath.length;
    remapOpen((k) => {
      const p = JSON.parse(k);
      if (p.length > n && key(p.slice(0, n)) === key(arrPath) && typeof p[n] === 'number' && p[n] >= at) p[n] += delta;
      return key(p);
    });
  }

  // ---------- structure actions ----------
  function remove(path) {
    const parentPath = path.slice(0, -1), parent = J.nodeAt(root, parentPath), last = path[path.length - 1];
    const i = parent.type === 'object' ? parent.props.findIndex((p) => p.key === last) : last;
    const count = size(parent);
    if (parent.type === 'array') shiftIndex(parentPath, last + 1, -1);
    sel = count <= 1 ? parentPath : parent.type === 'array' ? [...parentPath, Math.min(i, count - 2)] : [...parentPath, parent.props[i + 1]?.key ?? parent.props[i - 1].key];
    apply(J.removeAt(parent, i));
  }
  async function addField(path, node) {
    const v = await formDialog({ title: t('New field'), okLabel: t('Add'), fields: [{ name: 'key', label: t('Key'), value: J.freeKey(node, 'key') }],
      submit: (vals) => { if (!vals.key) throw new Error(t('Enter a key.')); if (node.props.some((p) => p.key === vals.key)) throw new Error(t('The key "{key}" already exists here', { key: vals.key })); return vals; } });
    if (!v) return;
    open.add(key(path));
    sel = [...path, v.key];
    apply(J.insertAt(txt.value, J.nodeAt(root, path), '""', { key: v.key }));
    startEdit(sel);
  }
  function addItem(path, node) {
    open.add(key(path));
    sel = [...path, node.items.length];
    apply(J.insertAt(txt.value, node, J.emptyLike(txt.value, node.items[node.items.length - 1])));
    startEdit(sel);
  }
  /** After an insert — edit the new value right away if it is a plain one. */
  function startEdit(path) {
    queueMicrotask(() => {
      const r = rowOf(path), n = J.nodeAt(root, path);
      if (r && n && !isBox(n) && n.type !== 'boolean') editValue(path, n, r.querySelector('.jv-val'));
    });
  }
  function duplicate(path, parent) {
    const parentPath = path.slice(0, -1), last = path[path.length - 1], node = J.nodeAt(root, path);
    const raw = txt.value.slice(node.from, node.to);
    if (parent.type === 'array') {
      shiftIndex(parentPath, last + 1, 1);
      sel = [...parentPath, last + 1];
      apply(J.insertAt(txt.value, parent, raw, { at: last + 1 }));
    } else {
      const i = parent.props.findIndex((p) => p.key === last), k = J.freeKey(parent, last);
      sel = [...parentPath, k];
      apply(J.insertAt(txt.value, parent, raw, { key: k, at: i + 1 }));
    }
  }
  async function changeType(path, node, to) {
    if (isBox(node) && size(node) && !(await confirmDialog({ title: t('Change the type'), text: t('The contents of this value ({n}) will be lost.', { n: size(node) }), okLabel: t('Change'), danger: true }))) return;
    apply(J.setValue(J.nodeAt(root, path), J.convertLiteral(node, to)));
  }
  const TYPES = () => [['string', t('String')], ['number', t('Number')], ['boolean', t('true / false')], ['null', 'null'], ['object', t('Object { }')], ['array', t('Array [ ]')]];
  function rowMenu(path, node, parent, x, y) {
    const items = [];
    if (node.type === 'object') items.push({ label: t('Add a field…'), run: () => addField(path, node) });
    if (node.type === 'array') items.push({ label: t('Add an item'), run: () => addItem(path, node) });
    if (J.isArrayOfObjects(node)) items.push({ label: t('Show as a table'), run: () => { tablePath = path; sortBy = null; rowsShown = ROWS; setView('table'); } });
    if (parent) items.push({ label: t('Duplicate'), run: () => duplicate(path, parent) });
    items.push({ label: t('Change the type…'), run: () => showMenu(x, y, TYPES().filter(([k]) => k !== node.type).map(([k, label]) => ({ label, run: () => changeType(path, node, k) }))) });
    items.push('-', { label: t('Copy the path'), run: () => hooks.copy(J.pathText(path)) }, { label: t('Copy the value'), run: () => hooks.copy(txt.value.slice(node.from, node.to)) });
    if (parent) items.push('-', { label: t('Delete'), danger: true, run: () => remove(path) });
    showMenu(x, y, items);
  }

  // ---------- table ----------
  function renderTable() {
    const arr = tablePath && J.nodeAt(root, tablePath);
    if (!J.isArrayOfObjects(arr)) { tablePath = defaultTable(); if (!tablePath) return tableEl.replaceChildren(h('div', { class: 'jv-empty', text: t('No array of objects to show as a table.') })); return renderTable(); }
    const cols = [];
    for (const row of arr.items) for (const p of row.props) if (!cols.includes(p.key)) cols.push(p.key);
    let order = arr.items.map((x, i) => i);
    if (sortBy && cols.includes(sortBy.col)) {
      const val = (i) => arr.items[i].props.find((p) => p.key === sortBy.col)?.value;
      const cmp = (a, b) => {
        const x = val(a), y = val(b);
        if (!x || !y) return !x - !y;
        if (x.type === 'number' && y.type === 'number') return x.value - y.value;
        return collator.compare(isBox(x) ? '' : String(x.value), isBox(y) ? '' : String(y.value));
      };
      order.sort((a, b) => cmp(a, b) * sortBy.dir);
    }
    const shown = order.slice(0, rowsShown);
    const head = h('tr', {}, h('th', { class: 'idx', text: '#' }), ...cols.map((c) => h('th', { class: sortBy?.col === c ? 'sorted' : '', 'data-tip': t('Sort (only on screen, the file does not change)'),
      onclick: () => { sortBy = sortBy?.col !== c ? { col: c, dir: 1 } : sortBy.dir === 1 ? { col: c, dir: -1 } : null; renderTable(); } },
    h('span', { text: c }), sortBy?.col === c ? h('span', { class: 'jv-sort', text: sortBy.dir === 1 ? '▲' : '▼' }) : null)), h('th', { class: 'acts' }));
    const rows = shown.map((i) => {
      const obj = arr.items[i];
      return h('tr', {}, h('td', { class: 'idx', text: String(i) }),
        ...cols.map((c) => {
          const p = obj.props.find((x) => x.key === c);
          const td = h('td', { class: p ? `v ${p.value.type}` : 'v missing' }, p ? cellText(p.value) : '');
          td.onclick = () => editCell(td, [...tablePath, i], c, p?.value);
          return td;
        }),
        h('td', { class: 'acts' }, h('button', { class: 'jv-more', type: 'button', 'aria-label': t('Actions'), text: '⋯', onclick: (e) => {
          const b = e.target.getBoundingClientRect();
          showMenu(b.left, b.bottom, [
            { label: t('Duplicate the row'), run: () => duplicate([...tablePath, i], arr) },
            { label: t('Open in the tree'), run: () => reveal([...tablePath, i]) },
            '-', { label: t('Delete the row'), danger: true, run: () => remove([...tablePath, i]) },
          ]);
        } })));
    });
    tableEl.replaceChildren(...[
      h('div', { class: 'jv-tcap' }, h('span', { class: 'jv-tpath', text: J.pathText(tablePath) }), h('span', { text: tn(arr.items.length, '{n} row', '{n} rows') })),
      h('div', { class: 'jv-tscroll' }, h('table', { class: 'jv-tbl' }, h('thead', {}, head), h('tbody', {}, ...rows))),
      order.length > rowsShown ? h('button', { class: 'tb jv-morerows', text: t('Show {n} more (of {total})', { n: Math.min(ROWS, order.length - rowsShown), total: order.length }), onclick: () => { rowsShown += ROWS; renderTable(); } }) : null,
    ].filter(Boolean));
  }
  function cellText(n) {
    if (isBox(n)) return h('span', { class: 'jv-count', text: n.type === 'object' ? `{${size(n)}}` : `[${size(n)}]` });
    return n.type === 'string' ? n.value.slice(0, 300) : String(n.value);
  }
  function editCell(td, rowPath, col, node) {
    if (editing) return;
    if (node && isBox(node)) return reveal([...rowPath, col]);
    if (node?.type === 'boolean') return apply(J.setValue(node, String(!node.value)));
    if (node) {
      const raw = node.type === 'string' ? node.value : txt.value.slice(node.from, node.to);
      return inlineInput(td, raw, (v) => apply(J.setValue(J.nodeAt(root, [...rowPath, col]), J.literalOf(v, node.type))));
    }
    // a cell without the key — the field is added to this row
    inlineInput(td, '', (v) => apply(J.insertAt(txt.value, J.nodeAt(root, rowPath), J.literalOf(v, 'null'), { key: col })));
  }
  function addRow() {
    const arr = J.nodeAt(root, tablePath);
    if (!J.isArrayOfObjects(arr)) return;
    rowsShown = Math.max(rowsShown, arr.items.length + 1);
    apply(J.insertAt(txt.value, arr, J.emptyLike(txt.value, arr.items[arr.items.length - 1])));
    queueMicrotask(() => { const sc = tableEl.querySelector('.jv-tscroll'); if (sc) sc.scrollTop = sc.scrollHeight; tableEl.scrollTop = tableEl.scrollHeight; });
  }

  // ---------- text ----------
  function format() {
    const cur = txt.value;
    let next;
    try { next = J.formatJson(cur); } catch (e) { toast(errorText() || t(e.message, e.params), true); return; }
    if (next === cur) return toast(t('Already formatted'));
    // the smallest change: common start and end stay untouched
    let a = 0, b = 0;
    while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
    while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
    apply({ from: a, to: cur.length - b, insert: next.slice(a, next.length - b) });
  }

  // ---------- start ----------
  reparse();
  if (root) {
    let n = 0;
    const count = (x) => { n++; if (n < AUTO_OPEN && isBox(x)) (x.type === 'object' ? x.props.map((p) => p.value) : x.items).forEach(count); };
    count(root);
    if (n < AUTO_OPEN) expandAll();
    else if (isBox(root)) (root.type === 'object' ? root.props.map((p) => [p.value, p.key]) : root.items.map((x, i) => [x, i])).slice(0, 50).forEach(([x, k]) => { if (isBox(x) && size(x) < 20) open.add(key([k])); });
  }
  let saved = null;
  try { saved = localStorage.getItem(hooks.viewKey); } catch { /* storage unavailable */ }
  view = error ? 'text' : saved === 'text' || saved === 'tree' ? saved : (saved === 'table' || J.isArrayOfObjects(root)) && defaultTable() ? 'table' : 'tree';
  if (view === 'table') tablePath = defaultTable();
  render();

  function focus() {
    if (view === 'text') txt.focus();
    else if (!error) (view === 'tree' ? treeEl : tableEl).focus({ preventScroll: true });
  }
  return {
    el, kind: 'json',
    get value() { return txt.value; },
    reset(next) { editing?.cancel(); txt.reset(next); reparse(); render(); },
    focus,
    shown() { txt.shown(); },
    /** For the status bar: [{ text, err }] — what the active view shows. */
    get statusParts() {
      const out = [];
      if (error) out.push({ text: errorText(), err: true });
      if (view === 'text') { const c = txt.caretInfo; out.push({ text: t('Ln {line}, col {col}', c) }); }
      else if (view === 'tree' && root) out.push({ text: J.pathText(sel) });
      return out;
    },
    get caretInfo() { return { ...txt.caretInfo, text: '', marks: new Set() }; },
    select(from, to) { setView('text', false); txt.select(from, to); },
    get selectedText() { return ''; },
    cmd() {}, setMarks() {}, linkInfo() { return null; },
    destroy() { txt.destroy(); },
  };
}
