// Manual merge of two versions without DOM (merge window, mergeview.js): the PC version A, the server version B and the
// result C — arrays of lines. The differences are blocks between common lines. Where a block lives in C is found anew
// after every edit through the common lines of A and C (and of B and C), so the result can be edited freely: a block line
// counts as taken when its text stands in the block's place in C.
import { diffArrays } from './linediff.js';

/**
 * → { hunks, start } or null (too different to compare). hunks — [{ id, a: [{ i, text }], b: [{ i, text }], aBefore,
 * aAfter, bBefore, bAfter }]: the block's lines in A and in B and the common lines around it (indexes; -1 / length —
 * the edge of the text). start — the result to begin with: only the common lines.
 */
export function mergeStart(A, B) {
  const d = diffArrays(A, B);
  if (!d) return null;
  const hunks = [], start = [];
  let ai = 0, bi = 0, cur = null;
  const close = () => { if (cur) { cur.aAfter = ai; cur.bAfter = bi; hunks.push(cur); cur = null; } };
  for (const x of d) {
    if (x.op === '=') { close(); start.push(x.text); ai++; bi++; continue; }
    cur ??= { id: hunks.length, a: [], b: [], aBefore: ai - 1, bBefore: bi - 1 };
    if (x.op === '-') cur.a.push({ i: ai++, text: x.text });
    else cur.b.push({ i: bi++, text: x.text });
  }
  close();
  return { hunks, start };
}

/** Index in X → index in C for the lines they share. null — too different. */
export function lineMap(X, C) {
  const d = diffArrays(X, C);
  if (!d) return null;
  const map = new Map();
  let x = 0, c = 0;
  for (const o of d) {
    if (o.op === '=') map.set(x++, c++);
    else if (o.op === '-') x++;
    else c++;
  }
  return map;
}

/** Where each block lives in C now: [{ from, to }] (lines [from, to) of C), or null when C is too different. */
export function regions(A, B, C, hunks) {
  const ma = lineMap(A, C), mb = lineMap(B, C);
  if (!ma || !mb) return null;
  const before = (map, k) => { for (; k >= 0; k--) if (map.has(k)) return map.get(k) + 1; return 0; };
  const after = (map, k, len) => { for (; k < len; k++) if (map.has(k)) return map.get(k); return C.length; };
  return hunks.map((h) => {
    const from = Math.max(before(ma, h.aBefore), before(mb, h.bBefore));
    const to = Math.min(after(ma, h.aAfter, A.length), after(mb, h.bAfter, B.length));
    return { from, to: Math.max(from, to) };
  });
}

/** Which lines of the block stand in its place in C, in order: → { a: [index in C | -1], b: [...] }. */
export function placed(C, region, h) {
  const used = new Set();
  const take = (lines) => {
    let p = region.from;
    return lines.map((l) => {
      let k = p;
      while (k < region.to && (C[k] !== l.text || used.has(k))) k++;
      if (k >= region.to) return -1;
      used.add(k); p = k + 1;
      return k;
    });
  };
  return { a: take(h.a), b: take(h.b) };
}

/**
 * Take a block line into C (side 'a' | 'b', n — its number in the block). It goes after the nearest earlier line of the
 * same side already taken; the first server line — after the PC lines. → the new C.
 */
export function takeLine(C, region, h, side, n) {
  const pos = placed(C, region, h);
  if (pos[side][n] >= 0) return C;
  const last = (arr) => arr.reduce((m, k) => Math.max(m, k), -1);
  let at = last(pos[side].slice(0, n));
  if (at < 0 && side === 'b') at = last(pos.a);
  at = at < 0 ? region.from : at + 1;
  return [...C.slice(0, at), h[side][n].text, ...C.slice(at)];
}

/** Take a block line out of C. → the new C. */
export function dropLine(C, region, h, side, n) {
  const k = placed(C, region, h)[side][n];
  return k < 0 ? C : [...C.slice(0, k), ...C.slice(k + 1)];
}

/** Take all lines of a side of block id. → the new C (the same when C is too different to place them). */
export function takeBlock(A, B, C, hunks, id, side) {
  const h = hunks[id];
  for (let n = 0; n < h[side].length; n++) {
    const r = regions(A, B, C, hunks);
    if (!r) return C;
    C = takeLine(C, r[id], h, side, n);
  }
  return C;
}
