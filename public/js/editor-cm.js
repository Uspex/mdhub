// Редактор на CodeMirror 6: текст файла не меняется, оформление накладывается поверх.
// Значки разметки (#, **, `, адрес ссылки) скрыты всегда, в том числе на строке с курсором; таблицы, флажки задач,
// картинки и шапка файла показываются виджетами. Исходный текст как есть показывает только кнопка «Разметка».
import { EditorState, EditorSelection, Compartment, Transaction, Prec, StateField, StateEffect, findClusterBreak } from '@codemirror/state';
import { EditorView, keymap, drawSelection, dropCursor, highlightActiveLine, placeholder, Decoration, ViewPlugin, WidgetType } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxHighlighting, HighlightStyle, syntaxTree, ensureSyntaxTree } from '@codemirror/language';
import { search, searchKeymap } from '@codemirror/search';
import { tags as t } from '@lezer/highlight';
import { h, toast, showMenu } from './dom.js';
import { commands, clipboardImages, linkInfo, markOf, covers, listKinds } from './mdcommands.js';
import { parseTable, cellAt } from './mdtable.js';
import { spellAttr, prefs } from './settings.js';
import { TableWidget, belowTable } from './editor-table.js';

const MONO = 'Consolas, "Cascadia Mono", "Courier New", monospace';
// палитра — та же, что в css/app.css (нейтральная тёмная, акцент — лайм); менять в обоих местах
const C = { bg0: '#222222', bg1: '#232323', bg2: '#2a2a2a', bg3: '#323232', line: '#2e2e2e', line2: '#3a3a3a', line3: '#4c4c4c', text: '#d4d4d4', hi: '#f2f2f2', dim: '#8f8f8f', faint: '#727272', accent: '#c8f031', accentDim: '#8c9f3f', soft: '#d7f26e', gold: '#dcb776' };

const highlight = HighlightStyle.define([
  { tag: t.heading1, fontSize: '1.75em', fontWeight: '700', color: C.hi },
  { tag: t.heading2, fontSize: '1.4em', fontWeight: '700', color: C.hi },
  { tag: t.heading3, fontSize: '1.18em', fontWeight: '700', color: C.hi },
  { tag: [t.heading4, t.heading5, t.heading6], fontWeight: '700', color: C.hi },
  { tag: t.strong, fontWeight: '700', color: C.hi },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strikethrough, textDecoration: 'line-through', color: C.dim },
  { tag: t.link, color: C.soft },
  { tag: t.url, color: C.accentDim },
  { tag: t.monospace, fontFamily: MONO, fontSize: '0.93em', color: C.gold },
  { tag: t.quote, color: C.text },
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: C.faint },
  { tag: [t.labelName, t.atom], color: C.accentDim },
  { tag: t.comment, color: C.faint, fontStyle: 'italic' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: C.bg0, color: C.text, fontSize: 'var(--ed-font, 15px)' }, // размер и ширина — из настроек (settings.js)
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: '"Segoe UI", Tahoma, sans-serif', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { padding: '18px 0 45vh', maxWidth: 'var(--ed-width, 880px)', margin: '0 auto', caretColor: C.accent },
  '.cm-line': { padding: '0 22px' },
  // CodeMirror делает поле «только текст» (-webkit-user-modify: read-write-plaintext-only), а Edge в таком поле орфографию
  // не проверяет. С проверкой — обычное поле: ввод, вставку и перенос CodeMirror всё равно разбирает сам
  '.cm-content[contenteditable=true][spellcheck=true]': { WebkitUserModify: 'read-write' },
  // ошибка, найденная кнопкой «Орфография»
  '.cm-md-spell': { textDecoration: 'underline wavy #ff6b6b', textDecorationSkipInk: 'none', textUnderlineOffset: '3px', textDecorationThickness: '1px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: C.accent, borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#414a2a' },
  '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.025)' },
  '.cm-placeholder': { color: C.faint },
  // фоны строк — полупрозрачные: слой выделения (drawSelection) лежит под строками, сплошной фон его закрывает
  '.cm-md-code': { fontFamily: MONO, fontSize: '0.9em', backgroundColor: 'rgba(0, 0, 0, 0.235)' }, // на bg0 даёт #1a1a1a
  '.cm-md-fence': { fontSize: '11px', lineHeight: '7px' },
  '.cm-md-fence.lang': { lineHeight: '17px' },
  '.cm-md-table': { fontFamily: MONO, fontSize: '0.9em' },
  '.cm-md-quote': { backgroundColor: 'rgba(255, 255, 255, 0.027)', /* на bg0 даёт #282828 */borderLeft: `3px solid ${C.line3}`, paddingLeft: '16px', paddingRight: '16px' },
  '.cm-panels': { backgroundColor: C.bg1, color: C.text, borderTop: `1px solid ${C.line}` },
  '.cm-panels.cm-panels-bottom': { borderTop: `1px solid ${C.line}` },
  '.cm-search': { fontSize: '12.5px', padding: '7px 12px' },
  '.cm-search label': { color: C.dim },
  '.cm-search input[type=checkbox]': { accentColor: C.accent },
  '.cm-search [name=close]': { color: C.dim, fontSize: '16px', cursor: 'pointer' },
  '.cm-textfield': { backgroundColor: '#1c1c1c', border: `1px solid ${C.line2}`, borderRadius: '6px', color: C.text, fontSize: '12.5px', padding: '3px 8px', outline: 'none' },
  '.cm-textfield:focus': { borderColor: C.accentDim },
  '.cm-button': { backgroundImage: 'none', backgroundColor: C.bg3, border: `1px solid ${C.line2}`, borderRadius: '6px', color: C.text, fontSize: '12.5px', padding: '2px 9px', cursor: 'pointer' },
  '.cm-button:hover': { backgroundColor: '#3e3e3e', color: C.hi },
  '.cm-button:active': { backgroundImage: 'none', backgroundColor: '#474747' },
  '.cm-searchMatch': { backgroundColor: '#4a4226' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#786a30' },
}, { dark: true });

const phrases = EditorState.phrases.of({
  Find: 'Найти', Replace: 'Заменить', next: 'далее', previous: 'назад', all: 'все', 'match case': 'регистр', regexp: 'рег. выражение',
  'by word': 'слово целиком', replace: 'заменить', 'replace all': 'заменить все', close: 'закрыть', 'Go to line': 'К строке', go: 'перейти',
  'current match': 'текущее совпадение', 'on line': 'в строке', 'replaced $ matches': 'заменено: $', 'replaced match on line $': 'заменено в строке $',
});

// ---------- шапка файла (frontmatter): «---» в первой строке, поля, «---» ----------
// Без этого разметка читает её как линию и заголовок. Узел занимает строки от первой «---» до закрывающей.
const frontmatter = {
  defineNodes: [{ name: 'Frontmatter', block: true }],
  parseBlock: [{
    name: 'Frontmatter', before: 'HorizontalRule',
    parse(cx, line) {
      if (cx.lineStart !== 0 || !/^---\s*$/.test(line.text) || !/^(\s*#|[\w"'-][^:]*:|---\s*$)/.test(cx.peekLine())) return false;
      let to = line.text.length;
      while (cx.nextLine()) {
        to = cx.lineStart + line.text.length;
        if (/^(---|\.\.\.)\s*$/.test(line.text)) { cx.nextLine(); break; }
      }
      cx.addElement(cx.elt('Frontmatter', 0, to));
      return true;
    },
  }],
};
// ---------- ссылки вида [[файл|текст]] (остались в документах от Obsidian): показ и переход ----------
const WIKI = /^\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]/;
const wikilink = {
  defineNodes: [{ name: 'WikiLink' }],
  parseInline: [{
    name: 'WikiLink', before: 'Link',
    parse(cx, next, pos) {
      if (next !== 91 || cx.char(pos + 1) !== 91) return -1;
      const m = WIKI.exec(cx.slice(pos, Math.min(cx.end, pos + 300)));
      return m ? cx.addElement(cx.elt('WikiLink', pos, pos + m[0].length)) : -1;
    },
  }],
};

/** Позиция сразу за шапкой файла: туда ставится курсор при открытии, чтобы шапка оставалась свёрнутой. */
function afterFrontmatter(text) {
  const m = /^---[ \t]*\n(?:.*\n)*?(?:---|\.\.\.)[ \t]*\n/.exec(text);
  return m && /^(\s*#|[\w"'-][^:]*:|---\s*$)/.test(text.slice(m[0].indexOf('\n') + 1)) ? m[0].length : 0;
}

// ---------- виджеты вместо значков разметки ----------
class TextWidget extends WidgetType {
  constructor(cls, text = '') { super(); this.cls = cls; this.text = text; }
  eq(o) { return o.cls === this.cls && o.text === this.text; }
  toDOM() { return h('span', { class: this.cls, text: this.text }); }
}
/** Флажок задачи: щелчок меняет «[ ]» на «[x]» в тексте и обратно. */
class CheckWidget extends WidgetType {
  constructor(on) { super(); this.on = on; }
  eq(o) { return o.on === this.on; }
  toDOM(view) {
    const box = h('span', { class: `cm-md-check${this.on ? ' on' : ''}`, role: 'checkbox', 'aria-checked': String(this.on), text: this.on ? '✓' : '' });
    box.onmousedown = (e) => {
      e.preventDefault();
      const pos = view.posAtDOM(box), m = /^\[([ xX])\]/.exec(view.state.sliceDoc(pos, pos + 3));
      if (m) view.dispatch({ changes: { from: pos + 1, to: pos + 2, insert: m[1] === ' ' ? 'x' : ' ' }, userEvent: 'input' });
    };
    return box;
  }
  ignoreEvent() { return true; }
}
/**
 * Картинка вместо «![подпись](адрес)». Щелчок выделяет её (Delete — удалить) и показывает кнопки того, что с картинкой
 * можно сделать в markdown: подпись, замена файла, открыть во вкладке (imgview.js), удаление. Размер и выравнивание markdown не хранит.
 */
class ImageWidget extends WidgetType {
  constructor(url, alt, src, len, hooks) { super(); this.url = url; this.alt = alt; this.src = src; this.len = len; this.hooks = hooks; }
  eq(o) { return o.url === this.url && o.alt === this.alt && o.src === this.src && o.len === this.len; }
  toDOM(view) {
    const { alt, hooks } = this, box = h('span', { class: 'cm-md-imgbox' });
    box._len = this.len;
    const range = () => { const from = view.posAtDOM(box); return { from, to: from + this.len }; };
    const note = (text) => h('span', { class: 'cm-md-imgnote', text: `${text}${alt ? `: ${alt}` : ''}` });
    const img = this.url ? h('img', { class: 'cm-md-img', src: this.url, alt, 'data-tip': alt || null }) : note('картинка из интернета не загружается');
    img.onload = () => view.requestMeasure();
    img.onerror = () => { img.replaceWith(note('нет файла картинки')); view.requestMeasure(); };
    /** Заменить часть разметки картинки: node — имя её узла (адрес), иначе подпись между «![» и «]». */
    const put = (text, node) => {
      const { from, to } = range();
      let a = from + 2, b = a + alt.length;
      if (node) {
        let image = (ensureSyntaxTree(view.state, to, 50) ?? syntaxTree(view.state)).resolveInner(from + 1, 1);
        while (image && image.name !== 'Image') image = image.parent;
        const n = image?.getChild(node);
        if (!n) return;
        a = n.from; b = n.to;
      }
      view.dispatch({ changes: { from: a, to: b, insert: text }, selection: { anchor: from, head: to + text.length - (b - a) }, userEvent: 'input' });
      view.focus();
    };
    const btn = (label, tip, fn) => h('button', { class: 'mini-btn', 'data-tip': tip, tabindex: '-1', text: label, onmousedown: (e) => e.preventDefault(), onclick: fn });
    const tools = h('span', { class: 'cm-md-imgtools' },
      btn('Подпись', 'Изменить подпись: она видна при наведении и вместо картинки, если файла нет', async () => {
        const next = await hooks.imageCaption?.(alt);
        if (next != null) put(next.replace(/[\[\]\\\s]+/g, ' ').trim()); else view.focus();
      }),
      btn('Заменить', 'Выбрать другой файл для этой картинки', async () => {
        const href = await hooks.replaceImage?.();
        if (href) put(href, 'URL'); else view.focus();
      }),
      btn('Открыть', 'Открыть картинку во вкладке: масштаб, замена файла, удаление. То же — двойной щелчок по картинке', () => { if (this.url) hooks.openImage?.(this.url); }),
      btn('Удалить', 'Убрать картинку из документа (Ctrl+Z — вернуть). Файл в папке img остаётся', () => {
        const { from, to } = range();
        view.dispatch({ changes: { from, to }, selection: { anchor: from }, userEvent: 'delete' });
        view.focus();
      }));
    box.append(img, tools);
    box.onmousedown = (e) => {
      if (e.target.closest('.cm-md-imgtools')) return;
      e.preventDefault();
      const { from, to } = range();
      view.dispatch({ selection: { anchor: from, head: to }, userEvent: 'select.pointer' });
      view.focus();
    };
    box.ondblclick = (e) => { if (this.url && !e.target.closest('.cm-md-imgtools')) hooks.openImage?.(this.url); };
    return box;
  }
  ignoreEvent() { return true; }
}
/** Свёрнутая шапка файла. Её поля видны и правятся в режиме «Разметка». */
class FrontWidget extends WidgetType {
  constructor(n) { super(); this.n = n; }
  eq(o) { return o.n === this.n; }
  toDOM() {
    const dom = h('div', { class: 'cm-md-frontbox', 'data-tip': 'Служебные поля в начале файла. Показать и изменить — кнопка «Разметка»', text: `Шапка файла · строк: ${this.n}` });
    dom.onmousedown = (e) => { e.preventDefault(); toast('Поля шапки видны и правятся в режиме «Разметка»'); };
    return dom;
  }
  ignoreEvent() { return true; }
}

// ---------- какие значки разметки скрыты ----------
// В обычном режиме значки не показываются нигде, в том числе на строке с курсором; исходный текст — кнопка «Разметка».
const INLINE_BOX = new Set(['Emphasis', 'StrongEmphasis', 'Strikethrough', 'InlineCode', 'Link']);
const INLINE_MARK = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark', 'LinkMark', 'URL', 'LinkTitle']);
/** Значок внутри строки: звёздочки, тильды, обратные кавычки, скобки и адрес ссылки. */
function isInlineMark(node) {
  const name = node.name, parent = node.parent?.name;
  if (name === 'EmphasisMark' || name === 'StrikethroughMark') return true;
  if (name === 'CodeMark') return parent === 'InlineCode';
  // «[!info]» и «[текст]» без адреса остаются как есть
  return parent === 'Link' && (name === 'LinkMark' || name === 'URL' || name === 'LinkTitle') && !!node.parent.getChild('URL');
}
/** Скрытые части ссылки [[имя|текст]]: от начала до a и от b до конца. */
function wikiParts(doc, node) {
  const m = WIKI.exec(doc.sliceString(node.from, node.to));
  return m ? { a: m[2] ? node.from + 3 + m[1].length : node.from + 2, b: node.to - 2 } : null;
}
/** Конец значка начала строки вместе с пробелом за ним («### », «> », «- », «[ ] ») или -1, если узел не такой значок. */
function prefixTo(doc, node) {
  const name = node.name, sp = doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0;
  if (name === 'HeaderMark') return sp && node.parent?.name.startsWith('ATXHeading') && node.from === node.parent.from ? node.to + 1 : -1;
  if (name === 'QuoteMark') return node.to + sp;
  if (name === 'ListMark') return sp && node.parent?.parent?.name === 'BulletList' ? node.to + 1 : -1;
  if (name === 'TaskMarker') return node.to + sp;
  return -1;
}
/** Скрытые значки в начале строки: { start, end }; start — за отступом, end — где начинается текст (start, если значков нет). */
function linePrefix(state, line) {
  const doc = state.doc, tree = syntaxTree(state), start = line.from + /^\s*/.exec(line.text)[0].length;
  let end = start;
  for (let i = 0; i < 12; i++) {
    const n = tree.resolveInner(end, 1);
    if (n.from !== end) break;
    const to = prefixTo(doc, n);
    if (to <= end) break;
    end = to;
  }
  return { start, end };
}
/** Начало цепочки скрытых значков внутри строки, которая кончается в pos (сам pos, если слева значка нет). */
function marksBefore(state, pos) {
  const tree = syntaxTree(state), doc = state.doc;
  for (let i = 0; i < 12; i++) {
    const n = tree.resolveInner(pos, -1);
    if (n.name === 'WikiLink') {
      const p = wikiParts(doc, n);
      if (p && pos === n.to) pos = p.b; else if (p && pos === p.a) pos = n.from; else break;
    } else if (n.to === pos && n.from < pos && isInlineMark(n)) pos = n.from; else break;
  }
  return pos;
}
/** Конец цепочки скрытых значков внутри строки, которая начинается в pos. */
function marksAfter(state, pos) {
  const tree = syntaxTree(state), doc = state.doc;
  for (let i = 0; i < 12; i++) {
    const n = tree.resolveInner(pos, 1);
    if (n.name === 'WikiLink') {
      const p = wikiParts(doc, n);
      if (p && pos === n.from) pos = p.a; else if (p && pos === p.b) pos = n.to; else break;
    } else if (n.from === pos && n.to > pos && isInlineMark(n)) pos = n.to; else break;
  }
  return pos;
}
/** Закрытый блок кода верхнего уровня: { open, close } — строки его ограждений «```» (они скрыты); иначе null. */
function fences(state, node) {
  if (node.name !== 'FencedCode' || node.parent?.name !== 'Document') return null;
  const doc = state.doc, first = node.firstChild, last = node.lastChild;
  if (first?.name !== 'CodeMark' || last?.name !== 'CodeMark' || last.from === first.from) return null;
  const open = doc.lineAt(first.from), close = doc.lineAt(last.from);
  // незакрытый блок, блок без единой строки кода и ограждения с отступом остаются видны: курсору там нужно место
  if (open.from !== first.from || close.from !== last.from || close.to !== last.to || close.number < open.number + 2) return null;
  return { open, close };
}
/** Скрытое ограждение блока кода в строке line: { open, close, isOpen } или null. */
function fenceAt(state, line) {
  let node = syntaxTree(state).resolveInner(line.from, 1);
  while (node && node.name !== 'FencedCode') node = node.parent;
  const f = node && fences(state, node);
  return f && (f.open.number === line.number || f.close.number === line.number) ? { ...f, isOpen: f.open.number === line.number } : null;
}
const fenceLine = (state, n) => (n >= 1 && n <= state.doc.lines ? fenceAt(state, state.doc.line(n)) : null);
/** Стоит ли позиция внутри жирного, курсива, кода, ссылки. */
function insideBox(state, pos, side) {
  for (let n = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) if (INLINE_BOX.has(n.name)) return true;
  return false;
}

// ---------- клавиши при скрытых значках ----------
const single = (state) => (state.selection.ranges.length === 1 ? state.selection.main : null);
const moveTo = (view, pos) => { view.dispatch({ selection: { anchor: pos }, scrollIntoView: true, userEvent: 'select' }); return true; };
/**
 * Удалить видимый текст from…to. Жирный, код, ссылка, в которых после этого не останется текста, удаляются вместе
 * со значками — иначе от них остались бы голые «****». caret — где оставить курсор, если ничего не расширилось.
 */
function deleteVisible(view, from, to, caret = from) {
  const state = view.state;
  for (let n = syntaxTree(state).resolveInner(from, 1); n; n = n.parent) {
    if (!INLINE_BOX.has(n.name) || n.from > from || n.to < to) continue;
    if (from <= marksAfter(state, n.from) && to >= marksBefore(state, n.to)) { from = caret = n.from; to = n.to; }
  }
  view.dispatch({ changes: { from, to }, selection: { anchor: Math.min(caret, from) }, scrollIntoView: true, userEvent: 'delete' });
  return true;
}
/** Удаляется то, что видно: скрытый значок перед курсором пропускается, стирается буква за ним. */
function backspace(view) {
  const state = view.state, sel = single(state);
  if (!sel) return false;
  const line = state.doc.lineAt(sel.from);
  if (!sel.empty) return sel.to <= line.to ? deleteVisible(view, sel.from, sel.to) : false;
  const up = sel.head === line.from ? fenceLine(state, line.number - 1) : null;
  if (up?.isOpen) {
    // начало первой строки кода: склеивать её со скрытым ограждением нельзя; блок, из которого стёрт весь код, убирается
    if (up.close.number === line.number + 1 && line.text === '') {
      const end = up.close.number < state.doc.lines ? state.doc.line(up.close.number + 1).from : up.close.to;
      view.dispatch({ changes: { from: up.open.from, to: end }, selection: { anchor: up.open.from }, scrollIntoView: true, userEvent: 'delete' });
    }
    return true;
  }
  // строка под блоком кода: пустая удаляется как обычно, из непустой курсор уходит в конец кода
  if (up && line.text.trim() !== '') return moveTo(view, state.doc.line(line.number - 2).to);
  const p = marksBefore(state, sel.head);
  if (p === sel.head && !insideBox(state, p, -1)) return false;
  const pre = linePrefix(state, line), before = syntaxTree(state).resolveInner(p, -1);
  // слева начало строки, значки начала строки или картинка: их удаляет обычная команда — от места перед значком
  if (p === line.from || (pre.end > pre.start && p === pre.end) || (before.name === 'Image' && before.to === p)) {
    if (p !== sel.head) view.dispatch({ selection: { anchor: p } });
    return false;
  }
  return deleteVisible(view, line.from + findClusterBreak(line.text, p - line.from, false), p);
}
function deleteForward(view) {
  const state = view.state, sel = single(state);
  if (!sel) return false;
  const line = state.doc.lineAt(sel.from);
  if (!sel.empty) return sel.to <= line.to ? deleteVisible(view, sel.from, sel.to) : false;
  // конец последней строки кода и конец непустой строки над блоком кода: дальше скрытое ограждение, склеивать с ним нельзя
  const down = sel.head === line.to ? fenceLine(state, line.number + 1) : null;
  if (down && (!down.isOpen || line.text.trim() !== '')) return true;
  const p = marksAfter(state, sel.head);
  if (p === sel.head && !insideBox(state, p, 1)) return false;
  const after = syntaxTree(state).resolveInner(p, 1);
  if (p === line.to || (after.name === 'Image' && after.from === p)) {
    if (p !== sel.head) view.dispatch({ selection: { anchor: p } });
    return false;
  }
  return deleteVisible(view, p, line.from + findClusterBreak(line.text, p - line.from, true), sel.head);
}
/** Стрелка влево: скрытый значок не отнимает нажатие; из начала текста строки — на строку выше, мимо «### », «- ». */
function caretLeft(view) {
  const state = view.state, sel = single(state);
  if (!sel?.empty) return false;
  const line = state.doc.lineAt(sel.head), pre = linePrefix(state, line), p = marksBefore(state, sel.head);
  if (pre.end > pre.start && p === pre.end) return moveTo(view, line.number > 1 ? line.from - 1 : sel.head);
  return p === sel.head ? false : moveTo(view, view.moveByChar(EditorSelection.cursor(p), false).head);
}
function caretRight(view) {
  const state = view.state, sel = single(state);
  if (!sel?.empty) return false;
  const p = marksAfter(state, sel.head);
  return p === sel.head ? false : moveTo(view, view.moveByChar(EditorSelection.cursor(p), true).head);
}
/** Ctrl+влево из начала текста строки: на строку выше (обычная команда упёрлась бы в скрытые значки). */
function wordLeft(view) {
  const state = view.state, sel = single(state);
  if (!sel?.empty) return false;
  const line = state.doc.lineAt(sel.head), pre = linePrefix(state, line);
  return pre.end > pre.start && sel.head === pre.end ? moveTo(view, line.number > 1 ? line.from - 1 : sel.head) : false;
}
/** Enter в начале заголовка: пустая строка над ним, заголовок остаётся заголовком. */
function enterBeforeHeading(view) {
  const state = view.state, sel = single(state);
  if (!sel?.empty) return false;
  const line = state.doc.lineAt(sel.head), pre = linePrefix(state, line);
  if (pre.end === pre.start || sel.head !== pre.end || line.to === pre.end) return false;
  if (!(syntaxTree(state).resolveInner(pre.start, 1).parent?.name ?? '').startsWith('ATXHeading')) return false;
  view.dispatch({ changes: { from: line.from, insert: '\n' }, scrollIntoView: true, userEvent: 'input' });
  return true;
}
/** Стрелка вниз или вверх со строки рядом с таблицей: в её ячейку (обычная команда таблицу перешагивает). */
const intoTableBy = (forward) => (view) => {
  const state = view.state, doc = state.doc, sel = single(state);
  if (!sel?.empty) return false;
  const line = doc.lineAt(sel.head), target = view.moveVertically(sel, forward).head, n = line.number + (forward ? 1 : -1);
  if ((forward ? target <= line.to : target >= line.from) || n < 1 || n > doc.lines) return false; // строка с переносом: ещё есть куда идти
  const next = doc.line(n);
  let node = syntaxTree(state).resolveInner(forward ? next.from : next.to, forward ? 1 : -1);
  while (node && node.name !== 'Table') node = node.parent;
  const b = node && blockRange(state, node);
  if (!b || (forward ? b.from !== next.from : b.to !== next.to)) return false;
  const box = [...view.dom.querySelectorAll('.cm-md-tablebox')].find((x) => view.posAtDOM(x) === b.from);
  return !!box?._focusCell(forward ? -1 : parseTable(b.src).rows.length - 1, 0);
};
const hiddenKeys = Prec.highest(keymap.of([
  { key: 'ArrowDown', run: intoTableBy(true) }, { key: 'ArrowUp', run: intoTableBy(false) },
  { key: 'Backspace', run: backspace }, { key: 'Delete', run: deleteForward },
  { key: 'ArrowLeft', run: caretLeft }, { key: 'ArrowRight', run: caretRight }, { key: 'Mod-ArrowLeft', run: wordLeft },
  { key: 'Enter', run: enterBeforeHeading },
]));
// ---------- Tab в списке ----------
const LIST_LINE = /^( *)([-*+]|\d{1,9}[.)])( +|$)/;
/** Пункт списка в строке n: { ind — отступ, content — где начинается текст пункта } или null. */
function listLine(doc, n) {
  const m = LIST_LINE.exec(doc.line(n).text);
  return m ? { ind: m[1].length, content: m[1].length + m[2].length + Math.max(1, m[3].length) } : null;
}
const leadSpaces = (text) => /^ */.exec(text)[0].length;
/**
 * Tab в пункте списка — вложить его в пункт выше: отступ ставится ровно под текст соседа (2 для «- », 3 для «1. »),
 * как требует markdown; Shift+Tab — вернуть на уровень родителя. Подпункты переезжают вместе с пунктом.
 * Не список — false, дальше работает обычный Tab.
 */
const listIndent = (more) => (view) => {
  const state = view.state, doc = state.doc, sel = state.selection.main;
  const first = doc.lineAt(sel.from).number, last = doc.lineAt(sel.to).number, item = listLine(doc, first);
  if (!item) return false;
  let target = more ? -1 : 0;
  for (let n = first - 1; n >= 1 && n > first - 500; n--) {
    const text = doc.line(n).text;
    if (!text.trim()) continue;
    const it = listLine(doc, n);
    if (!it) { if (leadSpaces(text) <= item.ind) break; continue; } // продолжение текста пункта — дальше вверх
    if (more ? it.ind === item.ind : it.ind < item.ind) { target = more ? it.content : it.ind; break; }
    if (it.ind < item.ind) break; // выше только родитель: первому подпункту вкладываться некуда
  }
  if (target < 0 || target === item.ind) return true; // Tab всё равно съедаем — иначе вставились бы пробелы
  const delta = target - item.ind, base = leadSpaces(doc.line(last).text);
  let end = last;
  while (end < doc.lines) { // подпункты и продолжения последнего пункта — строки с большим отступом
    const text = doc.line(end + 1).text;
    if (!text.trim() || leadSpaces(text) <= base) break;
    end++;
  }
  const changes = [];
  for (let n = first; n <= end; n++) {
    const l = doc.line(n);
    if (delta > 0) changes.push({ from: l.from, insert: ' '.repeat(delta) });
    else changes.push({ from: l.from, to: l.from + Math.min(-delta, leadSpaces(l.text)) });
  }
  view.dispatch({ changes, scrollIntoView: true, userEvent: delta > 0 ? 'input.indent' : 'delete.dedent' });
  return true;
};

/** Позиция за скрытыми значками начала строки, если pos стоит перед ними. */
function afterPrefix(state, pos) {
  const pre = linePrefix(state, state.doc.lineAt(pos));
  return pre.end > pre.start && pos < pre.end ? pre.end : pos;
}
/**
 * Курсор не встаёт туда, где текст скрыт: перед значками начала строки («### », «- », «> ») и на строки ограждений
 * блока кода — набранное там сломало бы разметку. С ограждения он уходит дальше по ходу движения; если блок кода
 * стоит на краю документа, для выхода из него добавляется пустая строка.
 */
const caretAfterPrefix = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection && !tr.docChanged) return tr;
  const state = tr.state, sel = single(state);
  if (!sel?.empty) return tr;
  const doc = state.doc, line = doc.lineAt(sel.head), f = fenceAt(state, line);
  if (!f) { const pos = afterPrefix(state, sel.head); return pos === sel.head ? tr : [tr, { selection: { anchor: pos }, sequential: true }]; }
  const keys = tr.isUserEvent('select') && !tr.isUserEvent('select.pointer'), typing = tr.isUserEvent('input'), edit = typing || tr.isUserEvent('delete');
  const old = tr.changes.mapPos(tr.startState.selection.main.head);
  const to = (pos) => ({ selection: { anchor: afterPrefix(state, pos) } });
  let fix = null;
  if (f.isOpen) {
    if (edit || (keys && old > line.to)) fix = line.number > 1 ? to(doc.line(line.number - 1).to) : keys ? { changes: { from: 0, insert: '\n' }, selection: { anchor: 0 } } : null;
    fix ??= to(doc.line(line.number + 1).from);
  } else {
    if (edit || (keys && old < line.from)) fix = line.number < doc.lines ? to(doc.line(line.number + 1).from) : keys || typing ? { changes: { from: doc.length, insert: '\n' }, selection: { anchor: doc.length + 1 } } : null;
    fix ??= to(doc.line(line.number - 1).to);
  }
  return [tr, { ...fix, sequential: true }];
});

// ---------- оформление по дереву разметки ----------
const hidden = Decoration.replace({});
// spellcheck=false — код, адреса и шапку файла проверка орфографии не подчёркивает
const noSpell = { spellcheck: 'false' }, markNoSpell = Decoration.mark({ attributes: noSpell });
const lineCode = Decoration.line({ class: 'cm-md-code', attributes: noSpell }), lineTable = Decoration.line({ class: 'cm-md-table' }), lineQuote = Decoration.line({ class: 'cm-md-quote' });
const lineFence = Decoration.line({ class: 'cm-md-fence', attributes: noSpell }), lineFenceLang = Decoration.line({ class: 'cm-md-fence lang', attributes: noSpell });
const lineFront = Decoration.line({ class: 'cm-md-front', attributes: noSpell }), markDone = Decoration.mark({ class: 'cm-md-done' }), markLink = Decoration.mark({ class: 'cm-md-link' });
const bullet = Decoration.replace({ widget: new TextWidget('cm-md-bullet', '•') }), rule = Decoration.replace({ widget: new TextWidget('cm-md-hr') });
const listPads = [];
/** Поле строки вложенного пункта: 22px — обычное поле строки, плюс 1.6em на уровень. */
const listPad = (lvl) => (listPads[lvl] ??= Decoration.line({ attributes: { style: `padding-left: calc(22px + ${lvl * 1.6}em)` } }));
const checkbox = [Decoration.replace({ widget: new CheckWidget(false) }), Decoration.replace({ widget: new CheckWidget(true) })];

/** Блок верхнего уровня (таблица, шапка файла), который показывается виджетом целиком: { from, to, src } или null. */
function blockRange(state, node) {
  if (node.parent?.name !== 'Document') return null;
  const doc = state.doc, first = doc.lineAt(node.from), last = doc.lineAt(node.to);
  if (first.from !== node.from || doc.sliceString(node.to, last.to).trim() !== '') return null;
  const from = node.from, to = last.to, src = doc.sliceString(from, to);
  return node.name === 'Table' && !parseTable(src) ? null : { from, to, src };
}

/** Оформление видимой части: { all — все декорации, atomic — скрытое и заменённое виджетами (курсор их перешагивает) }. */
function decorate(view, hideMarks, hooks) {
  const { state } = view, doc = state.doc, out = [], solid = [];
  const lines = (from, to, deco) => { for (let n = doc.lineAt(from).number, e = doc.lineAt(Math.max(from, to - 1)).number; n <= e; n++) out.push(deco.range(doc.line(n).from)); };
  const replace = (deco, from, to) => { if (to > from) { const r = deco.range(from, to); out.push(r); solid.push(r); } };
  // вложенный пункт: пробелы отступа скрыты (их 2–3, в пропорциональном шрифте почти не видно), уровень — полем строки
  const listLevel = (mark) => {
    const line = doc.lineAt(mark.from);
    if (mark.from === line.from || doc.sliceString(line.from, mark.from).trim()) return;
    let lvl = -1;
    for (let p = mark.parent; p; p = p.parent) if (p.name === 'ListItem') lvl++;
    replace(hidden, line.from, mark.from);
    if (lvl > 0) out.push(listPad(lvl).range(line.from));
  };
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter(node) {
        const name = node.name;
        if (name === 'FencedCode' || name === 'CodeBlock') {
          lines(node.from, node.to, lineCode);
          const f = hideMarks && name === 'FencedCode' ? fences(state, node.node) : null;
          if (f) {
            // строки «```» становятся узкими полями блока; язык показывается меткой в углу
            const lang = f.open.text.replace(/^[`~]+/, '').trim();
            out.push((lang ? lineFenceLang : lineFence).range(f.open.from), lineFence.range(f.close.from));
            replace(lang ? Decoration.replace({ widget: new TextWidget('cm-md-lang', lang) }) : hidden, f.open.from, f.open.to);
            replace(hidden, f.close.from, f.close.to);
          }
          return false;
        }
        if (name === 'Table' || name === 'Frontmatter') {
          if (!hideMarks || !blockRange(state, node.node)) lines(node.from, node.to, name === 'Table' ? lineTable : lineFront);
          return false;
        }
        if (name === 'Blockquote') lines(node.from, node.to, lineQuote);
        if (name === 'WikiLink') {
          const p = wikiParts(doc, node);
          if (!p) return false;
          out.push(markLink.range(p.a, p.b));
          if (p.a > node.from) out.push(markNoSpell.range(node.from, p.a)); // имя файла в [[имя|текст]]
          if (hideMarks) { replace(hidden, node.from, p.a); replace(hidden, p.b, node.to); }
          return false;
        }
        if (name === 'InlineCode' || name === 'URL' || name === 'Autolink' || name === 'HTMLTag' || name === 'HTMLBlock') out.push(markNoSpell.range(node.from, node.to));
        if (!hideMarks) return;
        if (name === 'Image') {
          if (doc.lineAt(node.from).number !== doc.lineAt(node.to).number) return false;
          const url = node.node.getChild('URL'), src = url ? doc.sliceString(url.from, url.to) : '';
          const alt = /^!\[([^\]]*)\]/.exec(doc.sliceString(node.from, node.to))?.[1] ?? '';
          replace(Decoration.replace({ widget: new ImageWidget(hooks.imageUrl?.(src) ?? null, alt, src, node.to - node.from, hooks) }), node.from, node.to);
          return false;
        }
        if (INLINE_MARK.has(name)) { if (isInlineMark(node.node)) replace(hidden, node.from, node.to); return; }
        if (name === 'HorizontalRule') { replace(rule, node.from, node.to); return; }
        if (name !== 'HeaderMark' && name !== 'QuoteMark' && name !== 'ListMark' && name !== 'TaskMarker') return;
        const n = node.node, end = prefixTo(doc, n);
        if (name === 'ListMark') listLevel(n);
        if (name === 'TaskMarker') {
          const done = /x/i.test(doc.sliceString(n.from, n.to));
          replace(checkbox[done ? 1 : 0], n.from, end);
          if (done && n.parent && n.parent.to > end) out.push(markDone.range(end, n.parent.to));
        } else if (end > n.from) replace(name === 'ListMark' && n.nextSibling?.name !== 'Task' ? bullet : hidden, n.from, end);
        else if (name === 'HeaderMark' && n.parent?.name.startsWith('ATXHeading') && n.from !== n.parent.from) replace(hidden, n.from, n.to); // закрывающие «##»
      },
    });
  }
  return { all: Decoration.set(out, true), atomic: Decoration.set(solid, true) };
}

/** Таблицы и шапка файла виджетами. Блочные виджеты CodeMirror принимает только из поля состояния. */
function blockDecorations(state, hooks) {
  const out = [], tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state), sel = state.selection.main;
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    if (n.name !== 'Table' && n.name !== 'Frontmatter') continue;
    const b = blockRange(state, n);
    if (!b) continue;
    // выделение текста внутри таблицы (найденное поиском) отмечается ячейкой: сам текст таблицы скрыт
    const mark = n.name === 'Table' && !sel.empty && sel.from >= b.from && sel.to <= b.to ? cellAt(b.src, sel.from - b.from) : null;
    const widget = n.name === 'Table' ? new TableWidget(b.src, hooks, mark) : new FrontWidget(b.src.split('\n').length);
    out.push(Decoration.replace({ widget, block: true }).range(b.from, b.to));
  }
  return Decoration.set(out);
}

const marksOn = new Compartment();
function decorations(hideMarks, hooks) {
  const inline = ViewPlugin.fromClass(class {
    constructor(view) { this.set(view); }
    set(view) { const d = decorate(view, hideMarks, hooks); this.decorations = d.all; this.atomic = d.atomic; }
    update(u) { if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.set(u.view); }
  }, { decorations: (v) => v.decorations });
  if (!hideMarks) return inline;
  const blocks = StateField.define({
    create: (state) => blockDecorations(state, hooks),
    update: (value, tr) => (tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? blockDecorations(tr.state, hooks) : value),
    provide: (f) => EditorView.decorations.from(f),
  });
  return [inline, blocks, EditorView.atomicRanges.of((view) => view.plugin(inline)?.atomic ?? Decoration.none), hiddenKeys, caretAfterPrefix];
}

/**
 * Куда поставить курсор для картинки, брошенной мышью в позицию pos. Внутрь таблицы или шапки файла, показанных
 * виджетом, вставлять нельзя (блок раскрылся бы текстом, а картинка легла бы в его разметку) — тогда под блок,
 * отдельным абзацем: block = true. tr — транзакция, ставящая курсор.
 */
function dropPlace(state, pos, widgets) {
  const doc = state.doc, len = doc.length, tree = ensureSyntaxTree(state, len, 50) ?? syntaxTree(state);
  if (widgets) for (const side of [-1, 1]) for (let n = tree.resolveInner(pos, side); n; n = n.parent) {
    if ((n.name !== 'Table' && n.name !== 'Frontmatter') || !blockRange(state, n)) continue;
    const next = doc.lineAt(n.to).number + 1;
    if (next > doc.lines) return { block: true, tr: { changes: { from: len, insert: '\n' }, selection: { anchor: len + 1 }, scrollIntoView: true } };
    return { block: true, tr: { selection: { anchor: doc.line(next).from }, scrollIntoView: true } };
  }
  return { block: false, tr: { selection: { anchor: pos }, scrollIntoView: true } };
}

/** Адрес ссылки под позицией в тексте (для Ctrl+щелчка). */
function linkAt(state, pos) {
  for (let n = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (n.name === 'WikiLink') { const m = WIKI.exec(state.sliceDoc(n.from, n.to)); return m ? `wiki:${m[1]}` : null; }
    if (n.name === 'URL') return state.sliceDoc(n.from, n.to);
    if (n.name === 'Link' || n.name === 'Autolink') { const url = n.getChild('URL'); return url ? state.sliceDoc(url.from, url.to) : null; }
  }
  return null;
}

/** Узел ссылки у позиции (внутри или вплотную с одной из сторон): Link с адресом, Autolink или WikiLink. */
function linkNodeAt(state, pos) {
  for (const side of [-1, 1]) for (let n = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) {
    if (n.name === 'WikiLink' || n.name === 'Autolink' || (n.name === 'Link' && n.getChild('URL'))) return n;
  }
  return null;
}
/** Ссылка под точкой экрана — только если точка над её текстом (а не правее конца строки и т. п.). */
function linkUnder(view, x, y) {
  const pos = view.posAtCoords({ x, y });
  if (pos == null) return null;
  const n = linkNodeAt(view.state, pos);
  if (!n) return null;
  const r = document.createRange();
  try { const a = view.domAtPos(n.from), b = view.domAtPos(n.to); r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); } catch { return null; }
  const hit = [...r.getClientRects()].some((q) => q.width > 0 && x >= q.left - 1 && x <= q.right + 1 && y >= q.top - 1 && y <= q.bottom + 1);
  return hit ? { from: n.from, to: n.to, name: n.name, url: linkAt(view.state, n.from + 1) } : null;
}

/** Узлы разбора, которые подсвечивают кнопки панели (`Код` — и строчный, и блок с ограждениями). */
const NODE_MARK = { StrongEmphasis: 'b', Emphasis: 'i', Strikethrough: 's', InlineCode: 'code', FencedCode: 'code', Link: 'link' };
/**
 * Оформление вокруг курсора или выделения по дереву разбора: [{ tag, name, from, to, open, close }]. Пустой курсор —
 * строго внутри (covers): за закрывающими значками набранное уже не оформлено.
 */
function spansCM(state) {
  const { from, to, empty, head } = state.selection.main, out = [];
  for (let n = syntaxTree(state).resolveInner(empty ? head : from, empty ? -1 : 1); n; n = n.parent) {
    const tag = NODE_MARK[n.name];
    if (!tag || !covers(n, from, to)) continue;
    const a = n.firstChild, b = n.lastChild;
    out.push({ tag, name: n.name, from: n.from, to: n.to, open: a ? a.to - n.from : 0, close: b && b !== a ? n.to - b.from : 0 });
  }
  return out;
}

export const kind = 'codemirror';
// ---------- проверка орфографии кнопкой «Орфография» (словари Windows через сервер, POST /api/spell) ----------
// Браузер в длинном поле размечает ошибки только у курсора, поэтому проверяем сами: слова документа уходят на сервер,
// неверные подчёркиваются здесь. Ответы копятся на всю страницу: повторно спрашиваются только новые слова.
const WORD = /\p{L}[\p{L}\p{M}]*(?:[-'’]\p{L}[\p{L}\p{M}]*)*/gu;
const NO_SPELL = new Set(['InlineCode', 'FencedCode', 'CodeBlock', 'CodeText', 'URL', 'Autolink', 'HTMLTag', 'HTMLBlock', 'Frontmatter', 'WikiLink', 'LinkLabel']);
const spellCache = new Map(); // слово → варианты (неверное) или null (верное / пропущено)
let spellQueue = Promise.resolve(); // запросы к серверу — по одному: открытые разом вкладки не запускают проверку параллельно
let spellFailed = ''; // последняя ошибка проверки: одна и та же не показывается каждой вкладкой
const setSpell = StateEffect.define();
const spellState = StateField.define({
  create: () => ({ on: false }),
  update: (v, tr) => { for (const e of tr.effects) if (e.is(setSpell)) v = e.value; return v; },
});
/** Слово в позиции pos — не в коде, адресе, шапке файла. */
function spellable(state, pos) {
  for (let n = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) if (NO_SPELL.has(n.name)) return false;
  return true;
}
/** Слова текста from…to: [{ from, to, word }]. */
function wordsIn(state, from, to) {
  const out = [], doc = state.doc;
  for (let pos = from; pos <= to;) {
    const line = doc.lineAt(pos);
    for (const m of line.text.matchAll(WORD)) {
      const a = line.from + m.index;
      if (a + m[0].length < from || a > to || m[0].length < 2 || !spellable(state, a)) continue;
      out.push({ from: a, to: a + m[0].length, word: m[0] });
    }
    pos = line.to + 1;
  }
  return out;
}
const markSpell = Decoration.mark({ class: 'cm-md-spell' });
const spellMarks = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(u) { if (u.docChanged || u.viewportChanged || u.startState.field(spellState) !== u.state.field(spellState)) this.decorations = this.build(u.view); }
  build(view) {
    if (!view.state.field(spellState).on) return Decoration.none;
    const out = [];
    for (const { from, to } of view.visibleRanges) for (const w of wordsIn(view.state, from, to)) if (spellCache.get(w.word)) out.push(markSpell.range(w.from, w.to));
    return Decoration.set(out, true);
  }
}, { decorations: (p) => p.decorations });

export function createEditor(text, hooks) {
  const el = h('div', { class: 'ed' });
  let view;
  const field = {
    get value() { return view.state.doc.toString(); },
    get selectionStart() { return view.state.selection.main.from; },
    get selectionEnd() { return view.state.selection.main.to; },
    replace(start, end, insert, selA, selB) {
      view.dispatch({
        changes: { from: start, to: end, insert },
        selection: selA != null ? { anchor: start + selA, head: start + (selB ?? selA) } : { anchor: start + insert.length },
        scrollIntoView: true, userEvent: 'input',
      });
      focusView();
    },
  };
  /** Таблица, к ячейке которой относится команда панели: ячейка в фокусе или последняя, пока курсор не вернулся в текст. */
  const cellBox = () => {
    const a = document.activeElement, box = a && el.contains(a) ? a.closest('.cm-md-tablebox') : view.dom._lastCell;
    return box?.isConnected && !view.hasFocus ? box : null;
  };
  /** Фокус в текст. Выделение, оставшееся в ячейке таблицы, CodeMirror принял бы за новое место курсора — снимаем его. */
  function focusView() {
    const a = document.activeElement;
    if (a && a !== view.contentDOM && el.contains(a)) { a.blur(); getSelection().removeAllRanges(); }
    view.focus();
  }
  /** Кнопка оформления, когда курсор уже в нём, снимает его (блок кода — вместе с ограждениями). true — сняли. */
  function unwrapActive(name, args) {
    const tag = markOf(name, args), x = tag && spansCM(view.state).find((y) => y.tag === tag);
    if (!x) return false;
    if (x.name !== 'FencedCode') { commands.unwrap(field, x); return true; }
    const doc = view.state.doc, a = doc.lineAt(x.from), b = doc.lineAt(x.to);
    const closed = b.number > a.number && /^\s*(`{3,}|~{3,})\s*$/.test(b.text);
    const changes = !closed ? [{ from: a.from, to: Math.min(a.to + 1, doc.length) }]
      : b.number === a.number + 1 ? [{ from: a.from, to: b.to }]
        : [{ from: a.from, to: a.to + 1 }, { from: b.from - 1, to: b.to }];
    view.dispatch({ changes, scrollIntoView: true, userEvent: 'input' });
    focusView();
    return true;
  }
  const run = (name, ...args) => () => { if (!unwrapActive(name, args)) commands[name](field, ...args); return true; };
  /** Картинка, выделенная щелчком (выделение текста ровно на ней), получает рамку и кнопки действий. */
  function markImages() {
    const sel = view.state.selection.main;
    for (const box of view.contentDOM.querySelectorAll('.cm-md-imgbox')) {
      const from = view.posAtDOM(box);
      box.classList.toggle('sel', !sel.empty && sel.from === from && sel.to === from + box._len);
    }
  }
  /** Таблица-виджет, которая начинается в позиции from. */
  const tableBox = (from) => [...el.querySelectorAll('.cm-md-tablebox')].find((box) => view.posAtDOM(box) === from);
  /** Только что вставленная таблица: убрать из неё курсор текста и встать в первую ячейку. */
  function intoTable() {
    const state = view.state, tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
    let node = tree.resolveInner(state.selection.main.from, 1);
    while (node && node.name !== 'Table') node = node.parent;
    if (!node) return;
    const from = node.from;
    view.dispatch(belowTable(state, state.doc.lineAt(node.to).to));
    tableBox(from)?._focusCell(-1, 0, true);
  }
  /**
   * Курсор текста не остаётся внутри таблицы или шапки файла (их текст скрыт): из таблицы он уходит в её ячейку — так
   * в таблицу входят стрелками, — от шапки на строку под ней. byFocus — в текст вернулся фокус, курсор не двигался.
   */
  function caretOutOfBlocks(byFocus, retry = true) {
    if (!hooks.hideMarks() || !view.hasFocus) return;
    const state = view.state, sel = state.selection.main, tree = syntaxTree(state);
    if (!sel.empty || state.selection.ranges.length > 1) return;
    for (const side of [-1, 1]) for (let n = tree.resolveInner(sel.head, side); n; n = n.parent) {
      if (n.name !== 'Table' && n.name !== 'Frontmatter') continue;
      const b = blockRange(state, n);
      if (!b) continue;
      if (n.name === 'Frontmatter') {
        const next = state.doc.lineAt(b.to).number + 1;
        if (next <= state.doc.lines) view.dispatch({ selection: { anchor: state.doc.line(next).from } });
        else if (sel.head !== b.to) view.dispatch({ selection: { anchor: b.to } });
        return;
      }
      const box = tableBox(b.from);
      // таблица ещё не нарисована (к ней только что прокрутили) — повторить чуть позже
      if (!box) { if (retry) setTimeout(() => caretOutOfBlocks(byFocus, false), 60); return; }
      const c = byFocus && box._cur ? { row: box._cur.r, col: box._cur.c } : cellAt(b.src, sel.head - b.from);
      if (!box._focusCell(c.row, c.col)) box._focusCell(-1, 0);
      return;
    }
  }
  /** Файлы, брошенные мышью: картинки вставляются в место, куда бросили, — в текст или в ячейку таблицы. */
  function onDrop(e) {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return false;
    e.preventDefault();
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) { toast('Перетащить в документ можно только картинки', true); return true; }
    const target = e.target.nodeType === 1 ? e.target : e.target.parentElement, cell = target?.closest('.cm-md-tablebox th, .cm-md-tablebox td');
    let block = false;
    if (cell) cell.closest('.cm-md-tablebox')._focusCell(cell._r, cell._c);
    else {
      const place = dropPlace(view.state, view.posAtCoords({ x: e.clientX, y: e.clientY }, false), hooks.hideMarks());
      view.dispatch(place.tr);
      focusView();
      block = place.block;
    }
    hooks.pasteImages?.(files, block);
    return true;
  }
  // бросили на таблицу или шапку файла: их события CodeMirror не разбирает
  el.addEventListener('drop', (e) => { if (!e.defaultPrevented) onDrop(e); });

  // ---------- ссылки: щелчок — переход, правка — значком (задача 11) ----------
  // Значок-карандаш встаёт над концом ссылки, когда над ней мышь или курсор стоит в ней / вплотную к ней; щелчок по
  // нему — окно «Изменить ссылку». Только в обычном режиме и только у ссылок [текст](адрес): [[…]] и <адрес> окном не
  // правятся. В «Разметке» ссылка — обычный текст, переход — Ctrl+щелчок.
  const linkBtn = h('button', { class: 'link-edit', hidden: true, tabindex: '-1', 'data-tip': 'Изменить ссылку', 'aria-label': 'Изменить ссылку',
    onmousedown: (e) => e.preventDefault(), onclick: () => editLink() }, h('span', { class: 'ico edit' }));
  el.append(linkBtn);
  let hoverLink = null, shownLink = null, hideT = 0;
  const editable = (l) => l && l.name === 'Link';
  function caretLink() {
    const sel = view.state.selection.main;
    if (!view.hasFocus || !sel.empty) return null;
    const n = linkNodeAt(view.state, sel.head);
    return n && n.name === 'Link' ? { from: n.from, to: n.to, name: n.name } : null;
  }
  function updateLinkBtn() {
    const l = hooks.hideMarks() ? (editable(hoverLink) ? hoverLink : caretLink()) : null;
    shownLink = l;
    view.requestMeasure({
      key: linkBtn,
      read: () => {
        if (!l || l.to > view.state.doc.length) return null;
        const c = view.coordsAtPos(l.to, -1), box = view.scrollDOM.getBoundingClientRect();
        if (!c || c.bottom <= box.top || c.top >= box.bottom) return null;
        // над концом ссылки, чтобы не закрывать текст строки; у верхнего края — под ней
        const y = c.top - 26 >= box.top ? c.top - 26 : c.bottom + 4;
        return { x: Math.max(box.left, Math.min(c.right - 11, box.right - 26)), y };
      },
      write: (at) => {
        linkBtn.hidden = !at;
        if (at) { linkBtn.style.left = `${at.x}px`; linkBtn.style.top = `${at.y}px`; }
      },
    });
  }
  // курсор над ссылкой: рука, если щелчок по ней сейчас перейдёт; Ctrl нажали или отпустили без движения мыши — пересчитать
  let mouseAt = null;
  function linkCursor(l, mod) { view.contentDOM.classList.toggle('over-link', !!l?.url && (hooks.hideMarks() || mod)); }
  const onModKey = (e) => {
    if (!el.isConnected) { removeEventListener("keydown", onModKey); removeEventListener("keyup", onModKey); return; } // вкладку закрыли
    if (!mouseAt || (e.key !== "Control" && e.key !== "Meta")) return;
    linkCursor(linkUnder(view, mouseAt.x, mouseAt.y), e.type === 'keydown');
  };
  addEventListener('keydown', onModKey);
  addEventListener('keyup', onModKey);
  function hoverLater() { clearTimeout(hideT); hideT = setTimeout(() => { hoverLink = null; updateLinkBtn(); }, 350); }
  linkBtn.addEventListener('mouseenter', () => clearTimeout(hideT));
  linkBtn.addEventListener('mouseleave', hoverLater);
  function editLink() {
    const l = shownLink;
    if (!l) return;
    // курсор внутрь ссылки — окно «Ссылка» правит её саму
    view.dispatch({ selection: { anchor: Math.min(l.from + 1, l.to) } });
    hoverLink = null;
    hooks.linkFile?.();
  }
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: text,
      selection: { anchor: afterFrontmatter(text.replace(/\r\n?/g, '\n')) },
      extensions: [
        history(), drawSelection(), dropCursor(), highlightActiveLine(), EditorView.lineWrapping, EditorState.tabSize.of(2), phrases,
        EditorView.contentAttributes.of(() => ({ spellcheck: spellAttr(), autocorrect: 'on', autocapitalize: 'sentences', lang: 'ru' })), // орфография — словарями браузера, вкл/выкл в настройках
        placeholder('Пустой документ. Начните печатать — оформление делается кнопками панели.'),
        markdown({ base: markdownLanguage, extensions: [frontmatter, wikilink] }),
        syntaxHighlighting(highlight), theme, search({ top: false }),
        marksOn.of(decorations(hooks.hideMarks(), hooks)),
        spellState, spellMarks,
        Prec.high(keymap.of([
          { key: 'Mod-b', run: run('wrap', '**') }, { key: 'Mod-i', run: run('wrap', '*') },
          { key: 'Mod-k', run: () => { hooks.linkFile(); return true; } },
        ])),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, { key: 'Tab', run: listIndent(true), shift: listIndent(false) }, indentWithTab]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) hooks.change();
          if (u.docChanged || u.selectionSet || u.focusChanged) hooks.caret?.(); // focusChanged — вернулись из ячейки таблицы
          if (u.docChanged || u.selectionSet || u.focusChanged) queueMicrotask(() => caretOutOfBlocks(u.focusChanged && !u.selectionSet));
          if (u.docChanged || u.selectionSet || u.viewportChanged) markImages();
          if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged || u.viewportChanged) updateLinkBtn();
          // проверка включена — новые слова проверяются через секунду после правки
          if (u.docChanged && u.state.field(spellState).on) { clearTimeout(spellT); spellT = setTimeout(spellQuiet, 1200); }
        }),
        EditorView.domEventHandlers({
          focus(e, v) { v.dom._lastCell = null; },
          // правый щелчок по подчёркнутому слову — варианты замены и «Пропустить»
          contextmenu(e, v) {
            if (!v.state.field(spellState).on) return false;
            const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
            const w = pos == null ? null : wordsIn(v.state, pos, pos).find((x) => x.from <= pos && pos <= x.to && spellCache.get(x.word));
            if (!w) return false;
            e.preventDefault();
            const replace = (s) => { v.dispatch({ changes: { from: w.from, to: w.to, insert: s }, selection: { anchor: w.from + s.length }, userEvent: 'input.spell' }); v.focus(); };
            const sugg = spellCache.get(w.word);
            showMenu(e.clientX, e.clientY, [
              ...(sugg.length ? sugg.map((s) => ({ label: s, run: () => replace(s) })) : [{ label: 'Вариантов нет' }]),
              '-',
              { label: `Пропустить «${w.word}»`, run: () => { spellCache.set(w.word, null); dispatchEvent(new Event('mdhub:spell-skip')); } },
            ]);
            return true;
          },
          paste(e) {
            const files = clipboardImages(e.clipboardData);
            if (!files.length) return false;
            e.preventDefault();
            hooks.pasteImages?.(files);
            return true;
          },
          drop: (e) => onDrop(e),
          // обычный щелчок по ссылке — переход (мышью не тянули: выделение пустое); Ctrl+щелчок — ниже, в любом режиме
          click(e, v) {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !hooks.hideMarks() || !v.state.selection.main.empty) return false;
            const l = linkUnder(v, e.clientX, e.clientY);
            if (!l?.url) return false;
            hooks.openLink(l.url);
            return true;
          },
          // курсор-рука над ссылкой — там, где щелчок переходит (задача 12): в обычном режиме всегда, в «Разметке» — с Ctrl
          mousemove(e, v) {
            mouseAt = { x: e.clientX, y: e.clientY };
            const l = !e.buttons ? linkUnder(v, e.clientX, e.clientY) : null;
            linkCursor(l, e.ctrlKey || e.metaKey);
            if (l && hooks.hideMarks()) { clearTimeout(hideT); if (l.from !== hoverLink?.from || l.to !== hoverLink?.to) { hoverLink = l; updateLinkBtn(); } } else if (hoverLink) hoverLater();
            return false;
          },
          mouseleave(e, v) { mouseAt = null; v.contentDOM.classList.remove('over-link'); if (hoverLink) hoverLater(); return false; },
          mousedown(e, v) {
            if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
            const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
            const url = pos == null ? null : linkAt(v.state, pos);
            if (!url) return false;
            e.preventDefault();
            hooks.openLink(url);
            return true;
          },
        }),
      ],
    }),
  });
  // проверка орфографии (настройка «Проверка орфографии» = кнопка на панели): on — проверить новые слова документа
  // (hooks.spell → сервер → словари Windows) и подчеркнуть неверные; off — убрать. Без hooks.spell (не ПК) — только браузер
  let spellT = 0, destroyed = false;
  function spellCheck(on) {
    clearTimeout(spellT);
    if (!hooks.spell) return Promise.resolve(null);
    if (!on) { view.dispatch({ effects: setSpell.of({ on: false }) }); return Promise.resolve(null); }
    const run = async () => {
      if (destroyed) return null;
      const words = wordsIn(view.state, 0, view.state.doc.length);
      const fresh = [...new Set(words.map((w) => w.word))].filter((w) => !spellCache.has(w));
      if (fresh.length) {
        const r = await hooks.spell(fresh);
        for (const w of fresh) spellCache.set(w, r.bad[w] ?? null);
      }
      if (destroyed || !prefs.spell) return null; // пока ждали ответа, вкладку закрыли или проверку выключили
      view.dispatch({ effects: setSpell.of({ on: true }) });
      const bad = words.filter((w) => spellCache.get(w.word));
      return { errors: bad.length, words: new Set(bad.map((w) => w.word)).size };
    };
    const p = spellQueue.then(run, run);
    spellQueue = p.catch(() => {});
    return p;
  }
  /** Фоновая проверка (открытие документа, правка, смена настройки): ошибка — одним сообщением, не каждой вкладкой. */
  const spellQuiet = () => spellCheck(true).then(() => { spellFailed = ''; }, (e) => { if (e.message !== spellFailed) { spellFailed = e.message; toast(e.message, true); } });
  if (hooks.spell && prefs.spell) spellQuiet();
  // настройки сменились: атрибуты текста (подчёркивание браузера) пересчитываются на обновлении, размеры — замером,
  // проверка орфографии включается или выключается следом за настройкой
  const onSettings = () => {
    view.dispatch({}); view.requestMeasure();
    if (hooks.spell && prefs.spell !== view.state.field(spellState).on) { if (prefs.spell) spellQuiet(); else spellCheck(false); }
  };
  addEventListener('mdhub:settings', onSettings);
  // слово пропустили в одной вкладке — перерисовать подчёркивание во всех
  const onSkip = () => { if (view.state.field(spellState).on) view.dispatch({ effects: setSpell.of({ on: true }) }); };
  addEventListener('mdhub:spell-skip', onSkip);
  return {
    el,
    destroy() { destroyed = true; clearTimeout(spellT); removeEventListener('mdhub:settings', onSettings); removeEventListener('mdhub:spell-skip', onSkip); view.destroy(); },
    spellCheck,
    get spellOn() { return view.state.field(spellState).on; },
    get value() { return field.value; },
    /** Подставить текст с диска (чужая правка): курсор остаётся на месте, в историю отмены не попадает. */
    reset(next) {
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
        selection: { anchor: Math.min(from, next.length), head: Math.min(to, next.length) },
        annotations: Transaction.addToHistory.of(false),
      });
    },
    /** Выделить часть текста и прокрутить к ней (найденное поиском по проекту). */
    select(from, to) {
      const len = view.state.doc.length;
      from = Math.min(from, len); to = Math.min(to, len);
      view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }), userEvent: 'select' });
      focusView();
    },
    /** Выделенный текст одной строкой (подставляется в поиск по проекту); иначе пусто. */
    get selectedText() { const { from, to } = view.state.selection.main; const s = view.state.sliceDoc(from, to); return s.includes('\n') ? '' : s; },
    /** Вернуть фокус туда, где шла работа: в ячейку таблицы, если правили её, иначе в текст. */
    focus() { const box = cellBox(); if (!(box?._cur && box._focusCell(box._cur.r, box._cur.c))) focusView(); },
    /** Вкладку показали: пересчитать размеры (пока она была скрыта, мерить было нечего). */
    shown() { view.requestMeasure(); },
    cmd(name, ...args) {
      const box = cellBox();
      if (box) { if (!box._cellCmd(name, args)) toast('В ячейке таблицы доступны жирный, курсив, зачёркнутый, код, ссылки и картинки'); return; }
      if (unwrapActive(name, args)) return;
      commands[name](field, ...args);
      if (name === 'table' && hooks.hideMarks()) intoTable();
    },
    /** Ссылка под курсором или выделение — для окна «Ссылка» (в ячейке таблицы позиции считаются в её тексте). */
    linkInfo() { return cellBox()?._linkInfo() ?? linkInfo(field); },
    setMarks(hide) { view.dispatch({ effects: marksOn.reconfigure(decorations(hide, hooks)) }); updateLinkBtn(); },
    /**
     * Где курсор — для панели и строки состояния: { line, col, text, marks, cell? }. Пока правится ячейка таблицы —
     * она: строка файла с этой строкой таблицы, позиция в тексте ячейки, cell = { r, c }; иначе — курсор текста.
     */
    get caretInfo() {
      const c = cellBox()?._caretInfo?.();
      if (c) return { ...c, line: view.state.doc.lineAt(view.posAtDOM(cellBox())).number + (c.cell.r < 0 ? 0 : c.cell.r + 2) };
      const st = view.state, pos = st.selection.main.head, line = st.doc.lineAt(pos);
      const marks = new Set([...spansCM(st).map((x) => x.tag), ...listKinds(field)]);
      return { line: line.number, col: pos - line.from + 1, text: line.text, marks };
    },
  };
}
