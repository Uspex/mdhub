// Canvas tab (task 34): a .canvas file (JSON Canvas 1.0) as a board — cards (text, project files, links, groups),
// edges between them, freehand drawing, pan and zoom, mouse and fingers. The text of the file (the JSON as is) opens only
// to fix a broken file. The text is the single source of truth: every change on the board is written into it whole
// (shared/canvasdoc.js — one node or edge per line, unknown fields kept), the board is drawn from it again.
// Undo on the board — its own stack of texts, no depth limit; text edits made by hand start it anew.
// Drawings and shapes are nodes of MDhub's own types "drawing" and "shape" (the format has none): other programs skip them.
// Outwardly — the same shape as the editor (el, value, reset, focus, shown…), so main.js keeps it in the tab list.
import { h, showMenu, closeMenu, brokenImage } from './dom.js';
import { icon } from './toolbar.js';
import { t, tn } from './i18n.js';
import { prefs } from './settings.js';
import { formDialog } from './dialogs.js';
import * as C from './shared/canvasdoc.js';
import { parseJson, lineCol } from './shared/jsondoc.js';
import { renderMarkdown } from './mdpreview.js';
import { toggleTask, clipboardImages } from './mdcommands.js';
import { SHAPE_GROUPS, SHAPE_NAMES, SHAPE_KINDS, shapePath, defaultSize } from './shared/shapes.js';

const ZMIN = 0.1, ZMAX = 4, GRID = 24, CARD_W = 260, CARD_H = 120;
const RESIZE = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const LONG_PRESS = 550, DOUBLE_TAP = 320, INK = '#e6e6e6', W_MIN = 1, W_MAX = 100;
/** Where tree drags put the path (tree.js) — a file from the project, not files from the system. */
export const TREE_MIME = 'application/x-mdhub-path';
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v); return el; };
const COLOR_NAMES = { 1: 'Red', 2: 'Orange', 3: 'Yellow', 4: 'Green', 5: 'Cyan', 6: 'Purple' };
const clampZ = (z) => Math.min(ZMAX, Math.max(ZMIN, z));
const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const isImg = (p) => /\.(png|jpe?g|gif|webp|svg)$/i.test(p ?? '');
const fileIcon = (p) => (/\.json$/i.test(p) ? 'json' : /\.canvas$/i.test(p) ? 'canvas' : isImg(p) ? 'img' : /\.md$/i.test(p) ? 'md' : 'other');
const coarse = () => matchMedia('(pointer: coarse)').matches;
/** Markdown text of a file for a card: without the header (frontmatter); subpath «#Heading» — only that section. */
function section(text, subpath) {
  let s = text.replace(/^---\n[\s\S]*?\n---\n?/, '');
  const want = subpath?.startsWith('#') && !subpath.startsWith('#^') ? subpath.slice(1).trim().toLowerCase() : '';
  if (!want) return s;
  const lines = s.split('\n'), at = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, '').trim().toLowerCase() === want);
  if (at < 0) return s;
  const level = /^#+/.exec(lines[at])[0].length;
  let end = lines.findIndex((l, i) => i > at && /^#{1,6}\s/.test(l) && /^#+/.exec(l)[0].length <= level);
  if (end < 0) end = lines.length;
  return lines.slice(at, end).join('\n');
}
const r1 = (v) => Math.round(v * 10) / 10;
/** A shape as a toolbar icon (24 × 24): outline, or filled. */
function shapeIcon(kind, filled = false) {
  const svg = svgEl('svg', { viewBox: '0 0 24 24', class: `tico cv-shico${filled ? ' filled' : ''}` });
  svg.append(svgEl('path', { d: shapePath(kind, 24, 24, 3), 'fill-rule': 'evenodd' }));
  return svg;
}
/** Smooth path through points (quadratic curves through the middles). */
function inkPath(pts) {
  if (pts.length === 1) return `M${pts[0].x},${pts[0].y}l0.01,0`;
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) d += `Q${pts[i].x},${pts[i].y} ${r1((pts[i].x + pts[i + 1].x) / 2)},${r1((pts[i].y + pts[i + 1].y) / 2)}`;
  const l = pts[pts.length - 1];
  return `${d}L${l.x},${l.y}`;
}

/**
 * text — the file text; createText — the text field (jsontext-cm.js or jsontext-plain.js);
 * hooks: change() — the text changed; status() — redraw the status bar; viewKey — where to remember the view;
 * openLink(url) — a link in a card (relative to the canvas file); openFile(path), fileInfo(path) → { title, exists },
 * readFile(path) → Promise<text>, fileUrl(path), pickFile() → Promise<path | null> — project files (paths from its root).
 */
export function createCanvasTab(text, createText, hooks) {
  let doc = null, error = null, mode = 'canvas', placed = false, editing = null, selEdge = null, pending = null;
  let tool = 'select', penColor = '', penWidth = 4;
  let shapeKind = 'rect', shapeStyle = 'outline', shapeColor = '', shapeWidth = 4; // the shape tool: what the next shape is
  const view = { x: 0, y: 0, z: 1 }, sel = new Set(), undoStack = [], redoStack = [];
  let pointer = null; // the last pointer position over the board (world) — where Ctrl+V puts cards
  const saved = (() => { try { return JSON.parse(localStorage.getItem(hooks.viewKey) || 'null'); } catch { return null; } })();
  const txt = createText(text, { change: onText, caret: () => hooks.status() });
  const files = new Map(); // path → { at, text | null (no file), wait } — texts of md cards

  // ---------- toolbar ----------
  const keep = (e) => e.preventDefault();
  const btn = (ico, tip, fn, label = '', main = true) => h('button', { class: `tbtn${label ? ' wide' : ''}`, type: 'button', 'data-tip': tip, 'aria-label': label || tip, onmousedown: keep, onclick: fn },
    h('span', { class: 'tbox' }, icon(ico)), label ? h('span', { class: `tlabel${main ? ' keep' : ''}`, text: label }) : null);
  const group = (...kids) => h('div', { class: 'tgroup' }, ...kids);
  const tools = {
    select: btn('pointer', t('Select and move (V)'), () => setTool('select')),
    pen: btn('pen', t('Draw (P)'), () => setTool('pen')),
    eraser: btn('eraser', t('Eraser (E)'), () => setTool('eraser')),
    shape: h('button', { class: 'tbtn', type: 'button', 'data-tip': t('Shapes (S)'), 'aria-label': t('Shapes (S)'), onmousedown: keep, onclick: (e) => shapePicker(e.currentTarget) }, h('span', { class: 'tbox' })),
  };
  // «Группа» groups the selection; when only groups are selected, «Разгруппировать» stands in its place
  const groupBtn = btn('groupBox', t('Group'), () => addGroup(), t('Group'), false);
  const ungroupBtn = btn('ungroupBox', t('Ungroup'), () => ungroup(), t('Ungroup'), false);
  const pct = h('button', { class: 'iv-pct', type: 'button', 'data-tip': t('Actual size (key 1)'), onmousedown: keep, onclick: () => zoomTo(1) });
  const boardActs = group(btn('plus', t('Card'), () => addCard(), t('Card')), btn('fileCard', t('File from the project'), () => addFileFromPicker(), t('File'), false),
    btn('link', t('Link'), () => addLink(), t('Link'), false), groupBtn, ungroupBtn);
  const zoomActs = group(btn('minus', t('Zoom out (key −)'), () => zoomTo(view.z / 1.25)), pct, btn('plus', t('Zoom in (key +)'), () => zoomTo(view.z * 1.25)),
    btn('fit', t('Everything on screen (key 0)'), () => fitAll(), t('Fit'), false));
  const colorBtn = btn('palette', t('Color'), (e) => palette(e.currentTarget));
  const colorActs = group(colorBtn); // the color of the selection — next to the tools and the settings of shapes and lines
  const selActs = group(btn('trash', t('Delete'), () => removeSel()));
  // pen: color and thickness right on the panel
  /** Thickness of a line: a number field 1–100 px; the wheel over it — ±1 (Shift — ±10). get() — the current value. */
  function widthField(get, set) {
    const tip = t('Line thickness');
    const input = h('input', { class: 'cv-wfin', type: 'number', min: String(W_MIN), max: String(W_MAX), step: '1', 'aria-label': tip });
    const dot = h('span', { class: 'cv-wfdot' });
    const put = (v) => { const w = Math.round(Number(v)); if (Number.isFinite(w) && w >= W_MIN) set(Math.min(W_MAX, w)); };
    input.addEventListener('input', () => put(input.value));
    input.addEventListener('change', () => { put(input.value); input.value = String(get()); });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); input.value = String(get()); stage.focus({ preventScroll: true }); }
    });
    input.addEventListener('wheel', (e) => {
      e.preventDefault();
      const w = Math.min(W_MAX, Math.max(W_MIN, get() + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? 10 : 1)));
      set(w); input.value = String(w);
    }, { passive: false });
    const el = h('label', { class: 'cv-wf', 'data-tip': tip }, dot, input, h('span', { class: 'cv-wfpx', text: 'px' }));
    return { el, show(v) { if (document.activeElement !== input) input.value = String(v); dot.style.setProperty('--w', `${Math.max(2, Math.min(16, v))}px`); } };
  }
  /** Own color: the system color picker; live — follows the picker while it is open, otherwise only when it closes. */
  function customSw(set, live = true) {
    const tip = t('Custom color');
    const input = h('input', { class: 'cv-cpick', type: 'color', 'aria-label': tip });
    const el = h('label', { class: 'cv-sw custom', 'data-tip': tip }, input);
    if (live) input.addEventListener('input', () => set(input.value));
    input.addEventListener('change', () => set(input.value));
    return {
      el,
      show(c) {
        const hex = String(c ?? '').startsWith('#') ? C.colorOf(c) : null;
        el.classList.toggle('on', !!hex); el.classList.toggle('picked', !!hex);
        el.style.setProperty('--c', hex ?? 'transparent');
        if (hex?.length === 7) input.value = hex.toLowerCase();
      },
    };
  }
  const swatch = (c, name, pick) => h('button', { class: 'cv-sw small', type: 'button', 'data-c': c, 'data-tip': name, 'aria-label': name, style: `--c:${C.colorOf(c) ?? INK}`, onmousedown: keep, onclick: () => pick(c) });
  const swatches = (pick) => [swatch('', t('White'), pick), ...Object.entries(COLOR_NAMES).map(([c, name]) => swatch(c, t(name), pick))];
  // pen: color (for the tool) and thickness (the tool, or the selected drawings)
  const penPick = (c) => { penColor = c; renderPen(); };
  const penCustom = customSw(penPick);
  penCustom.el.classList.add('small');
  const penSwatches = h('span', { class: 'cv-pensw' }, swatches(penPick), penCustom.el);
  const penW = widthField(() => penWidthNow(), (w) => setPenWidth(w));
  const penActs = group(penSwatches, h('span', { class: 'tb-sep' }), penW.el);
  // shapes: outline or fill, color (for the tool; the selection — the «Цвет» button), thickness of the outline
  const styleBtn = (s, label) => h('button', { class: 'tbtn cv-st', type: 'button', 'data-s': s, 'data-tip': label, 'aria-label': label, onmousedown: keep, onclick: () => setShapeStyle(s) },
    h('span', { class: 'tbox' }, shapeIcon('rounded', s === 'fill')));
  const shapePick = (c) => { shapeColor = c; renderShapeActs(); };
  const shapeCustom = customSw(shapePick);
  shapeCustom.el.classList.add('small');
  const shapeSwatches = h('span', { class: 'cv-shsw' }, swatches(shapePick), shapeCustom.el);
  const shapeW = widthField(() => shapeWidthNow(), (w) => setShapeWidth(w));
  const shapeWidths = h('span', { class: 'cv-shw' }, h('span', { class: 'tb-sep' }), shapeW.el);
  const shapeActs = group(styleBtn('outline', t('Outline')), styleBtn('fill', t('Fill')), shapeSwatches, shapeWidths);
  // the text of the file opens only to fix a broken file (the error on the board); back — «Холст»
  const textActs = group(btn('canvas', t('Canvas'), () => setMode('canvas'), t('Canvas')), btn('braces', t('Format'), () => formatText(), t('Format')));
  // undo / redo: on the board — its stack, in the text — the text history; for the whole time the tab is open
  const undoBtn = btn('undo', t('Undo (Ctrl+Z)'), () => histStep(false)), redoBtn = btn('redo', t('Redo (Ctrl+Y)'), () => histStep(true));
  const histActs = group(undoBtn, redoBtn);
  const bar = h('div', { class: 'imgbar jv-bar' }, h('div', { class: 'tbar' }, histActs, group(tools.select, tools.pen, tools.eraser, tools.shape), colorActs, penActs, shapeActs, boardActs, selActs, zoomActs, textActs));

  // ---------- board ----------
  const edgesSvg = svgEl('svg', { class: 'cv-edges' });
  const nodesEl = h('div', { class: 'cv-nodes' });
  const labelsEl = h('div', { class: 'cv-labels' });
  const inkSvg = svgEl('svg', { class: 'cv-edges cv-inklayer' }); // the stroke being drawn — above everything
  const world = h('div', { class: 'cv-world' }, edgesSvg, nodesEl, labelsEl, inkSvg);
  const marquee = h('div', { class: 'cv-marquee', hidden: true });
  const emptyHint = h('div', { class: 'cv-empty', text: coarse() ? t('Double-tap to add a card') : t('Double-click to add a card') });
  const stage = h('div', { class: 'cv-stage', tabindex: '0' }, world, marquee, emptyHint);
  const errEl = h('div', { class: 'jv-pane jv-error' });
  const body = h('div', { class: 'jv-body' }, stage, errEl, txt.el);
  const el = h('div', { class: 'ed jsontab cvtab' }, bar, body);

  // ---------- text ⇄ board ----------
  function reparse() {
    try { doc = C.parseCanvas(txt.value); error = null; } catch (e) {
      doc = null; error = e;
      if (e instanceof SyntaxError) try { parseJson(txt.value); } catch (je) { error = je; } // the place of the error
    }
  }
  function onText() {
    hooks.change();
    undoStack.length = 0; redoStack.length = 0; // edited by hand in the text
    syncHist();
    if (mode === 'text') { hooks.status(); return; }
    reparse(); render();
  }
  /** Write the board into the text: mutate(doc) changes the objects, the file is rewritten in one layout. */
  let lastMerge = null;
  /** merge — a key: the same changes one after another (within a second) make one step of undo. */
  function commit(mutate, merge = null) {
    if (!doc) return;
    const before = txt.value;
    mutate?.(doc);
    const next = C.serializeCanvas(doc);
    if (next === before) { render(); return; }
    const now = Date.now();
    const same = merge && lastMerge?.key === merge && now - lastMerge.at < 1000 && undoStack.length;
    lastMerge = merge ? { key: merge, at: now } : null;
    if (!same) undoStack.push(before);
    redoStack.length = 0;
    setText(next);
  }
  function setText(next) {
    txt.reset(next);
    hooks.change();
    reparse();
    // what was selected but is gone (undo, deleted) is no longer selected
    for (const id of [...sel]) if (!nodeById(id)) sel.delete(id);
    if (selEdge && !doc?.edges.some((e) => e.id === selEdge)) selEdge = null;
    render();
  }
  function undo() { if (undoStack.length) { redoStack.push(txt.value); setText(undoStack.pop()); } }
  function redo() { if (redoStack.length) { undoStack.push(txt.value); setText(redoStack.pop()); } }
  /**
   * The «Отменить» / «Повторить» buttons. A card or label being typed is finished first: the typed text is the step
   * «Отменить» takes back; an empty draft just goes away; an edit without changes — the previous step is undone.
   */
  function histStep(forward) {
    if (mode === 'text') { if (forward) txt.redo(); else txt.undo(); syncHist(); return; }
    const ed = editing, depth = undoStack.length;
    if (ed) finishEdit();
    if (forward) redo();
    else if (!ed || undoStack.length > depth || !ed.draft) undo();
    syncHist();
  }
  function syncHist() {
    undoBtn.disabled = mode === 'text' ? !txt.canUndo : !undoStack.length && !editing;
    redoBtn.disabled = mode === 'text' ? !txt.canRedo : !redoStack.length;
  }
  function setMode(m) {
    if (editing) finishEdit();
    if (m === 'canvas') reparse();
    mode = m;
    render();
    focus();
  }
  function setTool(x) {
    if (editing) finishEdit();
    tool = x;
    if (x !== 'select') { sel.clear(); selEdge = null; }
    render();
    stage.focus({ preventScroll: true });
  }
  function formatText() {
    reparse();
    if (!doc) return;
    const next = C.serializeCanvas(doc), cur = txt.value;
    if (next !== cur) txt.apply({ from: 0, to: cur.length, insert: next });
  }
  const nodeById = (id) => doc?.nodes.find((n) => n.id === id);
  const errorText = () => {
    if (!error) return '';
    if (error.pos != null) { const { line, col } = lineCol(txt.value, error.pos); return t('JSON error: line {line}, col {col} — {msg}', { line, col, msg: t(error.message, error.params) }); }
    return t(error.message);
  };

  // ---------- drawing the board ----------
  function render() {
    const board = mode === 'canvas', showErr = board && !!error;
    errEl.hidden = !showErr;
    stage.hidden = !board || showErr;
    txt.el.hidden = board;
    for (const [k, b] of Object.entries(tools)) { b.classList.toggle('on', k === tool); b.setAttribute('aria-pressed', String(k === tool)); }
    tools.select.parentElement.hidden = boardActs.hidden = zoomActs.hidden = !board || showErr;
    penActs.hidden = !board || showErr || !(tool === 'pen' || (tool === 'select' && doc && selDrawings().length));
    shapeActs.hidden = !board || showErr || !(tool === 'shape' || (tool === 'select' && doc && selShapes().length));
    selActs.hidden = colorActs.hidden = !board || showErr || !(sel.size || selEdge);
    const groupsOnly = onlyGroups();
    groupBtn.hidden = groupsOnly; ungroupBtn.hidden = !groupsOnly;
    textActs.hidden = board;
    syncHist();
    stage.dataset.tool = tool;
    renderPen(); renderShapeActs();
    if (!board) txt.shown();
    if (showErr) renderError();
    else if (board && doc) {
      if (editing && (editing.id ? !nodeById(editing.id) : !doc.edges.some((e) => e.id === editing.edge))) editing = null; // gone: the file changed on disk
      if (!placed) place();
      renderNodes(); renderEdges(); applyView();
      emptyHint.hidden = doc.nodes.length > 0;
    }
    hooks.status();
  }
  function renderPen() {
    for (const b of penActs.querySelectorAll('button.cv-sw')) b.classList.toggle('on', b.dataset.c === penColor);
    penCustom.show(penColor);
    penSwatches.hidden = tool !== 'pen';
    penW.show(penWidthNow());
  }
  const selDrawings = () => doc.nodes.filter((n) => sel.has(n.id) && n.type === 'drawing');
  const penWidthNow = () => (tool === 'pen' ? penWidth : Number(doc && selDrawings()[0]?.strokeWidth) || 4);
  function setPenWidth(w) {
    if (tool === 'pen') { penWidth = w; return renderPen(); }
    commit(() => { for (const n of selDrawings()) n.strokeWidth = w; }, `w:${[...sel].join()}`);
  }
  /** The shape panel: the tool's settings, or those of the first selected shape. */
  function renderShapeActs() {
    tools.shape.firstChild.replaceChildren(shapeIcon(shapeKind));
    const first = tool === 'shape' ? null : doc && selShapes()[0];
    const style = first ? (first.style === 'fill' ? 'fill' : 'outline') : shapeStyle;
    for (const b of shapeActs.querySelectorAll('.cv-st')) b.classList.toggle('on', b.dataset.s === style);
    for (const b of shapeActs.querySelectorAll('button.cv-sw')) b.classList.toggle('on', b.dataset.c === shapeColor);
    shapeCustom.show(shapeColor);
    shapeW.show(shapeWidthNow());
    shapeSwatches.hidden = tool !== 'shape';
    shapeWidths.hidden = style === 'fill';
  }
  const selShapes = () => doc.nodes.filter((n) => sel.has(n.id) && n.type === 'shape');
  function setShapeStyle(s) {
    if (tool === 'shape') { shapeStyle = s; return renderShapeActs(); }
    commit(() => { for (const n of selShapes()) { if (s === 'fill') n.style = 'fill'; else { delete n.style; if (!n.strokeWidth) n.strokeWidth = shapeWidth; } } });
  }
  const shapeWidthNow = () => (tool === 'shape' ? shapeWidth : Number(doc && selShapes()[0]?.strokeWidth) || 4);
  function setShapeWidth(w) {
    if (tool === 'shape') { shapeWidth = w; return renderShapeActs(); }
    commit(() => { for (const n of selShapes()) n.strokeWidth = w; }, `w:${[...sel].join()}`);
  }
  function renderError() {
    errEl.replaceChildren(h('div', { class: 'jv-errbox' }, h('div', { text: errorText() }),
      h('button', { class: 'tb accent', text: error.pos != null ? t('Go to the error') : t('Open the text'), onclick: () => { setMode('text'); if (error?.pos != null) txt.select(error.pos); } })));
  }
  function renderNodes() {
    nodesEl.replaceChildren(...doc.nodes.map((n) => nodeEl(n)));
  }
  const KNOWN = ['text', 'file', 'link', 'group', 'drawing', 'shape'];
  function nodeEl(n) {
    const r = C.rect(n), col = C.colorOf(n.color), type = KNOWN.includes(n.type) ? n.type : 'other';
    const box = h('div', { class: `cv-node cv-${type}${sel.has(n.id) ? ' sel' : ''}${col ? ' colored' : ''}${type === 'shape' && n.style === 'fill' ? ' filled' : ''}`, 'data-id': n.id,
      style: `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;${col ? `--c:${col};` : ''}` });
    if (type === 'shape') box.append(shapeSvg(n, r));
    if (editing?.id === n.id) box.append(editing.area);
    else if (type === 'shape') { if (n.text) box.append(h('div', { class: 'cv-stext' }, renderMarkdown(String(n.text)))); }
    else if (type === 'text') box.append(h('div', { class: 'cv-body' }, renderMarkdown(String(n.text ?? ''), { onToggle: (line) => commit(() => { const m = nodeById(n.id); m.text = toggleTask(String(m.text ?? ''), line); }) })));
    else if (type === 'file') box.append(...fileCard(n));
    else if (type === 'link') box.append(linkCard(n));
    else if (type === 'group') { if (n.label) box.append(h('div', { class: 'cv-glabel', text: n.label })); }
    else if (type === 'drawing') box.append(drawingSvg(n, r));
    else box.append(h('div', { class: 'cv-body cv-other', text: String(n.type ?? '?') }));
    if (type !== 'drawing') for (const s of C.SIDES) box.append(h('div', { class: `cv-dot ${s}`, 'data-side': s }));
    // size — by any edge and corner (the middles of the sides are the points of edges); the selected card shows the corner
    if (tool === 'select') for (const d of RESIZE) box.append(h('div', { class: `cv-rz ${d}`, 'data-dir': d }));
    // the handle to move the card — above its top right corner; works while the card is being typed too
    if (tool === 'select' && type !== 'drawing') box.append(h('div', { class: 'cv-grip', 'data-tip': t('Move') }));
    return box;
  }
  /** A project file: the title from the tree; md — its text formatted, an image — the image itself. */
  function fileCard(n) {
    const path = String(n.file ?? ''), info = hooks.fileInfo?.(path) ?? { title: path, exists: true };
    const head = h('div', { class: 'cv-fhead' }, h('span', { class: `ico ${fileIcon(path)}` }), h('span', { class: 'cv-ftitle', text: `${info.title}${n.subpath ?? ''}`, 'data-tip': path }));
    if (isImg(path)) {
      const img = h('img', { class: 'cv-fimg', src: hooks.fileUrl?.(path), alt: info.title, draggable: 'false' });
      img.onerror = () => brokenImage(img, h('div', { class: 'cv-body cv-missing', text: t('No file: {path}', { path }) }));
      return [head, h('div', { class: 'cv-fimgbox' }, img)];
    }
    if (!info.exists) return [head, h('div', { class: 'cv-body cv-missing', text: t('No file: {path}', { path }) })];
    if (!/\.md$/i.test(path)) return [head];
    const bodyEl = h('div', { class: 'cv-body cv-fbody' });
    const f = fileText(path);
    if (f.text != null) bodyEl.append(renderMarkdown(section(f.text, n.subpath)));
    else if (f.missing) bodyEl.replaceChildren(h('span', { class: 'cv-missing', text: t('No file: {path}', { path }) }));
    return [head, bodyEl];
  }
  /** Text of an md file for cards: from the cache (5 s), otherwise loaded — the card is drawn again when it comes. */
  function fileText(path) {
    const c = files.get(path);
    if (c && (c.wait || Date.now() - c.at < 5000)) return c;
    const entry = { at: Date.now(), text: c?.text ?? null, missing: false, wait: true };
    files.set(path, entry);
    Promise.resolve(hooks.readFile?.(path)).then((s) => { entry.text = s ?? null; }, () => { entry.text = null; entry.missing = true; }).finally(() => {
      entry.wait = false; entry.at = Date.now();
      if (entry.text !== c?.text || entry.missing !== !!c?.missing) redrawFile(path);
    });
    return entry;
  }
  function redrawFile(path) {
    if (!doc || mode !== 'canvas') return;
    for (const n of doc.nodes) {
      if (n.type !== 'file' || n.file !== path || editing?.id === n.id) continue;
      nodesEl.querySelector(`[data-id="${CSS.escape(n.id)}"]`)?.replaceWith(nodeEl(n));
    }
  }
  function linkCard(n) {
    const url = String(n.url ?? '');
    let host = url;
    try { host = new URL(url).host || url; } catch { /* not a full address — shown as is */ }
    return h('div', { class: 'cv-body cv-linkbox' }, h('span', { class: 'cv-lhost', text: host }), h('span', { class: 'cv-lurl', text: url }));
  }
  function drawingSvg(n, r) {
    const [, , vw = r.w, vh = r.h] = String(n.viewBox ?? '').split(/\s+/).map(Number);
    const k = Math.sqrt((vw * vh) / (r.w * r.h)) || 1; // a stretched drawing keeps the thickness of its line
    const svg = svgEl('svg', { class: 'cv-ink', viewBox: `0 0 ${vw} ${vh}`, preserveAspectRatio: 'none' });
    const w = (Number(n.strokeWidth) || 4) * k;
    svg.append(svgEl('path', { class: 'hit', d: n.path ?? '', 'stroke-width': Math.max(w, 14 * k) }), svgEl('path', { class: 'ink', d: n.path ?? '', 'stroke-width': w }));
    return svg;
  }
  /** A shape in its box: the path in real pixels (the outline keeps its thickness when the shape is stretched). */
  function shapeSvg(n, r) {
    const fill = n.style === 'fill', w = Number(n.strokeWidth) || 4;
    const svg = svgEl('svg', { class: 'cv-shp', viewBox: `0 0 ${r.w} ${r.h}` });
    svg.append(svgEl('path', { class: fill ? 'fill' : 'line', d: shapePath(SHAPE_KINDS.includes(n.shape) ? n.shape : 'rect', r.w, r.h, fill ? 0 : w / 2), 'stroke-width': fill ? null : w, 'fill-rule': 'evenodd' }));
    return svg;
  }
  /** Ends of an arrow: the tip at b, coming from the direction of p. */
  function arrow(b, p, cls) {
    let dx = b.x - p.x, dy = b.y - p.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    const L = 12, W = 5.5, bx = b.x - dx * L, by = b.y - dy * L;
    return svgEl('polygon', { class: cls, points: `${b.x},${b.y} ${bx - dy * W},${by + dx * W} ${bx + dy * W},${by - dx * W}` });
  }
  function renderEdges() {
    const map = new Map(doc.nodes.map((n) => [n.id, n]));
    const out = [], labels = [];
    for (const e of doc.edges) {
      const a = map.get(e.fromNode), b = map.get(e.toNode);
      if (!a || !b) continue;
      const g = C.edgeCurve(a, e.fromSide, b, e.toSide), col = C.colorOf(e.color);
      const d = `M${g.a.x},${g.a.y} C${g.c1.x},${g.c1.y} ${g.c2.x},${g.c2.y} ${g.b.x},${g.b.y}`;
      const grp = svgEl('g', { class: `cv-edge${e.id === selEdge ? ' sel' : ''}`, 'data-id': e.id, style: col ? `--c:${col}` : null });
      grp.append(svgEl('path', { class: 'hit', d }), svgEl('path', { class: 'line', d }));
      if ((e.toEnd ?? 'arrow') === 'arrow') grp.append(arrow(g.b, g.c2.x === g.b.x && g.c2.y === g.b.y ? g.a : g.c2, 'head'));
      if (e.fromEnd === 'arrow') grp.append(arrow(g.a, g.c1.x === g.a.x && g.c1.y === g.a.y ? g.b : g.c1, 'head'));
      out.push(grp);
      if (e.label || editing?.edge === e.id) {
        const lab = editing?.edge === e.id ? editing.box : h('div', { class: `cv-elabel${e.id === selEdge ? ' sel' : ''}`, 'data-id': e.id, text: e.label });
        lab.style.left = `${g.mid.x}px`; lab.style.top = `${g.mid.y}px`;
        labels.push(lab);
      }
      // the selected edge: its ends can be taken off and put onto another card; without a label — «Подпись» in the middle
      if (e.id === selEdge && tool === 'select' && e.id !== movingEnd) {
        const end = (which, p) => h('div', { class: 'cv-eend', 'data-id': e.id, 'data-end': which, 'data-tip': t('Drag onto another card'), style: `left:${p.x}px;top:${p.y}px` });
        labels.push(end('from', g.a), end('to', g.b));
        if (!e.label && editing?.edge !== e.id) labels.push(h('button', { class: 'cv-eadd', type: 'button', 'data-id': e.id, text: t('Label'), style: `left:${g.mid.x}px;top:${g.mid.y}px` }));
      }
    }
    if (pending) out.push(pending);
    edgesSvg.replaceChildren(...out);
    labelsEl.replaceChildren(...labels);
  }

  // ---------- view: pan and zoom ----------
  const size = () => ({ w: stage.clientWidth, h: stage.clientHeight });
  function applyView() {
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.z})`;
    stage.style.backgroundSize = `${GRID * view.z}px ${GRID * view.z}px`;
    stage.style.backgroundPosition = `${view.x}px ${view.y}px`;
    pct.textContent = `${Math.round(view.z * 100)}%`;
    remember();
  }
  /** The first look: the place remembered for this file, otherwise everything fitted. Needs the board's size. */
  function place() {
    const { w, h: ht } = size();
    if (!w || !ht) return;
    placed = true;
    if (saved && Number.isFinite(saved.cx) && Number.isFinite(saved.cy) && Number.isFinite(saved.z)) {
      view.z = clampZ(saved.z); view.x = w / 2 - saved.cx * view.z; view.y = ht / 2 - saved.cy * view.z;
    } else fitAll(false);
  }
  function fitAll(apply = true) {
    const { w, h: ht } = size(), b = doc && C.bounds(doc.nodes);
    if (!w) return;
    if (!b) { view.z = 1; view.x = w / 2; view.y = ht / 2; } else {
      const pad = w < 500 ? 16 : 48;
      view.z = clampZ(Math.min((w - pad * 2) / b.w, (ht - pad * 2) / b.h, 1));
      view.x = w / 2 - (b.x + b.w / 2) * view.z; view.y = ht / 2 - (b.y + b.h / 2) * view.z;
    }
    if (apply) applyView();
  }
  function zoomTo(z, cx, cy) {
    const r = stage.getBoundingClientRect();
    const px = cx == null ? r.width / 2 : cx - r.left, py = cy == null ? r.height / 2 : cy - r.top;
    const nz = clampZ(z), k = nz / view.z;
    view.x = px - (px - view.x) * k; view.y = py - (py - view.y) * k; view.z = nz;
    applyView();
  }
  function toWorld(cx, cy) { const r = stage.getBoundingClientRect(); return { x: (cx - r.left - view.x) / view.z, y: (cy - r.top - view.y) / view.z }; }
  const viewCenter = () => { const { w, h: ht } = size(); return { x: (w / 2 - view.x) / view.z, y: (ht / 2 - view.y) / view.z }; };
  let rememberTimer = 0;
  function remember() {
    if (!placed) return;
    clearTimeout(rememberTimer);
    rememberTimer = setTimeout(() => {
      const c = viewCenter();
      try { localStorage.setItem(hooks.viewKey, JSON.stringify({ cx: c.x, cy: c.y, z: view.z })); } catch { /* storage unavailable */ }
    }, 400);
  }

  // ---------- selection ----------
  function select(ids, edge = null) {
    sel.clear();
    for (const id of ids) sel.add(id);
    selEdge = edge;
    render();
  }
  const selectedNodes = () => doc.nodes.filter((n) => sel.has(n.id));

  // ---------- pointer: mouse, pen and fingers ----------
  let action = null; // the gesture in progress: { cancel() }
  /** Follow the pointer from e: move(dx, dy, ev) after 3px of movement, up(moved, ev) on release; cancel — neither. */
  function track(e, move, up, cancelled) {
    const sx = e.clientX, sy = e.clientY, slop = e.pointerType === 'touch' ? 8 : 3;
    let moved = false;
    const mv = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < slop) return;
      moved = true;
      clearTimeout(pressTimer);
      move(dx, dy, ev);
    };
    const off = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); if (action === me) action = null; };
    const end = (ev) => { if (ev.pointerId !== e.pointerId) return; off(); up(moved, ev); };
    const me = { cancel: () => { off(); cancelled?.(); } };
    action = me;
    addEventListener('pointermove', mv); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }
  const fingers = new Map(); // touch pointers on the board: id → { x, y }
  let pinch = null, pressTimer = 0, lastTap = null, lastType = 'mouse';
  stage.addEventListener('pointermove', (e) => {
    pointer = toWorld(e.clientX, e.clientY);
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && fingers.size >= 2) {
      const [a, b] = [...fingers.values()], d = Math.hypot(a.x - b.x, a.y - b.y) || 1, m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const z = clampZ(pinch.z * d / pinch.d), r = stage.getBoundingClientRect();
      // the point of the board under the fingers' middle at the start stays under their middle now
      view.z = z; view.x = m.x - r.left - pinch.wx * z; view.y = m.y - r.top - pinch.wy * z;
      applyView();
    }
  });
  const lift = (e) => { clearTimeout(pressTimer); fingers.delete(e.pointerId); if (fingers.size < 2) pinch = null; };
  addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
  stage.addEventListener('pointerdown', (e) => {
    lastType = e.pointerType;
    if (editing && (editing.area?.contains(e.target) || editing.box?.contains(e.target))) return; // typing in a card or a label
    if (e.pointerType === 'touch') {
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (fingers.size === 2) { // two fingers — pan and zoom; what the first one started is dropped
        clearTimeout(pressTimer);
        action?.cancel();
        const [a, b] = [...fingers.values()], r = stage.getBoundingClientRect(), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: view.z, wx: (m.x - r.left - view.x) / view.z, wy: (m.y - r.top - view.y) / view.z };
        return;
      }
      if (fingers.size > 2) return;
    }
    // the card being typed: its edge or point is taken — the card stays even empty, and after resizing typing goes on
    let reEdit = null;
    if (editing?.id && e.target.closest?.('.cv-rz, .cv-dot, .cv-grip')?.closest('.cv-node')?.dataset.id === editing.id) {
      editing.draft = false;
      if (e.target.closest('.cv-rz, .cv-grip') && !editing.group) reEdit = editing.id;
    }
    if (editing) finishEdit();
    if (e.button === 2) return; // the menu — on contextmenu
    stage.focus({ preventScroll: true });
    closePalette();
    if (e.button === 1) { e.preventDefault(); return pan(e); }
    if (e.button !== 0 || !doc) return;
    if (tool === 'pen') return draw(e);
    if (tool === 'eraser') return erase(e);
    if (tool === 'shape') return drawShape(e);
    // a finger: a double tap — as a double click; a long press — the menu
    if (e.pointerType === 'touch') {
      const now = Date.now();
      if (lastTap && now - lastTap.at < DOUBLE_TAP && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
        lastTap = null;
        return dbl(e.target, e.clientX, e.clientY);
      }
      lastTap = { at: now, x: e.clientX, y: e.clientY };
      clearTimeout(pressTimer);
      const target = e.target, x = e.clientX, y = e.clientY;
      pressTimer = setTimeout(() => { if (fingers.size !== 1) return; action?.cancel(); lastTap = null; menuAt(target, x, y); }, LONG_PRESS);
    }
    const endE = e.target.closest('.cv-eend'), addE = e.target.closest('.cv-eadd');
    if (endE) return moveEnd(e, endE.dataset.id, endE.dataset.end);
    if (addE) { e.preventDefault(); return editLabel(addE.dataset.id); }
    const dot = e.target.closest('.cv-dot'), rs = e.target.closest('.cv-rz');
    const nodeE = e.target.closest('.cv-node'), edgeE = e.target.closest('.cv-edge, .cv-elabel');
    if (dot) return connect(e, dot.closest('.cv-node').dataset.id, dot.dataset.side);
    if (rs) return resize(e, rs.closest('.cv-node').dataset.id, rs.dataset.dir, reEdit);
    if (nodeE) return pressNode(e, nodeE.dataset.id, reEdit);
    if (edgeE) { select([], edgeE.dataset.id); return; }
    if (e.shiftKey || e.ctrlKey || e.metaKey) return frame(e);
    pan(e, true);
  });
  function pan(e, clearOnClick = false) {
    const x0 = view.x, y0 = view.y;
    stage.classList.add('panning');
    track(e, (dx, dy) => { view.x = x0 + dx; view.y = y0 + dy; applyView(); }, (moved) => {
      stage.classList.remove('panning');
      if (!moved && clearOnClick && (sel.size || selEdge)) select([]);
    }, () => stage.classList.remove('panning'));
  }
  function frame(e) {
    const base = new Set(sel), r0 = stage.getBoundingClientRect(), sx = e.clientX - r0.left, sy = e.clientY - r0.top;
    track(e, (dx, dy) => {
      const x = Math.min(sx, sx + dx), y = Math.min(sy, sy + dy), w = Math.abs(dx), ht = Math.abs(dy);
      Object.assign(marquee.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${ht}px` });
      marquee.hidden = false;
      const box = { x: (x - view.x) / view.z, y: (y - view.y) / view.z, w: w / view.z, h: ht / view.z };
      sel.clear();
      for (const id of base) sel.add(id);
      for (const n of doc.nodes) if (overlaps(C.rect(n), box)) sel.add(n.id);
      selEdge = null;
      renderNodes();
      selActs.hidden = colorActs.hidden = !sel.size;
    }, () => { marquee.hidden = true; render(); }, () => { marquee.hidden = true; render(); });
  }
  function pressNode(e, id, reEdit = null) {
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    const wasSelected = sel.has(id);
    if (add) { if (wasSelected) sel.delete(id); else sel.add(id); selEdge = null; render(); if (wasSelected) return; }
    else if (!wasSelected) select([id]);
    // what moves: the selection and everything lying inside the selected groups
    const ids = new Set(sel);
    for (const g of selectedNodes()) if (g.type === 'group') { const gr = C.rect(g); for (const n of doc.nodes) if (!ids.has(n.id) && inside(C.rect(n), gr)) ids.add(n.id); }
    const moving = doc.nodes.filter((n) => ids.has(n.id)).map((n) => ({ n, r: C.rect(n), el: nodesEl.querySelector(`[data-id="${CSS.escape(n.id)}"]`) }));
    track(e, (dx, dy) => {
      for (const m of moving) {
        m.n.x = Math.round(m.r.x + dx / view.z); m.n.y = Math.round(m.r.y + dy / view.z);
        if (m.el) { m.el.style.left = `${m.n.x}px`; m.el.style.top = `${m.n.y}px`; }
      }
      renderEdges();
    }, (moved) => {
      if (moved) commit();
      if (reEdit) return startEdit(reEdit); // the card was being typed — typing goes on after the move
      if (moved) return;
      if (!add && wasSelected && sel.size > 1) select([id]); // a click inside a selection picks one card
      // a link in the text of a card opens with a click; a link card — with a double click (a click selects it)
      const link = e.target.closest?.('.cv-text .md-link');
      if (link?.dataset.href && !add) hooks.openLink?.(link.dataset.href);
    }, () => { reparse(); render(); });
  }
  /** Resize by an edge or a corner (dir: n s e w and their pairs): the opposite side stays in place. */
  function resize(e, id, dir = 'se', reEdit = null) {
    const n = nodeById(id), r = C.rect(n), box = nodesEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
    const small = n.type === 'drawing' ? 8 : n.type === 'shape' ? 16 : 0, minW = small || C.MIN_W, minH = small || C.MIN_H;
    if (!sel.has(id)) select([id]);
    track(e, (dx, dy) => {
      const mx = dx / view.z, my = dy / view.z;
      let { x, y, w, h: ht } = r;
      if (dir.includes('e')) w = Math.max(minW, r.w + mx);
      if (dir.includes('w')) { w = Math.max(minW, r.w - mx); x = r.x + r.w - w; }
      if (dir.includes('s')) ht = Math.max(minH, r.h + my);
      if (dir.includes('n')) { ht = Math.max(minH, r.h - my); y = r.y + r.h - ht; }
      Object.assign(n, { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(ht) });
      Object.assign(box.style, { left: `${n.x}px`, top: `${n.y}px`, width: `${n.width}px`, height: `${n.height}px` });
      if (n.type === 'drawing') box.querySelector('.cv-ink')?.replaceWith(drawingSvg(n, C.rect(n)));
      if (n.type === 'shape') box.querySelector('.cv-shp')?.replaceWith(shapeSvg(n, C.rect(n)));
      renderEdges();
    }, (moved) => { if (moved) commit(); if (reEdit) startEdit(reEdit); }, () => { reparse(); render(); });
  }
  /** Draw an edge from a node side; released over another node — the edge is created, to its side facing the pointer. */
  function connect(e, from, side) {
    const a = nodeById(from);
    let target = null, p = null;
    pendingFrom = { n: a, side };
    pending = svgEl('path', { class: 'cv-pending' });
    const clear = () => { pending?.remove(); pending = null; for (const x of nodesEl.querySelectorAll('.cv-node.target')) x.classList.remove('target'); };
    track(e, (dx, dy, ev) => {
      p = toWorld(ev.clientX, ev.clientY);
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.cv-node:not(.cv-drawing)');
      target = over && over.dataset.id !== from ? nodeById(over.dataset.id) : null;
      for (const x of nodesEl.querySelectorAll('.cv-node.target')) x.classList.remove('target');
      over?.classList.toggle('target', !!target);
      const g = target ? C.edgeCurve(a, side, target, toSide(target, p)) : C.edgeCurve(a, side, { ...p, free: true });
      pending.setAttribute('d', `M${g.a.x},${g.a.y} C${g.c1.x},${g.c1.y} ${g.c2.x},${g.c2.y} ${g.b.x},${g.b.y}`);
      if (!pending.isConnected) edgesSvg.append(pending);
    }, () => {
      clear();
      if (!target) return;
      let id = null;
      commit((d) => { id = C.newId(d); d.edges.push({ id, fromNode: from, fromSide: side, toNode: target.id, toSide: toSide(target, p) }); });
      if (id) select([], id);
    }, clear);
  }
  /** The side an edge comes into: nearest to the pointer; released in the middle of the card — the side facing the source. */
  function toSide(target, p) {
    const r = C.rect(target), fx = (p.x - r.x) / r.w, fy = (p.y - r.y) / r.h;
    return fx > 0.25 && fx < 0.75 && fy > 0.25 && fy < 0.75 ? C.sideToward(target, C.anchor(pendingFrom.n, pendingFrom.side)) : C.sideToward(target, p);
  }
  let pendingFrom = null, movingEnd = null;
  /**
   * Take an end of an edge (which: 'from' | 'to') and put it onto another card (or another side of the same one);
   * released over empty space — the edge stays as it was.
   */
  function moveEnd(e, id, which) {
    const ed = doc.edges.find((x) => x.id === id);
    if (!ed) return;
    const fixed = nodeById(which === 'to' ? ed.fromNode : ed.toNode);
    const g0 = C.edgeCurve(nodeById(ed.fromNode), ed.fromSide, nodeById(ed.toNode), ed.toSide);
    const fixedSide = which === 'to' ? g0.fromSide : g0.toSide;
    pendingFrom = { n: fixed, side: fixedSide };
    movingEnd = id;
    let target = null, p = null;
    pending = svgEl('path', { class: 'cv-pending' });
    const clear = () => { movingEnd = null; pending?.remove(); pending = null; for (const x of nodesEl.querySelectorAll('.cv-node.target')) x.classList.remove('target'); };
    track(e, (dx, dy, ev) => {
      p = toWorld(ev.clientX, ev.clientY);
      const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.cv-node:not(.cv-drawing)');
      target = over && over.dataset.id !== fixed.id ? nodeById(over.dataset.id) : null;
      for (const x of nodesEl.querySelectorAll('.cv-node.target')) x.classList.remove('target');
      over?.classList.toggle('target', !!target);
      const g = target ? C.edgeCurve(fixed, fixedSide, target, toSide(target, p)) : C.edgeCurve(fixed, fixedSide, { ...p, free: true });
      pending.setAttribute('d', `M${g.a.x},${g.a.y} C${g.c1.x},${g.c1.y} ${g.c2.x},${g.c2.y} ${g.b.x},${g.b.y}`);
      renderEdges(); // the edge itself is hidden while its end is carried
      edgesSvg.querySelector(`[data-id="${CSS.escape(id)}"]`)?.classList.add('carried');
    }, () => {
      clear();
      if (!target) return render();
      commit((d) => {
        const x = d.edges.find((y) => y.id === id);
        if (!x) return;
        const side = toSide(target, p);
        if (which === 'to') { x.toNode = target.id; x.toSide = side; if (!x.fromSide) x.fromSide = fixedSide; } else { x.fromNode = target.id; x.fromSide = side; if (!x.toSide) x.toSide = fixedSide; }
      });
    }, () => { clear(); render(); });
  }

  // ---------- pen and eraser ----------
  /** A stroke: points while the pointer moves; on release — a node of type "drawing" around them. */
  function draw(e) {
    const pts = [toWorld(e.clientX, e.clientY)];
    const color = C.colorOf(penColor) ?? INK, width = penWidth;
    const live = svgEl('path', { class: 'cv-live', stroke: color, 'stroke-width': width });
    inkSvg.append(live);
    const add = (ev) => {
      const p = toWorld(ev.clientX, ev.clientY), last = pts[pts.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 1.5 / view.z) return;
      pts.push(p);
      live.setAttribute('d', inkPath(pts));
    };
    live.setAttribute('d', inkPath(pts));
    track(e, (dx, dy, ev) => { for (const c of ev.getCoalescedEvents?.() ?? [ev]) add(c); }, () => {
      live.remove();
      const pad = width / 2 + 1;
      const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
      const x0 = Math.floor(Math.min(...xs) - pad), y0 = Math.floor(Math.min(...ys) - pad);
      const w = Math.ceil(Math.max(...xs) + pad - x0), ht = Math.ceil(Math.max(...ys) + pad - y0);
      const local = pts.map((p) => ({ x: r1(p.x - x0), y: r1(p.y - y0) }));
      commit((d) => {
        const n = { id: C.newId(d), type: 'drawing', x: x0, y: y0, width: w, height: ht, path: inkPath(local), viewBox: `0 0 ${w} ${ht}`, strokeWidth: width };
        if (penColor) n.color = penColor;
        d.nodes.push(n);
      });
    }, () => live.remove());
  }
  /**
   * A shape: dragged — the box from the press to the pointer (Shift — square); a click — the shape of its own size around
   * the point. After it — back to «Выбор», the new shape selected.
   */
  function drawShape(e) {
    const p0 = toWorld(e.clientX, e.clientY), kind = shapeKind, fill = shapeStyle === 'fill', width = shapeWidth, color = C.colorOf(shapeColor) ?? INK;
    const live = svgEl('path', fill ? { class: 'cv-live', fill: color, 'fill-opacity': 0.7, stroke: 'none', 'fill-rule': 'evenodd' } : { class: 'cv-live', stroke: color, 'stroke-width': width, 'fill-rule': 'evenodd' });
    let box = null;
    track(e, (dx, dy, ev) => {
      const p = toWorld(ev.clientX, ev.clientY);
      let w = p.x - p0.x, ht = p.y - p0.y;
      if (ev.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(ht)); w = (w < 0 ? -1 : 1) * m; ht = (ht < 0 ? -1 : 1) * m; }
      box = { x: Math.min(p0.x, p0.x + w), y: Math.min(p0.y, p0.y + ht), w: Math.abs(w), h: Math.abs(ht) };
      live.setAttribute('d', shapePath(kind, Math.max(1, box.w), Math.max(1, box.h), fill ? 0 : width / 2));
      live.setAttribute('transform', `translate(${box.x},${box.y})`);
      if (!live.isConnected) inkSvg.append(live);
    }, () => {
      live.remove();
      if (!box || box.w < 12 || box.h < 12) { const d = defaultSize(kind); box = { x: p0.x - d.w / 2, y: p0.y - d.h / 2, w: d.w, h: d.h }; }
      let id = null;
      commit((d) => {
        id = C.newId(d);
        const n = { id, type: 'shape', shape: kind, x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.w), height: Math.round(box.h) };
        if (fill) n.style = 'fill'; else n.strokeWidth = width;
        if (shapeColor) n.color = shapeColor;
        d.nodes.push(n);
      });
      tool = 'select';
      if (id) select([id]); else render();
    }, () => live.remove());
  }
  /** Eraser: the drawings the pointer passes over disappear (in one step of undo). */
  function erase(e) {
    const gone = new Set();
    let last = { clientX: e.clientX, clientY: e.clientY };
    const at = (x, y) => {
      const box = document.elementFromPoint(x, y)?.closest('.cv-drawing');
      if (box && !gone.has(box.dataset.id)) { gone.add(box.dataset.id); box.classList.add('erasing'); }
    };
    // between two pointer events — every 4px, so a fast stroke of the eraser misses nothing
    const hit = (ev) => {
      const dx = ev.clientX - last.clientX, dy = ev.clientY - last.clientY, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 4));
      for (let i = 1; i <= n; i++) at(last.clientX + dx * i / n, last.clientY + dy * i / n);
      last = ev;
    };
    at(e.clientX, e.clientY);
    track(e, (dx, dy, ev) => { for (const c of ev.getCoalescedEvents?.() ?? [ev]) hit(c); }, () => {
      if (gone.size) commit((d) => { d.nodes = d.nodes.filter((n) => !gone.has(n.id)); });
    }, () => render());
  }

  // ---------- wheel, double click, menu ----------
  stage.addEventListener('wheel', (e) => {
    if (editing?.area?.contains(e.target) && editing.area.scrollHeight > editing.area.clientHeight) return; // scrolling the text being typed
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    if (e.ctrlKey || e.metaKey) zoomTo(view.z * Math.exp(-e.deltaY * k * 0.0025), e.clientX, e.clientY);
    else { view.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k; view.y -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * k; applyView(); }
  }, { passive: false });
  stage.addEventListener('dblclick', (e) => { if (lastType !== 'touch') dbl(e.target, e.clientX, e.clientY); }); // fingers — the own double tap
  function dbl(target, cx, cy) {
    if (!doc || editing || tool !== 'select') return;
    const nodeE = target.closest('.cv-node'), edgeE = target.closest('.cv-edge, .cv-elabel');
    if (nodeE) return openNode(nodeE.dataset.id);
    if (edgeE) return editLabel(edgeE.dataset.id);
    if (target.closest('.cv-dot, .cv-rz, .cv-eend, .cv-eadd, .cv-grip')) return;
    const p = toWorld(cx, cy);
    addCard({ x: p.x - CARD_W / 2, y: p.y - CARD_H / 2 });
  }
  stage.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (lastType === 'touch') return; // a finger — the own long press
    menuAt(e.target, e.clientX, e.clientY);
  });
  function menuAt(target, cx, cy) {
    if (!doc || editing) return;
    const nodeE = target.closest('.cv-node'), edgeE = target.closest('.cv-edge, .cv-elabel, .cv-eend, .cv-eadd'), p = toWorld(cx, cy);
    if (nodeE) {
      const id = nodeE.dataset.id, n = nodeById(id);
      if (!n) return;
      if (!sel.has(id)) select([id]);
      showMenu(cx, cy, [
        n.type === 'text' ? { label: t('Edit'), run: () => startEdit(id) } : n.type === 'group' ? { label: t('Group label'), run: () => startEdit(id) } : n.type === 'shape' ? { label: t('Edit text'), run: () => startEdit(id) } : null,
        n.type === 'shape' ? { label: t('Shape…'), run: () => shapePicker(null, cx, cy, true) } : null,
        n.type === 'shape' ? (n.style === 'fill' ? { label: t('Outline'), run: () => setShapeStyle('outline') } : { label: t('Fill'), run: () => setShapeStyle('fill') }) : null,
        n.type === 'file' && n.file ? { label: t('Open file'), run: () => hooks.openFile?.(n.file) } : null,
        n.type === 'link' && n.url ? { label: t('Open link'), run: () => hooks.openLink?.(n.url) } : null,
        n.type === 'link' ? { label: t('Change link…'), run: () => addLink(n) } : null,
        { label: t('Color…'), run: () => palette(null, cx, cy) },
        { label: t('Duplicate'), run: () => duplicate() },
        onlyGroups() ? { label: t('Ungroup'), run: () => ungroup() } : { label: t('Group'), run: () => addGroup() },
        '-',
        { label: t('Bring to front'), run: () => reorder(true) },
        { label: t('Send to back'), run: () => reorder(false) },
        '-',
        { label: t('Delete'), run: () => removeSel(), danger: true },
      ].filter(Boolean));
    } else if (edgeE) {
      const id = edgeE.dataset.id;
      select([], id);
      const ends = (fromEnd, toEnd) => commit(() => { const x = doc.edges.find((y) => y.id === id); if (fromEnd === 'none') delete x.fromEnd; else x.fromEnd = fromEnd; if (toEnd === 'arrow') delete x.toEnd; else x.toEnd = toEnd; });
      showMenu(cx, cy, [
        { label: t('Label'), run: () => editLabel(id) },
        { label: t('Color…'), run: () => palette(null, cx, cy) },
        '-',
        { label: t('Arrow at the end'), run: () => ends('none', 'arrow') },
        { label: t('Arrows at both ends'), run: () => ends('arrow', 'arrow') },
        { label: t('No arrows'), run: () => ends('none', 'none') },
        { label: t('Reverse direction'), run: () => commit(() => { const x = doc.edges.find((y) => y.id === id); [x.fromNode, x.toNode] = [x.toNode, x.fromNode]; [x.fromSide, x.toSide] = [x.toSide, x.fromSide]; if (x.fromSide === undefined) delete x.fromSide; if (x.toSide === undefined) delete x.toSide; }) },
        '-',
        { label: t('Delete'), run: () => removeSel(), danger: true },
      ]);
    } else {
      const at = { x: p.x - CARD_W / 2, y: p.y - CARD_H / 2 };
      showMenu(cx, cy, [
        { label: t('Add a card'), run: () => addCard(at) },
        { label: t('File from the project…'), run: () => addFileFromPicker(p) },
        { label: t('Link…'), run: () => addLink(null, p) },
        { label: t('Group'), run: () => addGroup(p) },
        '-',
        { label: t('Everything on screen'), run: () => fitAll() },
        doc.nodes.length ? { label: t('Select all'), run: () => select(doc.nodes.map((n) => n.id)) } : null,
      ].filter(Boolean));
    }
  }

  // ---------- adding ----------
  /** A new text card at a point (top-left corner; default — the middle of the view) — straight into editing. */
  function addCard(at) {
    if (!doc) return;
    if (editing) finishEdit();
    if (tool !== 'select') setTool('select');
    const p = at ?? freeSpot(CARD_W, CARD_H);
    const n = { id: C.newId(doc), type: 'text', text: '', x: Math.round(p.x), y: Math.round(p.y), width: CARD_W, height: CARD_H };
    doc.nodes.push(n); // a draft: in the file only once it has text (finishEdit)
    sel.clear(); sel.add(n.id); selEdge = null;
    startEdit(n.id, true);
  }
  /** The middle of the view; if a node already starts there — a step lower and to the right (a button pressed again). */
  function freeSpot(w, ht) {
    const c = viewCenter(), p = { x: c.x - w / 2, y: c.y - ht / 2 };
    while (doc.nodes.some((n) => Math.abs(C.rect(n).x - Math.round(p.x)) < 4 && Math.abs(C.rect(n).y - Math.round(p.y)) < 4)) { p.x += 30; p.y += 30; }
    return p;
  }
  /** A file card; at — the middle of the card (world). An image gets its own proportions. */
  /** The size of a file card: an image — by its proportions (plus the title line). */
  async function fileSize(path) {
    if (/\.md$/i.test(path)) return { w: 400, ht: 300 };
    if (!isImg(path)) return { w: 260, ht: 80 };
    const s = { w: 320, ht: 240 }, img = new Image();
    img.src = hooks.fileUrl?.(path);
    await img.decode().then(() => { if (img.naturalWidth) s.ht = Math.round(s.w * img.naturalHeight / img.naturalWidth) + 34; }).catch(() => {});
    return s;
  }
  async function addFile(path, at) {
    if (!doc || !path) return;
    const { w, ht } = await fileSize(path);
    const p = at ? { x: at.x - w / 2, y: at.y - ht / 2 } : freeSpot(w, ht);
    let id = null;
    commit((d) => { id = C.newId(d); d.nodes.push({ id, type: 'file', file: path, x: Math.round(p.x), y: Math.round(p.y), width: w, height: ht }); });
    if (id) select([id]);
  }
  async function addFileFromPicker(at) {
    const path = await hooks.pickFile?.();
    if (path) await addFile(path, at);
  }
  /** A link card: a new one (at — its middle) or the address of n changed. */
  async function addLink(n = null, at = null) {
    const v = await formDialog({ title: n ? t('Change link') : t('Link'), okLabel: n ? t('Save') : t('Add'),
      fields: [{ name: 'url', label: t('Address'), value: n?.url ?? '', placeholder: 'https://' }],
      submit: (vals) => { if (!vals.url) throw new Error(t('Enter an address.')); return vals; } });
    if (!v) return;
    const url = /^[a-z][a-z0-9+.-]*:/i.test(v.url) ? v.url : `https://${v.url}`;
    if (n) return commit(() => { const m = nodeById(n.id); if (m) m.url = url; });
    insertLink(url, at);
  }
  function insertLink(url, at) {
    const w = 300, ht = 76, p = at ? { x: at.x - w / 2, y: at.y - ht / 2 } : freeSpot(w, ht);
    let id = null;
    commit((d) => { id = C.newId(d); d.nodes.push({ id, type: 'link', url, x: Math.round(p.x), y: Math.round(p.y), width: w, height: ht }); });
    if (id) select([id]);
  }
  /** A group around the selected nodes (under them) or an empty one; its label — right away. */
  function addGroup(at) {
    if (!doc) return;
    if (editing) finishEdit();
    const inner = selectedNodes().filter((n) => n.type !== 'group' || sel.size > 1);
    const b = inner.length ? C.bounds(inner) : null;
    const pad = 30;
    const r = b ? { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 } : (() => { const c = at ?? viewCenter(); return { x: c.x - 250, y: c.y - 175, w: 500, h: 350 }; })();
    let id = null;
    commit((d) => {
      id = C.newId(d);
      const first = Math.min(...inner.map((n) => d.nodes.findIndex((x) => x.id === n.id)).filter((i) => i >= 0), d.nodes.length);
      d.nodes.splice(inner.length ? first : 0, 0, { id, type: 'group', x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) });
    });
    if (id) { select([id]); startEdit(id); }
  }
  const onlyGroups = () => !!doc && sel.size > 0 && selectedNodes().every((n) => n.type === 'group');
  /** Ungroup: the selected groups disappear (their edges too), what lay inside stays and gets selected. */
  function ungroup() {
    if (editing) finishEdit();
    const groups = doc ? selectedNodes().filter((n) => n.type === 'group') : [];
    if (!groups.length) return;
    const ids = new Set(groups.map((g) => g.id));
    const inner = doc.nodes.filter((n) => !ids.has(n.id) && groups.some((g) => inside(C.rect(n), C.rect(g)))).map((n) => n.id);
    sel.clear(); selEdge = null;
    commit((d) => {
      d.nodes = d.nodes.filter((n) => !ids.has(n.id));
      d.edges = d.edges.filter((e) => !ids.has(e.fromNode) && !ids.has(e.toNode));
    });
    select(inner);
  }
  function openNode(id) {
    const n = nodeById(id);
    if (!n) return;
    if (n.type === 'text' || n.type === 'group' || n.type === 'shape') return startEdit(id);
    if (n.type === 'file' && n.file) return hooks.openFile?.(n.file);
    if (n.type === 'link' && n.url) return hooks.openLink?.(n.url);
  }

  // ---------- editing on the board ----------
  /** Edit a text card (Markdown as is) or a group label right on the board. Esc or a click outside — done. */
  function startEdit(id, draft = false) {
    const n = nodeById(id);
    if (!n) return;
    if (editing) finishEdit();
    const group = n.type === 'group', shape = n.type === 'shape';
    const area = h(group ? 'input' : 'textarea', { class: group ? 'cv-gedit' : shape ? 'cv-edit cv-sedit' : 'cv-edit', spellcheck: prefs.spell ? 'true' : 'false', placeholder: group ? t('Group label') : '' });
    area.value = String((group ? n.label : n.text) ?? '');
    editing = { id, area, draft, group, shape, h: C.rect(n).h };
    syncHist();
    area.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape' || (e.key === 'Enter' && (group || e.ctrlKey || e.metaKey))) { e.preventDefault(); finishEdit(); stage.focus({ preventScroll: true }); }
    });
    area.addEventListener('blur', () => { if (editing?.area === area) finishEdit(); });
    if (!group) area.addEventListener('input', grow);
    select([...sel]);
    requestAnimationFrame(grow);
    area.focus({ preventScroll: true });
    if (!group) area.setSelectionRange(area.value.length, area.value.length);
  }
  /** The card grows while its text does not fit (only grows — a smaller text keeps the size). */
  function grow() {
    if (!editing || editing.group) return;
    const box = editing.area.parentElement;
    if (!box) return;
    if (editing.shape) { // a shape keeps its size: the field fits its text and stands in the middle
      const a = editing.area;
      a.style.height = 'auto';
      a.style.height = `${Math.min(a.scrollHeight + 2, box.clientHeight)}px`;
      return;
    }
    const need = editing.area.scrollHeight + 2;
    if (need > box.clientHeight) { editing.h = Math.ceil(need); box.style.height = `${editing.h}px`; renderEdges(); }
  }
  function finishEdit() {
    const ed = editing;
    if (!ed) return;
    editing = null;
    if (ed.edge) return finishLabel(ed);
    const n = nodeById(ed.id), value = ed.area.value;
    if (!n) return render();
    if (ed.draft && !value.trim()) { doc.nodes = doc.nodes.filter((x) => x !== n); sel.delete(ed.id); return render(); }
    commit(() => {
      if (ed.group) { if (value.trim()) n.label = value; else delete n.label; return; }
      if (ed.shape) { if (value.trim()) n.text = value; else delete n.text; return; }
      n.text = value;
      if (ed.h > C.rect(n).h) n.height = ed.h;
    });
  }
  function editLabel(id) {
    const e = doc.edges.find((x) => x.id === id);
    if (!e) return;
    if (editing) finishEdit();
    const input = h('input', { class: 'cv-ledit', spellcheck: prefs.spell ? 'true' : 'false', placeholder: t('Label') });
    input.value = e.label ?? '';
    const box = h('div', { class: 'cv-elabel editing' }, input);
    editing = { edge: id, area: input, box };
    syncHist();
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); finishEdit(); stage.focus({ preventScroll: true }); }
    });
    input.addEventListener('blur', () => { if (editing?.area === input) finishEdit(); });
    select([], id);
    input.focus({ preventScroll: true });
    input.select();
  }
  function finishLabel(ed) {
    const v = ed.area.value.trim();
    commit(() => { const e = doc.edges.find((x) => x.id === ed.edge); if (!e) return; if (v) e.label = v; else delete e.label; });
  }

  // ---------- actions on the selection ----------
  function removeSel() {
    if (!doc || (!sel.size && !selEdge)) return;
    const ids = new Set(sel), edge = selEdge;
    sel.clear(); selEdge = null;
    commit((d) => {
      d.nodes = d.nodes.filter((n) => !ids.has(n.id));
      d.edges = d.edges.filter((e) => e.id !== edge && !ids.has(e.fromNode) && !ids.has(e.toNode));
    });
  }
  function setColor(c) {
    const ids = new Set(sel), edge = selEdge;
    commit((d) => {
      for (const x of [...d.nodes.filter((n) => ids.has(n.id)), ...d.edges.filter((e) => e.id === edge)]) { if (c) x.color = c; else delete x.color; }
    });
  }
  function reorder(front) {
    commit((d) => {
      const picked = d.nodes.filter((n) => sel.has(n.id)), rest = d.nodes.filter((n) => !sel.has(n.id));
      d.nodes = front ? [...rest, ...picked] : [...picked, ...rest];
    });
  }
  /** Cards (and edges between them) as a JSON Canvas piece — for the clipboard. */
  function piece() {
    const nodes = selectedNodes(), ids = new Set(nodes.map((n) => n.id));
    return { nodes, edges: doc.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)) };
  }
  function insertPiece(pieceNodes, pieceEdges, dx, dy) {
    let added = null;
    commit((d) => { added = C.cloneInto(d, pieceNodes, pieceEdges, dx, dy); d.nodes.push(...added.nodes); d.edges.push(...added.edges); });
    if (added) select(added.nodes.map((n) => n.id));
  }
  function duplicate() { const p = piece(); if (p.nodes.length) insertPiece(p.nodes, p.edges, 30, 30); }
  function paste(text) {
    if (!doc || !text) return;
    let p = null;
    try { p = C.parseCanvas(text); } catch { /* not a canvas piece — plain text */ }
    const at = pointer ?? viewCenter();
    if (p?.nodes.length) {
      const b = C.bounds(p.nodes);
      return insertPiece(p.nodes, p.edges, Math.round(at.x - b.x - b.w / 2), Math.round(at.y - b.y - b.h / 2));
    }
    if (!text.trim()) return;
    if (/^https?:\/\/\S+$/i.test(text.trim())) return insertLink(text.trim(), at); // an address — a link card
    let id = null;
    commit((d) => { id = C.newId(d); d.nodes.push({ id, type: 'text', text, x: Math.round(at.x - CARD_W / 2), y: Math.round(at.y - CARD_H / 2), width: CARD_W, height: CARD_H }); });
    if (id) select([id]);
  }
  // copy, cut and paste — the system clipboard, while the board has the focus
  const boardFocused = () => document.activeElement === stage && !el.hidden && mode === 'canvas';
  const onCopy = (e) => {
    if (!boardFocused() || !sel.size) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', JSON.stringify(piece(), null, '\t'));
  };
  const onCut = (e) => {
    if (!boardFocused() || !sel.size) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', JSON.stringify(piece(), null, '\t'));
    removeSel();
  };
  const onPaste = (e) => {
    if (!boardFocused()) return;
    e.preventDefault();
    const files = clipboardImages(e.clipboardData);
    if (files.length) pasteImages(files, pointer ?? viewCenter());
    else paste(e.clipboardData.getData('text/plain'));
  };
  /** Images from the clipboard: into the img folder next to the canvas, a file card each — in a row centred on at, one undo step. */
  async function pasteImages(files, at) {
    const paths = await hooks.saveImages?.(files);
    if (!paths?.length || !doc) return;
    const sizes = await Promise.all(paths.map(fileSize));
    const GAP = 30, total = sizes.reduce((a, s) => a + s.w, 0) + GAP * (sizes.length - 1);
    const ids = [];
    commit((d) => {
      let x = at.x - total / 2;
      paths.forEach((file, i) => {
        const { w, ht } = sizes[i], id = C.newId(d);
        d.nodes.push({ id, type: 'file', file, x: Math.round(x), y: Math.round(at.y - ht / 2), width: w, height: ht });
        ids.push(id);
        x += w + GAP;
      });
    });
    if (ids.length) select(ids);
  }
  const docEvents = [['copy', onCopy], ['cut', onCut], ['paste', onPaste]];
  for (const [n, fn] of docEvents) document.addEventListener(n, fn);
  // a file dragged from the project tree — a file card where it is dropped
  stage.addEventListener('dragover', (e) => {
    if (![...(e.dataTransfer?.types ?? [])].includes(TREE_MIME)) return;
    e.preventDefault(); e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    stage.classList.add('dropping');
  });
  stage.addEventListener('dragleave', (e) => { if (!stage.contains(e.relatedTarget)) stage.classList.remove('dropping'); });
  stage.addEventListener('drop', (e) => {
    stage.classList.remove('dropping');
    const path = e.dataTransfer?.getData(TREE_MIME);
    if (!path) return;
    e.preventDefault(); e.stopPropagation();
    if (tool !== 'select') setTool('select');
    addFile(path, toWorld(e.clientX, e.clientY));
  });

  // ---------- colors ----------
  let paletteEl = null;
  function closePalette() { paletteEl?.remove(); paletteEl = null; }
  function palette(anchorEl, x, y) {
    closeMenu();
    if (paletteEl) return closePalette();
    if (!sel.size && !selEdge) return;
    const cur = (selEdge ? doc.edges.find((e) => e.id === selEdge) : selectedNodes()[0])?.color ?? '';
    const sw = (c, name) => h('button', { class: `cv-sw${String(cur) === c ? ' on' : ''}`, type: 'button', 'data-tip': name, 'aria-label': name, style: c ? `--c:${C.colorOf(c)}` : null,
      onmousedown: keep, onclick: () => { closePalette(); setColor(c); } });
    const own = customSw((c) => { closePalette(); setColor(c); }, false);
    own.show(cur);
    paletteEl = h('div', { class: 'cv-palette' }, sw('', t('No color')), Object.entries(COLOR_NAMES).map(([c, name]) => sw(c, t(name))), own.el);
    document.body.append(paletteEl);
    const r = anchorEl?.getBoundingClientRect(), pr = paletteEl.getBoundingClientRect();
    paletteEl.style.left = `${Math.max(4, Math.min(r ? r.left : x, innerWidth - pr.width - 4))}px`;
    paletteEl.style.top = `${Math.min(r ? r.bottom + 4 : y, innerHeight - pr.height - 4)}px`;
  }
  const outside = (e) => {
    if (paletteEl && !paletteEl.contains(e.target) && !colorBtn.contains(e.target)) closePalette();
    if (pickerEl && !pickerEl.contains(e.target) && !tools.shape.contains(e.target)) closePicker();
  };

  // ---------- shapes: the list to pick from ----------
  let pickerEl = null;
  function closePicker() { pickerEl?.remove(); pickerEl = null; tools.shape.classList.remove('open'); }
  /**
   * The list of shapes in groups. From the toolbar — the picked shape becomes the tool; replace (the menu of a shape) —
   * the selected shapes change their kind.
   */
  function shapePicker(anchorEl, x, y, replace = false) {
    closeMenu(); closePalette();
    if (pickerEl) { closePicker(); if (anchorEl) return; }
    if (editing) finishEdit();
    const cur = replace ? selShapes()[0]?.shape : shapeKind;
    const pick = (kind) => {
      closePicker();
      if (replace) return commit(() => { for (const n of selShapes()) n.shape = kind; });
      shapeKind = kind;
      setTool('shape');
    };
    pickerEl = h('div', { class: 'cv-shapes' }, SHAPE_GROUPS.flatMap((g) => [h('div', { class: 'cv-shgrp', text: t(g.name) }),
      h('div', { class: 'cv-shgrid' }, g.kinds.map((k) => h('button', { class: `cv-shbtn${k === cur ? ' on' : ''}`, type: 'button', 'data-kind': k, 'data-tip': t(SHAPE_NAMES[k]), 'aria-label': t(SHAPE_NAMES[k]), onmousedown: keep, onclick: () => pick(k) }, shapeIcon(k))))]));
    document.body.append(pickerEl);
    if (anchorEl) anchorEl.classList.add('open');
    const r = anchorEl?.getBoundingClientRect(), pr = pickerEl.getBoundingClientRect();
    pickerEl.style.left = `${Math.max(4, Math.min(r ? r.left : x, innerWidth - pr.width - 4))}px`;
    pickerEl.style.top = `${Math.max(4, Math.min(r ? r.bottom + 4 : y, innerHeight - pr.height - 4))}px`;
  }
  addEventListener('pointerdown', outside, true);

  // ---------- keys ----------
  stage.addEventListener('keydown', (e) => {
    if (e.target !== stage || !doc) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    // the second letter of each pair — the same key on the Russian keyboard layout
    if (mod && (k === 'z' || k === 'я')) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; } // i18n-ok: keyboard layout key
    if (mod && (k === 'y' || k === 'н')) { e.preventDefault(); redo(); return; } // i18n-ok: keyboard layout key
    if (mod && (k === 'a' || k === 'ф')) { e.preventDefault(); setTool('select'); select(doc.nodes.map((n) => n.id)); return; } // i18n-ok: keyboard layout key
    if (mod && (k === 'd' || k === 'в')) { e.preventDefault(); duplicate(); return; } // i18n-ok: keyboard layout key
    if (mod || e.altKey) return;
    if (k === 'v' || k === 'м') { setTool('select'); return; } // i18n-ok: keyboard layout key
    if (k === 'p' || k === 'з') { setTool('pen'); return; } // i18n-ok: keyboard layout key
    if (k === 'e' || k === 'у') { setTool('eraser'); return; } // i18n-ok: keyboard layout key
    if (k === 's' || k === 'ы') { setTool('shape'); return; } // i18n-ok: keyboard layout key
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSel(); return; }
    if (e.key === 'Escape' && pickerEl) { e.preventDefault(); closePicker(); return; }
    if (e.key === 'Escape') { if (tool !== 'select') { e.preventDefault(); setTool('select'); } else if (sel.size || selEdge) { e.preventDefault(); select([]); } return; }
    if (e.key === 'Enter' && sel.size === 1) { e.preventDefault(); openNode([...sel][0]); return; }
    if (e.key === 'Enter' && selEdge) { e.preventDefault(); editLabel(selEdge); return; }
    if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomTo(view.z * 1.25); return; }
    if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomTo(view.z / 1.25); return; }
    if (e.key === '0') { e.preventDefault(); fitAll(); return; }
    if (e.key === '1') { e.preventDefault(); zoomTo(1); return; }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (step) {
      e.preventDefault();
      const d = e.shiftKey ? 1 : 10;
      if (sel.size) commit(() => { for (const n of selectedNodes()) { const r = C.rect(n); n.x = r.x + step[0] * d; n.y = r.y + step[1] * d; } });
      else { view.x -= step[0] * 40; view.y -= step[1] * 40; applyView(); }
    }
  });

  // the tab is hidden (another tab is active) — the next shown() draws the board again
  let inView = false;
  new MutationObserver(() => { if (el.hidden) inView = false; }).observe(el, { attributes: true, attributeFilter: ['hidden'] });
  function focus() { if (mode === 'canvas') stage.focus({ preventScroll: true }); else txt.focus(); }
  reparse();
  render();

  return {
    el, kind: 'canvas',
    get value() { return txt.value; },
    reset(next) { editing = null; txt.reset(next); undoStack.length = 0; redoStack.length = 0; reparse(); render(); },
    focus,
    // main.js calls it on every redraw of the tabs (after each save too): the board is drawn again only when the tab
    // comes back into view — texts of file cards may have changed meanwhile; otherwise typing in a card would lose focus
    shown() {
      if (mode === 'text') { txt.shown(); return; }
      if (inView && placed) return;
      inView = true;
      files.clear();
      render();
    },
    /** The project tree changed (titles, files) — file cards are drawn again. */
    refresh() { if (mode === 'canvas' && doc && !editing) { files.clear(); renderNodes(); } },
    /** For the status bar: [{ text, err }]. */
    get statusParts() {
      if (mode === 'text') { const c = txt.caretInfo; return [...(error ? [{ text: errorText(), err: true }] : []), { text: t('Ln {line}, col {col}', c) }]; }
      if (error) return [{ text: errorText(), err: true }];
      if (!doc) return [];
      const out = [{ text: tn(doc.nodes.filter((n) => n.type !== 'drawing' && n.type !== 'shape').length, '{n} card', '{n} cards') }, { text: tn(doc.edges.length, '{n} connection', '{n} connections') }];
      const shapes = doc.nodes.filter((n) => n.type === 'shape').length;
      if (shapes) out.push({ text: tn(shapes, '{n} shape', '{n} shapes') });
      const ink = doc.nodes.filter((n) => n.type === 'drawing').length;
      if (ink) out.push({ text: tn(ink, '{n} stroke', '{n} strokes') });
      if (sel.size > 1) out.push({ text: tn(sel.size, '{n} selected', '{n} selected') });
      return out;
    },
    get caretInfo() { return { ...txt.caretInfo, text: '', marks: new Set() }; },
    select(from, to) { setMode('text'); txt.select(from, to); },
    get selectedText() { return ''; },
    cmd() {}, setMarks() {}, linkInfo() { return null; },
    destroy() {
      closePalette(); closePicker();
      clearTimeout(pressTimer);
      removeEventListener('pointerdown', outside, true);
      removeEventListener('pointerup', lift); removeEventListener('pointercancel', lift);
      for (const [n, fn] of docEvents) document.removeEventListener(n, fn);
      txt.destroy();
    },
  };
}
