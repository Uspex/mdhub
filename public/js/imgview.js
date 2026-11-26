// An image in an MDhub tab, like a document (task 22): its own toolbar (zoom, «Заменить», «Вставить в документ»,
// «Путь», «Удалить»), below it the image within the tab bounds: zoom by wheel, buttons and pinch, pan by dragging.
// The viewer writes nothing to the file; what the buttons do is decided by main.js (actions).
import { h } from './dom.js';
import { icon } from './toolbar.js';
import { t } from './i18n.js';

const MAX = 16, STEP = 1.25, EDGE = 60, PAD = 24;

/**
 * Image tab with the same outward shape as the editor (el, focus, shown, caretInfo…), so main.js can keep it
 * in the common tab list. actions: replace(), insert(), copy(), remove(); info() — redraw the status bar.
 */
export function createImageTab(url, alt, actions) {
  let k = 1, x = 0, y = 0, nw = 0, nh = 0, fitted = true, src = url, blobUrl = null, bytes = 0, failed = false;
  const img = h('img', { class: 'iv-img', alt, draggable: 'false' });
  const keep = (e) => e.preventDefault();
  const glyph = (text) => h('span', { class: 'tglyph', text });
  const btn = (content, tip, fn, label = '') => h('button', { class: `tbtn${label ? ' wide' : ''}`, type: 'button', 'data-tip': tip, 'aria-label': label || tip, onmousedown: keep, onclick: fn },
    h('span', { class: 'tbox' }, content),
    label ? h('span', { class: 'tlabel keep', text: label }) : null);
  const pct = h('button', { class: 'iv-pct', type: 'button', 'data-tip': t('Actual size (key 1)'), onmousedown: keep, onclick: () => zoomTo(1), text: '100%' });
  const group = (cls, ...kids) => h('div', { class: `tgroup ${cls}` }, ...kids);
  const bar = h('div', { class: 'imgbar' }, h('div', { class: 'tbar' },
    group('', btn(glyph('−'), t('Zoom out (key −)'), () => zoomTo(k / STEP)), pct, btn(glyph('+'), t('Zoom in (key +)'), () => zoomTo(k * STEP)),
      btn(icon('fit'), t('Whole image in the tab (key 0)'), () => fit(), t('Fit'))),
    group('', btn(icon('swap'), t('Replace the image with another file of the same type: the name and links to it in documents stay'), () => actions.replace(), t('Replace')),
      btn(icon('image'), t('Insert the image into the last open document, at the caret'), () => actions.insert(), t('Insert into document')),
      btn(icon('copy'), t('Copy the file path from the project root'), () => actions.copy(), t('Path'))),
    group('end', btn(icon('trash'), t('Move the image file to the project trash'), () => actions.remove(), t('Delete')))));
  const stage = h('div', { class: 'imgview', tabindex: '-1' }, img);
  const el = h('div', { class: 'ed imgtab' }, bar, stage);

  /** Zoom at which the whole image fits in the tab; never stretches beyond its natural size. */
  const fitK = () => Math.min(1, (stage.clientWidth - 2 * PAD) / nw, (stage.clientHeight - 2 * PAD) / nh);
  function draw() {
    const w = nw * k, ht = nh * k;
    // the image can't be dragged entirely past the edge: at least an EDGE strip stays in the tab
    x = Math.min(stage.clientWidth - EDGE, Math.max(EDGE - w, x));
    y = Math.min(stage.clientHeight - EDGE, Math.max(EDGE - ht, y));
    // size via width and height, not scale: SVG stays crisp after zooming in
    img.style.width = `${w}px`;
    img.style.height = `${ht}px`;
    img.style.transform = `translate(${x}px, ${y}px)`;
    pct.textContent = `${Math.round(k * 100)}%`;
  }
  function fit() {
    if (!nw || !stage.clientWidth) return;
    k = Math.max(fitK(), 0.01);
    x = (stage.clientWidth - nw * k) / 2;
    y = (stage.clientHeight - nh * k) / 2;
    fitted = true;
    draw();
  }
  /** Change the zoom so that point (px, py) of the tab stays over the same image point; default: center. */
  function zoomTo(next, px = stage.clientWidth / 2, py = stage.clientHeight / 2) {
    if (!nw) return;
    const k2 = Math.min(MAX, Math.max(Math.min(fitK(), 1) / 4, next));
    x = px - (px - x) * k2 / k;
    y = py - (py - y) * k2 / k;
    k = k2;
    fitted = false;
    draw();
  }
  const size = (n) => (n < 1024 ? t('{n} B', { n }) : n < 1024 * 1024 ? t('{n} KB', { n: Math.round(n / 1024) }) : t('{n} MB', { n: (n / 1024 / 1024).toFixed(1) }));

  /** Reload the file (after «Заменить», an edit on disk or a move): no cache, file size taken from the response. */
  async function load(next = src) {
    src = next;
    try {
      const res = await fetch(src, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      bytes = blob.size;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      blobUrl = URL.createObjectURL(blob);
      failed = false;
      img.src = blobUrl;
    } catch { failed = true; img.removeAttribute('src'); actions.info?.(); }
  }
  img.onload = () => {
    const first = !nw;
    nw = img.naturalWidth || 800; nh = img.naturalHeight || 600;
    if (first || fitted) fit(); else draw();
    img.classList.add('ready');
    actions.info?.();
  };
  img.onerror = () => { if (img.getAttribute('src')) { failed = true; actions.info?.(); } };

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (!nw) return;
    const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; // Firefox counts in lines
    const r = stage.getBoundingClientRect();
    zoomTo(k * Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top); // a touchpad pinch arrives with Ctrl
  }, { passive: false });

  // pointers: one — pan, two fingers — pinch (zoom around the midpoint between them) and pan
  const pts = new Map();
  let moved = 0, onImg = false, lastTap = null;
  const local = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const gesture = () => {
    const [a, b] = [...pts.values()];
    return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { x: a.x, y: a.y, d: 0 };
  };
  stage.onpointerdown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    stage.focus({ preventScroll: true });
    stage.setPointerCapture(e.pointerId);
    if (!pts.size) { moved = 0; onImg = e.target === img; } else moved = 99;
    pts.set(e.pointerId, local(e));
    stage.classList.add('drag');
  };
  stage.onpointermove = (e) => {
    const p = pts.get(e.pointerId);
    if (!p || !nw) return;
    const g0 = gesture(), q = local(e);
    moved += Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
    p.x = q.x; p.y = q.y;
    const g1 = gesture();
    x += g1.x - g0.x;
    y += g1.y - g0.y;
    if (g0.d > 0 && g1.d > 0) zoomTo(k * g1.d / g0.d, g1.x, g1.y); else { fitted = false; draw(); }
  };
  const up = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size) return;
    stage.classList.remove('drag');
    if (e.type !== 'pointerup' || moved > 4 || !onImg) { lastTap = null; return; }
    // double click on the image — «вписать» (fit) ⇄ larger
    const now = Date.now(), q = local(e);
    if (lastTap && now - lastTap.t < 350 && Math.hypot(q.x - lastTap.x, q.y - lastTap.y) < 24) {
      lastTap = null;
      if (fitted) zoomTo(k < 1 ? 1 : k * 2, q.x, q.y); else fit();
    } else lastTap = { t: now, x: q.x, y: q.y };
  };
  stage.onpointerup = up;
  stage.onpointercancel = up;

  stage.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !nw) return;
    const pan = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
    if (pan) { x += pan[0]; y += pan[1]; fitted = false; draw(); }
    else if (e.key === '+' || e.key === '=') zoomTo(k * STEP);
    else if (e.key === '-') zoomTo(k / STEP);
    else if (e.key === '0') fit();
    else if (e.key === '1') zoomTo(1);
    else return;
    e.preventDefault();
  });
  // the tab is resized (window, structure panel) or shown for the first time: a fitted image is fitted again
  new ResizeObserver(() => { if (nw && stage.clientWidth) { if (fitted) fit(); else draw(); } }).observe(stage);

  load();
  return {
    el, kind: 'image',
    value: '', caretInfo: { line: 1, col: 1, marks: [] },
    /** For the status bar: image and file size. */
    get info() { return failed ? t('The image failed to load') : nw ? `${nw} × ${nh} px${bytes ? ` · ${size(bytes)}` : ''}` : t('Loading…'); },
    focus: () => stage.focus({ preventScroll: true }),
    shown: () => { if (nw && fitted) fit(); },
    reload: (next) => load(next),
    destroy: () => { if (blobUrl) URL.revokeObjectURL(blobUrl); },
    // main.js calls the rest on a text editor; an image doesn't need it
    reset() {}, setMarks() {}, cmd() {}, linkInfo: () => ({}),
  };
}
