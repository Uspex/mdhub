// Table in the CodeMirror editor: shown as a real table and edited cell by cell.
// The file keeps a plain markdown table; editing a cell changes only one of its lines.
import { WidgetType } from '@codemirror/view';
import { undo, redo } from '@codemirror/commands';
import { h, brokenImage } from './dom.js';
import { t } from './i18n.js';
import { commands, clipboardImages, linkInfo, marksAt, unwrapActive } from './mdcommands.js';
import { spellAttr } from './settings.js';
import { parseTable, inlineParts, tr, setCell, addRow, delRow, addCol, delCol, setAlign } from './mdtable.js';

/**
 * Cell content in rendered form: bold, italic, code, strikethrough, links, image, <br> line break.
 * Markup marks are not shown even while editing: each part's source text lives in its data attributes, and the cell
 * text for the file is assembled back from the content (cellSource).
 */
function renderInline(text, hooks, view) {
  return inlineParts(text).map((p) => {
    if (typeof p === 'string') return p;
    if (p.tag === 'br') { const br = h('br'); br.dataset.src = p.src; return br; }
    if (p.tag === 'img') {
      const url = hooks.imageUrl?.(p.url), name = p.alt || p.url;
      const box = h('span', { class: 'cm-md-cellimg', contenteditable: 'false' }, url
        ? h('img', { class: 'cm-md-img', src: url, alt: p.alt, 'data-tip': p.alt || null, onload: () => view.requestMeasure(), onerror: (e) => brokenImage(e.target, h('span', { text: t('No image file: {name}', { name }) })) })
        : t('Image from the internet: {name}', { name }));
      Object.assign(box.dataset, { src: p.src, url: p.url, alt: p.alt });
      return box;
    }
    const el = p.tag === 'a' ? h('span', { class: 'lnk', text: p.text, 'data-tip': t('Click to follow') }) : h(p.tag, { text: p.text, spellcheck: p.tag === 'code' ? 'false' : null });
    Object.assign(el.dataset, { open: p.open, close: p.close, text0: p.text });
    if (p.open2) Object.assign(el.dataset, { open2: p.open2, close2: ']]' });
    if (p.href) el.dataset.href = p.href;
    return el;
  });
}

const tidy = (s) => s.replace(/[​﻿]/g, '').replace(/ /g, ' ').replace(/\s*\n\s*/g, ' ');
const WRAP = { B: '**', STRONG: '**', I: '*', EM: '*', S: '~~', STRIKE: '~~', DEL: '~~', CODE: '`' };
/**
 * Source text (markdown) of a cell from its content: { text, pos, at }.
 * stop — a point { node, offset }: pos — how much source text precedes it (this maps a selection to text positions).
 * find — a number: at — the point { node, offset } preceded by that much source text (the reverse mapping).
 */
function cellSource(cell, { stop, find } = {}) {
  let out = '', pos = -1, at = null;
  const element = (n) => {
    const d = n.dataset;
    if (n.tagName === 'BR') { out += d.src ?? ''; return; } // our own line break; the browser's helper <br> does not count as text
    if (d.src != null) { out += d.src; return; } // image: source text as it was
    const body = tidy(n.textContent);
    let open = '', close = '';
    if (d.open != null) [open, close] = body === d.text0 ? [d.open, d.close] : [d.open2 ?? d.open, d.close2 ?? d.close];
    else if (WRAP[n.tagName]) open = close = WRAP[n.tagName];
    else if (/^(DIV|P)$/.test(n.tagName) && out && !/\s$/.test(out)) out += ' ';
    if (!body && !n.querySelector('[data-src]')) { walk(n); return; } // formatting without text leaves no marks behind
    out += open; walk(n); out += close;
  };
  const walk = (parent) => {
    const kids = parent.childNodes;
    for (let i = 0; i <= kids.length; i++) {
      const n = kids[i];
      if (stop && stop.node === parent && stop.offset === i && pos < 0) pos = out.length;
      if (find != null && !at && find <= out.length && n?.nodeType !== 3) at = { node: parent, offset: i };
      if (!n) break;
      if (n.nodeType === 1) { element(n); continue; }
      if (n.nodeType !== 3) continue;
      const v = n.nodeValue, cut = stop && stop.node === n ? stop.offset : -1;
      if (find != null && !at && find <= out.length + tidy(v).length) at = { node: n, offset: Math.max(0, find - out.length) };
      if (cut < 0) out += tidy(v); else { out += tidy(v.slice(0, cut)); if (pos < 0) pos = out.length; out += tidy(v.slice(cut)); }
    }
  };
  walk(cell);
  return { text: out, pos: pos < 0 ? out.length : pos, at: at ?? { node: cell, offset: cell.childNodes.length } };
}
/** Shape of a cell's formatting without its text: it shows that typed markup should turn into formatting. */
const shape = (nodes) => nodes.filter((n) => n.nodeType === 1 && !(n.tagName === 'BR' && n.dataset.src == null))
  .map((n) => `${n.tagName}${n.dataset.open ?? ''}${n.dataset.src ?? ''}:${n.dataset.src != null || tidy(n.textContent) ? 1 : 0}`).join('|');
/** Set the selection in a cell by positions in its source text. */
function selectRaw(cell, start, end = start) {
  let a = cellSource(cell, { find: start }).at;
  const b = end === start ? null : cellSource(cell, { find: end }).at;
  // right after a formatted part with no text beyond it, the browser would extend that formatting — leave it an empty spot
  if (!b && a.node === cell && cell.childNodes[a.offset - 1]?.nodeType === 1 && cell.childNodes[a.offset]?.nodeType !== 3) {
    const pad = document.createTextNode('​');
    cell.childNodes[a.offset - 1].after(pad);
    a = { node: pad, offset: 1 };
  }
  const range = document.createRange(), sel = getSelection();
  range.setStart(a.node, a.offset);
  range.setEnd((b ?? a).node, (b ?? a).offset);
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * Where to put the text caret below a table that ends at position to. The line right below the table won't do:
 * markdown treats text typed there as a new table row, so an empty line is left between the table and the caret.
 */
export function belowTable(state, to) {
  const doc = state.doc, len = doc.length, n = doc.lineAt(to).number + 1;
  if (n > doc.lines) return { changes: { from: len, insert: '\n\n' }, selection: { anchor: len + 2 }, scrollIntoView: true };
  if (doc.line(n).text.trim() !== '') return { selection: { anchor: doc.line(n).from }, scrollIntoView: true };
  if (n === doc.lines) return { changes: { from: len, insert: '\n' }, selection: { anchor: len + 1 }, scrollIntoView: true };
  return { selection: { anchor: doc.line(n + 1).from }, scrollIntoView: true };
}

/**
 * Where to put the text caret above a table that starts at position from. The line right above the table won't do:
 * text there would merge with the header, and the table would stop being a table.
 */
export function aboveTable(state, from) {
  const doc = state.doc, n = doc.lineAt(from).number - 1;
  if (n < 1) return { changes: { from: 0, insert: '\n\n' }, selection: { anchor: 0 }, scrollIntoView: true };
  if (doc.line(n).text.trim() !== '') return { selection: { anchor: doc.line(n).to }, scrollIntoView: true };
  if (n === 1) return { changes: { from: 0, insert: '\n' }, selection: { anchor: 0 }, scrollIntoView: true };
  return { selection: { anchor: doc.line(n - 1).to }, scrollIntoView: true };
}

function placeCaret(el, all) {
  const range = document.createRange(), sel = getSelection();
  range.selectNodeContents(el);
  if (!all) range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}
const insertText = (text) => document.execCommand('insertText', false, text);
const ru = (e) => ({ я: 'z', н: 'y', и: 'b', ш: 'i', л: 'k' })[e.key.toLowerCase()] ?? e.key.toLowerCase();

function setup(dom, view, hooks) {
  const cells = () => [...dom.querySelectorAll('th, td')];
  const at = (r, c) => cells().find((x) => x._r === r && x._c === c);
  const cur = () => { const a = document.activeElement; return a && dom.contains(a) && a.matches('th, td') ? a : null; };
  const cellOf = (e) => (e.target.nodeType === 1 ? e.target : e.target.parentElement)?.closest('th, td');
  const size = () => { const tb = parseTable(dom._src); return { rows: tb.rows.length, cols: tb.head.length, align: tb.align }; };
  const range = () => { const from = view.posAtDOM(dom); return { from, to: from + dom._src.length }; };

  function focusCell(r, c, all = false) {
    const el = at(r, c);
    if (!el) return false;
    el.focus();
    if (all) placeCaret(el, true); else selectRaw(el, el._raw.length); // to the end, but not inside the formatting of the last word
    saveSel(el);
    return true;
  }
  /** Remember the cell and its selection (in source text positions): toolbar buttons use them even after focus is lost. */
  function saveSel(el) {
    const sel = getSelection();
    let start = el._raw.length, end = start;
    if (sel.rangeCount && el.contains(sel.anchorNode) && el.contains(sel.focusNode)) {
      const r = sel.getRangeAt(0);
      start = cellSource(el, { stop: { node: r.startContainer, offset: r.startOffset } }).pos;
      end = r.collapsed ? start : cellSource(el, { stop: { node: r.endContainer, offset: r.endOffset } }).pos;
    }
    dom._cur = { r: el._r, c: el._c, start, end };
    view.dom._lastCell = dom;
    hooks.caret?.(); // the toolbar and status bar show the cell
  }
  /** Line break inside a cell: in the file it is <br>. */
  function insertBreak(el) {
    const sel = getSelection();
    if (!sel.rangeCount || !el.contains(sel.anchorNode)) return;
    const r = sel.getRangeAt(0), br = h('br');
    br.dataset.src = '<br>';
    r.deleteContents();
    r.insertNode(br);
    if (!br.nextSibling || (br.nextSibling.nodeType === 3 && !br.nextSibling.nodeValue)) br.after(h('br')); // without it the caret has nowhere to sit on the new line
    r.setStartAfter(br);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function build(src) {
    dom._src = src;
    const tb = parseTable(src);
    const cell = (tag, r, c, text) => {
      const el = h(tag, { contenteditable: 'true', spellcheck: spellAttr(), lang: 'ru' }, renderInline(text ?? '', hooks, view));
      el._r = r; el._c = c; el._raw = text ?? '';
      if (tb.align[c]) el.style.textAlign = tb.align[c];
      return el;
    };
    table.replaceChildren(
      h('thead', null, h('tr', null, tb.head.map((x, c) => cell('th', -1, c, x)))),
      h('tbody', null, tb.rows.map((row, r) => h('tr', null, tb.head.map((_, c) => cell('td', r, c, row[c]))))),
    );
    setMark(dom._mark);
    unpick();
  }
  /** Mark the cell containing the editor's text selection (a search hit): { row, col } or null. */
  function setMark(mark) {
    dom._mark = mark ?? null;
    for (const el of cells()) el.classList.toggle('found', !!mark && el._r === mark.row && el._c === mark.col);
    if (mark) at(mark.row, mark.col)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  /**
   * Write the new table text to the document. focus — the cell { r, c } to return the caret to after rebuilding;
   * its start and end — what to select in it (positions in its source text), otherwise the whole cell is selected.
   */
  function apply(next, focus) {
    const prev = dom._src;
    if (next === prev) return;
    const { from, to } = range();
    if (view.state.sliceDoc(from, to) !== prev) return;
    let a = 0, b = 0;
    const max = Math.min(prev.length, next.length);
    while (a < max && prev[a] === next[a]) a++;
    while (b < max - a && prev[prev.length - 1 - b] === next[next.length - 1 - b]) b++;
    if (focus) build(next); else dom._src = next;
    view.dispatch({ changes: { from: from + a, to: to - b, insert: next.slice(a, next.length - b) }, userEvent: 'input' });
    if (focus && focusCell(focus.r, focus.c, true) && focus.start != null) { const el = at(focus.r, focus.c); selectRaw(el, focus.start, focus.end); saveSel(el); }
    view.requestMeasure();
  }
  /** Leave the table for the text: dir -1 — to the line above, 1 — to the line below. */
  function leave(dir) {
    const { from, to } = range();
    view.dispatch(dir > 0 ? belowTable(view.state, to) : aboveTable(view.state, from));
    view.focus();
  }

  const btn = (label, tip, fn) => h('button', {
    class: 'mini-btn', 'data-tip': tip, tabindex: '-1', text: label,
    onmousedown: (e) => e.preventDefault(),
    onclick: () => { const el = cur() ?? at(dom._cur?.r, dom._cur?.c); if (el) fn(el._r, el._c, size()); },
  });
  const align = (a) => (r, c, s) => apply(setAlign(dom._src, c, s.align[c] === a ? '' : a), { r, c });
  const tools = h('div', { class: 'cm-md-tbltools' },
    btn(t('+ row'), t('Add a row below (also Enter in the last row)'), (r, c) => apply(addRow(dom._src, r), { r: r + 1, c })),
    btn(t('+ column'), t('Add a column to the right'), (r, c) => apply(addCol(dom._src, c), { r, c: c + 1 })),
    btn(t('− row'), t('Delete the row'), (r, c, s) => { if (r >= 0) apply(delRow(dom._src, r), { r: Math.min(r, s.rows - 2), c }); }),
    btn(t('− column'), t('Delete the column'), (r, c, s) => { if (s.cols > 1) apply(delCol(dom._src, c), { r, c: Math.min(c, s.cols - 2) }); }),
    h('div', { class: 'tb-sep' }),
    btn('⇤', t('Align column left'), align('left')), btn('↔', t('Center column'), align('center')), btn('⇥', t('Align column right'), align('right')),
    h('div', { class: 'tb-sep' }),
    btn(t('Delete'), t('Delete the whole table (Ctrl+Z to undo)'), () => {
      const { from, to } = range(), doc = view.state.doc, n = doc.lineAt(to).number + 1;
      // the table's line break goes with it, and of the two empty lines around it one remains
      const blankBefore = from === 0 || doc.lineAt(from - 1).text.trim() === '';
      const end = n > doc.lines ? to : blankBefore && doc.line(n).text.trim() === '' && n < doc.lines ? doc.line(n + 1).from : doc.line(n).from;
      view.dispatch({ changes: { from, to: end }, selection: { anchor: from }, userEvent: 'delete' });
      view.focus();
    }));
  const table = h('table', { class: 'cm-md-tbl' });
  // ---------- image in a cell: a click selects it and shows the same buttons as an image in the text ----------
  let picked = null; // selected image: { r, c, start — where its source text is in the cell text, src, url, alt }
  const ibtn = (label, tip, fn) => h('button', {
    class: 'mini-btn', 'data-tip': tip, tabindex: '-1', text: label,
    onmousedown: (e) => e.preventDefault(), onclick: () => { if (picked) fn(picked); },
  });
  const imgTools = h('div', { class: 'cm-md-imgtools cell' },
    ibtn(t('Caption'), t('Edit the caption: it shows on hover and in place of the image if the file is missing'), async (p) => {
      const next = await hooks.imageCaption?.(p.alt);
      if (next == null) return void focusCell(p.r, p.c);
      putImage(p, p.src.replace(/^!\[[^\]]*\]/, () => `![${next.replace(/[\[\]\\|\s]+/g, ' ').trim()}]`));
    }),
    ibtn(t('Replace'), t('Choose another file for this image'), async (p) => {
      const href = await hooks.replaceImage?.();
      if (!href) return void focusCell(p.r, p.c);
      putImage(p, p.src.replace(/^(!\[[^\]]*\]\()[^)\s]+/, (m, head) => head + href));
    }),
    ibtn(t('Open'), t('Open the image in a tab: zoom, replace the file, delete. Same as double-clicking the image'), (p) => zoomImage(p.url)),
    ibtn(t('Delete'), t('Remove the image from the cell (Ctrl+Z to undo). The file stays in the img folder'), (p) => putImage(p, '')));
  /** Open an image in a tab by its address from the markup (images outside the project are not shown — nor opened). */
  function zoomImage(src) {
    const url = hooks.imageUrl?.(src);
    if (url) hooks.openImage?.(url);
  }
  function unpick() {
    picked = null;
    imgTools.style.display = 'none';
    dom.querySelector('.cm-md-cellimg.sel')?.classList.remove('sel');
  }
  function pick(atom) {
    const el = atom.closest('th, td'), sel = getSelection(), r = document.createRange();
    unpick();
    el.focus();
    r.setStartAfter(atom);
    r.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r);
    saveSel(el);
    const start = cellSource(el, { stop: { node: atom.parentNode, offset: [...atom.parentNode.childNodes].indexOf(atom) } }).pos;
    picked = { r: el._r, c: el._c, start, src: atom.dataset.src, url: atom.dataset.url, alt: atom.dataset.alt };
    atom.classList.add('sel');
    // buttons go above the image; if there is no room above it in the table (first row) — below it
    imgTools.style.display = 'flex';
    const a = atom.getBoundingClientRect(), b = dom.getBoundingClientRect(), above = a.top - b.top - imgTools.offsetHeight - 3;
    imgTools.style.left = `${Math.max(0, a.left - b.left)}px`;
    imgTools.style.top = `${above >= 0 ? above : a.bottom - b.top + 3}px`;
  }
  /** Replace the source text of image p in its cell (empty text removes the image). */
  function putImage(p, next) {
    const el = at(p.r, p.c);
    unpick();
    if (!el || el._raw.slice(p.start, p.start + p.src.length) !== p.src) return;
    const pos = p.start + next.length;
    apply(setCell(dom._src, p.r, p.c, el._raw.slice(0, p.start) + next + el._raw.slice(p.start + p.src.length)), { r: p.r, c: p.c, start: pos, end: pos });
  }
  dom.append(tools, h('div', { class: 'cm-md-tblscroll' }, table), imgTools);

  dom.addEventListener('focusin', (e) => {
    const el = cellOf(e);
    if (!el) return;
    // the editor's text selection inside the table (a search hit) is dropped: from now on the cell is edited
    const s = view.state.selection.main, box = range();
    if (!s.empty && s.from >= box.from && s.to <= box.to) view.dispatch({ selection: { anchor: s.from } });
    saveSel(el);
  });
  dom.addEventListener('focusout', (e) => {
    const el = cellOf(e);
    unpick();
    if (el?.isConnected) el.replaceChildren(...renderInline(el._raw, hooks, view)); // remove helper leftovers from the browser
  });
  dom.addEventListener('input', (e) => {
    const el = cellOf(e);
    if (!el) return;
    const sel = getSelection(), caret = sel.rangeCount && el.contains(sel.focusNode) ? { node: sel.focusNode, offset: sel.focusOffset } : null;
    const s = cellSource(el, { stop: caret });
    el._raw = s.text;
    unpick();
    // typed markup («**текст**») turns into formatting right away, and formatting without text is removed
    if (!e.isComposing && cur() === el) {
      const fresh = renderInline(s.text, hooks, view);
      if (shape(fresh) !== shape([...el.childNodes])) { el.replaceChildren(...fresh); if (caret) selectRaw(el, s.pos); }
    }
    saveSel(el);
    apply(setCell(dom._src, el._r, el._c, el._raw));
  });
  for (const type of ['keyup', 'mouseup']) dom.addEventListener(type, (e) => { const el = cellOf(e); if (el) saveSel(el); });
  dom.addEventListener('paste', (e) => {
    const el = cellOf(e);
    if (!el) return;
    e.preventDefault();
    const files = clipboardImages(e.clipboardData);
    if (files.length) { saveSel(el); hooks.pasteImages?.(files); return; }
    insertText((e.clipboardData?.getData('text/plain') ?? '').replace(/\s*\r?\n\s*/g, ' '));
  });
  dom.addEventListener('mousedown', (e) => {
    // a click on a link in a cell follows it (as in text); to edit — arrows into the link, then Ctrl+K / «Ссылка» (Link)
    const link = e.button === 0 && !e.shiftKey && !e.altKey && e.target.closest?.('.lnk');
    if (link) { e.preventDefault(); hooks.openLink(link.dataset.href); return; }
    const atom = e.target.closest?.('.cm-md-cellimg');
    if (atom) { e.preventDefault(); pick(atom); } else if (!e.target.closest?.('.cm-md-imgtools')) unpick();
  });
  dom.addEventListener('dblclick', (e) => {
    const atom = e.target.closest?.('.cm-md-cellimg');
    if (atom) zoomImage(atom.dataset.url, atom.dataset.alt);
  });
  dom.addEventListener('keydown', (e) => {
    const el = cellOf(e);
    if (!el) return;
    const { rows, cols } = size(), mod = (e.ctrlKey || e.metaKey) && !e.altKey, k = e.key;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (picked && (k === 'Delete' || k === 'Backspace')) { stop(); putImage(picked, ''); return; }
    if (!['Control', 'Shift', 'Alt', 'Meta'].includes(k)) unpick();
    if (k === 'Tab') {
      stop();
      let r = el._r, c = el._c + (e.shiftKey ? -1 : 1);
      if (c >= cols) { c = 0; r++; } else if (c < 0) { c = cols - 1; r--; }
      if (r < -1) return;
      if (r >= rows) apply(addRow(dom._src, rows - 1), { r, c }); else focusCell(r, c, true);
    } else if (k === 'Enter' && e.shiftKey) { stop(); insertBreak(el); } else if (k === 'Enter') {
      stop();
      if (el._r + 1 >= rows) apply(addRow(dom._src, rows - 1), { r: rows, c: el._c }); else focusCell(el._r + 1, el._c, true);
    } else if (k === 'ArrowDown' || k === 'ArrowUp') {
      stop();
      const r = el._r + (k === 'ArrowDown' ? 1 : -1);
      if (r < -1 || r >= rows) leave(r < -1 ? -1 : 1); else focusCell(r, el._c);
    } else if (k === 'Escape') { stop(); leave(1); } else if (mod && ru(e) === 'z') { stop(); (e.shiftKey ? redo : undo)(view); } else if (mod && ru(e) === 'y') { stop(); redo(view); } else if (mod && (ru(e) === 'b' || ru(e) === 'i')) { stop(); dom._cellCmd('wrap', [ru(e) === 'b' ? '**' : '*']); } else if (mod && ru(e) === 'k') { stop(); saveSel(el); hooks.linkFile(); }
  });

  /**
   * Editor toolbar command on a cell: the same markup commands as in the text, applied to the cell's source text and
   * its selection. false — not possible in a cell (headings, lists, table).
   */
  dom._cellCmd = (name, args) => {
    const el = cur() ?? at(dom._cur?.r, dom._cur?.c);
    if (!el) return false;
    if (el === cur()) saveSel(el);
    const field = {
      value: el._raw, selectionStart: dom._cur.start, selectionEnd: dom._cur.end,
      replace(start, end, text, selA, selB) {
        text = text.replace(/\s*\n+\s*/g, ' ');
        const a = start + (selA ?? text.length), b = start + (selB ?? selA ?? text.length);
        apply(setCell(dom._src, el._r, el._c, el._raw.slice(0, start) + text + el._raw.slice(end)), { r: el._r, c: el._c, start: a, end: b });
      },
    };
    if (unwrapActive(field, name, args)) return true; // the caret is already in this formatting — the button removes it
    if (name === 'wrap') commands.wrap(field, ...args);
    else if (name === 'code') commands.wrap(field, '`', '`', tr('code'));
    else if (name === 'setLink' || name === 'insertLink') commands[name](field, ...args);
    else if (name === 'insert') field.replace(field.selectionStart, field.selectionEnd, args[0]);
    else return false;
    return true;
  };

  /** Link under the cell caret or the selection in it — for the «Ссылка» (Link) dialog; positions are in the cell text. */
  dom._linkInfo = () => {
    const el = cur() ?? at(dom._cur?.r, dom._cur?.c);
    if (!el) return null;
    if (el === cur()) saveSel(el);
    return linkInfo({ value: el._raw, selectionStart: dom._cur.start, selectionEnd: dom._cur.end });
  };
  /** Cell with the caret for the toolbar: { col, text: '', marks, cell: { r, c } } (editor adds the file line); null — no cell. */
  dom._caretInfo = () => {
    const el = cur() ?? at(dom._cur?.r, dom._cur?.c);
    if (!el || !dom._cur) return null;
    const marks = marksAt({ value: el._raw, selectionStart: dom._cur.start, selectionEnd: dom._cur.end }, { lists: false });
    return { col: dom._cur.start + 1, text: '', marks, cell: { r: el._r, c: el._c } };
  };
  dom._focusCell = focusCell;
  dom._setMark = setMark;
  dom._rebuild = (src) => {
    const a = cur(), pos = a && { r: a._r, c: a._c };
    build(src);
    if (pos && !focusCell(pos.r, pos.c)) view.focus();
  };
  return build;
}

export class TableWidget extends WidgetType {
  /** mark — the cell { row, col } containing the editor's text selection (a search hit), or null. */
  constructor(src, hooks, mark = null) { super(); this.src = src; this.hooks = hooks; this.mark = mark; }
  eq(other) { return other.src === this.src && other.mark?.row === this.mark?.row && other.mark?.col === this.mark?.col; }
  toDOM(view) {
    const dom = h('div', { class: 'cm-md-tablebox' });
    dom._mark = this.mark;
    setup(dom, view, this.hooks)(this.src);
    return dom;
  }
  updateDOM(dom) {
    if (!dom._rebuild) return false;
    if (dom._src !== this.src) { dom._mark = this.mark; dom._rebuild(this.src); } else if (dom._mark?.row !== this.mark?.row || dom._mark?.col !== this.mark?.col) dom._setMark(this.mark);
    return true;
  }
  ignoreEvent() { return true; }
  get estimatedHeight() { return this.src.split('\n').length * 29; }
}
