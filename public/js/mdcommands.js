// Команды разметки — общие для любого редактора; без DOM (проверяются тестами в Node).
// Поле f: { value, selectionStart, selectionEnd, replace(start, end, text, selA?, selB?) } — позиции в тексте с «\n».
import { linkAround, linkMarkup } from './shared/links.js';
import { inlineSpans } from './mdtable.js';

function lineRange(f) {
  const v = f.value, s = f.selectionStart, e = f.selectionEnd;
  const start = v.lastIndexOf('\n', s - 1) + 1;
  let end = v.indexOf('\n', e > s && v[e - 1] === '\n' ? e - 1 : e);
  if (end === -1) end = v.length;
  return { start, end, lines: v.slice(start, end).split('\n') };
}

const MARK = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )?/;
const LIST = { bullet: /^\s*[-*+] (?!\[[ xX]\] )/, ordered: /^\s*\d+[.)] /, task: /^\s*[-*+] \[[ xX]\] /, quote: /^\s*> / };
export const commands = {
  wrap(f, a, b = a, placeholder = 'текст') {
    const v = f.value, s = f.selectionStart, e = f.selectionEnd, sel = v.slice(s, e);
    if (sel.length >= a.length + b.length && sel.startsWith(a) && sel.endsWith(b)) return f.replace(s, e, sel.slice(a.length, sel.length - b.length), 0, sel.length - a.length - b.length);
    if (v.slice(s - a.length, s) === a && v.slice(e, e + b.length) === b) return f.replace(s - a.length, e + b.length, sel, 0, sel.length);
    const inner = sel || placeholder;
    f.replace(s, e, a + inner + b, a.length, a.length + inner.length);
  },
  heading(f, n) {
    const { start, end, lines } = lineRange(f);
    const mark = n ? '#'.repeat(n) + ' ' : ''; // n = 0 — обычный текст: значок заголовка снимается
    const out = lines.map((l) => { const m = l.match(/^(#{1,6})\s+/); const body = m ? l.slice(m[0].length) : l; return m && m[1].length === n ? body : mark + body; }).join('\n');
    lines.length === 1 ? f.replace(start, end, out, out.length) : f.replace(start, end, out, 0, out.length);
  },
  list(f, kind) {
    const { start, end, lines } = lineRange(f);
    const marker = (i) => ({ bullet: '- ', ordered: `${i + 1}. `, task: '- [ ] ', quote: '> ' })[kind];
    const test = LIST[kind];
    const filled = lines.filter((l) => l.trim() !== '');
    const off = filled.length > 0 && filled.every((l) => test.test(l));
    let i = 0;
    const text = lines.map((l) => {
      if (l.trim() === '' && lines.length > 1) return l;
      const m = l.match(MARK);
      return m[1] + (off ? '' : marker(i++)) + l.slice(m[0].length);
    }).join('\n');
    lines.length === 1 ? f.replace(start, end, text, text.length) : f.replace(start, end, text, 0, text.length);
  },
  block(f, text, selA, selB) {
    const v = f.value, s = f.selectionStart, e = f.selectionEnd;
    const before = v.slice(0, s), after = v.slice(e);
    const pre = s === 0 || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    const post = after === '' ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
    const body = text.replace(/\n+$/, '');
    f.replace(s, e, pre + body + post, pre.length + (selA ?? body.length), pre.length + (selB ?? selA ?? body.length));
  },
  code(f) {
    const sel = f.value.slice(f.selectionStart, f.selectionEnd).replace(/\n$/, '');
    if (sel.includes('\n') || sel === '') commands.block(f, '```\n' + (sel || 'код') + '\n```', 4, 4 + (sel || 'код').length);
    else commands.wrap(f, '`', '`', 'код');
  },
  hr(f) { commands.block(f, '---'); },
  /** Снять оформление x = { from, to, open, close } (позиции в f.value): остаётся текст, выделение — на том же тексте. */
  unwrap(f, x) {
    const inner = f.value.slice(x.from + x.open, x.to - x.close);
    const at = (p) => Math.min(inner.length, Math.max(0, p - x.from - x.open));
    f.replace(x.from, x.to, inner, at(f.selectionStart), at(f.selectionEnd));
  },
  /** Ссылка из окна «Ссылка»: на место выделения или вместо прежней ссылки from…to. Пустой адрес — остаётся один текст. */
  setLink(f, text, href, from = f.selectionStart, to = f.selectionEnd, tail = '') {
    const out = href ? linkMarkup(text, href, tail) : text;
    f.replace(from, to, out, out.length);
  },
  insertLink(f, text, href) {
    const s = f.selectionStart, sel = f.value.slice(s, f.selectionEnd) || text;
    const out = `[${sel}](${href})`;
    f.replace(s, f.selectionEnd, out, out.length);
  },
  /** Готовая разметка на место курсора: одна строка — в текст, несколько — отдельным блоком. */
  insert(f, text) {
    if (text.includes('\n')) return commands.block(f, text);
    f.replace(f.selectionStart, f.selectionEnd, text, text.length);
  },
  table(f, cols, rows) {
    const head = `| ${Array.from({ length: cols }, (_, i) => `Столбец ${i + 1}`).join(' | ')} |`;
    const sep = `| ${Array(cols).fill('---').join(' | ')} |`;
    const row = `| ${Array(cols).fill('  ').join(' | ')} |`;
    commands.block(f, [head, sep, ...Array(rows).fill(row)].join('\n'), 2, 2 + 'Столбец 1'.length);
  },
};

// ---------- оформление под курсором: что подсветить на панели ----------

/** Значок оформления команды панели: wrap('**') — b, wrap('*') — i, wrap('~~') — s, code — code; иначе null. */
export const markOf = (name, args = []) => (name === 'code' ? 'code' : name === 'wrap' ? ({ '**': 'b', '*': 'i', '~~': 's' })[args[0]] ?? null : null);
/**
 * Курсор или выделение s…e внутри оформления from…to. Пустой курсор — строго внутри: на краю (перед открывающими
 * значками или за закрывающими) набранное оформлено не будет, поэтому и кнопка не подсвечивается.
 */
export const covers = (x, s, e) => (s === e ? x.from < s && s < x.to : x.from <= s && e <= x.to);
/** Оформление строки вокруг курсора или выделения: [{ tag, from, to, open, close }], позиции — в f.value. */
export function spansAt(f) {
  const v = f.value, s = f.selectionStart, e = f.selectionEnd, ls = v.lastIndexOf('\n', s - 1) + 1;
  let le = v.indexOf('\n', s);
  if (le === -1) le = v.length;
  if (e > le) return [];
  return inlineSpans(v.slice(ls, le)).map((x) => ({ ...x, from: x.from + ls, to: x.to + ls })).filter((x) => covers(x, s, e));
}
/** Списки и цитата, которые кнопка снимет, а не поставит: так начинаются все непустые строки выделения. */
export function listKinds(f) {
  const filled = lineRange(f).lines.filter((l) => l.trim() !== '');
  return filled.length ? Object.keys(LIST).filter((k) => filled.every((l) => LIST[k].test(l))) : [];
}
/** Всё оформление под курсором для панели: Set из b, i, s, code, link, bullet, ordered, task, quote. */
export function marksAt(f, { lists = true } = {}) {
  return new Set([...spansAt(f).map((x) => (x.tag === 'a' ? 'link' : x.tag)), ...(lists ? listKinds(f) : [])]);
}
/** Кнопка оформления, когда курсор уже в нём, снимает его. true — сняли (команду выполнять не надо). */
export function unwrapActive(f, name, args) {
  const tag = markOf(name, args), x = tag && spansAt(f).find((y) => y.tag === tag);
  if (!x) return false;
  commands.unwrap(f, x);
  return true;
}

/**
 * Что показать в окне «Ссылка»: { from, to, text, href, tail, exists }. Курсор или выделение внутри ссылки — она сама
 * (exists), окно её правит; иначе выделенный текст становится текстом ссылки, а выделенный адрес — адресом.
 */
export function linkInfo(f) {
  const v = f.value, s = f.selectionStart, e = f.selectionEnd;
  const ls = v.lastIndexOf('\n', s - 1) + 1;
  let le = v.indexOf('\n', s);
  if (le === -1) le = v.length;
  const l = e <= le ? linkAround(v.slice(ls, le), s - ls, e - ls) : null;
  if (l) return { ...l, from: ls + l.from, to: ls + l.to, exists: true };
  const sel = v.slice(s, e).replace(/\s*\n\s*/g, ' ').trim();
  const isUrl = /^(https?:\/\/|www\.)\S+$/i.test(sel);
  return { from: s, to: e, text: isUrl ? '' : sel, href: isUrl ? sel : '', tail: '', exists: false };
}

/**
 * Картинки из буфера обмена. Если вместе с картинкой скопирован текст (ячейки Excel, фрагмент Word), вставляется
 * текст — картинок нет.
 */
export function clipboardImages(data) {
  if (!data || data.getData('text/plain').trim()) return [];
  return [...data.files].filter((f) => f.type.startsWith('image/'));
}

