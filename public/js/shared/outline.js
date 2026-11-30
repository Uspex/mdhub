// Document outline: headings of a markdown text with their positions. No DOM — shared by the client and the tests.
// ATX (`# Title`) and setext (`Title` + `===` / `---`) headings; frontmatter and fenced code blocks are skipped.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
// a line that can't be the text of a setext heading: list item, quote, table row, html, indented code, horizontal line
const NOT_PARA = /^(?: {4}|\t| {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)| {0,3}>| {0,3}<|.*\|| {0,3}([*_-])(?:[ \t]*\1){2,}[ \t]*$)/;

/** Heading text without inline markup: `**b**`, `*i*`, `~~s~~`, `` `code` ``, `[text](url)`, `[[file|text]]`, `<br>`. */
export function plainHeading(s) {
  return s
    .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/!?\[\[([^\]]*)\]\]/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(\*|_)(.+?)\1/g, '$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Headings of the text: [{ level, text, line, from }] — line is 1-based, from — the offset of the line start.
 * Empty headings (`#` alone) are left out.
 */
export function outline(text) {
  const out = [];
  const lines = text.split('\n');
  let pos = 0, fence = null, prev = null; // prev — the previous paragraph line (a candidate for a setext heading)
  let i = 0;
  // frontmatter: `---` on the first line up to the next `---` / `...`
  if (/^---[ \t]*\r?$/.test(lines[0] ?? '')) {
    const end = lines.findIndex((l, k) => k > 0 && /^(---|\.\.\.)[ \t]*\r?$/.test(l));
    if (end > 0) { for (; i <= end; i++) pos += lines[i].length + 1; }
  }
  for (; i < lines.length; i++) {
    const raw = lines[i], line = raw.endsWith('\r') ? raw.slice(0, -1) : raw, from = pos;
    pos += raw.length + 1;
    if (fence) {
      const m = FENCE.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim()) fence = null;
      continue;
    }
    const f = FENCE.exec(line);
    if (f && !(f[1][0] === '`' && line.slice(f[0].length).includes('`'))) { fence = f[1]; prev = null; continue; }
    const a = ATX.exec(line);
    if (a) {
      const t = plainHeading(a[2] ?? '');
      if (t) out.push({ level: a[1].length, text: t, line: i + 1, from });
      prev = null;
      continue;
    }
    const s = SETEXT.exec(line);
    if (s && prev) {
      const t = plainHeading(prev.text);
      if (t) out.push({ level: s[1][0] === '=' ? 1 : 2, text: t, line: prev.line, from: prev.from });
      prev = null;
      continue;
    }
    if (!line.trim() || NOT_PARA.test(line)) { prev = null; continue; }
    // a paragraph of several lines: the setext heading is the whole paragraph — take its first line
    if (!prev) prev = { text: line, line: i + 1, from };
    else prev = { ...prev, text: `${prev.text} ${line.trim()}` };
  }
  return out;
}

/** Index of the heading whose section contains the given 1-based line (−1 — above the first heading). */
export function sectionAt(items, line) {
  let k = -1;
  for (let j = 0; j < items.length && items[j].line <= line; j++) k = j;
  return k;
}
