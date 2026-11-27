// Transfer of files and folders into the project (task 31): what was dropped, pasted or picked is shown as a tree —
// what will be transferred and what won't (with the reason), each file and folder can be removed from the list; then
// «Перенести» (Transfer) or «Отмена» (Cancel). Names stay as they are. What may be transferred — shared/upload.js.
import { h } from './dom.js';
import { t, tn } from './i18n.js';
import { openOverlay } from './dialogs.js';
import { uploadProblem, extOf } from './shared/upload.js';

// Item: { name, dir, file?, size, children?, problem: { msg, params } | null, exists, removed }
const fileItem = (file) => ({ name: file.name, dir: false, file, size: file.size, problem: uploadProblem(file.name, { size: file.size }) });
const byName = (a, b) => (a.dir !== b.dir ? (a.dir ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true }));

async function readEntry(entry) {
  if (entry.isFile) return fileItem(await new Promise((res, rej) => entry.file(res, rej)));
  const node = { name: entry.name, dir: true, children: [], problem: uploadProblem(entry.name, { dir: true }) };
  if (node.problem) return node; // hidden folders and node_modules are not read at all
  const reader = entry.createReader(), all = [];
  for (;;) { const batch = await new Promise((res, rej) => reader.readEntries(res, rej)); if (!batch.length) break; all.push(...batch); }
  node.children = (await Promise.all(all.map(readEntry))).sort(byName);
  node.empty = !all.length;
  return node;
}
/**
 * What was dropped: files and folders with their contents. The entries must be taken right in the drop handler (later
 * the browser empties dataTransfer), so this is called synchronously from it; the reading itself goes on afterwards.
 */
export function itemsFromDrop(dt) {
  const entries = [...(dt.items || [])].filter((i) => i.kind === 'file').map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) return Promise.all(entries.map(readEntry)).then((x) => x.sort(byName));
  return Promise.resolve([...dt.files].map(fileItem).sort(byName));
}
/** Files from a picker or the clipboard; with webkitRelativePath (a picked folder) — with their folders. */
export function itemsFromFiles(files) {
  const top = [];
  for (const file of files) {
    const parts = (file.webkitRelativePath || file.name).split('/');
    let list = top;
    for (const dirName of parts.slice(0, -1)) {
      let d = list.find((x) => x.dir && x.name === dirName);
      if (!d) { d = { name: dirName, dir: true, children: [], problem: uploadProblem(dirName, { dir: true }) }; list.push(d); }
      list = d.children;
    }
    list.push(fileItem(file));
  }
  const sort = (list) => { list.sort(byName); list.forEach((x) => x.dir && sort(x.children)); return list; };
  return sort(top);
}

const fmtSize = (n) => (n < 1024 ? t('{n} B', { n }) : n < 1024 * 1024 ? t('{n} KB', { n: Math.round(n / 1024) }) : t('{n} MB', { n: (n / 1024 / 1024).toFixed(1) }));
const icoOf = (x) => (x.dir ? 'dir' : /^(png|jpe?g|gif|webp|svg)$/.test(extOf(x.name)) ? 'img' : extOf(x.name) === 'json' ? 'json' : extOf(x.name) === 'md' ? 'md' : 'other');

/**
 * The dialog. target — the project folder ('' — the root), targetTitle — its title; existing(paths) — a Promise of the
 * paths that are already in the project. Returns the list of operations [{ path, dir, file }] in order (folders before
 * their files) or null.
 */
export async function transferDialog({ target, targetTitle, items, existing }) {
  const full = (rel) => (target ? `${target}/${rel}` : rel);
  // the paths of all candidates: which of them are already in the project
  const walk = (list, base, fn) => list.forEach((x) => { const rel = base ? `${base}/${x.name}` : x.name; x.rel = rel; fn(x); if (x.dir && !x.problem) walk(x.children, rel, fn); });
  const paths = [];
  walk(items, '', (x) => { if (!x.problem) paths.push(full(x.rel)); });
  let there = new Set();
  try { there = new Set(await existing(paths)); } catch { /* checked again by the server on transfer */ }
  walk(items, '', (x) => { x.exists = there.has(full(x.rel)); });

  /** Will the item be transferred: a file — allowed, not in the project, not removed; a folder — if something in it is. */
  const goes = (x) => {
    if (x.removed || x.problem) return false;
    if (!x.dir) return !x.exists;
    return x.children.some(goes) || (!!x.empty && !x.exists);
  };
  const reason = (x) => (x.problem ? t(x.problem.msg, x.problem.params) : !x.dir && x.exists ? t('Already in the project') : x.dir && !goes(x) && !x.removed ? t('Nothing to transfer inside') : '');
  const open = new Set(), countRows = (list) => list.reduce((n, x) => n + 1 + (x.dir && !x.problem ? countRows(x.children) : 0), 0);
  if (countRows(items) <= 300) walk(items, '', (x) => { if (x.dir) open.add(x.rel); }); // a small list is shown fully

  return new Promise((resolve) => {
    const list = h('div', { class: 'tr-list' });
    const sum = h('div', { class: 'tr-sum' });
    const ok = h('button', { class: 'tb accent', text: t('Transfer') });
    const dialog = h('div', { class: 'dialog tr-dialog' },
      h('h2', { text: t('Transfer to «{folder}»', { folder: targetTitle }) }),
      h('div', { class: 'body' }, sum, list),
      h('div', { class: 'btns' }, h('button', { class: 'tb', text: t('Cancel'), onclick: () => close(null) }), ok));
    const close = openOverlay(dialog, resolve);

    function stats() {
      let files = 0, dirs = 0, bytes = 0, skipped = 0;
      // removed items are not counted at all; a refused folder counts as one, its contents are not read
      const count = (x) => {
        if (x.removed) return;
        if (x.dir) { if (x.problem) skipped++; else { if (goes(x)) dirs++; x.children.forEach(count); } return; }
        if (goes(x)) { files++; bytes += x.size; } else skipped++;
      };
      items.forEach(count);
      return { files, dirs, bytes, skipped };
    }
    function rows(listItems, depth) {
      const out = [];
      for (const x of listItems) {
        if (x.removed) continue;
        const go = goes(x), why = reason(x), canOpen = x.dir && !x.problem && x.children.some((c) => !c.removed);
        const meta = x.dir ? (x.problem ? '' : tn(x.children.filter((c) => !c.removed).length, '{n} item', '{n} items')) : fmtSize(x.size);
        out.push(h('div', { class: `tr-row${go ? '' : ' skip'}${x.dir && open.has(x.rel) ? ' open' : ''}`, style: `--d:${depth}` },
          h('span', { class: `tr-chev${canOpen ? '' : ' none'}`, onclick: () => { if (!canOpen) return; if (open.has(x.rel)) open.delete(x.rel); else open.add(x.rel); render(); } }),
          h('span', { class: `ico ${icoOf(x)}` }),
          h('span', { class: 'tr-name', text: x.name, 'data-tip': x.rel }),
          h('span', { class: 'tr-meta', text: meta }),
          why ? h('span', { class: 'tr-why', text: why }) : x.dir && x.exists && go ? h('span', { class: 'tr-note', text: t('The folder exists — files are added to it') }) : null,
          h('button', { class: 'tr-x', type: 'button', text: '×', 'data-tip': t('Remove from the list'), 'aria-label': t('Remove from the list'), onclick: () => { x.removed = true; render(); } })));
        if (canOpen && open.has(x.rel)) out.push(...rows(x.children, depth + 1));
      }
      return out;
    }
    function render() {
      const s = stats();
      list.replaceChildren(...rows(items, 0));
      if (!list.children.length) list.append(h('div', { class: 'tr-empty', text: t('The list is empty.') }));
      sum.replaceChildren(
        h('span', { class: 'tr-go', text: s.files || s.dirs ? t('Will be transferred: {files}, {dirs} · {size}', { files: tn(s.files, '{n} file', '{n} files'), dirs: tn(s.dirs, '{n} folder', '{n} folders'), size: fmtSize(s.bytes) }) : t('Nothing will be transferred') }),
        s.skipped ? h('span', { class: 'tr-no', text: t('Will not be transferred: {n}', { n: s.skipped }) }) : null);
      ok.disabled = !(s.files || s.dirs);
    }
    ok.onclick = () => {
      const ops = [];
      const collect = (x) => {
        if (!goes(x)) return;
        if (x.dir) { ops.push({ path: full(x.rel), dir: true }); x.children.forEach(collect); } else ops.push({ path: full(x.rel), dir: false, file: x.file });
      };
      items.forEach(collect);
      close(ops);
    };
    render();
    ok.focus();
  });
}
