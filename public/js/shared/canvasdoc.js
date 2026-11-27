// Canvas files (task 34) — JSON Canvas 1.0 (https://jsoncanvas.org/spec/1.0/) without DOM: reading, writing, ids,
// geometry of nodes and edges. The text of the file is the truth: the canvas tab parses it, changes the objects and writes
// the whole file back in one layout — one node or edge per line (the layout other canvas programs write), so diffs stay
// line by line. Fields MDhub does not know (in nodes, edges and at the top level) are kept as they were.

export const SIDES = ['top', 'right', 'bottom', 'left'];
/** Preset colors "1"–"6": red, orange, yellow, green, cyan, purple. */
export const PRESETS = { 1: '#e5534b', 2: '#e9973f', 3: '#e0c84f', 4: '#4fbf6a', 5: '#3fc6c6', 6: '#a882ff' };
export const MIN_W = 60, MIN_H = 40;

export class CanvasError extends Error {}

/** Text → { nodes, edges, rest } (rest — other top-level fields). An empty file is an empty canvas. */
export function parseCanvas(text) {
  if (!text.trim()) return { nodes: [], edges: [], rest: {} };
  const data = JSON.parse(text);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new CanvasError('A canvas file holds an object with "nodes" and "edges".');
  const { nodes = [], edges = [], ...rest } = data;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) throw new CanvasError('"nodes" and "edges" must be arrays.');
  return { nodes: nodes.filter(isObj), edges: edges.filter(isObj), rest };
}
const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

/** { nodes, edges, rest } → file text: tab indent, one node or edge per line, LF, a newline at the end. */
export function serializeCanvas(doc) {
  const list = (arr) => (arr.length ? `[\n${arr.map((x) => `\t\t${JSON.stringify(x)}`).join(',\n')}\n\t]` : '[]');
  const parts = [`\t"nodes":${list(doc.nodes)}`, `\t"edges":${list(doc.edges)}`,
    ...Object.entries(doc.rest ?? {}).map(([k, v]) => `\t${JSON.stringify(k)}:${JSON.stringify(v)}`)];
  return `{\n${parts.join(',\n')}\n}\n`;
}

/** A new id: 16 hex digits, not taken by any node or edge. */
export function newId(doc) {
  const taken = new Set([...doc.nodes, ...doc.edges].map((x) => x.id));
  for (;;) {
    const id = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (!taken.has(id)) return id;
  }
}

/** Node rectangle with numbers even when the file has strings or nothing. */
export function rect(n) {
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return { x: num(n.x, 0), y: num(n.y, 0), w: Math.max(1, num(n.width, 250)), h: Math.max(1, num(n.height, 60)) };
}
/** Bounding box of nodes: { x, y, w, h } or null. */
export function bounds(nodes) {
  if (!nodes.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of nodes) { const r = rect(n); x1 = Math.min(x1, r.x); y1 = Math.min(y1, r.y); x2 = Math.max(x2, r.x + r.w); y2 = Math.max(y2, r.y + r.h); }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}
/** Point in the middle of a node side. */
export function anchor(n, side) {
  const r = rect(n);
  if (side === 'top') return { x: r.x + r.w / 2, y: r.y };
  if (side === 'bottom') return { x: r.x + r.w / 2, y: r.y + r.h };
  if (side === 'left') return { x: r.x, y: r.y + r.h / 2 };
  return { x: r.x + r.w, y: r.y + r.h / 2 };
}
/** Side of a node facing a point (an edge without fromSide / toSide is drawn from the facing sides). */
export function sideToward(n, p) {
  const r = rect(n), dx = (p.x - (r.x + r.w / 2)) / r.w, dy = (p.y - (r.y + r.h / 2)) / r.h;
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'bottom' : 'top');
}
const center = (n) => { const r = rect(n); return { x: r.x + r.w / 2, y: r.y + r.h / 2 }; };
const NORMAL = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };

/**
 * Edge geometry: { a, b, c1, c2, mid } — ends, cubic Bézier control points and the middle of the curve (for the label).
 * to — a node or a free point { x, y, free: true } (while an edge is being drawn).
 */
export function edgeCurve(from, fromSide, to, toSide) {
  const free = to.free === true;
  const fs = SIDES.includes(fromSide) ? fromSide : sideToward(from, free ? to : center(to));
  const a = anchor(from, fs);
  const ts = free ? null : SIDES.includes(toSide) ? toSide : sideToward(to, a);
  const b = free ? { x: to.x, y: to.y } : anchor(to, ts);
  const d = Math.max(30, Math.min(160, Math.hypot(b.x - a.x, b.y - a.y) / 2.2));
  const c1 = { x: a.x + NORMAL[fs][0] * d, y: a.y + NORMAL[fs][1] * d };
  const c2 = ts ? { x: b.x + NORMAL[ts][0] * d, y: b.y + NORMAL[ts][1] * d } : { x: (c1.x + b.x) / 2, y: (c1.y + b.y) / 2 };
  const at = (t) => {
    const u = 1 - t;
    return { x: u * u * u * a.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * b.x, y: u * u * u * a.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * b.y };
  };
  return { a, b, c1, c2, mid: at(0.5), fromSide: fs, toSide: ts };
}

/** Color of a node or an edge: a preset "1"–"6" or #hex → CSS color; null — none or not recognized. */
export function colorOf(c) {
  if (c == null || c === '') return null;
  if (PRESETS[c]) return PRESETS[c];
  return /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(c)) ? String(c) : null;
}

/**
 * Copy of nodes (and edges between them) with new ids, shifted by dx, dy — for Ctrl+V and Ctrl+D.
 * Returns { nodes, edges } to append to doc.
 */
export function cloneInto(doc, nodes, edges, dx, dy) {
  const map = new Map(), outN = [], outE = [];
  const scratch = { nodes: [...doc.nodes], edges: [...doc.edges] };
  for (const n of nodes) {
    const c = structuredClone(n), r = rect(n);
    c.id = newId(scratch); c.x = Math.round(r.x + dx); c.y = Math.round(r.y + dy);
    map.set(n.id, c.id); scratch.nodes.push(c); outN.push(c);
  }
  for (const e of edges) {
    if (!map.has(e.fromNode) || !map.has(e.toNode)) continue;
    const c = structuredClone(e);
    c.id = newId(scratch); c.fromNode = map.get(e.fromNode); c.toNode = map.get(e.toNode);
    scratch.edges.push(c); outE.push(c);
  }
  return { nodes: outN, edges: outE };
}


/**
 * A file or folder moved from → to (paths from the project root): file cards pointing into it get the new path.
 * Returns the new text of the canvas or null — nothing to change (or the file is not a canvas).
 */
export function rewriteFilePaths(text, from, to) {
  let doc;
  try { doc = parseCanvas(text); } catch { return null; }
  let changed = false;
  for (const n of doc.nodes) {
    if (n.type !== 'file' || typeof n.file !== 'string') continue;
    if (n.file === from || n.file.startsWith(`${from}/`)) { n.file = to + n.file.slice(from.length); changed = true; }
  }
  return changed ? serializeCanvas(doc) : null;
}
