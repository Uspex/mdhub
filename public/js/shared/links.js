// Ссылки между файлами: обычные относительные markdown-ссылки [текст](путь.md).
import { dirname, normalize, relative, isInside } from './paths.js';

/** Диапазоны кода (``` блоки и `строчный код`) — в них ссылки не трогаем. */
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

/** Все локальные ссылки текста: [{start, end, path, tail, angle}] — start/end охватывают адрес внутри скобок. */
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
    try { decoded = decodeURI(p); } catch { /* оставляем как есть */ }
    out.push({ start, end: start + raw.length, path: decoded, tail: cut === -1 ? '' : target.slice(cut), angle });
  };
  const inline = /\]\(\s*(<[^>\n]*>|[^)\s]+)/g;
  let m;
  while ((m = inline.exec(text))) if (!inCode(m.index)) add(m.index + m[0].length - m[1].length, m[1]);
  const ref = /^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)/gm;
  while ((m = ref.exec(text))) if (!inCode(m.index)) add(m.index + m[0].length - m[1].length, m[1]);
  return out.sort((a, b) => a.start - b.start);
}

const encode = (p) => p.replace(/ /g, '%20');

/**
 * Переписать ссылки одного файла при перемещении from → to (файла или папки).
 * fileOld / fileNew — путь самого файла до и после (равны, если он не переезжал).
 * Возвращает новый текст или null, если ничего не изменилось.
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

/** Адрес ссылки из файла fromFile на target (оба — от корня проекта). */
export const linkTo = (fromFile, target) => encode(relative(dirname(fromFile), target));

// ---------- ссылка под курсором и её разметка (окно «Ссылка») ----------
const LINK = /(!?)\[((?:\\.|[^\]\\\n])*)\]\(\s*(<[^>\n]*>|[^)\s]*)([^)\n]*)\)/g;
/**
 * Ссылка [текст](адрес) в строке line, внутри которой лежит диапазон start…end: { from, to, text, href, tail } или null.
 * tail — то, что стоит после адреса (подпись в кавычках); картинки ![…](…) не в счёт.
 */
export function linkAround(line, start, end = start) {
  for (const m of line.matchAll(LINK)) {
    const from = m.index + m[1].length, to = m.index + m[0].length;
    if (m[1] || start < from || end > to) continue;
    return { from, to, text: m[2].replace(/\\([\[\]])/g, '$1'), href: m[3].replace(/^<|>$/g, ''), tail: m[4] };
  }
  return null;
}
/** Разметка ссылки. Скобки в тексте экранируются; адрес с пробелом или скобкой берётся в угловые скобки. */
export function linkMarkup(text, href, tail = '') {
  const label = text.replace(/\s*\n\s*/g, ' ').replace(/[\[\]]/g, '\\$&');
  return `[${label}](${/[\s()]/.test(href) ? `<${href}>` : href}${tail})`;
}
const FILE_EXT = /\.(md|txt|png|jpe?g|gif|webp|svg|pdf|json|html?|csv|zip)([#?].*)?$/i;
/** Адрес, набранный без «https://» (www.site.com, site.com/page), дополняется им; пути к файлам не трогаются. */
export function webHref(href) {
  href = href.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || /^[./#?]/.test(href) || FILE_EXT.test(href)) return href;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(href) ? `https://${href}` : href;
}

/** Оглавление папки: вложенный список ссылок в порядке дерева. node — узел дерева с children. */
export function folderToc(node, fromFile, depth = 0) {
  let s = '';
  for (const c of node.children || []) {
    if (c.type === 'asset' || c.extra) continue; // режим «Показывать все файлы»: в оглавление — только md и папки с ними
    const pad = '  '.repeat(depth);
    if (c.type === 'file') {
      if (c.path !== fromFile) s += `${pad}- [${c.title}](${linkTo(fromFile, c.path)})\n`;
    } else {
      s += `${pad}- ${c.title}\n` + folderToc(c, fromFile, depth + 1);
    }
  }
  return s;
}
