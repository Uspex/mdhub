// Project tree: Russian titles over slugs, folder expansion, drag and drop for ordering and moving.
import { h } from './dom.js';
import { dirname, isInside } from './shared/paths.js';
import { t } from './i18n.js';

/**
 * cb: open(node), menu(node | null, x, y), move(node, toDir, order), key(node, 'rename' | 'delete')
 * Nodes: 'dir' (extra — a folder without md, visible only in «Показывать все файлы» mode), 'file' — md, 'asset' — other
 * file (only in that same mode; open receives it too — main.js decides what to do with it).
 */
const IMG = /.(png|jpe?g|gif|webp|svg)$/i;
export const isImage = (name) => IMG.test(name);
export function createTree(el, cb) {
  // finger: no drag and drop (HTML5 drag doesn't work on touch) — rows get a «⋯» button with the same menu as right click;
  // moving and reordering — via menu items (main.js)
  const touch = matchMedia('(pointer: coarse)').matches;
  let root = null, project = '', selected = null, drag = null;
  let expanded = new Set(), openTabs = new Set(), dirtyTabs = new Set(), active = null;
  let marks = new Map(); // sync: path → { kind: 'conflict' | 'copy' | 'gone', tip, run, of } (sync.js)
  const byPath = new Map(), parentOf = new Map();

  const storeKey = () => `mdhub:exp:${project}`;
  const saveExpanded = () => localStorage.setItem(storeKey(), JSON.stringify([...expanded]));

  function index(node, parent) {
    byPath.set(node.path, node);
    if (parent) parentOf.set(node.path, parent);
    for (const c of node.children || []) index(c, node);
  }

  function row(node, depth) {
    const isDir = node.type === 'dir', asset = node.type === 'asset', img = asset && isImage(node.name);
    const tip = asset ? (img ? t('{path} — image: click to open in a tab', { path: node.path }) : t('{path} — MDhub opens only .md files and images', { path: node.path }))
      : node.extra ? t('{path} — no .md in the folder, visible in «Show all files» mode', { path: node.path })
      : node.titled ? node.path : t('{path} — no title, the name on disk is shown', { path: node.path });
    const r = h('div', {
      class: `row ${isDir ? 'dir' : asset ? 'file asset' : 'file'}${isDir && expanded.has(node.path) ? ' open' : ''}${node.titled ? '' : ' untitled'}${node.extra ? ' extra' : ''}${selected === node.path ? ' sel' : ''}${openTabs.has(node.path) ? ' open-tab' : ''}`,
      style: `padding-left:${6 + depth * (innerWidth <= 760 ? 14 : 18)}px`, draggable: touch || (asset && !img) ? null : 'true', dataset: { path: node.path },
      'data-tip': tip,
    },
    h('span', { class: 'chev' }),
    h('span', { class: `ico ${isDir ? 'dir' : img ? 'img' : asset ? 'other' : /\.json$/i.test(node.name) ? 'json' : /\.canvas$/i.test(node.name) ? 'canvas' : 'md'}` }),
    h('span', { class: 'name', text: marks.get(node.path)?.kind === 'copy' ? t('server version') : node.title }),
    markOf(node),
    dirtyTabs.has(node.path) ? h('span', { class: 'mod', 'data-tip': t('Unsaved changes') }) : null,
    touch ? h('button', { class: 'more', type: 'button', 'aria-label': t('Actions'), onclick: (e) => {
      e.stopPropagation();
      const b = e.currentTarget.getBoundingClientRect();
      selected = node.path; render(); cb.menu(node, b.right, b.bottom + 2);
    } }) : null);
    r.onclick = () => {
      selected = node.path;
      if (isDir) { expanded.has(node.path) ? expanded.delete(node.path) : expanded.add(node.path); saveExpanded(); }
      else cb.open(node);
      render();
    };
    r.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); selected = node.path; render(); cb.menu(node, e.clientX, e.clientY); };
    r.ondragstart = (e) => {
      if (asset) { e.dataTransfer.effectAllowed = 'copy'; e.dataTransfer.setData('application/x-mdhub-path', node.path); return; } // an image — only onto a canvas
      drag = node; e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', node.path); r.classList.add('dragging');
      // a file can also be dropped onto a canvas — it becomes a file card (TREE_MIME in canvasview.js)
      if (node.type === 'file') e.dataTransfer.setData('application/x-mdhub-path', node.path);
    };
    r.ondragend = () => { drag = null; clearDrop(); r.classList.remove('dragging'); };
    r.ondragover = (e) => {
      if (!drag && hasFiles(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; showFileDrop(node.type === 'dir' ? node.path : dirname(node.path)); return; }
      const zone = dropZone(e, r, node);
      clearDrop();
      if (!zone) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      r.classList.add(`drop-${zone}`);
    };
    r.ondrop = (e) => {
      if (!drag && hasFiles(e)) { e.preventDefault(); e.stopPropagation(); clearDrop(); cb.dropFiles?.(node.type === 'dir' ? node.path : dirname(node.path), e.dataTransfer); return; }
      const zone = dropZone(e, r, node);
      clearDrop();
      if (!zone) return;
      e.preventDefault(); e.stopPropagation();
      applyDrop(node, zone);
    };
    return r;
  }

  /** Sync mark at the end of a row: a click opens the decision window (the row itself still opens the file). */
  function markOf(node) {
    const m = marks.get(node.path);
    if (!m) return null;
    return h('span', { class: `sync-mark ${m.kind}`, 'data-tip': m.tip, onclick: (e) => { e.stopPropagation(); m.run?.(); } });
  }

  function dropZone(e, r, node) {
    if (!drag || drag.path === node.path || node.type === 'asset') return null;
    if (drag.type === 'dir' && isInside(node.path, drag.path)) return null;
    const b = r.getBoundingClientRect(), y = (e.clientY - b.top) / b.height;
    if (node.type === 'dir') return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
    return y < 0.5 ? 'before' : 'after';
  }
  /** Names for the order in .kb.json: other files don't take part in the order. */
  const ordered = (dir) => dir.children.filter((c) => c.type !== 'asset').map((c) => c.name);
  function clearDrop() { for (const x of el.querySelectorAll('.drop-before,.drop-after,.drop-inside')) x.classList.remove('drop-before', 'drop-after', 'drop-inside'); el.classList.remove('drop-root'); }
  // files from outside (Explorer): the folder they go into is highlighted, the root — the whole tree
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  function showFileDrop(dir) {
    clearDrop();
    const row = dir && [...el.children].find((x) => x.dataset?.path === dir);
    if (row) row.classList.add('drop-inside'); else el.classList.add('drop-root');
  }

  function applyDrop(target, zone) {
    const moving = drag;
    let dir, order;
    if (zone === 'inside') {
      dir = target;
      order = ordered(dir).filter((n) => !(dirname(moving.path) === dir.path && n === moving.name));
      order.push(moving.name);
      expanded.add(dir.path); saveExpanded();
    } else {
      dir = parentOf.get(target.path);
      order = ordered(dir).filter((n) => !(dirname(moving.path) === dir.path && n === moving.name));
      order.splice(order.indexOf(target.name) + (zone === 'after' ? 1 : 0), 0, moving.name);
    }
    cb.move(moving, dir.path, order);
  }

  function renderInto(parent, node, depth) {
    // a server copy from a sync conflict goes right under its file, one level deeper
    const names = new Set(node.children.map((c) => c.path));
    const under = (c) => { const m = marks.get(c.path); return m?.kind === 'copy' && names.has(m.of) ? m.of : null; };
    for (const c of node.children) {
      if (under(c)) continue;
      parent.append(row(c, depth));
      for (const k of node.children) if (under(k) === c.path) parent.append(row(k, depth + 1));
      if (c.type === 'dir' && expanded.has(c.path)) renderInto(parent, c, depth + 1);
    }
  }
  function render() {
    const top = el.scrollTop;
    el.replaceChildren();
    if (!root) return;
    if (!root.children.length) el.append(h('div', { class: 'tree-empty', text: t('The project has no files yet. Create the first one with «New file».') }));
    else renderInto(el, root, 0);
    el.scrollTop = top;
  }

  // dropping onto empty space — to the root, at the end
  el.ondragover = (e) => {
    if (!drag && hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; showFileDrop(''); return; }
    if (drag && dirname(drag.path) !== '') { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
  };
  el.ondragleave = (e) => { if (!el.contains(e.relatedTarget)) clearDrop(); };
  el.ondrop = (e) => {
    if (!drag && hasFiles(e)) { e.preventDefault(); clearDrop(); cb.dropFiles?.('', e.dataTransfer); return; }
    if (!drag) return; e.preventDefault(); cb.move(drag, '', [...ordered(root), drag.name]);
  };
  el.oncontextmenu = (e) => { e.preventDefault(); cb.menu(null, e.clientX, e.clientY); };
  el.onkeydown = (e) => {
    const node = byPath.get(selected);
    if (!node || !selected) return;
    if (e.key === 'F2' && node.type !== 'asset') { e.preventDefault(); cb.key(node, 'rename'); }
    else if (e.key === 'Delete') { e.preventDefault(); cb.key(node, 'delete'); }
  };

  return {
    set(newRoot, projectId) {
      if (projectId !== project) {
        project = projectId;
        try { expanded = new Set(JSON.parse(localStorage.getItem(storeKey()) || '[]')); } catch { expanded = new Set(); }
        selected = null;
      }
      root = newRoot; byPath.clear(); parentOf.clear();
      if (root) index(root, null);
      if (selected && !byPath.has(selected)) selected = null;
      render();
    },
    /** Files open in tabs, the active one and those with unsaved edits (dot on the right). */
    /** Sync marks (sync.js): files in a conflict, their server copies, files deleted on the server. */
    setMarks(m) { marks = m; render(); },
    setTabs(paths, activePath, dirtyPaths = []) { openTabs = new Set(paths); dirtyTabs = new Set(dirtyPaths); active = activePath; render(); },
    /** Expand folders down to the file and select it. */
    reveal(path) {
      for (let d = dirname(path); d; d = dirname(d)) expanded.add(d);
      selected = path; saveExpanded(); render();
      el.querySelector('.row.sel')?.scrollIntoView({ block: 'nearest' });
    },
    node: (path) => byPath.get(path),
    parent: (path) => parentOf.get(path),
    /** Folder for a new item: the selected folder or the selected file's folder. */
    currentDir() {
      const n = byPath.get(selected);
      if (!n || !selected) return '';
      return n.type === 'dir' ? n.path : dirname(n.path);
    },
    files() { return [...byPath.values()].filter((n) => n.type === 'file'); },
    ordered,
    dirs() { return [...byPath.values()].filter((n) => n.type === 'dir' && n.path); },
    touch,
    select(path) { selected = path; render(); },
    get active() { return active; },
  };
}
