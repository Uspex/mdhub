// Markdown tables: parsing table text and edits that change as few of its lines as possible.
// Table text — lines joined by «\n»: header, separator «| --- | :---: |», then data rows.
import { pickLang, translate } from './shared/i18n.js';

/**
 * Default text inserted into documents (column names, placeholders) — in the page language: i18n.js sets it on <html>.
 * No DOM (tests, Node) — Russian, as before. Not ./i18n.js: it needs localStorage and navigator.
 */
export const tr = (text, params) => translate(pickLang(globalThis.document?.documentElement.lang || 'en'), text, params);

/** Cells of a row: «| a | b |» → ['a', 'b']. «\|» inside a cell is a plain bar. */
export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++; } else if (s[i] === '|') { cells.push(cur.trim()); cur = ''; } else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

const clean = (text) => String(text).replace(/\s*\r?\n\s*/g, ' ').trim().replace(/\|/g, '\\|');
export const joinRow = (cells) => `| ${cells.map(clean).join(' | ')} |`;
const DELIM = { '': '---', left: ':---', center: ':---:', right: '---:' };
const delimRow = (align) => `| ${align.map((a) => DELIM[a] ?? '---').join(' | ')} |`;
const alignOf = (d) => (d.startsWith(':') && d.endsWith(':') ? 'center' : d.endsWith(':') ? 'right' : d.startsWith(':') ? 'left' : '');

/** { head, align, rows } or null if the text is not a table. Extra cells in rows are kept. */
export function parseTable(src) {
  const lines = src.split('\n');
  if (lines.length < 2) return null;
  const head = splitRow(lines[0]), delim = splitRow(lines[1]);
  if (!delim.length || delim.length !== head.length || !delim.every((d) => /^:?-+:?$/.test(d))) return null;
  return { head, align: delim.map(alignOf), rows: lines.slice(2).map(splitRow) };
}
/**
 * The cell whose text contains offset from the start of src: { row, col }; row = -1 — the header (the separator line
 * also belongs to it). Needed to show the place found by search in the table.
 */
export function cellAt(src, offset) {
  const lines = src.split('\n');
  let pos = 0, n = 0;
  while (n < lines.length - 1 && offset > pos + lines[n].length) pos += lines[n++].length + 1;
  const before = lines[n].slice(0, Math.max(0, offset - pos));
  let bars = 0;
  for (let i = 0; i < before.length; i++) { if (before[i] === '\\') i++; else if (before[i] === '|') bars++; }
  const cols = splitRow(lines[0]).length;
  return { row: n <= 1 ? -1 : n - 2, col: Math.min(cols - 1, Math.max(0, bars - (/^\s*\|/.test(lines[n]) ? 1 : 0))) };
}
const INLINE = /!\[(?<alt>[^\]]*)\]\((?<img>[^)\s]+)[^)]*\)|\*\*(?<b>[^*]+)\*\*|\*(?<i>[^*\s][^*]*)\*|`(?<code>[^`]+)`|~~(?<s>[^~]+)~~|\[(?<text>[^\]]+)\]\((?<href>[^)\s]+)(?<tail>[^)]*)\)|\[\[(?<wiki>[^\]|]+)(?:\|(?<label>[^\]]*))?\]\]|<br\s*\/?>/g;
/**
 * Formatting inside a cell: parts of its text in order. Plain text is a string. A formatted part is an object:
 * { tag: 'b' | 'i' | 'code' | 's' | 'a', text, open, close } — the part's source text equals open + text + close;
 * a link also has href, «[[name]]» has open2: how to open the link when its text was changed and is no longer a file
 * name. Image and line break — { tag: 'img' | 'br', src } (the whole source text), an image also has alt and url.
 */
export function inlineParts(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const g = m.groups, mark = (tag, body, sign) => ({ tag, text: body, open: sign, close: sign });
    if (m.index > last) out.push(text.slice(last, m.index));
    if (g.img != null) out.push({ tag: 'img', src: m[0], alt: g.alt, url: g.img });
    else if (g.b != null) out.push(mark('b', g.b, '**'));
    else if (g.i != null) out.push(mark('i', g.i, '*'));
    else if (g.code != null) out.push(mark('code', g.code, '`'));
    else if (g.s != null) out.push(mark('s', g.s, '~~'));
    else if (g.href != null) out.push({ tag: 'a', text: g.text, open: '[', close: `](${g.href}${g.tail})`, href: g.href });
    else if (g.wiki != null && g.label) out.push({ tag: 'a', text: g.label, open: `[[${g.wiki}|`, close: ']]', href: `wiki:${g.wiki}` });
    else if (g.wiki != null) out.push({ tag: 'a', text: g.wiki, open: '[[', close: m[0].slice(2 + g.wiki.length), open2: `[[${g.wiki}|`, href: `wiki:${g.wiki}` }); // close — «]]» or «|]]»
    else out.push({ tag: 'br', src: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
/**
 * Formatted parts of a line with positions: [{ tag: 'b' | 'i' | 'code' | 's' | 'a', from, to, open, close }] —
 * from…to is the whole part with marks, open and close — mark lengths. Images and line breaks are not included.
 */
export function inlineSpans(text) {
  const out = [];
  let pos = 0;
  for (const p of inlineParts(text)) {
    if (typeof p === 'string') { pos += p.length; continue; }
    const len = p.src != null ? p.src.length : p.open.length + p.text.length + p.close.length;
    if (p.src == null) out.push({ tag: p.tag, from: pos, to: pos + len, open: p.open.length, close: p.close.length });
    pos += len;
  }
  return out;
}
const toSource = (t) => [joinRow(t.head), delimRow(t.align), ...t.rows.map(joinRow)].join('\n');

/** Cell text: row = -1 — the header. Only one table line changes. */
export function setCell(src, row, col, text) {
  const lines = src.split('\n'), i = row < 0 ? 0 : row + 2;
  const cells = splitRow(lines[i]);
  while (cells.length <= col) cells.push('');
  cells[col] = text;
  lines[i] = joinRow(cells);
  return lines.join('\n');
}
/** New empty row after row `row` (-1 — right below the header). */
export function addRow(src, row) {
  const lines = src.split('\n');
  lines.splice(row + 3, 0, joinRow(Array(splitRow(lines[0]).length).fill('')));
  return lines.join('\n');
}
export function delRow(src, row) {
  const lines = src.split('\n');
  if (row < 0 || row + 2 >= lines.length) return src;
  lines.splice(row + 2, 1);
  return lines.join('\n');
}
/** New column after column col. */
export function addCol(src, col) {
  const t = parseTable(src);
  if (!t) return src;
  const put = (cells, v) => { while (cells.length <= col) cells.push(''); cells.splice(col + 1, 0, v); };
  put(t.head, tr('Column {n}', { n: t.head.length + 1 })); put(t.align, ''); t.rows.forEach((r) => put(r, ''));
  return toSource(t);
}
export function delCol(src, col) {
  const t = parseTable(src);
  if (!t || t.head.length < 2) return src;
  for (const cells of [t.head, t.align, ...t.rows]) cells.splice(col, 1);
  return toSource(t);
}
/** Column alignment: '', 'left', 'center', 'right'. Only the separator line changes. */
export function setAlign(src, col, align) {
  const lines = src.split('\n'), a = splitRow(lines[1]).map(alignOf);
  a[col] = align;
  lines[1] = delimRow(a);
  return lines.join('\n');
}
