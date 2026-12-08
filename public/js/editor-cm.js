// CodeMirror 6 editor: the file text is never changed, formatting is overlaid on top.
// Markup marks (#, **, `, link address) are always hidden, including on the caret line; tables, task checkboxes,
// images and the file header are shown as widgets. Only the «Разметка» (Markdown) button shows the source text as is.
import { EditorState, EditorSelection, Compartment, Transaction, Prec, StateField, StateEffect, findClusterBreak } from '@codemirror/state';
import { EditorView, keymap, drawSelection, dropCursor, highlightActiveLine, placeholder, Decoration, ViewPlugin, WidgetType } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, insertNewlineAndIndent, undo, redo, undoDepth, redoDepth } from '@codemirror/commands';
import { markdown, markdownLanguage, insertNewlineContinueMarkup } from '@codemirror/lang-markdown';
import { syntaxHighlighting, HighlightStyle, syntaxTree, ensureSyntaxTree } from '@codemirror/language';
import { search, searchKeymap } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { h, toast, showMenu, brokenImage } from './dom.js';
import { t, tn } from './i18n.js';
import { commands, clipboardImages, linkInfo, markOf, covers, listKinds, listShift, listShiftEdits } from './mdcommands.js';
import { parseTable, cellAt } from './mdtable.js';
import { spellAttr, prefs } from './settings.js';
import { TableWidget, belowTable } from './editor-table.js';

const MONO = 'Consolas, "Cascadia Mono", "Courier New", monospace';
// palette — the same as in css/app.css (neutral dark, lime accent); change it in both places
const C = { bg0: '#222222', bg1: '#232323', bg2: '#2a2a2a', bg3: '#323232', line: '#2e2e2e', line2: '#3a3a3a', line3: '#4c4c4c', text: '#d4d4d4', hi: '#f2f2f2', dim: '#8f8f8f', faint: '#727272', accent: '#c8f031', accentDim: '#8c9f3f', soft: '#d7f26e', gold: '#dcb776' };

const highlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.75em', fontWeight: '700', color: C.hi },
  { tag: tags.heading2, fontSize: '1.4em', fontWeight: '700', color: C.hi },
  { tag: tags.heading3, fontSize: '1.18em', fontWeight: '700', color: C.hi },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '700', color: C.hi },
  { tag: tags.strong, fontWeight: '700', color: C.hi },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', color: C.dim },
  { tag: tags.link, color: C.soft },
  { tag: tags.url, color: C.accentDim },
  { tag: tags.monospace, fontFamily: MONO, fontSize: '0.93em', color: C.gold },
  { tag: tags.quote, color: C.text },
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: C.faint },
  { tag: [tags.labelName, tags.atom], color: C.accentDim },
  { tag: tags.comment, color: C.faint, fontStyle: 'italic' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: C.bg0, color: C.text, fontSize: 'var(--ed-font, 15px)' }, // size and width come from settings (settings.js)
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: '"Segoe UI", Tahoma, sans-serif', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { padding: '18px 0 45vh', maxWidth: 'var(--ed-width, 880px)', margin: '0 auto', caretColor: C.accent },
  '.cm-line': { padding: '0 22px' },
  // CodeMirror makes the field "plain text only" (-webkit-user-modify: read-write-plaintext-only), and Edge does not spell
  // check such a field. With spell check on — a regular field: CodeMirror still handles input, paste and drag itself
  '.cm-content[contenteditable=true][spellcheck=true]': { WebkitUserModify: 'read-write' },
  // an error found by the «Орфография» (Spelling) button
  '.cm-md-spell': { textDecoration: 'underline wavy #ff6b6b', textDecorationSkipInk: 'none', textUnderlineOffset: '3px', textDecorationThickness: '1px' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: C.accent, borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#414a2a' },
  '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.025)' },
  '.cm-placeholder': { color: C.faint },
  // line backgrounds are translucent: the selection layer (drawSelection) lies under the lines, a solid background hides it
  '.cm-md-code': { fontFamily: MONO, fontSize: '0.9em', backgroundColor: 'rgba(0, 0, 0, 0.235)' }, // on bg0 gives #1a1a1a
  '.cm-md-fence': { fontSize: '11px', lineHeight: '7px' },
  '.cm-md-fence.lang': { lineHeight: '17px' },
  '.cm-md-table': { fontFamily: MONO, fontSize: '0.9em' },
  '.cm-md-quote': { backgroundColor: 'rgba(255, 255, 255, 0.027)', /* on bg0 gives #282828 */borderLeft: `3px solid ${C.line3}`, paddingLeft: '16px', paddingRight: '16px' },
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
  Find: t('Find'), Replace: t('Replace'), next: t('next'), previous: t('previous'), all: t('all'), 'match case': t('match case'), regexp: t('regexp'),
  'by word': t('by word'), replace: t('replace'), 'replace all': t('replace all'), close: t('close'), 'Go to line': t('Go to line'), go: t('go'),
  'current match': t('current match'), 'on line': t('on line'), 'replaced $ matches': t('replaced $ matches'), 'replaced match on line $': t('replaced match on line $'),
});

// ---------- file header (frontmatter): «---» on the first line, fields, «---» ----------
// Without this the parser reads it as a rule and a heading. The node spans lines from the first «---» to the closing one.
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
// ---------- an empty list item right under a text line ----------
// By the markdown rules an empty item can't interrupt a paragraph, and a lone «-» under text underlines a heading: a list
// started under a line of text turned that line into a heading until the item got text. Here an empty «-», «*», «+»,
// «1.», «1)» ends the paragraph and starts the list at once (as a non-empty item does); the file text is not changed.
const EMPTY_ITEM = /^(?:[-*+]|1[.)])[ \t]*$/;
const emptyItem = { parseBlock: [{ name: 'EmptyListItem', endLeaf: (cx, line) => EMPTY_ITEM.test(line.text.slice(line.pos)) }] };
// ---------- [[file|text]] links (left in documents from Obsidian): display and navigation ----------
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

/** Position right after the file header: the caret goes there on open so the header stays collapsed. */
function afterFrontmatter(text) {
  const m = /^---[ \t]*\n(?:.*\n)*?(?:---|\.\.\.)[ \t]*\n/.exec(text);
  return m && /^(\s*#|[\w"'-][^:]*:|---\s*$)/.test(text.slice(m[0].indexOf('\n') + 1)) ? m[0].length : 0;
}

// ---------- widgets in place of markup marks ----------
class TextWidget extends WidgetType {
  constructor(cls, text = '') { super(); this.cls = cls; this.text = text; }
  eq(o) { return o.cls === this.cls && o.text === this.text; }
  toDOM() { return h('span', { class: this.cls, text: this.text }); }
}
/** Task checkbox: a click toggles «[ ]» and «[x]» in the text. */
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
 * Image in place of «![caption](address)». A click selects it (Delete removes it) and shows buttons for what markdown
 * allows with an image: caption, file replacement, open in a tab (imgview.js), deletion. Markdown stores no size or alignment.
 */
class ImageWidget extends WidgetType {
  constructor(url, alt, src, len, hooks) { super(); this.url = url; this.alt = alt; this.src = src; this.len = len; this.hooks = hooks; }
  eq(o) { return o.url === this.url && o.alt === this.alt && o.src === this.src && o.len === this.len; }
  toDOM(view) {
    const { alt, hooks } = this, box = h('span', { class: 'cm-md-imgbox' });
    box._len = this.len;
    const range = () => { const from = view.posAtDOM(box); return { from, to: from + this.len }; };
    const note = (text) => h('span', { class: 'cm-md-imgnote', text: `${text}${alt ? `: ${alt}` : ''}` });
    const img = this.url ? h('img', { class: 'cm-md-img', src: this.url, alt, 'data-tip': alt || null }) : note(t('Images from the internet are not loaded'));
    img.onload = () => view.requestMeasure();
    img.onerror = () => { brokenImage(img, note(t('No image file'))); view.requestMeasure(); };
    /** Replace part of the image markup: node — the name of its node (address), else the caption between «![» and «]». */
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
      btn(t('Caption'), t('Edit the caption: it shows on hover and in place of the image if the file is missing'), async () => {
        const next = await hooks.imageCaption?.(alt);
        if (next != null) put(next.replace(/[\[\]\\\s]+/g, ' ').trim()); else view.focus();
      }),
      btn(t('Replace'), t('Choose another file for this image'), async () => {
        const href = await hooks.replaceImage?.();
        if (href) put(href, 'URL'); else view.focus();
      }),
      btn(t('Open'), t('Open the image in a tab: zoom, replace the file, delete. Same as double-clicking the image'), () => { if (this.url) hooks.openImage?.(this.url); }),
      btn(t('Delete'), t('Remove the image from the document (Ctrl+Z to undo). The file stays in the img folder'), () => {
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
/** Collapsed file header. Its fields are visible and editable in «Разметка» (Markdown) mode. */
class FrontWidget extends WidgetType {
  constructor(n) { super(); this.n = n; }
  eq(o) { return o.n === this.n; }
  toDOM() {
    const dom = h('div', { class: 'cm-md-frontbox', 'data-tip': t('Service fields at the start of the file. To show and edit them, use the “Markdown” button'), text: tn(this.n, 'File header · {n} line', 'File header · {n} lines') });
    dom.onmousedown = (e) => { e.preventDefault(); toast(t('Header fields are shown and edited in “Markdown” mode')); };
    return dom;
  }
  ignoreEvent() { return true; }
}

// ---------- which markup marks are hidden ----------
// In normal mode marks are never shown, including on the caret line; source text — the «Разметка» button.
const INLINE_BOX = new Set(['Emphasis', 'StrongEmphasis', 'Strikethrough', 'InlineCode', 'Link']);
const INLINE_MARK = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark', 'LinkMark', 'URL', 'LinkTitle']);
/** An inline mark: asterisks, tildes, backticks, brackets and the link address. */
function isInlineMark(node) {
  const name = node.name, parent = node.parent?.name;
  if (name === 'EmphasisMark' || name === 'StrikethroughMark') return true;
  if (name === 'CodeMark') return parent === 'InlineCode';
  // «[!info]» and «[text]» without an address stay as is
  return parent === 'Link' && (name === 'LinkMark' || name === 'URL' || name === 'LinkTitle') && !!node.parent.getChild('URL');
}
/** Hidden parts of a [[name|text]] link: from the start to a and from b to the end. */
function wikiParts(doc, node) {
  const m = WIKI.exec(doc.sliceString(node.from, node.to));
  return m ? { a: m[2] ? node.from + 3 + m[1].length : node.from + 2, b: node.to - 2 } : null;
}
/** End of a line-start mark with the space after it («### », «> », «- », «[ ] ») or -1 if the node is not such a mark. */
function prefixTo(doc, node) {
  const name = node.name, sp = doc.sliceString(node.to, node.to + 1) === ' ' ? 1 : 0;
  if (name === 'HeaderMark') return sp && node.parent?.name.startsWith('ATXHeading') && node.from === node.parent.from ? node.to + 1 : -1;
  if (name === 'QuoteMark') return node.to + sp;
  if (name === 'ListMark') return sp && node.parent?.parent?.name === 'BulletList' ? node.to + 1 : -1;
  if (name === 'TaskMarker') return node.to + sp;
  return -1;
}
/**
 * Item geometry for the display: { pad — CSS offset of the item text from the line padding (with the parent items),
 * w — marker width, col — text column in the file, num — the visible marker «1. » to widen: { from, to, w } }.
 * Marker width: «•» — 1em (the widget), a task checkbox — 22px, a number — by the longest number of its list.
 */
function itemGeo(doc, item, cache) {
  let g = cache.get(item.from);
  if (g) return g;
  const mark = item.firstChild, list = item.parent, line = doc.lineAt(item.from);
  const task = mark.nextSibling?.name === 'Task', sp = /^ */.exec(doc.sliceString(mark.to, Math.min(line.to, mark.to + 5)))[0].length;
  let w, num = null;
  if (list.name === 'BulletList' && sp) w = task ? '22px' : '1em';
  else {
    let len = mark.to - mark.from;
    if (list.name === 'OrderedList') {
      const key = `list:${list.from}`;
      len = cache.get(key) ?? 0;
      if (!len) {
        for (let it = list.firstChild; it; it = it.nextSibling) if (it.firstChild?.name === 'ListMark') len = Math.max(len, it.firstChild.to - it.firstChild.from);
        cache.set(key, len);
      }
    }
    const nw = `${(len * 0.6 + 0.3).toFixed(1)}em`;
    num = { from: mark.from, to: mark.to + (sp ? 1 : 0), w: nw };
    w = task ? `${nw} + 22px` : nw;
  }
  const up = list.parent?.name === 'ListItem' ? itemGeo(doc, list.parent, cache) : null;
  g = { pad: up ? `${up.pad} + ${w}` : w, w, col: mark.to - line.from + (sp >= 1 && sp <= 4 ? sp : 1), num };
  cache.set(item.from, g);
  return g;
}
/**
 * A line inside a list item (not in a quote): { g — item geometry, first — the marker line, hide — end of the hidden
 * indent: all of it before the marker, up to the item text column on continuation lines }; null otherwise.
 */
function listLine(state, line, cache = new Map()) {
  const ws = line.from + /^[ \t]*/.exec(line.text)[0].length;
  if (ws === line.to) return null;
  let item = null;
  for (let n = syntaxTree(state).resolveInner(ws, 1); n; n = n.parent) {
    if (n.name === 'Blockquote') return null;
    if (n.name === 'ListItem' && !item) item = n;
  }
  if (!item || item.firstChild?.name !== 'ListMark') return null;
  const g = itemGeo(state.doc, item, cache), first = item.from >= line.from;
  return { g, first, hide: first ? item.from : line.from + Math.min(ws - line.from, g.col) };
}
/**
 * Hidden marks at the start of a line: { start, end }; start — after the indent (the line start if a list hides the
 * whole indent), end — where text begins (start if none).
 */
function linePrefix(state, line) {
  const doc = state.doc, tree = syntaxTree(state), ws = line.from + /^\s*/.exec(line.text)[0].length;
  let end = ws;
  for (let i = 0; i < 12; i++) {
    const n = tree.resolveInner(end, 1);
    if (n.from !== end) break;
    const to = prefixTo(doc, n);
    if (to <= end) break;
    end = to;
  }
  const start = ws > line.from && listLine(state, line)?.hide === ws ? line.from : ws;
  return { start, end };
}
/** Start of the chain of hidden inline marks ending at pos (pos itself if there is no mark to the left). */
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
/** End of the chain of hidden inline marks starting at pos. */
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
/** A closed top-level code block: { open, close } — the lines of its «```» fences (they are hidden); otherwise null. */
function fences(state, node) {
  if (node.name !== 'FencedCode' || node.parent?.name !== 'Document') return null;
  const doc = state.doc, first = node.firstChild, last = node.lastChild;
  if (first?.name !== 'CodeMark' || last?.name !== 'CodeMark' || last.from === first.from) return null;
  const open = doc.lineAt(first.from), close = doc.lineAt(last.from);
  // an unclosed block, a block without a single code line, and indented fences stay visible: the caret needs room there
  if (open.from !== first.from || close.from !== last.from || close.to !== last.to || close.number < open.number + 2) return null;
  return { open, close };
}
/** The hidden code block fence on line line: { open, close, isOpen } or null. */
function fenceAt(state, line) {
  let node = syntaxTree(state).resolveInner(line.from, 1);
  while (node && node.name !== 'FencedCode') node = node.parent;
  const f = node && fences(state, node);
  return f && (f.open.number === line.number || f.close.number === line.number) ? { ...f, isOpen: f.open.number === line.number } : null;
}
const fenceLine = (state, n) => (n >= 1 && n <= state.doc.lines ? fenceAt(state, state.doc.line(n)) : null);
/** Whether a position is inside bold, italic, code or a link. */
function insideBox(state, pos, side) {
  for (let n = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) if (INLINE_BOX.has(n.name)) return true;
  return false;
}

// ---------- keys with hidden marks ----------
const single = (state) => (state.selection.ranges.length === 1 ? state.selection.main : null);
const moveTo = (view, pos) => { view.dispatch({ selection: { anchor: pos }, scrollIntoView: true, userEvent: 'select' }); return true; };
/**
 * Delete the visible text from…to. Bold, code or a link left with no text after that are deleted together with their
 * marks — otherwise bare «****» would remain. caret — where to leave the caret if nothing expanded.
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
/** Deletes what is visible: a hidden mark before the caret is skipped, the letter behind it is erased. */
function backspace(view) {
  const state = view.state, sel = single(state);
  if (!sel) return false;
  const line = state.doc.lineAt(sel.from);
  if (!sel.empty) return sel.to <= line.to ? deleteVisible(view, sel.from, sel.to) : false;
  const up = sel.head === line.from ? fenceLine(state, line.number - 1) : null;
  if (up?.isOpen) {
    // start of the first code line: it must not merge with the hidden fence; a block whose code was all erased is removed
    if (up.close.number === line.number + 1 && line.text === '') {
      const end = up.close.number < state.doc.lines ? state.doc.line(up.close.number + 1).from : up.close.to;
      view.dispatch({ changes: { from: up.open.from, to: end }, selection: { anchor: up.open.from }, scrollIntoView: true, userEvent: 'delete' });
    }
    return true;
  }
  // line below a code block: an empty one is deleted as usual, from a non-empty one the caret goes to the end of the code
  if (up && line.text.trim() !== '') return moveTo(view, state.doc.line(line.number - 2).to);
  // text start of a list continuation line: the hidden indent goes away with the line break — the line joins the one above;
  // an empty line above is removed instead (without the indent the line would leave the list)
  const cont = sel.head > line.from && line.number > 1 ? listLine(state, line) : null;
  if (cont && !cont.first && sel.head === cont.hide && linePrefix(state, line).start === line.from) {
    const prev = state.doc.line(line.number - 1), blank = prev.text.trim() === '';
    const from = blank ? prev.from : prev.to, to = blank ? line.from : sel.head;
    view.dispatch({ changes: { from, to }, selection: { anchor: blank ? sel.head - (to - from) : from }, scrollIntoView: true, userEvent: 'delete' });
    return true;
  }
  const p = marksBefore(state, sel.head);
  if (p === sel.head && !insideBox(state, p, -1)) return false;
  const pre = linePrefix(state, line), before = syntaxTree(state).resolveInner(p, -1);
  // to the left is the line start, line-start marks or an image: the standard command deletes them — from before the mark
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
  // end of the last code line and end of a non-empty line above a code block: a hidden fence follows, must not merge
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
/** Left arrow: a hidden mark does not consume the keypress; from the line text start — to the line above, past «### », «- ». */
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
/** Ctrl+Left from the start of the line text: to the line above (the standard command would get stuck on hidden marks). */
function wordLeft(view) {
  const state = view.state, sel = single(state);
  if (!sel?.empty) return false;
  const line = state.doc.lineAt(sel.head), pre = linePrefix(state, line);
  return pre.end > pre.start && sel.head === pre.end ? moveTo(view, line.number > 1 ? line.from - 1 : sel.head) : false;
}
// ---------- the caret at the edge of bold, italic, strikethrough, code (marks hidden) ----------
// Right before the hidden closing marks the caret is still inside the formatting: a space typed there breaks the
// markup («**word **» is not bold), Enter splits the marks. Space and Enter go outside, the «Ж» button there ends
// the formatting instead of removing it.
const EDGE_ALL = new Set(['Emphasis', 'StrongEmphasis', 'Strikethrough', 'InlineCode']);
const EDGE_TEXT = new Set(['Emphasis', 'StrongEmphasis', 'Strikethrough']); // a space inside code is fine
// a link «[text](address)»: its marks and address are hidden too — a space or Enter at the end of its text goes after it
const EDGE_SPACE = new Set([...EDGE_TEXT, 'Link']), EDGE_ENTER = new Set([...EDGE_ALL, 'Link']);
/** Formatting around pos (inner → outer): { from, to, cs, ce } — cs…ce is the text between the marks. */
function boxesAround(state, pos, kinds) {
  const out = [];
  for (let n = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (!kinds.has(n.name) || n.from >= pos || n.to <= pos) continue;
    if (n.name === 'Link') { // «[» text «](address)»: the text ends at the second mark, the address must follow
      const marks = n.getChildren('LinkMark');
      if (marks.length < 3 || state.sliceDoc(marks[1].from, marks[2].to) !== '](') continue;
      out.push({ from: n.from, to: n.to, cs: marks[0].to, ce: marks[1].from });
      continue;
    }
    const a = n.firstChild, b = n.lastChild;
    if (!a || !b || a === b) continue;
    out.push({ from: n.from, to: n.to, cs: a.to, ce: b.from });
  }
  return out;
}
/** The caret right before closing marks — the place after them (and after the closing marks of outer formatting). */
function exitAfter(state, pos, kinds = EDGE_ALL) {
  let p = pos;
  for (const b of boxesAround(state, pos, kinds)) if (b.ce === p) p = b.to;
  return p;
}
/** The caret right after opening marks — the place before them. */
function exitBefore(state, pos, kinds = EDGE_ALL) {
  let p = pos;
  for (const b of boxesAround(state, pos, kinds)) if (b.cs === p) p = b.from;
  return p;
}
// A typing streak: where the last typed text ends; null after the caret was put by a click, a tap, arrows, a button.
const typedAt = StateField.define({
  create: () => null,
  update(v, tr) {
    if (tr.isUserEvent('input.type')) return tr.state.selection.main.head;
    return tr.docChanged || tr.selection ? null : v;
  },
});
// Typing on in bold, italic, strikethrough (task 58): a space typed at the end of the formatting during a typing streak
// goes outside (inside it would break the markup), but the formatting goes on — the next word is pulled into it:
// «**слово** д» → «**слово д**». { from, to — the closing marks, after — where the next word starts }.
const setCarry = StateEffect.define();
const carry = StateField.define({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setCarry)) return e.value;
    if (!v || !tr.isUserEvent('input.type')) return tr.docChanged || tr.selection ? null : v;
    return { from: tr.changes.mapPos(v.from, -1), to: tr.changes.mapPos(v.to, -1), after: tr.changes.mapPos(v.after, -1) };
  },
});
/** The carry is still good at pos: the closing marks, then spaces, then the word typed since them (no spaces). */
function carryAt(state, pos) {
  const c = state.field(carry, false);
  if (!c || pos < c.after) return null;
  const marks = state.sliceDoc(c.from, c.to), gap = state.sliceDoc(c.to, c.after), typed = state.sliceDoc(c.after, pos);
  return /^[*~_]+$/.test(marks) && /^[ \u00a0]+$/.test(gap) && !/\s/.test(typed) ? { ...c, marks, typed } : null;
}
/** The closing marks c go to the end of [from, to] replaced by text (+ ws after them): the word joins the formatting. */
function pullIn(view, c, from, to, text, ws = '') {
  const end = from - (c.to - c.from) + text.length; // the caret: after the word, before the moved marks
  view.dispatch({
    changes: [{ from: c.from, to: c.to }, { from, to, insert: text + c.marks + ws }],
    selection: { anchor: ws ? end + c.marks.length + ws.length : end },
    effects: setCarry.of(ws ? { from: end, to: end + c.marks.length, after: end + c.marks.length + ws.length } : null),
    scrollIntoView: true, userEvent: 'input.type',
  });
}
/** A phone keyboard finished the word without a space (the composition ended) — the word joins the formatting. */
function settleCarry(view) {
  const sel = single(view.state);
  if (view.composing || !sel?.empty) return;
  const c = carryAt(view.state, sel.head);
  if (c?.typed) pullIn(view, c, sel.head, sel.head, '');
}
const carrySettle = ViewPlugin.fromClass(class {
  constructor(view) {
    this.view = view; this.ctx = null;
    this.end = () => setTimeout(() => { if (this.view.dom.isConnected) settleCarry(this.view); }, 60);
    view.contentDOM.addEventListener('compositionend', this.end);
    this.attach();
  }
  attach() { // Android: the input goes through EditContext, its composition events are its own
    const ctx = this.view.contentDOM.editContext;
    if (ctx && ctx !== this.ctx) { this.ctx?.removeEventListener('compositionend', this.end); ctx.addEventListener('compositionend', this.end); this.ctx = ctx; }
  }
  update() { this.attach(); }
  destroy() { this.view.contentDOM.removeEventListener('compositionend', this.end); this.ctx?.removeEventListener('compositionend', this.end); }
});
/**
 * A space typed at the edge of bold, italic, strikethrough or a link's text goes outside it: inside it would break the
 * markup (or lengthen the link). A phone keyboard often sends the word together with the space (a suggestion, an
 * autocorrection): «слво» → «слово » — then the word stays inside and only the trailing space goes out.
 * Typed on from inside the formatting (a streak, not a click) — the formatting goes on with the next word (carry).
 */
const spaceOutside = EditorView.inputHandler.of((view, from, to, text) => {
  const state = view.state, sel = single(state);
  if (!sel?.empty || sel.head < from || sel.head > to) return false; // typing over a selection — as usual
  const ws = /[ \u00a0]+$/.exec(text)?.[0] ?? '', word = text.slice(0, text.length - ws.length);
  // the word after a carried space: a letter at once (a phone keyboard while it composes — when the word is done)
  const c = carryAt(state, from);
  if (c && !/\s/.test(word) && (c.typed || word) && (ws || !view.composing)) { pullIn(view, c, from, to, word, ws); return true; }
  if (!ws) return false;
  let p = exitAfter(state, to, EDGE_SPACE);
  if (p === to && !word && from === to) p = exitBefore(state, from, EDGE_SPACE);
  if (p === to || (p < from && word)) return false;
  const changes = p < from ? [{ from: p, insert: ws }] : [{ from, to, insert: word }, { from: p, insert: ws }];
  const end = p < from ? p + ws.length : p - (to - from) + word.length + ws.length;
  // a streak inside bold, italic, strikethrough (not a link) — the formatting goes on
  const goOn = p > to && state.field(typedAt, false) === sel.head && exitAfter(state, to, EDGE_TEXT) === p;
  const marksAt = from + word.length;
  view.dispatch({ changes, selection: { anchor: end }, scrollIntoView: true, userEvent: 'input.type',
    effects: setCarry.of(goOn ? { from: marksAt, to: marksAt + (p - to), after: end } : null) });
  return true;
});
/**
 * Enter at the edge of formatting — the line breaks outside it; in the middle of bold, italic or strikethrough — the
 * formatting is closed before the break and opened again after it, one undo step with the break itself (the regular
 * Enter of markdown — lists continue).
 */
function enterOutOfMarks(view) {
  const state = view.state, sel = single(state);
  if (!sel?.empty) return false;
  const pos = sel.head;
  // a word typed after a carried space (a phone keyboard: not pulled in yet) joins the formatting before the break
  const c = carryAt(state, pos);
  if (c?.typed) { // the marks move after the word, the caret after them — the regular Enter breaks the line outside
    view.dispatch({ changes: [{ from: c.from, to: c.to }, { from: pos, insert: c.marks }], selection: { anchor: pos }, effects: setCarry.of(null), userEvent: 'input' });
    return false;
  }
  let p = exitAfter(state, pos, EDGE_ENTER);
  if (p === pos) p = exitBefore(state, pos, EDGE_ENTER);
  if (p !== pos) { view.dispatch({ selection: { anchor: p } }); return false; }
  const boxes = boxesAround(state, pos, EDGE_TEXT).filter((b) => b.cs < pos && pos < b.ce);
  if (!boxes.length) return false;
  const close = boxes.map((b) => state.sliceDoc(b.ce, b.to)).join('');
  const open = boxes.slice().reverse().map((b) => state.sliceDoc(b.from, b.cs)).join('');
  const marks = state.update({ changes: { from: pos, insert: close + open }, selection: { anchor: pos + close.length } });
  let brk = null;
  const target = { state: marks.state, dispatch: (tr) => { brk = tr; } };
  if (!insertNewlineContinueMarkup(target)) insertNewlineAndIndent(target);
  if (!brk) return false;
  view.dispatch({ changes: marks.changes.compose(brk.changes), selection: brk.selection ?? brk.state.selection, scrollIntoView: true, userEvent: 'input' });
  return true;
}
/** Enter at the start of a heading: an empty line above it, the heading stays a heading. */
function enterBeforeHeading(view) {
  const state = view.state, sel = single(state);
  if (!sel?.empty) return false;
  const line = state.doc.lineAt(sel.head), pre = linePrefix(state, line);
  if (pre.end === pre.start || sel.head !== pre.end || line.to === pre.end) return false;
  if (!(syntaxTree(state).resolveInner(pre.start, 1).parent?.name ?? '').startsWith('ATXHeading')) return false;
  view.dispatch({ changes: { from: line.from, insert: '\n' }, scrollIntoView: true, userEvent: 'input' });
  return true;
}
/** Down or up arrow from a line next to a table: into its cell (the standard command steps over the table). */
const intoTableBy = (forward) => (view) => {
  const state = view.state, doc = state.doc, sel = single(state);
  if (!sel?.empty) return false;
  const line = doc.lineAt(sel.head), target = view.moveVertically(sel, forward).head, n = line.number + (forward ? 1 : -1);
  if ((forward ? target <= line.to : target >= line.from) || n < 1 || n > doc.lines) return false; // a wrapped line: there is still room to move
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
  { key: 'Enter', run: enterOutOfMarks }, { key: 'Enter', run: enterBeforeHeading },
]));
// ---------- Tab in a list ----------
/** listShift (mdcommands.js) for the selection in the document: lines are 0-based there, 1-based in CodeMirror. */
function shiftPlan(state, more) {
  const doc = state.doc, sel = state.selection.main;
  return listShift((i) => doc.line(i + 1).text, doc.lines, doc.lineAt(sel.from).number - 1, doc.lineAt(sel.to).number - 1, more);
}
/**
 * Tab in a list item (and the «Увеличить / Уменьшить отступ» buttons) — nest it into the item above or move it back to
 * the parent's level (listShift). Not a list — false, the regular Tab takes over.
 */
const listIndent = (more) => (view) => {
  const state = view.state, doc = state.doc, sel = state.selection.main;
  const plan = listShiftEdits((i) => doc.line(i + 1).text, doc.lines, doc.lineAt(sel.from).number - 1, doc.lineAt(sel.to).number - 1, more);
  if (!plan) return false;
  if (!plan.ops.length) return true; // swallow Tab anyway — otherwise spaces would be inserted
  const changes = [];
  for (const op of plan.ops) {
    const l = doc.line(op.line + 1);
    if (op.shift > 0) changes.push({ from: l.from, insert: ' '.repeat(op.shift) });
    else if (op.shift < 0) changes.push({ from: l.from, to: l.from - op.shift });
    if (op.num) changes.push({ from: l.from + op.num.from, to: l.from + op.num.to, insert: op.num.text }); // ordered lists: numbers
  }
  view.dispatch({ changes, scrollIntoView: true, userEvent: plan.delta > 0 ? 'input.indent' : 'delete.dedent' });
  return true;
};
/**
 * Enter on an empty nested item (only the marker, caret at the end) — the item goes a level up, as Shift+Tab: on a phone
 * there is no Shift+Tab. A top-level empty item — as before (CodeMirror ends the list).
 */
function enterOutdentEmpty(view) {
  const sel = view.state.selection.main, line = view.state.doc.lineAt(sel.head);
  if (!sel.empty || sel.head !== line.to || !/^ +(?:[-*+]|\d{1,9}[.)])(?: \[[ xX]\])? *$/.test(line.text)) return false;
  return listIndent(false)(view);
}

/** Position after the hidden line-start marks if pos is before them. */
function afterPrefix(state, pos) {
  const pre = linePrefix(state, state.doc.lineAt(pos));
  return pre.end > pre.start && pos < pre.end ? pre.end : pos;
}
/**
 * The caret does not land where text is hidden: before line-start marks («### », «- », «> ») and on code block fence
 * lines — typing there would break the markup. From a fence it moves on in the direction of travel; if the code block
 * sits at the edge of the document, an empty line is added to exit it.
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

// ---------- formatting from the markup tree ----------
const hidden = Decoration.replace({});
// spellcheck=false — spell check does not underline code, addresses and the file header
const noSpell = { spellcheck: 'false' }, markNoSpell = Decoration.mark({ attributes: noSpell });
const lineCode = Decoration.line({ class: 'cm-md-code', attributes: noSpell }), lineTable = Decoration.line({ class: 'cm-md-table' }), lineQuote = Decoration.line({ class: 'cm-md-quote' });
const lineFence = Decoration.line({ class: 'cm-md-fence', attributes: noSpell }), lineFenceLang = Decoration.line({ class: 'cm-md-fence lang', attributes: noSpell });
const lineFront = Decoration.line({ class: 'cm-md-front', attributes: noSpell }), markDone = Decoration.mark({ class: 'cm-md-done' }), markLink = Decoration.mark({ class: 'cm-md-link' });
const bullet = Decoration.replace({ widget: new TextWidget('cm-md-bullet', '•') }), rule = Decoration.replace({ widget: new TextWidget('cm-md-hr') });
const listDecos = new Map();
/** A list line: padding up to the item text; the first line is pulled back by the marker width (hanging indent). */
const listDeco = (pad, w) => {
  const style = `padding-left: calc(22px + ${pad})${w ? `; text-indent: calc(-1 * (${w}))` : ''}`;
  let d = listDecos.get(style);
  if (!d) listDecos.set(style, (d = Decoration.line({ class: 'cm-md-li', attributes: { style } })));
  return d;
};
const numDecos = new Map();
const numDeco = (w) => {
  let d = numDecos.get(w);
  if (!d) numDecos.set(w, (d = Decoration.mark({ class: 'cm-md-num', attributes: { style: `min-width: ${w}` } })));
  return d;
};
const checkbox = [Decoration.replace({ widget: new CheckWidget(false) }), Decoration.replace({ widget: new CheckWidget(true) })];

/** A top-level block (table, file header) shown entirely as a widget: { from, to, src } or null. */
function blockRange(state, node) {
  if (node.parent?.name !== 'Document') return null;
  const doc = state.doc, first = doc.lineAt(node.from), last = doc.lineAt(node.to);
  if (first.from !== node.from || doc.sliceString(node.to, last.to).trim() !== '') return null;
  const from = node.from, to = last.to, src = doc.sliceString(from, to);
  return node.name === 'Table' && !parseTable(src) ? null : { from, to, src };
}

/** Formatting of the visible part: { all — all decorations, atomic — hidden and widget-replaced ranges (caret skips them) }. */
function decorate(view, hideMarks, hooks) {
  const { state } = view, doc = state.doc, out = [], solid = [];
  const lines = (from, to, deco) => { for (let n = doc.lineAt(from).number, e = doc.lineAt(Math.max(from, to - 1)).number; n <= e; n++) out.push(deco.range(doc.line(n).from)); };
  const replace = (deco, from, to) => { if (to > from) { const r = deco.range(from, to); out.push(r); solid.push(r); } };
  // list lines: the indent spaces are hidden, the level and the item text column are shown by line padding (listLine)
  const geo = new Map(), seen = new Set();
  const listLines = (from, to) => {
    for (let n = doc.lineAt(from).number, e = doc.lineAt(to).number; n <= e; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = doc.line(n), l = listLine(state, line, geo);
      if (!l) continue;
      out.push(listDeco(l.g.pad, l.first ? l.g.w : '').range(line.from));
      replace(hidden, line.from, l.hide);
      if (l.first && l.g.num) out.push(numDeco(l.g.num.w).range(l.g.num.from, l.g.num.to));
    }
  };
  for (const { from, to } of view.visibleRanges) {
    if (hideMarks) listLines(from, to);
    syntaxTree(state).iterate({
      from, to,
      enter(node) {
        const name = node.name;
        if (name === 'FencedCode' || name === 'CodeBlock') {
          lines(node.from, node.to, lineCode);
          const f = hideMarks && name === 'FencedCode' ? fences(state, node.node) : null;
          if (f) {
            // «```» lines become thin block margins; the language is shown as a label in the corner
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
          if (p.a > node.from) out.push(markNoSpell.range(node.from, p.a)); // the file name in [[name|text]]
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
        // a link: «[» and the whole tail «](address "title")» — one hidden piece each; separate pieces for «](», the address
        // and «)» let a click to the right of the line put the caret between them — typing went into the address (task 57)
        if (name === 'Link' && node.node.getChild('URL')) {
          const m = node.node.getChildren('LinkMark');
          if (m.length >= 3) { replace(hidden, m[0].from, m[0].to); replace(hidden, m[1].from, node.to); }
          return;
        }
        if (INLINE_MARK.has(name)) { if (isInlineMark(node.node) && node.node.parent?.name !== 'Link') replace(hidden, node.from, node.to); return; }
        if (name === 'HorizontalRule') { replace(rule, node.from, node.to); return; }
        if (name !== 'HeaderMark' && name !== 'QuoteMark' && name !== 'ListMark' && name !== 'TaskMarker') return;
        const n = node.node, end = prefixTo(doc, n);
        if (name === 'TaskMarker') {
          const done = /x/i.test(doc.sliceString(n.from, n.to));
          replace(checkbox[done ? 1 : 0], n.from, end);
          if (done && n.parent && n.parent.to > end) out.push(markDone.range(end, n.parent.to));
        } else if (end > n.from) replace(name === 'ListMark' && n.nextSibling?.name !== 'Task' ? bullet : hidden, n.from, end);
        else if (name === 'HeaderMark' && n.parent?.name.startsWith('ATXHeading') && n.from !== n.parent.from) replace(hidden, n.from, n.to); // closing «##»
      },
    });
  }
  return { all: Decoration.set(out, true), atomic: Decoration.set(solid, true) };
}

/** Tables and the file header as widgets. CodeMirror accepts block widgets only from a state field. */
function blockDecorations(state, hooks) {
  const out = [], tree = ensureSyntaxTree(state, state.doc.length, 50) ?? syntaxTree(state), sel = state.selection.main;
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    if (n.name !== 'Table' && n.name !== 'Frontmatter') continue;
    const b = blockRange(state, n);
    if (!b) continue;
    // a text selection inside a table (a search hit) is marked by its cell: the table text itself is hidden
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
  return [inline, blocks, EditorView.atomicRanges.of((view) => view.plugin(inline)?.atomic ?? Decoration.none), hiddenKeys, caretAfterPrefix, typedAt, carry, carrySettle, spaceOutside];
}

/**
 * Where to put the caret for an image dropped with the mouse at position pos. Inserting inside a table or file header
 * shown as a widget is not allowed (the block would expand into text and the image would land in its markup) — then below
 * the block, as a separate paragraph: block = true. tr — the transaction that sets the caret.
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

/** Link address under a text position (for Ctrl+click). */
function linkAt(state, pos) {
  for (let n = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) {
    if (n.name === 'WikiLink') { const m = WIKI.exec(state.sliceDoc(n.from, n.to)); return m ? `wiki:${m[1]}` : null; }
    if (n.name === 'URL') return state.sliceDoc(n.from, n.to);
    if (n.name === 'Link' || n.name === 'Autolink') { const url = n.getChild('URL'); return url ? state.sliceDoc(url.from, url.to) : null; }
  }
  return null;
}

/** Link node at a position (inside or adjacent on either side): Link with an address, Autolink or WikiLink. */
function linkNodeAt(state, pos) {
  for (const side of [-1, 1]) for (let n = syntaxTree(state).resolveInner(pos, side); n; n = n.parent) {
    if (n.name === 'WikiLink' || n.name === 'Autolink' || (n.name === 'Link' && n.getChild('URL'))) return n;
  }
  return null;
}
/** Link under a screen point — only if the point is over its text (not past the end of the line, etc.). */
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

/** Parse nodes that highlight toolbar buttons (`Код` (Code) — both inline and a fenced block). */
const NODE_MARK = { StrongEmphasis: 'b', Emphasis: 'i', Strikethrough: 's', InlineCode: 'code', FencedCode: 'code', Link: 'link' };
/**
 * Formatting around the caret or selection from the parse tree: [{ tag, name, from, to, open, close }]. An empty caret
 * must be strictly inside (covers): text typed after the closing marks is no longer formatted.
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
// ---------- spell check by the «Орфография» button (Windows dictionaries via the server, POST /api/spell) ----------
// In a long field the browser marks errors only near the caret, so we check ourselves: document words go to the server,
// wrong ones are underlined here. Answers are cached for the whole page: only new words are asked again.
const WORD = /\p{L}[\p{L}\p{M}]*(?:[-'’]\p{L}[\p{L}\p{M}]*)*/gu;
const NO_SPELL = new Set(['InlineCode', 'FencedCode', 'CodeBlock', 'CodeText', 'URL', 'Autolink', 'HTMLTag', 'HTMLBlock', 'Frontmatter', 'WikiLink', 'LinkLabel']);
const spellCache = new Map(); // word → suggestions (wrong) or null (correct / skipped)
let spellQueue = Promise.resolve(); // server requests go one at a time: tabs opened together do not run checks in parallel
let spellFailed = ''; // the last check error: the same one is not shown by every tab
const setSpell = StateEffect.define();
const spellState = StateField.define({
  create: () => ({ on: false }),
  update: (v, tr) => { for (const e of tr.effects) if (e.is(setSpell)) v = e.value; return v; },
});
/** The word at pos is not in code, an address or the file header. */
function spellable(state, pos) {
  for (let n = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) if (NO_SPELL.has(n.name)) return false;
  return true;
}
/** Words of the text from…to: [{ from, to, word }]. */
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
  /** The table whose cell a toolbar command targets: the focused cell, or the last one until the caret returns to text. */
  const cellBox = () => {
    const a = document.activeElement, box = a && el.contains(a) ? a.closest('.cm-md-tablebox') : view.dom._lastCell;
    return box?.isConnected && !view.hasFocus ? box : null;
  };
  /** Focus into the text. A selection left in a table cell would be taken by CodeMirror as the new caret spot — drop it. */
  function focusView() {
    const a = document.activeElement;
    if (a && a !== view.contentDOM && el.contains(a)) { a.blur(); getSelection().removeAllRanges(); }
    view.focus();
  }
  /** A formatting button with the caret already in that formatting removes it (a code block — with fences). true — removed. */
  function unwrapActive(name, args) {
    const tag = markOf(name, args), x = tag && spansCM(view.state).find((y) => y.tag === tag);
    if (!x) return false;
    const sel = view.state.selection.main;
    // the caret at the end of the formatted text: the formatting ends there — typing goes on without it
    if (x.name !== 'FencedCode' && sel.empty && sel.head === x.to - x.close) {
      view.dispatch({ selection: { anchor: exitAfter(view.state, sel.head) }, userEvent: 'select' });
      focusView();
      return true;
    }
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
  /** An image selected by a click (text selection exactly on it) gets a frame and action buttons. */
  function markImages() {
    const sel = view.state.selection.main;
    for (const box of view.contentDOM.querySelectorAll('.cm-md-imgbox')) {
      const from = view.posAtDOM(box);
      box.classList.toggle('sel', !sel.empty && sel.from === from && sel.to === from + box._len);
    }
  }
  /** The table widget that starts at position from. */
  const tableBox = (from) => [...el.querySelectorAll('.cm-md-tablebox')].find((box) => view.posAtDOM(box) === from);
  /** A just-inserted table: take the text caret out of it and move into the first cell. */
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
   * The text caret does not stay inside a table or file header (their text is hidden): from a table it goes into its cell
   * (that is how arrows enter a table), from the header to the line below. byFocus — focus came back, the caret did not move.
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
      // the table is not drawn yet (it was just scrolled to) — retry a bit later
      if (!box) { if (retry) setTimeout(() => caretOutOfBlocks(byFocus, false), 60); return; }
      const c = byFocus && box._cur ? { row: box._cur.r, col: box._cur.c } : cellAt(b.src, sel.head - b.from);
      if (!box._focusCell(c.row, c.col)) box._focusCell(-1, 0);
      return;
    }
  }
  /** Files dropped with the mouse: images are inserted where they were dropped — into the text or a table cell. */
  function onDrop(e) {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return false;
    e.preventDefault();
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
    if (!files.length) { toast(t('Only images can be dropped into a document'), true); return true; }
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
  // dropped on a table or file header: CodeMirror does not handle their events
  el.addEventListener('drop', (e) => { if (!e.defaultPrevented) onDrop(e); });

  // ---------- links: click — navigate, edit — via an icon (task 11) ----------
  // A pencil icon appears over the end of a link when the mouse is over it or the caret is in/next to it; clicking it
  // opens the «Изменить ссылку» (Edit link) dialog. Normal mode only and only for [text](address) links: [[…]] and <address>
  // are not edited via the dialog. In «Разметка» a link is plain text, navigation is Ctrl+click.
  const linkBtn = h('button', { class: 'link-edit', hidden: true, tabindex: '-1', 'data-tip': t('Edit link'), 'aria-label': t('Edit link'),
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
        // above the end of the link so as not to cover the line text; at the top edge — below it
        const y = c.top - 26 >= box.top ? c.top - 26 : c.bottom + 4;
        return { x: Math.max(box.left, Math.min(c.right - 11, box.right - 26)), y };
      },
      write: (at) => {
        linkBtn.hidden = !at;
        if (at) { linkBtn.style.left = `${at.x}px`; linkBtn.style.top = `${at.y}px`; }
      },
    });
  }
  // pointer over a link: a hand if a click would navigate now; Ctrl pressed or released without mouse movement — recompute
  let mouseAt = null;
  function linkCursor(l, mod) { view.contentDOM.classList.toggle('over-link', !!l?.url && (hooks.hideMarks() || mod)); }
  const onModKey = (e) => {
    if (!el.isConnected) { removeEventListener("keydown", onModKey); removeEventListener("keyup", onModKey); return; } // the tab was closed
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
    // caret inside the link — the «Ссылка» (Link) dialog edits that link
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
        history({ minDepth: Infinity }), drawSelection(), dropCursor(), highlightActiveLine(), EditorView.lineWrapping, EditorState.tabSize.of(2), phrases,
        EditorView.contentAttributes.of(() => ({ spellcheck: spellAttr(), autocorrect: 'on', autocapitalize: 'sentences', lang: 'ru' })), // spelling — via browser dictionaries, on/off in settings
        placeholder(t('Empty document. Start typing — format text with the toolbar buttons.')),
        markdown({ base: markdownLanguage, extensions: [frontmatter, wikilink, emptyItem] }),
        syntaxHighlighting(highlight), theme, search({ top: false }),
        marksOn.of(decorations(hooks.hideMarks(), hooks)),
        spellState, spellMarks,
        Prec.high(keymap.of([
          { key: 'Mod-b', run: run('wrap', '**') }, { key: 'Mod-i', run: run('wrap', '*') },
          { key: 'Mod-k', run: () => { hooks.linkFile(); return true; } },
        ])),
        Prec.highest(keymap.of([{ key: 'Enter', run: enterOutdentEmpty }])), // ahead of the markdown Enter (also Prec.high)
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, { key: 'Tab', run: listIndent(true), shift: listIndent(false) }, indentWithTab]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) hooks.change();
          if (u.docChanged || u.selectionSet || u.focusChanged) hooks.caret?.(); // focusChanged — returned from a table cell
          if (u.docChanged || u.selectionSet || u.focusChanged) queueMicrotask(() => caretOutOfBlocks(u.focusChanged && !u.selectionSet));
          if (u.docChanged || u.selectionSet || u.viewportChanged) markImages();
          if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged || u.viewportChanged) updateLinkBtn();
          // check enabled — new words are checked a second after an edit
          if (u.docChanged && u.state.field(spellState).on) { clearTimeout(spellT); spellT = setTimeout(spellQuiet, 1200); }
        }),
        EditorView.domEventHandlers({
          focus(e, v) { v.dom._lastCell = null; },
          // right click on an underlined word — replacement suggestions and «Пропустить» (Skip)
          contextmenu(e, v) {
            if (!v.state.field(spellState).on) return false;
            const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
            const w = pos == null ? null : wordsIn(v.state, pos, pos).find((x) => x.from <= pos && pos <= x.to && spellCache.get(x.word));
            if (!w) return false;
            e.preventDefault();
            const replace = (s) => { v.dispatch({ changes: { from: w.from, to: w.to, insert: s }, selection: { anchor: w.from + s.length }, userEvent: 'input.spell' }); v.focus(); };
            const sugg = spellCache.get(w.word);
            showMenu(e.clientX, e.clientY, [
              ...(sugg.length ? sugg.map((s) => ({ label: s, run: () => replace(s) })) : [{ label: t('No suggestions') }]),
              '-',
              { label: t('Skip “{word}”', { word: w.word }), run: () => { spellCache.set(w.word, null); dispatchEvent(new Event('mdhub:spell-skip')); } },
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
          // a plain click on a link navigates (no mouse drag: the selection is empty); Ctrl+click — below, in any mode
          click(e, v) {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || !hooks.hideMarks() || !v.state.selection.main.empty) return false;
            const l = linkUnder(v, e.clientX, e.clientY);
            if (!l?.url) return false;
            hooks.openLink(l.url);
            return true;
          },
          // hand pointer over a link where a click navigates (task 12): always in normal mode, in «Разметка» — with Ctrl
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
  // spell check (the «Проверка орфографии» setting = the toolbar button): on — check new words of the document
  // (hooks.spell → server → Windows dictionaries) and underline wrong ones; off — remove. No hooks.spell (not PC) — browser only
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
      if (destroyed || !prefs.spell) return null; // while waiting for the answer, the tab was closed or the check turned off
      view.dispatch({ effects: setSpell.of({ on: true }) });
      const bad = words.filter((w) => spellCache.get(w.word));
      return { errors: bad.length, words: new Set(bad.map((w) => w.word)).size };
    };
    const p = spellQueue.then(run, run);
    spellQueue = p.catch(() => {});
    return p;
  }
  /** Background check (opening a document, an edit, a settings change): an error is shown once, not by every tab. */
  const spellQuiet = () => spellCheck(true).then(() => { spellFailed = ''; }, (e) => { if (e.message !== spellFailed) { spellFailed = e.message; toast(e.message, true); } });
  if (hooks.spell && prefs.spell) spellQuiet();
  // settings changed: text attributes (browser underlining) are recomputed on update, sizes — by measuring,
  // spell check is turned on or off following the setting
  const onSettings = () => {
    view.dispatch({}); view.requestMeasure();
    if (hooks.spell && prefs.spell !== view.state.field(spellState).on) { if (prefs.spell) spellQuiet(); else spellCheck(false); }
  };
  addEventListener('mdhub:settings', onSettings);
  // a word was skipped in one tab — redraw the underlining in all of them
  const onSkip = () => { if (view.state.field(spellState).on) view.dispatch({ effects: setSpell.of({ on: true }) }); };
  addEventListener('mdhub:spell-skip', onSkip);
  return {
    el,
    destroy() { destroyed = true; clearTimeout(spellT); removeEventListener('mdhub:settings', onSettings); removeEventListener('mdhub:spell-skip', onSkip); view.destroy(); },
    spellCheck,
    get spellOn() { return view.state.field(spellState).on; },
    get value() { return field.value; },
    /** Substitute text from disk (an external edit): the caret stays in place, it does not go into the undo history. */
    reset(next) {
      const { from, to } = view.state.selection.main;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: next },
        selection: { anchor: Math.min(from, next.length), head: Math.min(to, next.length) },
        annotations: Transaction.addToHistory.of(false),
      });
    },
    /** Select part of the text and scroll to it (a project search hit). */
    select(from, to) {
      const len = view.state.doc.length;
      from = Math.min(from, len); to = Math.min(to, len);
      view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }), userEvent: 'select' });
      focusView();
    },
    /** Outline: the caret to the end of the line at pos, that line scrolled to the top. */
    goto(pos) {
      const line = view.state.doc.lineAt(Math.min(pos, view.state.doc.length));
      view.dispatch({ selection: { anchor: line.to }, effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 24 }), userEvent: 'select' });
      focusView();
    },
    /** The first line visible at the top of the editor (1-based) — the current section in the outline. */
    get topLine() {
      const y = view.scrollDOM.getBoundingClientRect().top - view.documentTop + 32;
      return view.state.doc.lineAt(view.lineBlockAtHeight(Math.max(0, y)).from).number;
    },
    /** The selected text as a single line (filled into the project search); otherwise empty. */
    get selectedText() { const { from, to } = view.state.selection.main; const s = view.state.sliceDoc(from, to); return s.includes('\n') ? '' : s; },
    /** Return focus to where work was going on: into a table cell if it was being edited, otherwise into the text. */
    focus() { const box = cellBox(); if (!(box?._cur && box._focusCell(box._cur.r, box._cur.c))) focusView(); },
    /** The tab was shown: recompute sizes (while hidden there was nothing to measure). */
    shown() { view.requestMeasure(); },
    cmd(name, ...args) {
      const box = cellBox();
      if (box) { if (!box._cellCmd(name, args)) toast(t('A table cell allows bold, italic, strikethrough, code, links and images')); return; }
      if (name === 'indent') { listIndent(args[0])(view); focusView(); return; } // the same as Tab / Shift+Tab
      if (unwrapActive(name, args)) return;
      commands[name](field, ...args);
      if (name === 'table' && hooks.hideMarks()) intoTable();
    },
    /** Link under the caret or the selection — for the «Ссылка» (Link) dialog (in a table cell, positions are in its text). */
    linkInfo() { return cellBox()?._linkInfo() ?? linkInfo(field); },
    /** Undo / redo — the «Отменить» / «Повторить» buttons; the focus stays where it was (a table cell too). */
    undo() { undo(view); },
    redo() { redo(view); },
    setMarks(hide) { view.dispatch({ effects: marksOn.reconfigure(decorations(hide, hooks)) }); updateLinkBtn(); },
    /**
     * Where the caret is — for the toolbar and status bar: { line, col, text, marks, cell? }. While a table cell is being
     * edited — that cell: the file line of this table row, the position in the cell text, cell = { r, c }; else the text caret.
     * undo, redo — there is something to undo / redo.
     */
    get caretInfo() {
      const c = cellBox()?._caretInfo?.();
      const hist = { undo: undoDepth(view.state) > 0, redo: redoDepth(view.state) > 0 };
      if (c) return { ...c, ...hist, line: view.state.doc.lineAt(view.posAtDOM(cellBox())).number + (c.cell.r < 0 ? 0 : c.cell.r + 2) };
      const st = view.state, pos = st.selection.main.head, line = st.doc.lineAt(pos);
      const marks = new Set([...spansCM(st).map((x) => x.tag), ...listKinds(field)]);
      // where the list item can move — the «Увеличить / Уменьшить отступ» buttons
      const indent = { more: !!shiftPlan(st, true)?.delta, less: !!shiftPlan(st, false)?.delta };
      return { line: line.number, col: pos - line.from + 1, text: line.text, marks, indent, ...hist };
    },
  };
}
