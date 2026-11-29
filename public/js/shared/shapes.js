// Canvas shapes (task 37) without DOM: the list of shapes in groups and the SVG path of a shape in a box of w × h pixels.
// A shape is a node of MDhub's own type "shape" (the format has none, other programs skip it):
// { type: "shape", shape: "<kind>", style: "outline" | "fill", strokeWidth, color, text? }.
// The path is built in real pixels of the box (not stretched by the SVG), so the outline keeps its thickness at any size;
// inset — half of the line, so the outline stays inside the box.

export const SHAPE_GROUPS = [
  { name: 'Basic', kinds: ['rect', 'rounded', 'ellipse', 'diamond', 'trapezoid', 'parallelogram', 'triangle', 'rightTriangle'] },
  { name: 'Polygons and stars', kinds: ['pentagon', 'hexagon', 'heptagon', 'octagon', 'star3', 'star4', 'star5', 'star6'] },
  { name: 'Arrows', kinds: ['arrow', 'notchedArrow', 'pentArrow', 'chevron'] },
  { name: 'Callouts', kinds: ['callout', 'roundCallout', 'ovalCallout', 'cloudCallout'] },
  { name: 'Symbols', kinds: ['lightning', 'check', 'cross', 'gear', 'heart'] },
];
export const SHAPE_NAMES = {
  rect: 'Rectangle', rounded: 'Rounded rectangle', ellipse: 'Ellipse', diamond: 'Diamond', trapezoid: 'Trapezoid',
  parallelogram: 'Parallelogram', triangle: 'Triangle', rightTriangle: 'Right triangle',
  pentagon: 'Pentagon', hexagon: 'Hexagon', heptagon: 'Heptagon', octagon: 'Octagon',
  star3: '3-point star', star4: '4-point star', star5: '5-point star', star6: '6-point star',
  arrow: 'Arrow', notchedArrow: 'Notched arrow', pentArrow: 'Pentagon arrow', chevron: 'Chevron',
  callout: 'Callout', roundCallout: 'Rounded callout', ovalCallout: 'Oval callout', cloudCallout: 'Cloud callout',
  lightning: 'Lightning', check: 'Check mark', cross: 'Cross', gear: 'Gear', heart: 'Heart',
};
export const SHAPE_KINDS = SHAPE_GROUPS.flatMap((g) => g.kinds);
/** Shapes that look right square: drawn by a click — a square, not a wide box. */
const SQUARE = new Set(['ellipse', 'diamond', 'triangle', 'rightTriangle', 'pentagon', 'hexagon', 'heptagon', 'octagon',
  'star3', 'star4', 'star5', 'star6', 'lightning', 'check', 'cross', 'gear', 'heart']);
/** The size of a shape drawn by a click (without dragging). */
export const defaultSize = (kind) => (SQUARE.has(kind) ? { w: 140, h: 140 } : kind === 'arrow' || kind === 'notchedArrow' || kind === 'pentArrow' || kind === 'chevron' ? { w: 200, h: 110 } : { w: 200, h: 130 });

const r1 = (v) => Math.round(v * 10) / 10;
const TAU = Math.PI * 2;

/** Points on a circle (start — at the top), then stretched to fill the unit box [0, 1]. */
function ring(radii, n, startDeg) {
  const pts = [];
  for (let i = 0; i < n * radii.length; i++) {
    const a = (startDeg * Math.PI) / 180 + (i * TAU) / (n * radii.length), r = radii[i % radii.length];
    pts.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return fit(pts);
}
function fit(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0 || 1, h = Math.max(...ys) - y0 || 1;
  return pts.map(([x, y]) => [(x - x0) / w, (y - y0) / h]);
}
const polygon = (n) => ring([1], n, n % 2 ? -90 : -90 + 180 / n);
const star = (n, inner) => ring([1, inner], n, -90);
const STAR_INNER = { star3: 0.28, star4: 0.4, star5: 0.42, star6: 0.58 };
const GON = { pentagon: 5, hexagon: 6, heptagon: 7, octagon: 8 };

/** SVG path of a shape in the box 0..w × 0..h, the outline inset by `inset` from the edges. Unknown kind — a rectangle. */
export function shapePath(kind, w, h, inset = 0) {
  const X = inset, Y = inset, W = Math.max(1, w - inset * 2), H = Math.max(1, h - inset * 2);
  const P = (u, v) => `${r1(X + u * W)},${r1(Y + v * H)}`;
  const A = (x, y) => `${r1(x)},${r1(y)}`; // absolute point (pixels)
  const poly = (pts) => `M${pts.map(([u, v]) => P(u, v)).join('L')}Z`;
  const abs = (pts) => `M${pts.map(([x, y]) => A(x, y)).join('L')}Z`;
  const m = Math.min(W, H);
  switch (kind) {
    case 'rounded': {
      const r = Math.min(m * 0.18, 24);
      return `M${A(X + r, Y)}H${r1(X + W - r)}A${r1(r)},${r1(r)} 0 0 1 ${A(X + W, Y + r)}V${r1(Y + H - r)}A${r1(r)},${r1(r)} 0 0 1 ${A(X + W - r, Y + H)}H${r1(X + r)}A${r1(r)},${r1(r)} 0 0 1 ${A(X, Y + H - r)}V${r1(Y + r)}A${r1(r)},${r1(r)} 0 0 1 ${A(X + r, Y)}Z`;
    }
    case 'ellipse': return ellipse(X + W / 2, Y + H / 2, W / 2, H / 2);
    case 'diamond': return poly([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]);
    case 'trapezoid': { const k = Math.min(0.25, (H * 0.5) / W); return poly([[k, 0], [1 - k, 0], [1, 1], [0, 1]]); }
    case 'parallelogram': { const k = Math.min(0.3, (H * 0.6) / W); return poly([[k, 0], [1, 0], [1 - k, 1], [0, 1]]); }
    case 'triangle': return poly([[0.5, 0], [1, 1], [0, 1]]);
    case 'rightTriangle': return poly([[0, 0], [1, 1], [0, 1]]);
    case 'pentagon': case 'hexagon': case 'heptagon': case 'octagon': return poly(polygon(GON[kind]));
    case 'star3': case 'star4': case 'star5': case 'star6': return poly(star(Number(kind.slice(4)), STAR_INNER[kind]));
    case 'arrow': case 'notchedArrow': {
      const hl = Math.min(W * 0.5, H * 0.75), sx = X + W - hl, t = Y + H * 0.28, b = Y + H * 0.72;
      const pts = [[X, t], [sx, t], [sx, Y], [X + W, Y + H / 2], [sx, Y + H], [sx, b], [X, b]];
      if (kind === 'notchedArrow') pts.push([X + Math.min(hl * 0.5, (W - hl) * 0.5), Y + H / 2]);
      return abs(pts);
    }
    case 'pentArrow': { const k = Math.min(W * 0.45, H * 0.5); return abs([[X, Y], [X + W - k, Y], [X + W, Y + H / 2], [X + W - k, Y + H], [X, Y + H]]); }
    case 'chevron': { const k = Math.min(W * 0.45, H * 0.5); return abs([[X, Y], [X + W - k, Y], [X + W, Y + H / 2], [X + W - k, Y + H], [X, Y + H], [X + k, Y + H / 2]]); }
    case 'callout': return `M${P(0, 0)}L${P(1, 0)}L${P(1, 0.78)}L${P(0.42, 0.78)}L${P(0.18, 1)}L${P(0.24, 0.78)}L${P(0, 0.78)}Z`;
    case 'roundCallout': {
      const bh = H * 0.78, r = Math.min(Math.min(W, bh) * 0.2, 24), R = r1(r);
      return `M${A(X + r, Y)}H${r1(X + W - r)}A${R},${R} 0 0 1 ${A(X + W, Y + r)}V${r1(Y + bh - r)}A${R},${R} 0 0 1 ${A(X + W - r, Y + bh)}H${r1(X + W * 0.42)}L${A(X + W * 0.18, Y + H)}L${A(X + W * 0.24, Y + bh)}H${r1(X + r)}A${R},${R} 0 0 1 ${A(X, Y + bh - r)}V${r1(Y + r)}A${R},${R} 0 0 1 ${A(X + r, Y)}Z`;
    }
    case 'ovalCallout': {
      const cx = X + W / 2, cy = Y + H * 0.42, rx = W / 2, ry = H * 0.42;
      const at = (deg) => A(cx + rx * Math.cos((deg * Math.PI) / 180), cy + ry * Math.sin((deg * Math.PI) / 180));
      return `M${at(100)}A${r1(rx)},${r1(ry)} 0 1 0 ${at(125)}L${A(X + W * 0.12, Y + H)}Z`;
    }
    case 'cloudCallout': return cloud(X, Y, W, H);
    case 'lightning': return poly([[0.58, 0], [0.12, 0.56], [0.44, 0.56], [0.3, 1], [0.88, 0.38], [0.56, 0.38], [0.8, 0]]);
    case 'check': return poly([[0, 0.56], [0.16, 0.4], [0.38, 0.62], [0.84, 0.08], [1, 0.24], [0.38, 0.92]]);
    case 'cross': {
      const t = 0.17;
      return poly([[0, t], [t, 0], [0.5, 0.5 - t], [1 - t, 0], [1, t], [0.5 + t, 0.5], [1, 1 - t], [1 - t, 1], [0.5, 0.5 + t], [t, 1], [0, 1 - t], [0.5 - t, 0.5]]);
    }
    case 'gear': return gear(X, Y, W, H);
    case 'heart': return `M${P(0.5, 0.24)}C${P(0.5, 0.08)} ${P(0.36, 0)} ${P(0.24, 0)}C${P(0.1, 0)} ${P(0, 0.12)} ${P(0, 0.3)}C${P(0, 0.56)} ${P(0.26, 0.76)} ${P(0.5, 1)}C${P(0.74, 0.76)} ${P(1, 0.56)} ${P(1, 0.3)}C${P(1, 0.12)} ${P(0.9, 0)} ${P(0.76, 0)}C${P(0.64, 0)} ${P(0.5, 0.08)} ${P(0.5, 0.24)}Z`;
    default: return poly([[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
}
function ellipse(cx, cy, rx, ry) {
  const a = `${r1(rx)},${r1(ry)}`;
  return `M${r1(cx - rx)},${r1(cy)}A${a} 0 1 0 ${r1(cx + rx)},${r1(cy)}A${a} 0 1 0 ${r1(cx - rx)},${r1(cy)}Z`;
}
/** A cloud: bumps (arcs bulging outward) around an ellipse, and two small bubbles towards the bottom left. */
function cloud(X, Y, W, H) {
  const cx = X + W / 2, cy = Y + H * 0.4, rx = W * 0.4, ry = H * 0.3, n = 9, pts = [];
  for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * TAU) / n; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
  let d = `M${r1(pts[0][0])},${r1(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % n], r = r1(Math.hypot(x2 - x1, y2 - y1) * 0.62);
    d += `A${r},${r} 0 0 1 ${r1(x2)},${r1(y2)}`;
  }
  const m = Math.min(W, H);
  return `${d}Z${ellipse(X + W * 0.22, Y + H * 0.86, m * 0.06, m * 0.06)}${ellipse(X + W * 0.1, Y + H * 0.96, m * 0.035, m * 0.035)}`;
}
/** A gear: 8 teeth and a hole in the middle (the path is drawn with fill-rule evenodd). */
function gear(X, Y, W, H) {
  const n = 8, pts = [], deg = Math.PI / 180;
  for (let i = 0; i < n; i++) {
    const a = (i * TAU) / n - Math.PI / 2;
    for (const [da, r] of [[-15, 0.76], [-9, 1], [9, 1], [15, 0.76]]) pts.push([Math.cos(a + da * deg) * r, Math.sin(a + da * deg) * r]);
  }
  const P = (x, y) => `${r1(X + ((x + 1) / 2) * W)},${r1(Y + ((y + 1) / 2) * H)}`;
  return `M${pts.map(([x, y]) => P(x, y)).join('L')}Z${ellipse(X + W / 2, Y + H / 2, W * 0.15, H * 0.15)}`;
}
