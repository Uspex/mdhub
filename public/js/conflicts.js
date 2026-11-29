// Sync windows over files waiting for a decision (sync.js): previews and the conflict window. A conflict — a file changed
// on the PC and on the server since the last sync: the PC version keeps its name, the server version lies next to it as
// a copy (name.konflikt-…). The window shows the differences or either version; the decision is made per file.
import { h } from './dom.js';
import { api } from './api.js';
import { openOverlay } from './dialogs.js';
import { t, tn } from './i18n.js';
import { renderMarkdown } from './mdpreview.js';
import { diffLines, hunks } from './shared/linediff.js';
import { mergeDialog, canMerge } from './mergeview.js';

export const fileUrl = (id, rel) => `/files/${encodeURIComponent(id)}/${rel.split('/').map(encodeURIComponent).join('/')}`;
export const sizeText = (n) => (n < 1024 ? t('{n} B', { n }) : n < 1024 * 1024 ? t('{n} KB', { n: Math.round(n / 1024) }) : t('{n} MB', { n: (n / 1024 / 1024).toFixed(1) }));
const note = (text) => h('div', { class: 'del-note', text });

/** A file from GET /api/sync/preview → nodes: md formatted, text as is, an image, others — the size. */
export function previewNodes(f, id, rel) {
  const size = note(sizeText(f.size) + (f.truncated ? ` · ${t('shown in part')}` : ''));
  if (f.kind === 'image') return [h('img', { class: 'del-img', alt: rel, src: f.src ?? fileUrl(id, rel) }), size]; // src — data from the trash
  if (f.kind === 'binary') return [note(`${t('No preview for this file type')} · ${sizeText(f.size)}`)];
  if (!f.content.trim()) return [note(t('The file is empty'))];
  if (f.kind === 'md') return [renderMarkdown(f.content), size];
  return [h('pre', { class: 'del-text', text: f.content }), size];
}

/** A list row: title and the path under it. */
export function fileRow(title, sub, onpick) {
  return h('li', {
    class: 'del-row', tabindex: 0, onclick: onpick,
    onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onpick(); } },
  }, h('span', { class: 'del-title', text: title }), h('span', { class: 'del-path', text: sub }));
}

/**
 * The conflict window. conflicts — [{ path, copy, title, at }]; titleOf(c), whenOf(iso); resolve(c, 'mine' | 'theirs' |
 * 'both' | 'merge', content) → true when done; focus — the path to show first; merge — open the manual merge of it at
 * once; reopen(focus) — open the window again with the current list (after the merge window); onClose — the window
 * closed (by a button, Esc or a click outside; not when another window replaced it).
 */
export function conflictDialog({ id, conflicts, titleOf, whenOf, resolve, focus, merge, reopen, onClose }) {
  let list = [...conflicts], cur = null, mode = 'diff', data = null, seq = 0, busy = false;
  const ul = h('ul', { class: 'del-list' });
  const view = h('div', { class: 'cf-view', hidden: true });

  const drawRows = () => ul.replaceChildren(...list.map((c) => {
    const r = fileRow(titleOf(c), `${c.path} · ${whenOf(c.at)}`, () => select(c));
    r.classList.toggle('on', c === cur);
    return r;
  }));
  async function select(c) {
    cur = c; data = null; drawRows();
    const my = ++seq;
    view.hidden = false;
    view.replaceChildren(note(t('Loading…')));
    try {
      const [mine, theirs] = await Promise.all([api.syncPreview(id, c.path), api.syncPreview(id, c.copy)]);
      if (my !== seq) return;
      data = { mine, theirs };
    } catch (e) { if (my === seq) view.replaceChildren(h('div', { class: 'err', text: e.message })); return; }
    draw();
    if (merge && (c.path === focus || c.copy === focus)) { merge = false; if (mergeable()) openMerge(); }
  }
  // manual merge: both versions are text, complete and not too different
  const mergeable = () => data && data.mine.content != null && data.theirs.content != null && !data.mine.truncated && !data.theirs.truncated
    && data.mine.content !== data.theirs.content && canMerge(data.mine.content, data.theirs.content);
  function openMerge() {
    const c = cur;
    mergeDialog({
      title: titleOf(c), mine: data.mine.content, theirs: data.theirs.content,
      save: (content) => resolve(c, 'merge', content),
      done: () => { if (list.length > 1) reopen?.(); },
      back: () => reopen?.(c.path),
    });
  }
  function draw() {
    const modes = [['diff', t('Differences')], ['mine', t('On the PC')], ['theirs', t('On the server')]];
    const act = (label, action, cls = '') => h('button', { class: `tb ${cls}`, type: 'button', text: label, disabled: busy, onclick: () => decide(action) });
    view.replaceChildren(
      h('div', { class: 'cf-head' },
        h('div', { class: 'cf-modes' }, modes.map(([m, label]) => h('button', { class: `cf-mode ${m}${mode === m ? ' on' : ''}`, type: 'button', text: label, onclick: () => { mode = m; draw(); } }))),
        h('div', { class: 'cf-acts' }, act(t('Take PC'), 'mine'), act(t('Take server'), 'theirs'), act(t('Keep both'), 'both'),
          mergeable() ? h('button', { class: 'tb', type: 'button', text: t('Merge by hand'), disabled: busy, onclick: openMerge }) : '')),
      h('div', { class: 'cf-body' }, mode === 'diff' ? diffNodes() : mode === 'mine' ? previewNodes(data.mine, id, cur.path) : previewNodes(data.theirs, id, cur.copy)));
  }
  function diffNodes() {
    const { mine, theirs } = data;
    if (mine.kind === 'image' || theirs.kind === 'image') {
      const side = (label, f, rel) => h('div', { class: 'cf-side' }, h('div', { class: `cf-label ${rel === cur.path ? 'pc' : 'srv'}`, text: label }), previewNodes(f, id, rel));
      return h('div', { class: 'cf-pair' }, side(t('On the PC'), mine, cur.path), side(t('On the server'), theirs, cur.copy));
    }
    if (mine.content == null || theirs.content == null) return note(`${t('On the PC')}: ${sizeText(mine.size)} · ${t('On the server')}: ${sizeText(theirs.size)}`);
    if (mine.content === theirs.content) return note(t('The versions are the same'));
    const d = diffLines(mine.content, theirs.content);
    if (!d) return note(t('Too many differences to compare'));
    const part = mine.truncated || theirs.truncated ? [note(t('shown in part'))] : [];
    return [h('div', { class: 'cf-diff' }, hunks(d).map((x) => (x.op === 'skip'
      ? h('div', { class: 'cf-skip', text: tn(x.count, '… {n} same line', '… {n} same lines') })
      : h('div', { class: `cf-line${x.op === '-' ? ' pc' : x.op === '+' ? ' srv' : ''}` },
        h('span', { class: 'cf-g', text: x.op === '-' ? t('PC') : x.op === '+' ? t('Server') : '' }),
        h('span', { class: 'cf-t', text: x.text || ' ' }))))), ...part];
  }
  async function decide(action) {
    if (busy || !cur) return;
    busy = true; draw();
    const c = cur, ok = await resolve(c, action);
    busy = false;
    if (!ok) { if (data) draw(); return; }
    list = list.filter((x) => x !== c);
    if (!list.length) { close(true); return; }
    select(list[0]);
  }

  const dialog = h('div', { class: 'dialog del-dialog cf-dialog' },
    h('h2', { text: t('Conflicts with the server') }),
    h('div', { class: 'body' },
      h('div', { class: 'text', text: t('Changed both on the PC and on the server.') }),
      ul, view),
    h('div', { class: 'btns' }, h('button', { class: 'tb', text: t('Later'), onclick: () => close(true) })));
  const close = openOverlay(dialog, onClose);
  select(list.find((c) => c.path === focus || c.copy === focus) ?? list[0]);
  return dialog;
}
