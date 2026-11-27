// Markdown shown formatted, read-only (task 34, canvas text cards): headings, paragraphs, lists with nesting, task
// checkboxes, quotes, code blocks, tables, lines; inside — bold, italic, strikethrough, code, links (mdtable.js
// inlineParts). Elements are built with h() — text never becomes HTML. Single line breaks are kept, as in notes.
import { h } from './dom.js';
import { inlineParts, parseTable } from './mdtable.js';

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TASK = /^\[([ xX])\]\s+/;
const DELIM = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/** Inline formatting of one line → nodes. */
export function inline(text) {
  return inlineParts(text).map((p) => {
    if (typeof p === 'string') return p;
    if (p.tag === 'br') return h('br');
    if (p.tag === 'img') return h('span', { class: 'md-img', text: p.alt || p.url });
    if (p.tag === 'a') return h('span', { class: 'md-link', text: p.text, 'data-href': p.href });
    return h(p.tag, { text: p.text });
  });
}
const lines = (arr) => arr.flatMap((x, i) => (i ? [h('br'), ...inline(x)] : inline(x)));

/**
 * Render text → a div.md-view. onToggle(line) — a task checkbox clicked (line — the 0-based line number in the text);
 * without it checkboxes are not clickable.
 */
export function renderMarkdown(text, { onToggle } = {}) {
  const src = text.replace(/\r\n?/g, '\n').split('\n');
  return h('div', { class: 'md-view' }, blocks(src, 0, src.length, 0, onToggle));
}

function blocks(src, from, to, base, onToggle) {
  const out = [];
  let para = [];
  const flush = () => { if (para.length) out.push(h('p', {}, lines(para))); para = []; };
  for (let i = from; i < to; i++) {
    const line = src[i];
    if (!line.trim()) { flush(); continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const body = [];
      let j = i + 1;
      for (; j < to && !src[j].trimStart().startsWith(fence[1]); j++) body.push(src[j]);
      out.push(h('pre', {}, h('code', { text: body.join('\n') })));
      i = j;
      continue;
    }
    const hd = HEADING.exec(line);
    if (hd) { flush(); out.push(h(`h${hd[1].length}`, {}, inline(hd[2]))); continue; }
    if (HR.test(line)) { flush(); out.push(h('hr')); continue; }
    if (/^\s*>/.test(line)) {
      flush();
      let j = i;
      while (j < to && /^\s*>/.test(src[j])) j++;
      const inner = src.slice(i, j).map((l) => l.replace(/^\s*>\s?/, ''));
      out.push(h('blockquote', {}, blocks(inner, 0, inner.length, 0)));
      i = j - 1;
      continue;
    }
    if (line.trimStart().startsWith('|') && i + 1 < to && DELIM.test(src[i + 1])) {
      flush();
      let j = i + 2;
      while (j < to && src[j].trimStart().startsWith('|')) j++;
      out.push(table(src.slice(i, j).join('\n')));
      i = j - 1;
      continue;
    }
    if (ITEM.test(line)) {
      flush();
      let j = i + 1;
      // a list goes on while lines are items or indented continuations
      while (j < to && (ITEM.test(src[j]) || (/^\s+\S/.test(src[j]) && src[j].trim()))) j++;
      out.push(list(src, i, j, base, onToggle));
      i = j - 1;
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out;
}

function table(text) {
  const tb = parseTable(text);
  if (!tb) return h('p', {}, lines(text.split('\n')));
  const cell = (tag, s, i) => h(tag, { style: tb.align[i] ? `text-align:${tb.align[i]}` : null }, inline(s));
  return h('table', {}, h('thead', {}, h('tr', {}, tb.head.map((s, i) => cell('th', s, i)))),
    h('tbody', {}, tb.rows.map((r) => h('tr', {}, r.map((s, i) => cell('td', s, i))))));
}

/** Lines from…to form a list; nesting — by indent. */
function list(src, from, to, base, onToggle) {
  const root = { kids: [], indent: -1 };
  const stack = [root];
  let last = null;
  for (let i = from; i < to; i++) {
    const m = ITEM.exec(src[i]);
    if (!m) { if (last) last.more.push(src[i].trim()); continue; }
    const indent = m[1].replace(/\t/g, '    ').length;
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop();
    const parent = stack[stack.length - 1];
    const item = { indent, ordered: /\d/.test(m[2]), start: parseInt(m[2], 10), text: m[3], line: base + i, more: [], kids: [] };
    (parent.item ?? parent).kids.push(item);
    stack.push({ indent, item, kids: item.kids });
    last = item;
  }
  return build(root.kids, onToggle);
}
function build(items, onToggle) {
  const ordered = items[0]?.ordered;
  return h(ordered ? 'ol' : 'ul', { start: ordered && items[0].start !== 1 ? String(items[0].start) : null }, items.map((it) => {
    const task = TASK.exec(it.text);
    const body = task ? it.text.slice(task[0].length) : it.text;
    const box = task && h('span', { class: `md-check${task[1] !== ' ' ? ' on' : ''}${onToggle ? ' live' : ''}`, 'data-line': String(it.line),
      onpointerdown: onToggle ? (e) => e.stopPropagation() : null, onclick: onToggle ? (e) => { e.stopPropagation(); onToggle(it.line); } : null });
    return h('li', { class: task ? `md-task${task[1] !== ' ' ? ' done' : ''}` : null }, box, h('span', {}, lines([body, ...it.more])),
      it.kids.length ? build(it.kids, onToggle) : null);
  }));
}

