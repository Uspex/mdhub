// Панель редактора: ряд групп — значок в скруглённом квадрате, у вставок ещё и подпись; слева выбор стиля строки
// (обычный текст / заголовки) в рамке, справа переключатель «Разметка». Подписи прячет CSS, когда панели тесно.
import { h } from './dom.js';

// Значки — линии 24×24, рисуются цветом текста кнопки. Строка — один path; массив — несколько.
const ICONS = {
  code: 'M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5',
  link: ['M10 13.5a4.5 4.5 0 0 0 6.6.4l2.6-2.6a4.5 4.5 0 0 0-6.4-6.4l-1.4 1.4', 'M14 10.5a4.5 4.5 0 0 0-6.6-.4l-2.6 2.6a4.5 4.5 0 0 0 6.4 6.4l1.4-1.4'],
  image: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M4 16.5l4.5-4.5 4 4 2.5-2.5 5 5', 'M15.5 9h.01'],
  table: ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M4 9.5h16M4 14.5h16M10 4v16'],
  toc: ['M6 3h12a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z', 'M8.5 7.5h7M10.5 11.5h5M10.5 15.5h5'],
  bullet: ['M9.5 6.5h10.5M9.5 12h10.5M9.5 17.5h10.5', 'M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01'],
  ordered: ['M10 6.5h10M10 12h10M10 17.5h10', 'M4 5l1.5-1v5', 'M3.8 14.3c.4-1 2.7-1 2.7.4 0 1-2.7 2.1-2.7 3.3h2.8'],
  task: ['M3.5 4.5h5v5h-5z', 'M4.8 7.1l1.1 1.1 1.8-2', 'M3.5 14.5h5v5h-5z', 'M12 7h8.5M12 17h8.5'],
  quote: ['M4.5 5v14', 'M9 7.5h11M9 12h11M9 16.5h7'],
  hr: ['M3.5 12h17', 'M8 6.5h8M8 17.5h8'],
  spell: ['M3.5 16.5 7 7.5l3.5 9M4.8 13.3h4.4', 'M13 13.5l2.6 2.6L21 10'],
  marks: ['M3 6h18v12H3z', 'M6.5 15V9l2.5 3 2.5-3v6', 'M16.5 9v6M14.5 13l2 2 2-2'],
  chev: 'M6.5 9.5 12 15l5.5-5.5',
  // вкладка картинки (imgview.js)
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
  { level: 0, label: 'Обычный текст', cls: 'p' },
  { level: 1, label: 'Заголовок 1', cls: 'h1' },
  { level: 2, label: 'Заголовок 2', cls: 'h2' },
  { level: 3, label: 'Заголовок 3', cls: 'h3' },
];
const levelOf = (line) => { const m = /^(#{1,6})\s/.exec(line || ''); return m ? m[1].length : 0; };

/**
 * Панель. run(name, ...args) — команда активного редактора; special — действия вне редактора.
 * Возвращает { update(caretInfo) } — показать, где курсор: стиль строки и оформление под ним (подсветка кнопок);
 * в ячейке таблицы (caretInfo.cell) — «Текст», а заголовки, списки и вставки блоков недоступны.
 */
export function buildToolbar(el, run, special) {
  let level = 0, menu = null;
  const keep = (e) => e.preventDefault(); // фокус остаётся в тексте
  /**
   * Кнопка: значок (имя из ICONS или готовый элемент) в квадрате; label — подпись рядом.
   * labelCls: '' — подпись прячется, когда панели тесно; 'l2' — прячется первой; 'keep' — видна всегда.
   */
  const btn = (content, tip, fn, label = '', labelCls = '') => h('button', {
    class: `tbtn${label ? ' wide' : ''}`, type: 'button', 'data-tip': tip, 'aria-label': label || tip, onclick: fn, onmousedown: keep,
  }, h('span', { class: 'tbox' }, typeof content === 'string' ? icon(content) : content),
  label ? h('span', { class: `tlabel ${labelCls}`, text: label }) : null);
  const marked = {}, blockOnly = []; // кнопки, подсвечиваемые оформлением под курсором; кнопки, которых нет в ячейке
  const mark = (key, b) => { marked[key] = b; b.setAttribute('aria-pressed', 'false'); return b; };
  const block = (b) => { blockOnly.push(b); return b; };
  const glyph = (tag, text) => h(tag, { class: 'tglyph', text });
  const group = (cls, ...kids) => h('div', { class: `tgroup ${cls}` }, ...kids.filter(Boolean));

  // выбор стиля строки
  // на кнопке — коротко (H1–H3, «Текст»), в меню — полные названия
  const styleLabel = h('span', { class: 'tstyle-label' });
  const styleBtn = h('button', { class: 'tstyle', type: 'button', 'data-tip': 'Стиль строки: обычный текст или заголовок', onmousedown: keep, onclick: () => (menu ? closeMenu() : openMenu()) },
    styleLabel, icon('chev'));
  function closeMenu() { menu?.remove(); menu = null; styleBtn.classList.remove('open'); }
  function openMenu() {
    menu = h('div', { class: 'tmenu' }, STYLES.map((s) => h('div', {
      class: `tmenu-item ${s.cls}${s.level === level ? ' cur' : ''}`, text: s.label, onmousedown: keep,
      onclick: () => { closeMenu(); if (s.level !== level) run('heading', s.level); }, // команда — переключатель: тот же уровень снял бы заголовок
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

  const marks = special.marks ? btn('marks', 'Разметка: показать исходный текст как есть — значки разметки, таблицы и картинки текстом', () => {
    special.marks.toggle(); showMarks();
  }, 'Разметка', 'keep') : null;
  const showMarks = () => { const on = special.marks.shown(); marks.classList.toggle('on', on); marks.setAttribute('aria-pressed', String(on)); };
  if (marks) showMarks();
  // проверка орфографии словарями Windows (только MDhub на ПК) — та же настройка, что в «Настройках»: подсвечена — включена
  const spell = special.spell ? btn('spell', 'Проверка орфографии', async () => {
    spell.disabled = true;
    try { await special.spell.toggle(); } finally { spell.disabled = false; showSpell(); }
  }, 'Орфография', 'l2') : null;
  const showSpell = () => { if (!spell) return; const on = special.spell.shown(); spell.classList.toggle('cur', on); spell.setAttribute('aria-pressed', String(on)); };

  const bar = h('div', { class: 'tbar', onmousedown: keep }, // щелчок мимо кнопок (и по отключённым) фокус из текста не забирает
    group('', block(styleBtn)),
    group('',
      mark('b', btn(glyph('b', 'Ж'), 'Жирный (Ctrl+B). Подсвечен — текст под курсором жирный, нажатие снимает', () => run('wrap', '**'))),
      mark('i', btn(glyph('i', 'К'), 'Курсив (Ctrl+I). Подсвечен — курсив под курсором, нажатие снимает', () => run('wrap', '*'))),
      mark('s', btn(glyph('s', 'З'), 'Зачёркнутый. Подсвечен — зачёркнуто под курсором, нажатие снимает', () => run('wrap', '~~'))),
      mark('code', btn('code', 'Код: строчный или блоком, если выделено несколько строк. Подсвечен — курсор в коде, нажатие снимает', () => run('code')))),
    group('',
      mark('bullet', block(btn('bullet', 'Маркированный список', () => run('list', 'bullet')))),
      mark('ordered', block(btn('ordered', 'Нумерованный список', () => run('list', 'ordered')))),
      mark('task', block(btn('task', 'Список с флажками', () => run('list', 'task')))),
      mark('quote', block(btn('quote', 'Цитата', () => run('list', 'quote'))))),
    group('',
      mark('link', btn('link', 'Ссылка (Ctrl+K): файл проекта — по названию, или адрес в интернете. Курсор на готовой ссылке или значок над ней — изменить её. Щелчок по ссылке — перейти', special.link, 'Ссылка')),
      btn('image', 'Картинка из файла. Ещё способы: Ctrl+V — скопированная картинка или снимок экрана; перетащить файл мышью в текст', special.image, 'Картинка')),
    group('',
      block(btn('table', 'Таблица', special.table, 'Таблица', 'l2')),
      block(btn('toc', 'Оглавление папки: список ссылок на её файлы', special.toc, 'Оглавление', 'l2')),
      block(btn('hr', 'Горизонтальная линия', () => run('hr'), 'Линия', 'l2'))),
    spell || marks ? group('end', spell, marks) : null,
  );
  // на телефоне панель — одна строка с прокруткой (app.css); стрелки по краям показывают, что за краем есть ещё кнопки,
  // и листают её. Видны, только когда в ту сторону есть что прокрутить; на ПК панель переносится — их нет.
  const more = (dir) => {
    const b = h('button', { class: `tmore ${dir}`, type: 'button', 'aria-label': dir === 'r' ? 'Ещё кнопки' : 'Назад к началу панели', onmousedown: keep,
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
    styleLabel.textContent = level ? `H${level}` : 'Текст';
    for (const [key, b] of Object.entries(marked)) { const on = !!c.marks?.has(key); b.classList.toggle('cur', on); b.setAttribute('aria-pressed', String(on)); }
    for (const b of blockOnly) b.disabled = !!c.cell;
    if (c.cell) closeMenu();
    showSpell();
  };
  update();
  return { update };
}
