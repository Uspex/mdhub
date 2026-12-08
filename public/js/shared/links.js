// Links between files: plain relative markdown links [text](path.md).
import { dirname, normalize, relative, isInside } from './paths.js';

/** Code ranges (``` blocks and `inline code`) — links inside them are left alone. */
function codeRanges(text) {
  const ranges = [];
  const fence = /^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\2[ \t]*$|(?![\s\S]))/gm;
  let m;
  while ((m = fence.exec(text))) ranges.push([m.index, m.index + m[0].length]);
  const inline = /(`+)[^`\n](?:[^\n]*?[^`\n])?\1(?!`)/g;
  while ((m = inline.exec(text))) if (!ranges.some(([a, b]) => m.index >= a && m.index < b)) ranges.push([m.index, m.index + m[0].length]);
  return ranges;
}

const isExternal = (t) => /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('//') || t.startsWith('#') || t.startsWith('/') || t === '';

/** All local links in the text: [{start, end, path, tail, angle}] — start/end span the address inside the parentheses. */
export function findLinks(text) {
  const code = codeRanges(text);
  const inCode = (i) => code.some(([a, b]) => i >= a && i < b);
  const out = [];
  const add = (start, raw) => {
    const angle = raw.startsWith('<') && raw.endsWith('>');
    const target = angle ? raw.slice(1, -1) : raw;
    if (isExternal(target)) return;
    const cut = target.search(/[#?]/);
    const p = cut === -1 ? target : target.slice(0, cut);
    if (!p) return;
    let decoded = p;
    try { decoded = decodeURI(p); } catch { /* leave as is */ }
    out.push({ start, end: start + raw.length, path: decoded, tail: cut === -1 ? '' : target.slice(cut), angle });
  };
  const inline = /\]\(\s*(<[^>\n]*>|[^)\s]+)/g;
  let m;
  while ((m = inline.exec(text))) if (!inCode(m.index)) add(m.index + m[0].length - m[1].length, m[1]);
  const ref = /^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)/gm;
  while ((m = ref.exec(text))) if (!inCode(m.index)) add(m.index + m[0].length - m[1].length, m[1]);
  return out.sort((a, b) => a.start - b.start);
}

export const encode = (p) => p.replace(/ /g, '%20');

/**
 * Rewrite the links of one file when moving from → to (a file or a folder).
 * fileOld / fileNew — the path of the file itself before and after (equal if it didn't move).
 * Returns the new text or null if nothing changed.
 */
export function rewriteLinks(text, fileOld, fileNew, from, to) {
  const links = findLinks(text);
  if (!links.length) return null;
  const baseOld = dirname(fileOld), baseNew = dirname(fileNew);
  let out = '', pos = 0, changed = false;
  for (const l of links) {
    const target = normalize(baseOld ? baseOld + '/' + l.path : l.path);
    const moved = !target.startsWith('..') && isInside(target, from);
    const newTarget = moved ? to + target.slice(from.length) : target;
    if (newTarget === target && baseNew === baseOld) continue;
    const rel = relative(baseNew, newTarget);
    if (normalize(rel) === normalize(l.path)) continue;
    const addr = encode(rel) + l.tail;
    out += text.slice(pos, l.start) + (l.angle ? `<${rel}${l.tail}>` : addr);
    pos = l.end;
    changed = true;
  }
  return changed ? out + text.slice(pos) : null;
}

/** Link address from file fromFile to target (both relative to the project root). */
export const linkTo = (fromFile, target) => encode(relative(dirname(fromFile), target));

// ---------- link under the caret and its markup (the «Ссылка» dialog) ----------
const LINK = /(!?)\[((?:\\.|[^\]\\\n])*)\]\(\s*(<[^>\n]*>|[^)\s]*)([^)\n]*)\)/g;
/**
 * Link [text](address) in line `line` containing the range start…end: { from, to, text, href, tail } or null.
 * tail — what follows the address (a quoted title); images ![…](…) don't count.
 */
export function linkAround(line, start, end = start) {
  for (const m of line.matchAll(LINK)) {
    const from = m.index + m[1].length, to = m.index + m[0].length;
    if (m[1] || start < from || end > to) continue;
    return { from, to, text: m[2].replace(/\\([\[\]])/g, '$1'), href: m[3].replace(/^<|>$/g, ''), tail: m[4] };
  }
  return null;
}
/** Link markup. Brackets in the text are escaped; an address with a space or parenthesis is put in angle brackets. */
export function linkMarkup(text, href, tail = '') {
  const label = text.replace(/\s*\n\s*/g, ' ').replace(/[\[\]]/g, '\\$&');
  return `[${label}](${/[\s()]/.test(href) ? `<${href}>` : href}${tail})`;
}
const FILE_EXT = /\.(md|txt|png|jpe?g|gif|webp|svg|pdf|json|html?|csv|zip)([#?].*)?$/i;
/** An address typed without «https://» (www.site.com, site.com/page) gets it prepended; file paths are left alone. */
export function webHref(href) {
  href = href.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || /^[./#?]/.test(href) || FILE_EXT.test(href)) return href;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(href) ? `https://${href}` : href;
}

/** Folder table of contents: a nested list of links in tree order. node — a tree node with children. */
export function folderToc(node, fromFile, depth = 0) {
  let s = '';
  for (const c of node.children || []) {
    if (c.type === 'asset' || c.extra) continue; // «Показывать все файлы» mode: only md files and folders containing them go into the table of contents
    const pad = '  '.repeat(depth);
    if (c.type === 'file') {
      if (c.path !== fromFile) s += `${pad}- [${c.title}](${linkTo(fromFile, c.path)})\n`;
    } else {
      s += `${pad}- ${c.title}\n` + folderToc(c, fromFile, depth + 1);
    }
  }
  return s;
}
