// Editor toolbar: a row of groups — an icon in a rounded square, insert buttons also get a label; on the left undo / redo
// and a line style picker (plain text / headings) in a frame, on the right icons only: «Орфография» (Spelling), «Разметка» (Markdown) and the
// document outline panel. CSS hides labels when cramped.
import { h } from './dom.js';
import { t } from './i18n.js';

// Icons are 24×24 line drawings, drawn in the button's text color. A string is a single path; an array is several.
const ICONS = {
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  redo: ['M15 14l5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  code: 'M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5',
  link: ['M10 13.5a4.5 4.5 0 0 0 6.6.4l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4l-1.4 1.4', 'M14 10.5a4.5 4.5 0 0 0-6.6-.4l-2.6 2.6a4.5 4.5 0 0 0 6.4 6.4l1.4-1.4'],
  image: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M4 16.5l4.5-4.5 4 4 2.5-2.5 5 5', 'M15.5 9h.01'],
  table: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M4 9.5h16M4 14.5h16M10 4v16'],
  toc: ['M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M8.5 7.5h7M10.5 11.5h5M10.5 15.5h5'],
  bullet: ['M9.5 6.5h10.5M9.5 12h10.5M9.5 17.5h10.5', 'M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01'],
  ordered: ['M10 6.5h10M10 12h10M10 17.5h10', 'M4 5l1.5-1v5', 'M3.8 14.3c.4-1 2.7-1 2.7.4 0 1-2.7 2.1-2.7 3.3h2.8'],
  task: ['M3.5 4.5h5v5h-5z', 'M4.8 7.1l1.1 1.1 1.8-2', 'M3.5 14.5h5v5h-5z', 'M12 7h8.5M12 17h8.5'],
  quote: ['M4.5 5v14', 'M9 7.5h11M9 12h11M9 16.5h7'],
  indentMore: ['M4 5.5h16M11 10h9M11 14h9M4 18.5h16', 'M4 9l3 3-3 3'],
  indentLess: ['M4 5.5h16M11 10h9M11 14h9M4 18.5h16', 'M7 9l-3 3 3 3'],
  hr: ['M3.5 12h17', 'M8 6.5h8M8 17.5h8'],
  spell: ['M3.5 16.5 7 7.5l3.5 9M4.8 13.3h4.4', 'M13 13.5l2.6 2.6L21 10'],
  outline: ['M4 4.5h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1z', 'M14.5 4.5v15', 'M6 8.5h5.5M7.5 12h4M7.5 15.5h4'],
  marks: ['M3 6h18v12H3z', 'M6.5 15V9l2.5 3 2.5-3v6', 'M16.5 9v6M14.5 13l2 2 2-2'],
  chev: 'M6.5 9.5 12 15l5.5-5.5',
  // JSON tab (jsonview.js)
  jtree: ['M4 4.5h6M8 12h6M8 19.5h6', 'M5.5 4.5v15M5.5 12H8M5.5 19.5H8'],
  expand: ['M8 9.5 12 5.5l4 4', 'M8 14.5l4 4 4-4'],
  collapse: ['M8 5.5l4 4 4-4', 'M8 18.5l4-4 4 4'],
  braces: ['M9 4.5c-2 0-2.5 1-2.5 2.5v2.5c0 1.2-.8 2.5-2 2.5 1.2 0 2 1.3 2 2.5V17c0 1.5.5 2.5 2.5 2.5', 'M15 4.5c2 0 2.5 1 2.5 2.5v2.5c0 1.2.8 2.5 2 2.5-1.2 0-2 1.3-2 2.5V17c0 1.5-.5 2.5-2.5 2.5'],
  plus: 'M12 5v14M5 12h14',
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'M15.3 15.3 20 20'],
  // canvas tab (canvasview.js)
  canvas: ['M3.5 4.5h7v5h-7z', 'M13.5 14.5h7v5h-7z', 'M10.5 7h3.5a2 2 0 0 1 2 2v5.5'],
  minus: 'M5 12h14',
  pointer: 'M6 3.5v15.5l4.2-4.1 2.9 6.2 2.6-1.2-2.9-6.1H19z',
  pen: ['M15.5 4.5l4 4L9 19H5v-4z', 'M13 7l4 4'],
  eraser: ['M8.5 19.5h11', 'M4.6 14.6l9.8-9.8a1.5 1.5 0 0 1 2.1 0l3.2 3.2a1.5 1.5 0 0 1 0 2.1l-8.6 8.6a2.5 2.5 0 0 1-1.8.7H8.7a2.5 2.5 0 0 1-1.8-.7l-2.3-2.3a1.3 1.3 0 0 1 0-1.8z', 'M9 10.2l5.3 5.3'],
  fileCard: ['M6.5 3.5h7l4 4v13h-11z', 'M13.5 3.5v4h4', 'M9 12.5h6M9 16h6'],
  groupBox: ['M3.5 6.5v-3h3M17.5 3.5h3v3M20.5 17.5v3h-3M6.5 20.5h-3v-3', 'M7.5 8h4v4h-4zM12.5 12h4v4h-4z'],
  ungroupBox: ['M3.5 3.5h6v6h-6zM14.5 14.5h6v6h-6z', 'M14.5 6.5h3v3M9.5 17.5h-3v-3'],
  palette: ['M12 3.5a8.5 8.5 0 1 0 0 17c1.1 0 1.6-.7 1.6-1.6 0-1.3-1.1-1.6-1.1-2.7 0-.9.7-1.6 1.6-1.6h2.4a4 4 0 0 0 4-4c0-3.9-3.8-7.1-8.5-7.1z', 'M7.5 12h.01M9.5 7.8h.01M14.5 7.8h.01'],
  // image tab (imgview.js)
  fit: ['M4 9V5a1 1 0 0 1 1-1h4', 'M15 4h4a1 1 0 0 1 1 1v4', 'M20 15v4a1 1 0 0 1-1 1h-4', 'M9 20H5a1 1 0 0 1-1-1v-4'],
  swap: ['M4 8h13l-3.5-3.5', 'M20 16H7l3.5 3.5'],
  copy: ['M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z', 'M16 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3'],
  trash: ['M4.5 7h15', 'M9.5 7V4.5h5V7', 'M6.5 7l1 13h9l1-13', 'M10.5 11v5.5M13.5 11v5.5'],
};
const NS = 'http://www.w3.org/2000/svg';
export function icon(name) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'tico');
  for (const d of [ICONS[name]].flat()) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    svg.append(p);
  }
  return svg;
}

const STYLES = [
  { level: 0, label: t('Plain text'), cls: 'p' },
  { level: 1, label: t('Heading 1'), cls: 'h1' },
  { level: 2, label: t('Heading 2'), cls: 'h2' },
  { level: 3, label: t('Heading 3'), cls: 'h3' },
];
const levelOf = (line) => { const m = /^(#{1,6})\s/.exec(line || ''); return m ? m[1].length : 0; };

/**
 * Toolbar. run(name, ...args) — a command of the active editor; special — actions outside the editor.
 * Returns { update(caretInfo) } — show where the caret is: line style and formatting under it (button highlight);
 * in a table cell (caretInfo.cell) — «Текст» (Text), while headings, lists and block inserts are unavailable.
 */
export function buildToolbar(el, run, special) {
  let level = 0, menu = null;
  const keep = (e) => e.preventDefault(); // focus stays in the text
  /**
   * Button: an icon (name from ICONS or a ready element) in a square; label — a caption next to it.
   * labelCls: '' — caption hides when the toolbar is cramped; 'l2' — hides first; 'keep' — always visible.
   */
  const btn = (content, tip, fn, label = '', labelCls = '') => h('button', {
    class: `tbtn${label ? ' wide' : ''}`, type: 'button', 'data-tip': tip, 'aria-label': label || tip, onclick: fn, onmousedown: keep,
  }, h('span', { class: 'tbox' }, typeof content === 'string' ? icon(content) : content),
  label ? h('span', { class: `tlabel ${labelCls}`, text: label }) : null);
  const marked = {}, blockOnly = []; // buttons highlighted by the formatting under the caret; buttons unavailable in a table cell
  const mark = (key, b) => { marked[key] = b; b.setAttribute('aria-pressed', 'false'); return b; };
  const block = (b) => { blockOnly.push(b); return b; };
  const glyph = (tag, text) => h(tag, { class: 'tglyph', text });
  const group = (cls, ...kids) => h('div', { class: `tgroup ${cls}` }, ...kids.filter(Boolean));

  // line style picker
  // short on the button (H1–H3, «Текст»), full names in the menu
  const styleLabel = h('span', { class: 'tstyle-label' });
  const styleBtn = h('button', { class: 'tstyle', type: 'button', 'data-tip': t('Line style: plain text or heading'), onmousedown: keep, onclick: () => (menu ? closeMenu() : openMenu()) },
    styleLabel, icon('chev'));
  function closeMenu() { menu?.remove(); menu = null; styleBtn.classList.remove('open'); }
  function openMenu() {
    menu = h('div', { class: 'tmenu' }, STYLES.map((s) => h('div', {
      class: `tmenu-item ${s.cls}${s.level === level ? ' cur' : ''}`, text: s.label, onmousedown: keep,
      onclick: () => { closeMenu(); if (s.level !== level) run('heading', s.level); }, // the command is a toggle: the same level would remove the heading
    })));
    document.body.append(menu);
    const r = styleBtn.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(r.left, innerWidth - menu.offsetWidth - 4))}px`;
    menu.style.top = `${r.bottom + 6}px`;
    styleBtn.classList.add('open');
  }
  addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target) && !styleBtn.contains(e.target)) closeMenu(); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
  addEventListener('resize', closeMenu);

  const marks = special.marks ? btn('marks', t('Markdown'), () => { special.marks.toggle(); showMarks(); }) : null;
  const showMarks = () => { const on = special.marks.shown(); marks.classList.toggle('on', on); marks.setAttribute('aria-pressed', String(on)); };
  if (marks) showMarks();
  // spell check with Windows dictionaries (MDhub on PC only) — the same setting as in «Настройки» (Settings): lit = on
  const spell = special.spell ? btn('spell', t('Spell check'), async () => {
    spell.disabled = true;
    try { await special.spell.toggle(); } finally { spell.disabled = false; showSpell(); }
  }) : null;
  const showSpell = () => { if (!spell) return; const on = special.spell.shown(); spell.classList.toggle('cur', on); spell.setAttribute('aria-pressed', String(on)); };

  // the document outline panel on the right (main.js)
  const outlineBtn = btn('outline', t('Document outline'), () => { special.outline.toggle(); showOutline(); });
  const showOutline = () => { const on = special.outline.shown(); outlineBtn.classList.toggle('on', on); outlineBtn.setAttribute('aria-pressed', String(on)); };
  showOutline();

  const indentBtn = (more) => { const b = btn(more ? 'indentMore' : 'indentLess', more ? t('Increase indent (Tab)') : t('Decrease indent (Shift+Tab)'), () => run('indent', more)); b.disabled = true; return b; };
  const indentLess = indentBtn(false), indentMore = indentBtn(true);
  // undo / redo — the editor history for the whole time the tab is open (a phone has no Ctrl+Z)
  const undoBtn = btn('undo', t('Undo (Ctrl+Z)'), special.undo), redoBtn = btn('redo', t('Redo (Ctrl+Y)'), special.redo);
  const bar = h('div', { class: 'tbar', onmousedown: keep }, // a click past the buttons (or on disabled ones) does not take focus away from the text
    group('', undoBtn, redoBtn),
    group('', block(styleBtn)),
    group('',
      mark('b', btn(glyph('b', t('B')), t('Bold (Ctrl+B). Lit — the text at the caret is bold, a click removes it'), () => run('wrap', '**'))),
      mark('i', btn(glyph('i', t('I')), t('Italic (Ctrl+I). Lit — italic at the caret, a click removes it'), () => run('wrap', '*'))),
      mark('s', btn(glyph('s', t('S')), t('Strikethrough. Lit — strikethrough at the caret, a click removes it'), () => run('wrap', '~~'))),
      mark('code', btn('code', t('Code: inline, or a block if several lines are selected. Lit — the caret is in code, a click removes it'), () => run('code')))),
    group('',
      mark('bullet', block(btn('bullet', t('Bulleted list'), () => run('list', 'bullet')))),
      mark('ordered', block(btn('ordered', t('Numbered list'), () => run('list', 'ordered')))),
      mark('task', block(btn('task', t('Checklist'), () => run('list', 'task')))),
      mark('quote', block(btn('quote', t('Quote'), () => run('list', 'quote')))),
      indentLess, indentMore), // list item level — the same as Tab / Shift+Tab (a phone has no Tab)
    group('',
      mark('link', btn('link', t('Link (Ctrl+K): a project file by title, or a web address. Caret on an existing link or the icon above it — edit it. Click a link — follow it'), special.link, t('Link'))),
      btn('image', t('Image from a file. Other ways: Ctrl+V — a copied image or screenshot; drag a file into the text'), special.image, t('Image'))),
    group('',
      block(btn('table', t('Table'), special.table, t('Table'), 'l2')),
      block(btn('toc', t('Folder contents: a list of links to its files'), special.toc, t('Contents'), 'l2')),
      block(btn('hr', t('Horizontal line'), () => run('hr'), t('Line'), 'l2'))),
    group('end', spell, marks, outlineBtn),
  );
  // on a phone the toolbar is one scrolling row (app.css); arrows at the edges show there are more buttons past the edge,
  // and scroll it. Visible only when there is more to scroll that way; on PC the toolbar wraps — no arrows.
  const more = (dir) => {
    const b = h('button', { class: `tmore ${dir}`, type: 'button', 'aria-label': dir === 'r' ? t('More buttons') : t('Back to the start of the toolbar'), onmousedown: keep,
      onclick: () => bar.scrollBy({ left: (dir === 'r' ? 1 : -1) * Math.max(80, bar.clientWidth * 0.7), behavior: 'smooth' }) }, icon('chev'));
    b.hidden = true;
    return b;
  };
  const toL = more('l'), toR = more('r');
  const syncMore = () => {
    const max = bar.scrollWidth - bar.clientWidth;
    toL.hidden = bar.scrollLeft <= 2;
    toR.hidden = max <= 2 || bar.scrollLeft >= max - 2;
  };
  bar.addEventListener('scroll', syncMore, { passive: true });
  new ResizeObserver(syncMore).observe(bar);
  el.replaceChildren(h('div', { class: 'twrap' }, bar, toL, toR));

  const update = (c = {}) => {
    level = c.cell ? 0 : levelOf(c.text);
    styleLabel.textContent = level ? `H${level}` : t('Text');
    for (const [key, b] of Object.entries(marked)) { const on = !!c.marks?.has(key); b.classList.toggle('cur', on); b.setAttribute('aria-pressed', String(on)); }
    for (const b of blockOnly) b.disabled = !!c.cell;
    indentMore.disabled = !!c.cell || !c.indent?.more;
    indentLess.disabled = !!c.cell || !c.indent?.less;
    undoBtn.disabled = c.undo === false; redoBtn.disabled = c.redo === false;
    if (c.cell) closeMenu();
    showSpell();
    showOutline();
  };
  update();
  return { update };
}
