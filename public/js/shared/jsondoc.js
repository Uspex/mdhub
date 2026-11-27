// JSON with positions (task 29): parsing into a tree whose nodes know where they are in the text, and edits that change
// only their own piece of the text — indents, key order and the rest of the file stay as they were. Formatting — a
// separate action. Shared module without DOM: the JSON tab (jsonview.js) and the tests use it.
//
// Node: { type: 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null', from, to, value? (primitives),
//         props? [{ key, keyFrom, keyTo, value: node }] (object), items? [node] (array) }.

/** Parse error: message — an English template (translated by the caller), pos — offset in the text. */
export class JsonError extends Error {
  constructor(message, pos, params) { super(message); this.pos = pos; this.params = params; }
}

const WS = new Set([' ', '\t', '\n', '\r']);
const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const STR = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;

/** Parse the whole text: the root node, or JsonError. A BOM at the start is skipped. */
export function parseJson(text) {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const ws = () => { while (i < text.length && WS.has(text[i])) i++; };
  // the text ran out where something else was expected — say so rather than what was expected
  const fail = (msg, at = i, params) => {
    throw new JsonError(at >= text.length && msg !== 'The file is empty' ? 'Unexpected end of the file' : msg, Math.min(at, text.length), params);
  };
  function string() {
    STR.lastIndex = i;
    const m = STR.exec(text);
    if (!m) {
      // find out what is wrong: an unclosed string, a bad escape or a control character
      let j = i + 1;
      while (j < text.length && text[j] !== '"') {
        if (text[j] === '\\') { if (!/["\\/bfnrtu]/.test(text[j + 1] ?? '') || (text[j + 1] === 'u' && !/^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6)))) fail('Invalid escape in a string', j); j += 2; continue; }
        if (text.charCodeAt(j) < 0x20) fail(text[j] === '\n' ? 'Unterminated string' : 'Control character in a string', j);
        j++;
      }
      fail('Unterminated string', i);
    }
    const from = i;
    i += m[0].length;
    return { type: 'string', from, to: i, value: JSON.parse(m[0]) };
  }
  function value(depth) {
    if (depth > 500) fail('Too deeply nested');
    ws();
    const c = text[i], from = i;
    if (c === '{') {
      i++;
      const props = [];
      ws();
      if (text[i] === '}') { i++; return { type: 'object', from, to: i, props }; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail(text[i] === '}' ? 'Extra comma before "}"' : 'Expected a property name in double quotes');
        const k = string();
        ws();
        if (text[i] !== ':') fail('Expected ":" after the property name');
        i++;
        const v = value(depth + 1);
        props.push({ key: k.value, keyFrom: k.from, keyTo: k.to, value: v });
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return { type: 'object', from, to: i, props }; }
        fail('Expected "," or "}"');
      }
    }
    if (c === '[') {
      i++;
      const items = [];
      ws();
      if (text[i] === ']') { i++; return { type: 'array', from, to: i, items }; }
      for (;;) {
        ws();
        if (text[i] === ']') fail('Extra comma before "]"');
        items.push(value(depth + 1));
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return { type: 'array', from, to: i, items }; }
        fail('Expected "," or "]"');
      }
    }
    if (c === '"') return string();
    if (text.startsWith('true', i)) { i += 4; return { type: 'boolean', from, to: i, value: true }; }
    if (text.startsWith('false', i)) { i += 5; return { type: 'boolean', from, to: i, value: false }; }
    if (text.startsWith('null', i)) { i += 4; return { type: 'null', from, to: i, value: null }; }
    NUM.lastIndex = i;
    const m = NUM.exec(text);
    if (m && m[0] !== '-') { i += m[0].length; return { type: 'number', from, to: i, value: Number(m[0]) }; }
    if (i >= text.length) fail(depth ? 'Unexpected end of the file' : 'The file is empty');
    fail('Expected a value');
  }
  const root = value(0);
  ws();
  if (i < text.length) fail('Unexpected text after the end of the data');
  return root;
}

/** Line and column (from 1) of an offset. */
export function lineCol(text, pos) {
  const before = text.slice(0, pos), line = before.split('\n').length;
  return { line, col: pos - before.lastIndexOf('\n') };
}

// ---------- paths ----------
/** A path is an array of keys (strings) and indices (numbers) from the root. */
export function nodeAt(root, path) {
  let n = root;
  for (const p of path) {
    if (!n) return null;
    if (n.type === 'object') n = n.props.find((x) => x.key === p)?.value ?? null;
    else if (n.type === 'array') n = n.items[p] ?? null;
    else return null;
  }
  return n;
}
/** Path as text: items[3].name, ["a b"].x — for «Скопировать путь» (Copy path). */
export function pathText(path) {
  let s = '';
  for (const p of path) s += typeof p === 'number' ? `[${p}]` : /^[A-Za-z_$][\w$]*$/.test(p) ? (s ? `.${p}` : p) : `[${JSON.stringify(p)}]`;
  return s || '$';
}
export const isArrayOfObjects = (n) => n?.type === 'array' && n.items.length > 0 && n.items.every((x) => x.type === 'object');

// ---------- edits: each returns one change { from, to, insert } to apply to the text ----------
const start = (e) => e.keyFrom ?? e.from;
const end = (e) => e.value?.to ?? e.to;
const entries = (c) => (c.type === 'object' ? c.props : c.items);

/** Indent unit of the file: a tab, or the smallest space indent of a line (2 by default). */
export function indentUnit(text) {
  if (/^\t+\S/m.test(text)) return '\t';
  let min = 0;
  for (const m of text.matchAll(/^( +)\S/gm)) if (!min || m[1].length < min) min = m[1].length;
  return ' '.repeat(min || 2);
}
const lineIndent = (text, pos) => /^[ \t]*/.exec(text.slice(text.lastIndexOf('\n', pos - 1) + 1))[0];

/** Replace a value with a JSON literal (already valid text). */
export const setValue = (node, literal) => ({ from: node.from, to: node.to, insert: literal });
/** Rename a key of an object property. */
export const renameKey = (prop, key) => ({ from: prop.keyFrom, to: prop.keyTo, insert: JSON.stringify(key) });

/** Remove entry i of an object or array together with its comma. */
export function removeAt(c, i) {
  const list = entries(c);
  if (list.length === 1) return { from: c.from + 1, to: c.to - 1, insert: '' };
  if (i < list.length - 1) return { from: start(list[i]), to: start(list[i + 1]), insert: '' };
  return { from: end(list[i - 1]), to: end(list[i]), insert: '' };
}

/**
 * Insert an entry at position i (to the end by default): key — for an object, literal — the value text. The separator
 * and indent are taken from the neighbours, so the new line looks like the others; an empty container gets the file's
 * indent unit (or stays on one line if the file is one line).
 */
export function insertAt(text, c, literal, { key = null, at = Infinity } = {}) {
  const list = entries(c), entry = (key != null ? `${JSON.stringify(key)}: ` : '') + literal;
  if (!list.length) {
    if (!text.includes('\n')) return { from: c.from + 1, to: c.to - 1, insert: entry };
    const ind = lineIndent(text, c.from);
    return { from: c.from + 1, to: c.to - 1, insert: `\n${ind}${indentUnit(text)}${entry}\n${ind}` };
  }
  const sep = list.length > 1 ? text.slice(end(list[0]), start(list[1])) : `,${text.slice(c.from + 1, start(list[0])) || ' '}`;
  if (at >= list.length) { const p = end(list[list.length - 1]); return { from: p, to: p, insert: sep + entry }; }
  const p = start(list[Math.max(0, at)]);
  return { from: p, to: p, insert: entry + sep };
}

/**
 * Swap entry i of an object or array with its neighbour (dir −1 — up, +1 — down): one change over both entries, the
 * separator between them stays as it was. null — there is no neighbour that way.
 */
export function moveEntry(text, c, i, dir) {
  const list = entries(c), j = i + dir;
  if (j < 0 || j >= list.length) return null;
  const [a, b] = j < i ? [list[j], list[i]] : [list[i], list[j]];
  const ta = text.slice(start(a), end(a)), tb = text.slice(start(b), end(b));
  return { from: start(a), to: end(b), insert: tb + text.slice(end(a), start(b)) + ta };
}

/** The literal of the same kind, but empty: for a new array element or table row. */
export function emptyLike(text, node) {
  switch (node?.type) {
    case 'number': return '0';
    case 'boolean': return 'false';
    case 'null': return 'null';
    case 'array': return '[]';
    case 'object': return `{${node.props.map((p) => `${JSON.stringify(p.key)}: ${emptyLike(text, p.value.type === 'object' || p.value.type === 'array' ? { type: p.value.type, props: [] } : p.value)}`).join(', ')}}`;
    default: return '""';
  }
}
/** A free key in an object: name, name_2, name_3… */
export function freeKey(obj, base) {
  const taken = new Set(obj.props.map((p) => p.key));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

/**
 * Text the user typed into a value field → JSON literal. keep — the type of the old value: a string stays a string, a
 * number must be a number (otherwise JsonError); for null and new values the type is guessed: number, true/false, null,
 * otherwise a string.
 */
export function literalOf(input, keep) {
  const s = input.trim();
  // an object or an array typed whole becomes one, whatever the old type was ({} and [] — empty ones)
  if (/^[[{]/.test(s)) { try { const n = parseJson(s); if (n.type === 'object' || n.type === 'array') return s; } catch { /* not JSON — goes on as text */ } }
  if (keep === 'string') return JSON.stringify(input);
  if (keep === 'number') {
    NUM.lastIndex = 0;
    const m = NUM.exec(s);
    if (!m || m[0] !== s) throw new JsonError('Not a number: {value}', 0, { value: s });
    return s;
  }
  if (keep === 'boolean') {
    if (s !== 'true' && s !== 'false') throw new JsonError('Expected true or false', 0);
    return s;
  }
  NUM.lastIndex = 0;
  const m = NUM.exec(s);
  if (m && m[0] === s && s !== '-') return s;
  if (s === 'true' || s === 'false' || s === 'null') return s;
  return JSON.stringify(input);
}
/** Change the type of a value: the content is kept where it makes sense. */
export function convertLiteral(node, to) {
  const v = node.value;
  switch (to) {
    case 'string': return JSON.stringify(node.type === 'string' ? v : node.type === 'object' || node.type === 'array' ? '' : String(v));
    case 'number': { const n = Number(v); return Number.isFinite(n) && node.type !== 'boolean' && v !== null && v !== '' ? String(n) : '0'; }
    case 'boolean': return node.type === 'boolean' ? String(v) : v === 'true' ? 'true' : 'false';
    case 'null': return 'null';
    case 'object': return '{}';
    default: return '[]';
  }
}

/**
 * Format the whole text: indent unit (by default — the file's own), one entry per line; literals are copied from the
 * text as they are (numbers are not rounded, escapes stay). Empty containers stay {} and []. The trailing newline is
 * kept as it was.
 */
export function formatJson(text, unit = indentUnit(text)) {
  const root = parseJson(text);
  const raw = (n) => text.slice(n.from, n.to);
  const out = (n, d) => {
    const list = entries(n) ?? [];
    if (n.type !== 'object' && n.type !== 'array') return raw(n);
    if (!list.length) return n.type === 'object' ? '{}' : '[]';
    const pad = unit.repeat(d + 1);
    const body = list.map((e) => pad + (n.type === 'object' ? `${text.slice(e.keyFrom, e.keyTo)}: ${out(e.value, d + 1)}` : out(e, d + 1)));
    return `${n.type === 'object' ? '{' : '['}\n${body.join(',\n')}\n${unit.repeat(d)}${n.type === 'object' ? '}' : ']'}`;
  };
  const bom = text.charCodeAt(0) === 0xfeff ? '﻿' : '';
  return bom + out(root, 0) + (/\n\s*$/.test(text) || !text.trim() ? '\n' : '');
}

/** Apply a change to text (for tests and the plain field). */
export const applyChange = (text, ch) => text.slice(0, ch.from) + ch.insert + text.slice(ch.to);
