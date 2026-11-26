// Таблицы markdown: разбор текста таблицы и правки, которые меняют в нём как можно меньше строк.
// Текст таблицы — строки через «\n»: шапка, разделитель «| --- | :---: |», дальше строки данных.

/** Ячейки строки: «| a | b |» → ['a', 'b']. «\|» внутри ячейки — обычная черта. */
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

/** { head, align, rows } или null, если текст — не таблица. Лишние ячейки строк сохраняются. */
export function parseTable(src) {
  const lines = src.split('\n');
  if (lines.length < 2) return null;
  const head = splitRow(lines[0]), delim = splitRow(lines[1]);
  if (!delim.length || delim.length !== head.length || !delim.every((d) => /^:?-+:?$/.test(d))) return null;
  return { head, align: delim.map(alignOf), rows: lines.slice(2).map(splitRow) };
}
/**
 * Ячейка, в текст которой попадает смещение offset от начала src: { row, col }; row = -1 — шапка (к ней же
 * относится строка-разделитель). Нужна, чтобы показать в таблице место, найденное поиском.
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
 * Оформление внутри ячейки: части её текста по порядку. Простой текст — строка. Оформленная часть — объект:
 * { tag: 'b' | 'i' | 'code' | 's' | 'a', text, open, close } — исходный текст части равен open + text + close;
 * у ссылки ещё href, у «[[имя]]» — open2: чем открыть ссылку, когда её текст изменён и перестал быть именем файла.
 * Картинка и перенос — { tag: 'img' | 'br', src } (исходный текст целиком), у картинки ещё alt и url.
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
    else if (g.wiki != null) out.push({ tag: 'a', text: g.wiki, open: '[[', close: m[0].slice(2 + g.wiki.length), open2: `[[${g.wiki}|`, href: `wiki:${g.wiki}` }); // close — «]]» или «|]]»
    else out.push({ tag: 'br', src: m[0] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
/**
 * Оформленные части строки с позициями: [{ tag: 'b' | 'i' | 'code' | 's' | 'a', from, to, open, close }] —
 * from…to — часть целиком со значками, open и close — длина значков. Картинки и переносы не входят.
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

/** Текст ячейки: row = -1 — шапка. Меняется одна строка таблицы. */
export function setCell(src, row, col, text) {
  const lines = src.split('\n'), i = row < 0 ? 0 : row + 2;
  const cells = splitRow(lines[i]);
  while (cells.length <= col) cells.push('');
  cells[col] = text;
  lines[i] = joinRow(cells);
  return lines.join('\n');
}
/** Новая пустая строка после строки row (-1 — сразу под шапкой). */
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
/** Новый столбец после столбца col. */
export function addCol(src, col) {
  const t = parseTable(src);
  if (!t) return src;
  const put = (cells, v) => { while (cells.length <= col) cells.push(''); cells.splice(col + 1, 0, v); };
  put(t.head, `Столбец ${t.head.length + 1}`); put(t.align, ''); t.rows.forEach((r) => put(r, ''));
  return toSource(t);
}
export function delCol(src, col) {
  const t = parseTable(src);
  if (!t || t.head.length < 2) return src;
  for (const cells of [t.head, t.align, ...t.rows]) cells.splice(col, 1);
  return toSource(t);
}
/** Выравнивание столбца: '', 'left', 'center', 'right'. Меняется только строка-разделитель. */
export function setAlign(src, col, align) {
  const lines = src.split('\n'), a = splitRow(lines[1]).map(alignOf);
  a[col] = align;
  lines[1] = delimRow(a);
  return lines.join('\n');
}
