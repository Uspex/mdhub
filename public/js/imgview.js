// Картинка во вкладке MDhub — как документ (задача 22): своя панель (масштаб, «Заменить», «Вставить в документ»,
// «Путь», «Удалить»), под ней — картинка в рамках вкладки: масштаб колесом, кнопками и щипком, сдвиг перетаскиванием.
// В файл просмотр ничего не пишет; что делать кнопкам, решает main.js (actions).
import { h } from './dom.js';
import { icon } from './toolbar.js';

const MAX = 16, STEP = 1.25, EDGE = 60, PAD = 24;

/**
 * Вкладка картинки с тем же видом снаружи, что у редактора (el, focus, shown, caretInfo…), чтобы main.js держал её
 * в общем списке вкладок. actions: replace(), insert(), copy(), remove(); info() — перерисовать строку состояния.
 */
export function createImageTab(url, alt, actions) {
  let k = 1, x = 0, y = 0, nw = 0, nh = 0, fitted = true, src = url, blobUrl = null, bytes = 0, failed = false;
  const img = h('img', { class: 'iv-img', alt, draggable: 'false' });
  const keep = (e) => e.preventDefault();
  const glyph = (text) => h('span', { class: 'tglyph', text });
  const btn = (content, tip, fn, label = '') => h('button', { class: `tbtn${label ? ' wide' : ''}`, type: 'button', 'data-tip': tip, 'aria-label': label || tip, onmousedown: keep, onclick: fn },
    h('span', { class: 'tbox' }, content),
    label ? h('span', { class: 'tlabel keep', text: label }) : null);
  const pct = h('button', { class: 'iv-pct', type: 'button', 'data-tip': 'Настоящий размер (клавиша 1)', onmousedown: keep, onclick: () => zoomTo(1), text: '100%' });
  const group = (cls, ...kids) => h('div', { class: `tgroup ${cls}` }, ...kids);
  const bar = h('div', { class: 'imgbar' }, h('div', { class: 'tbar' },
    group('', btn(glyph('−'), 'Уменьшить (клавиша −)', () => zoomTo(k / STEP)), pct, btn(glyph('+'), 'Увеличить (клавиша +)', () => zoomTo(k * STEP)),
      btn(icon('fit'), 'Картинка целиком во вкладке (клавиша 0)', () => fit(), 'Вписать')),
    group('', btn(icon('swap'), 'Заменить картинку другим файлом того же вида: имя и ссылки на неё в документах остаются', () => actions.replace(), 'Заменить'),
      btn(icon('image'), 'Вставить картинку в последний открытый документ, на место курсора', () => actions.insert(), 'Вставить в документ'),
      btn(icon('copy'), 'Скопировать путь файла от корня проекта', () => actions.copy(), 'Путь')),
    group('end', btn(icon('trash'), 'Удалить файл картинки в корзину проекта', () => actions.remove(), 'Удалить'))));
  const stage = h('div', { class: 'imgview', tabindex: '-1' }, img);
  const el = h('div', { class: 'ed imgtab' }, bar, stage);

  /** Масштаб, при котором картинка целиком входит во вкладку; больше настоящего размера не растягивает. */
  const fitK = () => Math.min(1, (stage.clientWidth - 2 * PAD) / nw, (stage.clientHeight - 2 * PAD) / nh);
  function draw() {
    const w = nw * k, ht = nh * k;
    // картинку нельзя утащить за край целиком: во вкладке остаётся хотя бы полоса EDGE
    x = Math.min(stage.clientWidth - EDGE, Math.max(EDGE - w, x));
    y = Math.min(stage.clientHeight - EDGE, Math.max(EDGE - ht, y));
    // размер — шириной и высотой, а не scale: SVG и после увеличения рисуется чётко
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
  /** Сменить масштаб так, чтобы точка (px, py) вкладки осталась над той же точкой картинки; по умолчанию — середина. */
  function zoomTo(next, px = stage.clientWidth / 2, py = stage.clientHeight / 2) {
    if (!nw) return;
    const k2 = Math.min(MAX, Math.max(Math.min(fitK(), 1) / 4, next));
    x = px - (px - x) * k2 / k;
    y = py - (py - y) * k2 / k;
    k = k2;
    fitted = false;
    draw();
  }
  const size = (n) => (n < 1024 ? `${n} Б` : n < 1024 * 1024 ? `${Math.round(n / 1024)} КБ` : `${(n / 1024 / 1024).toFixed(1)} МБ`);

  /** Загрузить файл заново (после «Заменить», правки на диске или переезда): без кеша, размер файла — по ответу. */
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
    const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; // Firefox считает строками
    const r = stage.getBoundingClientRect();
    zoomTo(k * Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - r.left, e.clientY - r.top); // с Ctrl приходит щипок сенсорной панели
  }, { passive: false });

  // указатели: один — сдвиг, два пальца — щипок (масштаб вокруг середины между ними) и сдвиг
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
    // два щелчка подряд по картинке — «вписать» ⇄ крупнее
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
  // вкладка меняет размер (окно, панель структуры) или впервые показана: вписанная картинка вписывается заново
  new ResizeObserver(() => { if (nw && stage.clientWidth) { if (fitted) fit(); else draw(); } }).observe(stage);

  load();
  return {
    el, kind: 'image',
    value: '', caretInfo: { line: 1, col: 1, marks: [] },
    /** Для строки состояния: размер картинки и файла. */
    get info() { return failed ? 'Картинка не загрузилась' : nw ? `${nw} × ${nh} px${bytes ? ` · ${size(bytes)}` : ''}` : 'Загрузка…'; },
    focus: () => stage.focus({ preventScroll: true }),
    shown: () => { if (nw && fitted) fit(); },
    reload: (next) => load(next),
    destroy: () => { if (blobUrl) URL.revokeObjectURL(blobUrl); },
    // остальное main.js зовёт у редактора текста; картинке это не нужно
    reset() {}, setMarks() {}, cmd() {}, linkInfo: () => ({}),
  };
}
