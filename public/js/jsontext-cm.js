// JSON as text (task 29): CodeMirror with JSON highlighting, block folding, line numbers, bracket matching, search and
// error marks from our own parser (shared/jsondoc.js) — the same messages as in the tree. The document of this editor
// is the single source of truth of the JSON tab: the tree and the table change the text through apply(), so Ctrl+Z
// undoes their edits too.
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, drawSelection, highlightActiveLine, lineNumbers, highlightActiveLineGutter } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo, undoDepth, redoDepth } from '@codemirror/commands';
import { syntaxHighlighting, HighlightStyle, foldGutter, codeFolding, foldKeymap, bracketMatching, indentOnInput } from '@codemirror/language';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { search, searchKeymap } from '@codemirror/search';
import { linter, lintGutter } from '@codemirror/lint';
import { json } from '@codemirror/lang-json';
import { tags } from '@lezer/highlight';
import { h } from './dom.js';
import { t } from './i18n.js';
import { parseJson } from './shared/jsondoc.js';

export const kind = 'codemirror';
const MONO = 'Consolas, "Cascadia Mono", "Courier New", monospace';
const C = { bg0: '#222222', bg2: '#2a2a2a', line2: '#3a3a3a', text: '#d4d4d4', dim: '#8f8f8f', faint: '#727272', accent: '#c8f031', soft: '#d7f26e', gold: '#dcb776', blue: '#8ab4f8', violet: '#c79bf2' };
const highlight = HighlightStyle.define([
  { tag: tags.propertyName, color: C.blue },
  { tag: tags.string, color: C.soft },
  { tag: tags.number, color: C.gold },
  { tag: [tags.bool, tags.null], color: C.violet },
  { tag: [tags.separator, tags.squareBracket, tags.brace, tags.punctuation], color: C.dim },
]);
const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: C.bg0, color: C.text, fontSize: 'calc(var(--ed-font, 15px) * 0.9)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: MONO, lineHeight: '1.55', overflow: 'auto' },
  '.cm-content': { padding: '12px 0 40vh', caretColor: C.accent },
  '.cm-gutters': { backgroundColor: C.bg0, color: C.faint, border: 'none' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: C.text },
  '.cm-activeLine': { backgroundColor: '#ffffff08' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: C.accent, borderLeftWidth: '2px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: '#414a2a' },
  '.cm-matchingBracket': { backgroundColor: '#ffffff14', outline: `1px solid ${C.line2}` },
  '.cm-foldGutter span': { color: C.faint, padding: '0 4px' },
  '.cm-foldPlaceholder': { backgroundColor: C.bg2, border: 'none', color: C.dim, padding: '0 6px' },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #ff6b6b', textUnderlineOffset: '3px' },
  '.cm-tooltip': { backgroundColor: C.bg2, border: `1px solid ${C.line2}`, color: C.text },
  '.cm-panels': { backgroundColor: C.bg2, color: C.text },
  '.cm-searchMatch': { backgroundColor: '#c8f03133' },
  '.cm-searchMatch-selected': { backgroundColor: '#c8f03166' },
}, { dark: true });

/** Error marks from our parser: one error — at its place. */
const jsonLint = linter((view) => {
  const text = view.state.doc.toString();
  try { parseJson(text); return []; } catch (e) {
    const from = Math.min(e.pos, text.length);
    return [{ from, to: Math.min(from + 1, text.length), severity: 'error', message: t(e.message, e.params) }];
  }
}, { delay: 300 });

/** hooks: change() — the text changed; caret() — the caret moved. */
export function createJsonText(text, hooks) {
  const el = h('div', { class: 'jt' });
  const extensions = [
        lineNumbers(), highlightActiveLineGutter(), foldGutter(), codeFolding(), history({ minDepth: Infinity }), drawSelection(), highlightActiveLine(),
        bracketMatching(), closeBrackets(), indentOnInput(), EditorState.tabSize.of(2), EditorView.lineWrapping,
        json(), syntaxHighlighting(highlight), theme, search({ top: false }), jsonLint, lintGutter(),
        EditorView.contentAttributes.of({ spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, indentWithTab]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) hooks.change();
          if (u.docChanged || u.selectionSet) hooks.caret?.();
        }),
  ];
  const view = new EditorView({ parent: el, state: EditorState.create({ doc: text, extensions }) });
  return {
    el,
    get value() { return view.state.doc.toString(); },
    /** A change from the tree or the table: goes into the undo history. */
    apply(ch) { view.dispatch({ changes: ch, userEvent: 'input' }); },
    /** The text from disk: replaced entirely, the undo history starts anew. */
    reset(next) { view.setState(EditorState.create({ doc: next, extensions })); },
    focus() { view.focus(); },
    shown() { view.requestMeasure(); },
    select(from, to = from) { view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) }); view.focus(); },
    undo() { return undo(view); },
    redo() { return redo(view); },
    get canUndo() { return undoDepth(view.state) > 0; },
    get canRedo() { return redoDepth(view.state) > 0; },
    get caretInfo() { const pos = view.state.selection.main.head, line = view.state.doc.lineAt(pos); return { line: line.number, col: pos - line.from + 1 }; },
    destroy() { view.destroy(); },
  };
}
