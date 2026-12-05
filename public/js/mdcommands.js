// Markup commands — shared by any editor; no DOM (tested in Node).
// Field f: { value, selectionStart, selectionEnd, replace(start, end, text, selA?, selB?) } — positions in text with «\n».
import { linkAround, linkMarkup } from './shared/links.js';
import { inlineSpans, tr } from './mdtable.js';

function lineRange(f) {
  const v = f.value, s = f.selectionStart, e = f.selectionEnd;
  const start = v.lastIndexOf('\n', s - 1) + 1;
  let end = v.indexOf('\n', e > s && v[e - 1] === '\n' ? e - 1 : e);
  if (end === -1) end = v.length;
  return { start, end, lines: v.slice(start, end).split('\n') };
}

// ---------- list item indent (Tab / Shift+Tab, «Увеличить / Уменьшить отступ» buttons) ----------
const LIST_LINE = /^( *)([-*+]|\d{1,9}[.)])( +|$)/;
/** List item in a line: { ind — indent, content — where the item text starts } or null. */
function listItem(text) {
  const m = LIST_LINE.exec(text);
  return m ? { ind: m[1].length, content: m[1].length + m[2].length + Math.max(1, m[3].length) } : null;
}
const leadSpaces = (text) => /^ */.exec(text)[0].length;
/** An indented line that is not a list item — the text of an item (its continuation); it does not end the list. */
const continuation = (text, lead) => lead > 0 && !LIST_LINE.test(text);
/**
 * How to shift list items on lines first…last (0-based; line(i) — text of line i, count — number of lines): more — nest
 * into the item above, the indent goes exactly under the sibling's text (2 for «- », 3 for «1. »), as markdown requires;
 * otherwise — back to the parent's level. Sub-items and continuations of the last item move along.
 * Returns { first, end, delta } (delta 0 — nowhere to move: the first item of its level, or already at the top), or null —
 * the first line is not a list item.
 */
export function listShift(line, count, first, last, more) {
  const item = listItem(line(first));
  if (!item) return null;
  let target = more ? -1 : 0;
  for (let n = first - 1; n >= 0 && n > first - 500; n--) {
    const text = line(n);
    if (!text.trim()) continue;
    const it = listItem(text);
    if (!it) { if (!continuation(text, leadSpaces(text))) break; continue; } // continuation of an item's text — keep going up
    if (more ? it.ind === item.ind : it.ind < item.ind) { target = more ? it.content : it.ind; break; }
    if (it.ind < item.ind) break; // only the parent above: the first sub-item has nowhere to nest
  }
  if (target < 0 || target === item.ind) return { first, end: first, delta: 0 };
  const base = leadSpaces(line(last));
  let end = last;
  while (end + 1 < count) { // sub-items and continuations of the last item — lines with a larger indent
    const text = line(end + 1);
    if (!text.trim() || leadSpaces(text) <= base) break;
    end++;
  }
  return { first, end, delta: target - item.ind };
}
// ---------- numbers of ordered lists on a shift ----------
// In markdown a nested ordered list starts with the number of its first item: «3.» moved under «2.» shows «3.». So a
// shift renumbers: the list the items came to (a new nested one — from 1) and the rest of the list they left.
const OL = /^( *)(\d{1,9})([.)])(?= |$)/;
/**
 * listShift plus the edits of each line: { first, end, delta, ops: [{ line, shift, num: { from, to, text } | null }] } —
 * shift — spaces added (< 0 — removed) at the line start, num — the new number in place of from…to of the original line.
 * null — not a list item (as listShift).
 */
export function listShiftEdits(line, count, first, last, more) {
  const plan = listShift(line, count, first, last, more);
  if (!plan || !plan.delta) return plan && { ...plan, ops: [] };
  const shiftOf = (i) => (i < first || i > plan.end ? 0 : plan.delta > 0 ? plan.delta : -Math.min(-plan.delta, leadSpaces(line(i))));
  const after = (i) => { const t = line(i), s = shiftOf(i); return s > 0 ? ' '.repeat(s) + t : t.slice(-s); };
  const nums = new Map();
  /** Items of one list from line i0 on (the same indent and delimiter): numbers from start. */
  const renumber = (i0, start) => {
    const m0 = OL.exec(after(i0)), ind = m0[1].length;
    for (let i = i0, n = start; i < count && i < i0 + 5000; i++) {
      const t = after(i);
      if (!t.trim()) continue;
      const lead = leadSpaces(t);
      if (lead > ind || continuation(t, lead)) continue; // sub-items and continuations
      const m = lead === ind && OL.exec(t);
      if (!m || m[3] !== m0[3]) break;
      nums.set(i, n++);
    }
  };
  /** The first item of the list line i belongs to (going up over sub-items and blank lines). */
  const listStart = (i) => {
    const m0 = OL.exec(after(i)), ind = m0[1].length;
    let top = i;
    for (let j = i - 1; j >= 0 && j > i - 5000; j--) {
      const t = after(j);
      if (!t.trim()) continue;
      const lead = leadSpaces(t);
      if (lead > ind || continuation(t, lead)) continue;
      const m = lead === ind && OL.exec(t);
      if (!m || m[3] !== m0[3]) break;
      top = j;
    }
    return top;
  };
  const moved = OL.exec(line(first));
  if (moved) {
    // the list the items came to: a new nested one starts from 1, otherwise its numbering goes on
    const top = listStart(first);
    renumber(top, top === first ? (after(first).startsWith(' ') ? 1 : Number(moved[2])) : Number(OL.exec(after(top))[2]));
    // the rest of the list they left: right after the moved block, from the number of the item before it + 1
    const ind = moved[1].length;
    let prev = null;
    for (let j = first - 1; j >= 0 && j > first - 5000; j--) {
      const t = after(j);
      if (!t.trim()) continue;
      const lead = leadSpaces(t);
      if (lead > ind || continuation(t, lead)) continue;
      const m = lead === ind && OL.exec(t);
      if (m && m[3] === moved[3]) prev = Number(m[2]);
      break;
    }
    for (let i = plan.end + 1; i < count && i < plan.end + 5000; i++) {
      const t = after(i);
      if (!t.trim()) continue;
      const lead = leadSpaces(t);
      if (lead > ind || continuation(t, lead)) continue;
      const m = lead === ind && OL.exec(t);
      if (m && m[3] === moved[3]) renumber(i, prev != null ? prev + 1 : Number(moved[2]));
      break;
    }
  }
  const ops = [];
  const lines = new Set([...Array.from({ length: plan.end - first + 1 }, (_, k) => first + k), ...nums.keys()]);
  for (const i of [...lines].sort((a, b) => a - b)) {
    const m = OL.exec(line(i)), n = nums.get(i);
    const num = m && n != null && String(n) !== m[2] ? { from: m[1].length, to: m[1].length + m[2].length, text: String(n) } : null;
    const shift = shiftOf(i);
    if (shift || num) ops.push({ line: i, shift, num });
  }
  return { ...plan, ops };
}
/** Position col of a line after its edit op (spaces at the start, the number). */
function mapCol(op, col) {
  let c = col;
  if (op.num) { const { from, to, text } = op.num; c = c >= to ? c + text.length - (to - from) : c > from ? from + Math.min(c - from, text.length) : c; }
  return op.shift >= 0 ? c + op.shift : Math.max(0, c + op.shift);
}
/** Line text after its edit op. */
function applyOp(text, op) {
  let t = op.num ? text.slice(0, op.num.from) + op.num.text + text.slice(op.num.to) : text;
  t = op.shift > 0 ? ' '.repeat(op.shift) + t : t.slice(-op.shift);
  return t;
}
/** Line indices of the caret or selection: { first, last, lines }. */
function selLines(f) {
  const v = f.value, lines = v.split('\n');
  const at = (p) => v.slice(0, p).split('\n').length - 1;
  const s = f.selectionStart, e = f.selectionEnd;
  return { lines, first: at(s), last: at(e > s && v[e - 1] === '\n' ? e - 1 : e) };
}
/** Where the item under the caret can move: { more, less } (both false — not a list item or nowhere to go). */
export function indentInfo(f) {
  const { lines, first, last } = selLines(f), line = (i) => lines[i];
  const can = (more) => (listShift(line, lines.length, first, last, more)?.delta ?? 0) !== 0;
  return { more: can(true), less: can(false) };
}

const MARK = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )?/;
const LIST = { bullet: /^\s*[-*+] (?!\[[ xX]\] )/, ordered: /^\s*\d+[.)] /, task: /^\s*[-*+] \[[ xX]\] /, quote: /^\s*> / };
// Marks of one repeated sign («*», «**», «~~», «`») count by the whole run: «*» next to «**» is half of bold, not italic,
// so the button adds italic (***text***) instead of breaking bold. «***» is bold and italic together.
const runBack = (v, p, ch) => { let n = 0; while (p - n > 0 && v[p - n - 1] === ch) n++; return n; };
const runFwd = (v, p, ch) => { let n = 0; while (p + n < v.length && v[p + n] === ch) n++; return n; };
/** The run of n signs holds the mark a: exactly a, or «***» for «*» and «**». */
const holds = (a, n) => n === a.length || (a[0] === '*' && n === 3);
export const commands = {
  wrap(f, a, b = a, placeholder = tr('text')) {
    const v = f.value, s = f.selectionStart, e = f.selectionEnd, sel = v.slice(s, e);
    const run = a === b && /^(.)\1*$/.test(a) ? a[0] : null; // a mark of one repeated sign
    const inside = run ? holds(a, runFwd(sel, 0, run)) && holds(a, runBack(sel, sel.length, run)) && sel.length > 2 * runFwd(sel, 0, run)
      : sel.startsWith(a) && sel.endsWith(b);
    if (sel.length >= a.length + b.length && inside) return f.replace(s, e, sel.slice(a.length, sel.length - b.length), 0, sel.length - a.length - b.length);
    const around = run ? holds(a, runBack(v, s, run)) && holds(a, runFwd(v, e, run)) : v.slice(s - a.length, s) === a && v.slice(e, e + b.length) === b;
    if (around) return f.replace(s - a.length, e + b.length, sel, 0, sel.length);
    const inner = sel || placeholder;
    f.replace(s, e, a + inner + b, a.length, a.length + inner.length);
  },
  heading(f, n) {
    const { start, end, lines } = lineRange(f);
    const mark = n ? '#'.repeat(n) + ' ' : ''; // n = 0 — plain text: the heading mark is removed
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
    const sel = f.value.slice(f.selectionStart, f.selectionEnd).replace(/\n$/, ''), inner = sel || tr('code');
    if (sel.includes('\n') || sel === '') commands.block(f, '```\n' + inner + '\n```', 4, 4 + inner.length);
    else commands.wrap(f, '`', '`', tr('code'));
  },
  hr(f) { commands.block(f, '---'); },
  /**
   * Shift the list item under the caret (more — nest, otherwise out); numbers of ordered lists are fixed
   * (listShiftEdits). Not a list item — false, nothing changes.
   */
  indent(f, more) {
    const { lines, first, last } = selLines(f);
    const plan = listShiftEdits((i) => lines[i], lines.length, first, last, more);
    if (!plan) return false;
    if (!plan.ops.length) return true;
    const a = plan.ops[0].line, b = plan.ops[plan.ops.length - 1].line;
    const start = lines.slice(0, a).reduce((n, l) => n + l.length + 1, 0);
    const ops = new Map(plan.ops.map((op) => [op.line, op]));
    const block = lines.slice(a, b + 1), out = block.map((l, k) => (ops.has(a + k) ? applyOp(l, ops.get(a + k)) : l));
    // caret and selection stay on the same text: each position moves with the edit of its line
    const map = (p) => {
      let off = 0, outOff = 0;
      for (let k = 0; k < block.length; k++) {
        if (p - start <= off + block[k].length) { const op = ops.get(a + k); return outOff + (op ? mapCol(op, p - start - off) : p - start - off); }
        off += block[k].length + 1; outOff += out[k].length + 1;
      }
      return outOff - 1;
    };
    f.replace(start, start + block.join('\n').length, out.join('\n'), map(f.selectionStart), map(f.selectionEnd));
    return true;
  },
  /** Remove formatting x = { from, to, open, close } (positions in f.value): the text stays, selection on the same text. */
  unwrap(f, x) {
    const inner = f.value.slice(x.from + x.open, x.to - x.close);
    const at = (p) => Math.min(inner.length, Math.max(0, p - x.from - x.open));
    f.replace(x.from, x.to, inner, at(f.selectionStart), at(f.selectionEnd));
  },
  /** Link from the «Ссылка» dialog, in place of the selection or of the previous link from…to. Empty address leaves just the text. */
  setLink(f, text, href, from = f.selectionStart, to = f.selectionEnd, tail = '') {
    const out = href ? linkMarkup(text, href, tail) : text;
    f.replace(from, to, out, out.length);
  },
  insertLink(f, text, href) {
    const s = f.selectionStart, sel = f.value.slice(s, f.selectionEnd) || text;
    const out = `[${sel}](${href})`;
    f.replace(s, f.selectionEnd, out, out.length);
  },
  /** Ready markup at the caret: a single line — inline, several — as a separate block. */
  insert(f, text) {
    if (text.includes('\n')) return commands.block(f, text);
    f.replace(f.selectionStart, f.selectionEnd, text, text.length);
  },
  table(f, cols, rows) {
    const name = (i) => tr('Column {n}', { n: i + 1 });
    const head = `| ${Array.from({ length: cols }, (_, i) => name(i)).join(' | ')} |`;
    const sep = `| ${Array(cols).fill('---').join(' | ')} |`;
    const row = `| ${Array(cols).fill('  ').join(' | ')} |`;
    commands.block(f, [head, sep, ...Array(rows).fill(row)].join('\n'), 2, 2 + name(0).length);
  },
};

// ---------- formatting under the caret: what to highlight on the toolbar ----------

/** Formatting mark of a toolbar command: wrap('**') — b, wrap('*') — i, wrap('~~') — s, code — code; otherwise null. */
export const markOf = (name, args = []) => (name === 'code' ? 'code' : name === 'wrap' ? ({ '**': 'b', '*': 'i', '~~': 's' })[args[0]] ?? null : null);
/**
 * Caret or selection s…e inside formatting from…to. An empty caret must be strictly inside: at the edge (before the
 * opening marks or after the closing ones) typed text won't be formatted, so the button isn't highlighted either.
 */
export const covers = (x, s, e) => (s === e ? x.from < s && s < x.to : x.from <= s && e <= x.to);
/** Line formatting around the caret or selection: [{ tag, from, to, open, close }], positions in f.value. */
export function spansAt(f) {
  const v = f.value, s = f.selectionStart, e = f.selectionEnd, ls = v.lastIndexOf('\n', s - 1) + 1;
  let le = v.indexOf('\n', s);
  if (le === -1) le = v.length;
  if (e > le) return [];
  return inlineSpans(v.slice(ls, le)).map((x) => ({ ...x, from: x.from + ls, to: x.to + ls })).filter((x) => covers(x, s, e));
}
/** Lists and quote that the button will remove rather than add: all non-empty lines of the selection start this way. */
export function listKinds(f) {
  const filled = lineRange(f).lines.filter((l) => l.trim() !== '');
  return filled.length ? Object.keys(LIST).filter((k) => filled.every((l) => LIST[k].test(l))) : [];
}
/** All formatting under the caret for the toolbar: a Set of b, i, s, code, link, bullet, ordered, task, quote. */
export function marksAt(f, { lists = true } = {}) {
  return new Set([...spansAt(f).map((x) => (x.tag === 'a' ? 'link' : x.tag)), ...(lists ? listKinds(f) : [])]);
}
/**
 * A formatting button removes the formatting when the caret is already in it; an empty caret at the end of the formatted
 * text goes past the closing marks instead — the formatting ends, typing goes on without it. true — done (don't run the
 * command).
 */
export function unwrapActive(f, name, args) {
  const tag = markOf(name, args), x = tag && spansAt(f).find((y) => y.tag === tag);
  if (!x) return false;
  if (f.selectionStart === f.selectionEnd && f.selectionStart === x.to - x.close) f.replace(x.to, x.to, '', 0);
  else commands.unwrap(f, x);
  return true;
}

/**
 * What to show in the «Ссылка» dialog: { from, to, text, href, tail, exists }. Caret or selection inside a link — that
 * link (exists), the dialog edits it; otherwise selected text becomes the link text, and a selected address the address.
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
 * Images from the clipboard. If text was copied together with the image (Excel cells, a Word fragment), the text is
 * inserted — no images.
 */
export function clipboardImages(data) {
  if (!data || data.getData('text/plain').trim()) return [];
  return [...data.files].filter((f) => f.type.startsWith('image/'));
}

/** Toggle the task checkbox on a line: «[ ]» ⇄ «[x]». */
export function toggleTask(text, line) {
  const arr = text.split('\n');
  const m = /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])\]/.exec(arr[line] ?? '');
  if (!m) return text;
  arr[line] = `${m[1]}${m[2] === ' ' ? 'x' : ' '}${arr[line].slice(m[0].length - 1)}`;
  return arr.join('\n');
}
