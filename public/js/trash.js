// Project trash window (task 36): what was deleted, when and from where; «Restore» puts it back in its place,
// «Delete» — forever, «Empty trash» — everything. Deleting forever takes a second click on the same button.
// A click on a row shows the file under the list (md formatted, text, image); a folder — its files, a click shows one.
import { h } from './dom.js';
import { api } from './api.js';
import { openOverlay } from './dialogs.js';
import { t, tn } from './i18n.js';
import { sizeText, previewNodes } from './conflicts.js';

const pad2 = (n) => String(n).padStart(2, '0');
const whenOf = (iso) => { // DD-MM-YYYY HH:MM
  if (!iso) return '';
  const d = new Date(iso);
  return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const iconOf = (x) => (x.type === 'dir' ? 'dir' : /\.md$/i.test(x.path) ? 'md' : /\.json$/i.test(x.path) ? 'json'
  : /\.canvas$/i.test(x.path) ? 'canvas' : /\.(png|jpe?g|gif|webp|svg)$/i.test(x.path) ? 'img' : 'other');
const SOURCE = { sync: () => t('sync'), conflict: () => t('conflict') };

/** A button that acts on the second click: the first one turns it into «sure?» for 3 s. */
function twoStep(label, sure, run, cls = '') {
  let armed = 0;
  const b = h('button', { class: `tb ${cls}`, type: 'button', text: label });
  b.onclick = async () => {
    if (!armed) { b.textContent = sure; b.classList.add('danger', 'armed'); armed = setTimeout(reset, 3000); return; }
    reset();
    await run();
  };
  const reset = () => { clearTimeout(armed); armed = 0; b.textContent = label; b.classList.remove('armed'); if (!cls.includes('danger')) b.classList.remove('danger'); };
  return b;
}

/** project — id; onRestored(path, renamed) — the tree is refreshed by the caller; onChange() — after any change. */
export function openTrash({ project, title, onRestored, onChange, fail }) {
  const list = h('div', { class: 'trash-list' });
  const sum = h('div', { class: 'trash-sum' });
  const view = h('div', { class: 'del-view trash-view', hidden: true });
  let shown = null, seq = 0;
  const empty = twoStep(t('Empty trash'), t('Delete everything forever?'), async () => {
    try { await api.trashEmpty(project); } catch (e) { return fail(e); }
    onChange?.(); load();
  }, 'danger');
  const dialog = h('div', { class: 'dialog trash-dialog' },
    h('h2', { text: title ? t('Trash — {title}', { title }) : t('Trash') }),
    h('div', { class: 'body' }, sum, list, view),
    h('div', { class: 'btns' }, empty, h('span', { class: 'grow' }), h('button', { class: 'tb', type: 'button', text: t('Close'), onclick: () => close(null) })));
  const close = openOverlay(dialog, () => {});

  /** Show an item (or a file of a deleted folder) in the view; into — where to put it (the view or under a folder list). */
  async function show(id, into = view) {
    const n = ++seq;
    into.hidden = false;
    into.replaceChildren(h('div', { class: 'del-note', text: t('Loading…') }));
    let f;
    try { f = await api.trashPreview(project, id); } catch (e) { if (n === seq) into.replaceChildren(h('div', { class: 'err', text: e.message })); return; }
    if (n !== seq) return;
    if (f.kind !== 'dir') { into.replaceChildren(...previewNodes(f, project, f.path)); return; }
    if (!f.files.length) { into.replaceChildren(h('div', { class: 'del-note', text: t('The folder is empty') })); return; }
    const sub = h('div', { class: 'trash-sub', hidden: true });
    const rows = f.files.map((x) => h('li', { class: 'del-row', tabindex: 0,
      onclick: () => pickSub(x, rows[f.files.indexOf(x)]),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickSub(x, rows[f.files.indexOf(x)]); } } },
    h('span', { class: 'del-title', text: x.path }), h('span', { class: 'del-path', text: sizeText(x.size) })));
    const pickSub = (x, li) => { for (const r of rows) r.classList.toggle('on', r === li); show(x.id, sub); };
    into.replaceChildren(h('ul', { class: 'del-list trash-files' }, rows), sub);
  }
  const pick = (x, el) => {
    for (const r of list.children) r.classList.toggle('on', r === el && shown !== x.id);
    if (shown === x.id) { shown = null; seq++; view.hidden = true; view.replaceChildren(); return; } // second click hides it
    shown = x.id;
    show(x.id);
  };
  const row = (x) => {
    const name = x.path.split('/').pop();
    const meta = [x.path, x.type === 'dir' ? tn(x.files, '{n} file', '{n} files') : x.images ? tn(x.images, 'with {n} image', 'with {n} images') : null, sizeText(x.size), SOURCE[x.source]?.()].filter(Boolean).join(' · ');
    const restore = h('button', { class: 'tb', type: 'button', text: t('Restore'), onclick: async () => {
      restore.disabled = true;
      let r;
      try { r = await api.trashRestore(project, x.id); } catch (e) { restore.disabled = false; return fail(e); }
      await onRestored?.(r.path, r.renamed);
      onChange?.(); load();
    } });
    const del = twoStep(t('Delete'), t('Forever?'), async () => {
      try { await api.trashDelete(project, [x.id]); } catch (e) { return fail(e); }
      onChange?.(); load();
    });
    const el = h('div', { class: `trash-row${shown === x.id ? ' on' : ''}`, tabindex: 0,
      onclick: (e) => { if (!e.target.closest('button')) pick(x, el); },
      onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); pick(x, el); } } },
      h('span', { class: `ico ${iconOf(x)}` }),
      h('div', { class: 'trash-name' },
        h('div', { class: 'trash-title', text: x.title || name }),
        h('div', { class: 'trash-meta', text: meta })),
      h('span', { class: 'trash-when', text: whenOf(x.at) }),
      h('div', { class: 'trash-acts' }, restore, del));
    return el;
  };

  async function load() {
    let r;
    try { r = await api.trash(project); } catch (e) { empty.disabled = true; sum.hidden = true; list.replaceChildren(h('div', { class: 'err', text: e.message })); return; }
    sum.textContent = r.items.length ? `${tn(r.items.length, '{n} item', '{n} items')} · ${sizeText(r.size)}` : '';
    sum.hidden = !r.items.length;
    empty.disabled = !r.items.length;
    if (shown && !r.items.some((x) => x.id === shown)) { shown = null; seq++; view.hidden = true; view.replaceChildren(); } // it left the trash
    list.replaceChildren(...(r.items.length ? r.items.map(row) : [h('div', { class: 'trash-none', text: t('The trash is empty.') })]));
  }
  list.replaceChildren(h('div', { class: 'trash-none', text: t('Loading…') }));
  load();
}
