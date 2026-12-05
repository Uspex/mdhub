// Fallback editor without external libraries: a plain text field. Used if CodeMirror is not installed.
import { h } from './dom.js';
import { spellAttr } from './settings.js';
import { commands, clipboardImages, linkInfo, marksAt, unwrapActive, indentInfo } from './mdcommands.js';

function field(el) {
  return {
    get value() { return el.value; },
    get selectionStart() { return el.selectionStart; },
    get selectionEnd() { return el.selectionEnd; },
    replace(start, end, text, selA, selB) {
      el.focus();
      el.setSelectionRange(start, end);
      // execCommand keeps the browser undo history (Ctrl+Z)
      const ok = text === '' ? (start === end || document.execCommand('delete')) : document.execCommand('insertText', false, text);
      if (!ok) { el.setRangeText(text, start, end, 'end'); el.dispatchEvent(new Event('input')); }
      if (selA != null) el.setSelectionRange(start + selA, start + (selB ?? selA));
    },
  };
}

function onKey(el, f, e, hooks) {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && !e.shiftKey) {
    const k = e.key.toLowerCase();
    if (k === 'b' || k === 'и') { e.preventDefault(); return unwrapActive(f, 'wrap', ['**']) || commands.wrap(f, '**'); } // i18n-ok: Russian keyboard layout
    if (k === 'i' || k === 'ш') { e.preventDefault(); return unwrapActive(f, 'wrap', ['*']) || commands.wrap(f, '*'); } // i18n-ok: Russian keyboard layout
    if (k === 'k' || k === 'л') { e.preventDefault(); return hooks.linkFile(); } // i18n-ok: Russian keyboard layout
  }
  if (e.key === 'Tab' && !mod && !e.altKey) {
    e.preventDefault();
    const v = el.value, s = el.selectionStart, start = v.lastIndexOf('\n', s - 1) + 1;
    let end = v.indexOf('\n', el.selectionEnd); if (end === -1) end = v.length;
    const lines = v.slice(start, end).split('\n');
    if (lines.length === 1 && !e.shiftKey && !/^\s*([-*+] |\d+[.)] )/.test(lines[0])) return f.replace(s, el.selectionEnd, '  ', 2);
    const text = lines.map((l) => (e.shiftKey ? l.replace(/^ {1,2}/, '') : '  ' + l)).join('\n');
    return lines.length === 1 ? f.replace(start, end, text, Math.max(0, s - start + text.length - lines[0].length)) : f.replace(start, end, text, 0, text.length);
  }
  // Enter in a list: next item with the same marker; on an empty item — leave the list
  if (e.key === 'Enter' && !mod && !e.shiftKey && !e.altKey && el.selectionStart === el.selectionEnd) {
    const v = el.value, pos = el.selectionStart, start = v.lastIndexOf('\n', pos - 1) + 1;
    const m = v.slice(start, pos).match(/^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)([.)]) |> )(.*)$/);
    if (!m) return;
    e.preventDefault();
    if (m[5].trim() === '') return f.replace(start, pos, '', 0);
    const ins = `\n${m[1]}${m[3] ? `${Number(m[3]) + 1}${m[4]} ` : m[2].replace(/\[[xX]\]/, '[ ]')}`;
    f.replace(pos, pos, ins, ins.length);
  }
}

export const kind = 'plain';
export function createEditor(text, hooks) {
  const area = h('textarea', { class: 'ed-plain', spellcheck: spellAttr(), lang: 'ru' });
  const el = h('div', { class: 'ed' }, area);
  const f = field(area);
  area.value = text;
  area.addEventListener('input', () => hooks.change());
  area.addEventListener('keydown', (e) => onKey(area, f, e, hooks));
  area.addEventListener('paste', (e) => { const files = clipboardImages(e.clipboardData); if (files.length) { e.preventDefault(); hooks.pasteImages?.(files); } });
  // images dropped with the mouse are inserted at the caret: the text field doesn't report the position under the mouse
  area.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer?.files ?? [])].filter((x) => x.type.startsWith('image/'));
    if (files.length) { e.preventDefault(); area.focus(); hooks.pasteImages?.(files); }
  });
  for (const ev of ['keyup', 'click', 'select']) area.addEventListener(ev, () => hooks.caret?.());
  return {
    el,
    get value() { return area.value; },
    reset(next) {
      const s = area.selectionStart, e = area.selectionEnd, top = area.scrollTop;
      area.value = next;
      area.setSelectionRange(Math.min(s, next.length), Math.min(e, next.length));
      area.scrollTop = top;
    },
    focus() { area.focus(); },
    shown() {},
    /** Select part of the text and scroll to it (a project search match). */
    select(from, to) {
      area.focus();
      area.setSelectionRange(from, to);
      // the field only scrolls by itself to a caret near the edge; we put the selection line closer to the middle
      const line = area.value.slice(0, from).split('\n').length, lh = parseFloat(getComputedStyle(area).lineHeight) || 20;
      area.scrollTop = Math.max(0, (line - 1) * lh - area.clientHeight / 2);
    },
    /** Outline: the caret to the end of the line at pos, that line near the top. */
    goto(pos) {
      const end = area.value.indexOf('\n', pos);
      area.focus();
      area.setSelectionRange(end < 0 ? area.value.length : end, end < 0 ? area.value.length : end);
      const line = area.value.slice(0, pos).split('\n').length, lh = parseFloat(getComputedStyle(area).lineHeight) || 20;
      area.scrollTop = Math.max(0, (line - 2) * lh);
    },
    get selectedText() { const s = area.value.slice(area.selectionStart, area.selectionEnd); return s.includes('\n') ? '' : s; },
    cmd(name, ...args) { if (!unwrapActive(f, name, args)) commands[name](f, ...args); },
    // the browser undo history of the field (execCommand edits are in it too); whether there is something to undo is unknown
    undo() { area.focus(); document.execCommand('undo'); },
    redo() { area.focus(); document.execCommand('redo'); },
    linkInfo() { return linkInfo(f); },
    get caretInfo() {
      const v = area.value, before = v.slice(0, area.selectionStart), from = before.lastIndexOf('\n') + 1, end = v.indexOf('\n', from);
      return { line: before.split('\n').length, col: before.length - from + 1, text: v.slice(from, end === -1 ? v.length : end), marks: marksAt(f), indent: indentInfo(f) };
    },
  };
}
