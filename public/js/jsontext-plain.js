// JSON as text without libraries (no node_modules): a plain field with the same interface as jsontext-cm.js.
import { h } from './dom.js';

export const kind = 'plain';
export function createJsonText(text, hooks) {
  const area = h('textarea', { class: 'ed-plain jt-plain', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' });
  area.value = text;
  area.addEventListener('input', () => { hooks.change(); hooks.caret?.(); });
  area.addEventListener('keyup', () => hooks.caret?.());
  area.addEventListener('click', () => hooks.caret?.());
  const el = h('div', { class: 'jt' }, area);
  /** Replace a piece keeping the browser undo history (execCommand). */
  function put(from, to, insert) {
    area.focus();
    area.setSelectionRange(from, to);
    const ok = insert === '' ? (from === to || document.execCommand('delete')) : document.execCommand('insertText', false, insert);
    if (!ok) { area.setRangeText(insert, from, to, 'end'); hooks.change(); }
  }
  return {
    el,
    get value() { return area.value; },
    apply(ch) { put(ch.from, ch.to, ch.insert); },
    reset(next) { area.value = next; },
    focus() { area.focus(); },
    shown() {},
    select(from, to = from) { area.focus(); area.setSelectionRange(from, to); },
    undo() { area.focus(); return document.execCommand('undo'); },
    redo() { area.focus(); return document.execCommand('redo'); },
    canUndo: true, canRedo: true, // the browser does not tell
    get caretInfo() { const before = area.value.slice(0, area.selectionStart); return { line: before.split('\n').length, col: before.length - before.lastIndexOf('\n') }; },
    destroy() {},
  };
}
