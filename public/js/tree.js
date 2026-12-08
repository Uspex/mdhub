// Project tree: Russian titles over slugs, folder expansion, drag and drop for ordering and moving.
import { h } from './dom.js';
import { dirname, isInside } from './shared/paths.js';
import { t } from './i18n.js';
import { osPath } from './shared/loose.js';

/**
 * cb: open(node), menu(node | null, x, y), move(node, toDir, order), copy(node, toDir, order — the copy's place is null),
 * key(node, 'rename' | 'delete')
 * Nodes: 'dir' (extra — a folder without md, visible only in «Показывать все файлы» mode), 'file' — md, 'asset' — other
 * file (only in that same mode; open receives it too — main.js decides what to do with it).
 * A root with flat (the «Файлы» list, task 60): files by their full path, one level, the folder name next to the title;
 * no dragging, no favorites; of the keys — Enter and Delete (cb.key 'delete' — off the list).
 */
const IMG = /.(png|jpe?g|gif|webp|svg)$/i;
export const isImage = (name) => IMG.test(name);
const icoOf = (node) => (node.type === 'dir' ? 'dir' : isImage(node.name) ? 'img' : node.type === 'asset' ? 'other'
  : /\.json$/i.test(node.name) ? 'json' : /\.canvas$/i.test(node.name) ? 'canvas' : 'md');
/** favEl — the «Избранное» (Favorites) block above the tree; cb.favorites(paths) saves its new list. */
export function createTree(el, cb, favEl = null) {
  // finger: HTML5 drag doesn't work on touch — a row is held, then dragged (holdDrag); rows get a «⋯» button with the
  // same menu as right click
  const touch = matchMedia('(pointer: coarse)').matches;
  let root = null, project = '', selected = null, drag = null, dragFav = false, flat = false;
  let favs = [], favClosed = localStorage.getItem('mdhub:favs') === 'closed';
  let cutPath = null; // cut in the tree (Ctrl+X) — the row is dimmed until it is pasted
  let favExp = new Set(); // folders expanded inside the favorites block (mdhub:favexp:<project>), apart from the tree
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
    const tip = flat ? osPath(node.path) : asset ? (img ? t('{path} — image: click to open in a tab', { path: node.path }) : t('{path} — MDhub opens only .md files and images', { path: node.path }))
      : node.extra ? t('{path} — no .md in the folder, visible in «Show all files» mode', { path: node.path })
      : node.titled ? node.path : t('{path} — no title, the name on disk is shown', { path: node.path });
    // a favorite at the root level needs room for its star — then the whole tree moves right by it
    const pad = (favs.some((p) => !p.includes('/') && byPath.has(p)) ? 20 : 6) + depth * (innerWidth <= 760 ? 14 : 18);
    const r = h('div', {
      class: `row ${isDir ? 'dir' : asset ? 'file asset' : 'file'}${isDir && expanded.has(node.path) ? ' open' : ''}${node.titled ? '' : ' untitled'}${node.extra ? ' extra' : ''}${selected === node.path ? ' sel' : ''}${openTabs.has(node.path) ? ' open-tab' : ''}${cutPath && isInside(node.path, cutPath) ? ' cut' : ''}`,
      style: `padding-left:${pad}px`, draggable: touch || flat ? null : 'true', dataset: { path: node.path },
      'data-tip': tip,
    },
    h('span', { class: 'chev' }),
    // favorite: a star in the indent right before the icon — the icons of the level stay in line
    favs.includes(node.path) ? h('span', { class: 'ico star-fill fav-mark', style: `left:${pad - 14}px`, 'data-tip': t('In favorites') }) : null,
    h('span', { class: `ico ${icoOf(node)}` }),
    h('span', { class: 'name', text: marks.get(node.path)?.kind === 'copy' ? t('server version') : node.title }),
    flat ? h('span', { class: 'slug', text: node.folder }) : null,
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
      else cb.open(node, false); // the focus stays in the tree: Delete, F2, Ctrl+X / C / V act on the file
      render();
    };
    r.ondblclick = () => { if (!isDir) cb.open(node, true); }; // the file and the caret into its text
    r.oncontextmenu = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (hold) return; // the long press of a finger — holdDrag decides: drag or the menu on release
      selected = node.path; render(); cb.menu(node, e.clientX, e.clientY);
    };
    if (flat) return r;
    if (touch) holdDrag(r, node, false);
    r.ondragstart = (e) => {
      dragFav = false;
      drag = node; e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', node.path); r.classList.add('dragging');
      // a document or an image can also be dropped onto a canvas — it becomes a file card (TREE_MIME in canvasview.js)
      if (node.type === 'file' || img) e.dataTransfer.setData('application/x-mdhub-path', node.path);
    };
    r.ondragend = () => { drag = null; clearDrop(); r.classList.remove('dragging'); };
    r.ondragover = (e) => {
      if (!drag && hasFiles(e)) { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; showFileDrop(node.type === 'dir' ? node.path : dirname(node.path)); return; }
      if (drag?.type === 'asset' && !dragFav) { // other file: only the folder matters — it is highlighted
        e.stopPropagation();
        const dir = assetDir(node, e.ctrlKey);
        if (dir == null) { clearDrop(); return; }
        e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move'; showFileDrop(dir);
        return;
      }
      const zone = dropZone(e, r, node);
      clearDrop();
      // a tree row over a row where it can't go (itself, its own contents): no drop — and not to the root under it
      if (!zone) { if (drag && !dragFav) e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move'; // Ctrl — a copy (task 42)
      r.classList.add(`drop-${zone}`);
    };
    r.ondrop = (e) => {
      if (!drag && hasFiles(e)) { e.preventDefault(); e.stopPropagation(); clearDrop(); cb.dropFiles?.(node.type === 'dir' ? node.path : dirname(node.path), e.dataTransfer); return; }
      if (drag?.type === 'asset' && !dragFav) {
        e.stopPropagation(); clearDrop();
        const dir = assetDir(node, e.ctrlKey);
        if (dir == null) return;
        e.preventDefault();
        if (e.ctrlKey) cb.copy(drag, dir); else cb.move(drag, dir);
        return;
      }
      const zone = dropZone(e, r, node);
      clearDrop();
      if (!zone) { if (drag && !dragFav) e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
      applyDrop(node, zone, e.ctrlKey);
    };
    return r;
  }

  /** Sync mark at the end of a row: a click opens the decision window (the row itself still opens the file). */
  function markOf(node) {
    const m = marks.get(node.path);
    if (!m) return null;
    return h('span', { class: `sync-mark ${m.kind}`, 'data-tip': m.tip, onclick: (e) => { e.stopPropagation(); m.run?.(); } });
  }

  // ---------- «Избранное» (Favorites): files and folders from the root .kb.json, a block above the tree ----------
  // added from the row menu or by dragging a tree row onto the block; dragging inside the block — the order
  const canFav = () => !!drag && drag.type !== 'asset';
  function saveFavs(list) { favs = [...new Set(list)]; renderFavs(); cb.favorites?.(favs); }
  /** The dragged item goes before «before» (a path) or to the end (null). */
  function favDrop(before) {
    if (before === drag.path) return; // dropped next to itself — the place doesn't change
    const list = favs.filter((p) => p !== drag.path);
    const i = before ? list.indexOf(before) : -1;
    list.splice(i < 0 ? list.length : i, 0, drag.path);
    saveFavs(list);
  }
  function favRow(node, next, dup) {
    const isDir = node.type === 'dir';
    const r = h('div', {
      class: `row fav ${isDir ? 'dir' : 'file'}${isDir && favExp.has(node.path) ? ' open' : ''}${openTabs.has(node.path) ? ' open-tab' : ''}${active === node.path ? ' cur' : ''}`,
      draggable: touch ? null : 'true', dataset: { path: node.path }, 'data-tip': node.path,
    },
    h('span', { class: 'chev' }),
    h('span', { class: 'ico star-fill fav-mark', style: 'left:6px' }),
    h('span', { class: `ico ${icoOf(node)}` }),
    h('span', { class: 'name', text: node.title }),
    dup ? h('span', { class: 'slug', text: parentOf.get(node.path)?.title || '' }) : null,
    dirtyTabs.has(node.path) ? h('span', { class: 'mod', 'data-tip': t('Unsaved changes') }) : null,
    touch ? h('button', { class: 'more', type: 'button', 'aria-label': t('Actions'), onclick: (e) => {
      e.stopPropagation();
      const b = e.currentTarget.getBoundingClientRect();
      cb.menu(node, b.right, b.bottom + 2, { fav: true });
    } }) : null);
    r.onclick = () => {
      selected = node.path;
      if (isDir) toggleFavDir(node.path); // a folder — expanded right in the block
      else { cb.open(node); render(); }
    };
    r.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); if (!hold) cb.menu(node, e.clientX, e.clientY, { fav: true }); };
    if (touch) holdDrag(r, node, true);
    r.ondragstart = (e) => {
      drag = node; dragFav = true;
      e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', node.path);
      if (!isDir) e.dataTransfer.setData('application/x-mdhub-path', node.path); // a file card on a canvas
      r.classList.add('dragging');
    };
    r.ondragend = () => { drag = null; dragFav = false; clearDrop(); r.classList.remove('dragging'); };
    const zone = (e) => { const b = r.getBoundingClientRect(); return e.clientY - b.top < b.height / 2 ? 'before' : 'after'; };
    r.ondragover = (e) => {
      if (!canFav()) return;
      e.preventDefault(); e.stopPropagation();
      e.dataTransfer.dropEffect = dragFav ? 'move' : 'copy';
      clearDrop(); r.classList.add(`drop-${zone(e)}`);
    };
    r.ondrop = (e) => {
      if (!canFav()) return;
      e.preventDefault(); e.stopPropagation();
      const z = zone(e);
      clearDrop(); favDrop(z === 'before' ? node.path : next);
    };
    return r;
  }
  const favExpKey = () => `mdhub:favexp:${project}`;
  function toggleFavDir(path) {
    favExp.has(path) ? favExp.delete(path) : favExp.add(path);
    localStorage.setItem(favExpKey(), JSON.stringify([...favExp]));
    render();
  }
  // rows of the block leave room for the star before the icon, like the tree with a favorite at the root
  const favPad = (depth) => 20 + depth * (innerWidth <= 760 ? 14 : 18);
  /** Contents of a folder expanded in the block: like tree rows, the menu — as in the tree; not dragged. */
  function favChildren(dir, depth, out) {
    for (const c of dir.children || []) {
      const isDir = c.type === 'dir';
      const r = h('div', {
        class: `row fav fav-sub ${isDir ? 'dir' : c.type === 'asset' ? 'file asset' : 'file'}${isDir && favExp.has(c.path) ? ' open' : ''}${c.titled ? '' : ' untitled'}${c.extra ? ' extra' : ''}${openTabs.has(c.path) ? ' open-tab' : ''}${active === c.path ? ' cur' : ''}`,
        style: `padding-left:${favPad(depth)}px`, dataset: { path: c.path }, 'data-tip': c.path,
      },
      h('span', { class: 'chev' }),
      favs.includes(c.path) ? h('span', { class: 'ico star-fill fav-mark', style: `left:${favPad(depth) - 14}px`, 'data-tip': t('In favorites') }) : null,
      h('span', { class: `ico ${icoOf(c)}` }),
      h('span', { class: 'name', text: c.title }),
      dirtyTabs.has(c.path) ? h('span', { class: 'mod', 'data-tip': t('Unsaved changes') }) : null,
      touch ? h('button', { class: 'more', type: 'button', 'aria-label': t('Actions'), onclick: (e) => {
        e.stopPropagation();
        const b = e.currentTarget.getBoundingClientRect();
        cb.menu(c, b.right, b.bottom + 2);
      } }) : null);
      r.onclick = () => { selected = c.path; if (isDir) toggleFavDir(c.path); else { cb.open(c); render(); } };
      r.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); selected = c.path; cb.menu(c, e.clientX, e.clientY); };
      out.push(r);
      if (isDir && favExp.has(c.path)) favChildren(c, depth + 1, out);
    }
    return out;
  }
  function renderFavs() {
    if (!favEl) return;
    const nodes = favs.map((p) => byPath.get(p)).filter((n) => n && n.type !== 'asset');
    const count = (title) => nodes.filter((n) => n.title === title).length;
    favEl.classList.toggle('empty', !nodes.length);
    favEl.classList.toggle('closed', favClosed);
    const head = h('div', { class: 'favs-head', role: 'button', onclick: () => {
      favClosed = !favClosed;
      localStorage.setItem('mdhub:favs', favClosed ? 'closed' : 'open');
      renderFavs();
    } }, h('span', { class: 'ico star-fill' }), h('span', { class: 'name', text: t('Favorites') }), h('span', { class: 'chev' }));
    const list = h('div', { class: 'favs-list' }, ...nodes.flatMap((n, i) => [
      favRow(n, nodes[i + 1]?.path ?? null, count(n.title) > 1),
      ...(n.type === 'dir' && favExp.has(n.path) ? favChildren(n, 1, []) : []),
    ]));
    const top = favEl.scrollTop;
    favEl.replaceChildren(head, ...(favClosed ? [] : [list]));
    fitFavs();
    favEl.scrollTop = top;
  }
  // Block height: at least FAV_ROWS rows (fewer favorites — all of them), at most 70% of the panel —
  // it may be taller than its rows (empty space under them);
  // the line under the block (grip) stretches it, the chosen height — mdhub:favs-h, double click — back to the minimum
  const FAV_ROWS = 4, FAV_H = 'mdhub:favs-h';
  const grip = favEl && h('div', { class: 'favs-grip' });
  function fitFavs() {
    if (!favEl.offsetParent) return; // hidden (search mode, no panel) — measured when shown again
    favEl.style.height = '';
    const rows = favEl.querySelectorAll('.row'), head = favEl.querySelector('.favs-head');
    if (favClosed || !rows.length) return;
    const cs = getComputedStyle(favEl);
    const min = head.offsetHeight + Math.min(rows.length, FAV_ROWS) * (rows[0].offsetHeight + 1) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    const max = Math.max(min, favEl.parentElement.clientHeight * 0.7);
    const want = Number(localStorage.getItem(FAV_H)) || min;
    favEl.style.height = `${Math.round(Math.min(max, Math.max(min, want)))}px`;
  }
  if (favEl) {
    favEl.after(grip);
    grip.onpointerdown = (e) => {
      if (favClosed || e.button > 0) return;
      e.preventDefault(); grip.setPointerCapture(e.pointerId); grip.classList.add('on');
      const y0 = e.clientY, h0 = favEl.offsetHeight;
      grip.onpointermove = (m) => { const top = favEl.scrollTop; localStorage.setItem(FAV_H, String(h0 + m.clientY - y0)); fitFavs(); favEl.scrollTop = top; };
      grip.onpointerup = grip.onpointercancel = () => {
        grip.onpointermove = grip.onpointerup = grip.onpointercancel = null; grip.classList.remove('on');
        localStorage.setItem(FAV_H, String(favEl.offsetHeight)); // what was actually set, within the limits
      };
    };
    grip.ondblclick = () => { localStorage.removeItem(FAV_H); fitFavs(); };
    // the panel or the block was shown or resized (window, phone panel, back from search) — the limits change;
    // a repeat fit sets the same height, so there is no loop
    const ro = new ResizeObserver(() => fitFavs());
    ro.observe(favEl.parentElement); ro.observe(favEl);
    favEl.ondragover = (e) => {
      if (!canFav()) return;
      e.preventDefault(); e.dataTransfer.dropEffect = dragFav ? 'move' : 'copy';
      clearDrop(); favEl.classList.add('drop-root');
    };
    favEl.ondragleave = (e) => { if (!favEl.contains(e.relatedTarget)) clearDrop(); };
    favEl.ondrop = (e) => { if (!canFav()) return; e.preventDefault(); clearDrop(); favDrop(null); };
  }

  // Ctrl held — a copy: it may also go next to the dragged item itself (not into it)
  function dropZone(e, r, node) {
    if (!drag || dragFav || node.type === 'asset') return null;
    const self = drag.path === node.path, copy = e.ctrlKey;
    if (self && !copy) return null;
    if (drag.type === 'dir' && !self && isInside(node.path, drag.path)) return null;
    const b = r.getBoundingClientRect(), y = (e.clientY - b.top) / b.height;
    if (self) return y < 0.5 ? 'before' : 'after';
    if (node.type === 'dir') return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
    return y < 0.5 ? 'before' : 'after';
  }
  /** Where a dragged other file goes over node: a folder — into it, a file — into its folder; null — nowhere (its own folder). */
  function assetDir(node, copy) {
    const dir = node.type === 'dir' ? node.path : dirname(node.path);
    return !copy && dir === dirname(drag.path) ? null : dir;
  }
  /** Names for the order in .kb.json: other files don't take part in the order. */
  const ordered = (dir) => dir.children.filter((c) => c.type !== 'asset').map((c) => c.name);
  function clearDrop() {
    for (const box of [el, favEl]) {
      if (!box) continue;
      for (const x of box.querySelectorAll('.drop-before,.drop-after,.drop-inside')) x.classList.remove('drop-before', 'drop-after', 'drop-inside');
      box.classList.remove('drop-root');
    }
  }
  // files from outside (Explorer): the folder they go into is highlighted, the root — the whole tree
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  function showFileDrop(dir) {
    clearDrop();
    const row = dir && [...el.children].find((x) => x.dataset?.path === dir);
    if (row) row.classList.add('drop-inside'); else el.classList.add('drop-root');
  }

  // ---------- finger: hold a row, then drag it (task 55) ----------
  // A long press (HOLD ms without moving) lifts the row: it follows the finger, the list doesn't scroll, near the top or
  // the bottom edge it scrolls by itself. The places and rules are those of the mouse (dropZone, assetDir, favDrop) —
  // between rows, into a folder, to the root, in the favorites block. Released without moving — the row menu.
  const HOLD = 420, SLOP = 10, EDGE = 48;
  let hold = null; // { r, node, fav, x, y, px, py, timer, lifted, moved, ghost, dy, target, tick }
  function holdDrag(r, node, fav) {
    r.addEventListener('touchstart', (e) => {
      endHold();
      if (e.touches.length > 1 || e.target.closest('.more')) return;
      const p = e.touches[0];
      hold = { r, node, fav, x: p.clientX, y: p.clientY, px: p.clientX, py: p.clientY, lifted: false, moved: false, target: null };
      hold.timer = setTimeout(lift, HOLD);
    }, { passive: true });
    r.addEventListener('touchmove', (e) => {
      if (hold?.r !== r) return;
      const p = e.touches[0], far = Math.hypot(p.clientX - hold.x, p.clientY - hold.y) > SLOP;
      if (!hold.lifted) { if (far) endHold(); return; } // the finger moved before the hold — it scrolls the list
      e.preventDefault(); // the list doesn't scroll under the dragged row
      if (!hold.moved && !far) return;
      hold.moved = true; hold.px = p.clientX; hold.py = p.clientY;
      hold.ghost.style.top = `${p.clientY - hold.dy}px`;
      hold.target = dropAt(p.clientX, p.clientY);
    }, { passive: false });
    r.addEventListener('touchend', (e) => {
      if (hold?.r !== r) return;
      const { lifted, moved, target } = hold, p = e.changedTouches[0];
      if (!lifted) { endHold(); return; } // a tap — the usual click
      e.preventDefault(); e.stopPropagation(); // no click after it and no swipe closing the panel (main.js)
      if (moved) target?.(); // before endHold: applyDrop and favDrop read drag
      endHold();
      if (!moved) { if (!fav) { selected = node.path; render(); } cb.menu(node, p.clientX, p.clientY, fav ? { fav: true } : undefined); }
    }, { passive: false });
    r.addEventListener('touchcancel', () => { if (hold?.r === r) endHold(); });
  }
  function lift() {
    if (!hold.r.isConnected) { endHold(); return; } // the tree was redrawn under the finger
    const { r, node, fav } = hold, b = r.getBoundingClientRect();
    hold.lifted = true; drag = node; dragFav = fav;
    navigator.vibrate?.(15);
    hold.dy = b.height + 14; // the copy rides above the finger: the place under it (the line, the folder) stays visible
    hold.ghost = Object.assign(r.cloneNode(true), { className: `${r.className} drag-ghost` });
    r.classList.add('dragging');
    Object.assign(hold.ghost.style, { left: `${b.left}px`, top: `${hold.y - hold.dy}px`, width: `${b.width}px` });
    document.body.append(hold.ghost);
    hold.tick = setInterval(() => { // the edge of the list: it scrolls by itself, the place under the finger is taken anew
      if (!hold.moved) return;
      for (const box of [el, favEl]) {
        const bb = box?.getBoundingClientRect();
        if (!bb || hold.px < bb.left || hold.px > bb.right || hold.py < bb.top - EDGE || hold.py > bb.bottom + EDGE) continue;
        const step = hold.py < bb.top + EDGE ? -1 : hold.py > bb.bottom - EDGE ? 1 : 0;
        if (step && box.scrollHeight > box.clientHeight) { box.scrollTop += step * 8; hold.target = dropAt(hold.px, hold.py); }
      }
    }, 16);
  }
  function endHold() {
    if (!hold) return;
    clearTimeout(hold.timer); clearInterval(hold.tick);
    hold.ghost?.remove();
    hold.r.classList.remove('dragging');
    if (hold.lifted) { drag = null; dragFav = false; clearDrop(); }
    hold = null;
  }
  /** The drop under the finger: highlights it and returns what to do on release (null — nowhere). */
  function dropAt(x, y) {
    clearDrop();
    const at = document.elementFromPoint(x, y), d = drag;
    if (!at || !d) return null;
    if (favEl?.contains(at)) { // the favorites block: before / after a row of the block, otherwise to its end
      if (!canFav()) return null;
      const fr = at.closest('.row.fav:not(.fav-sub)');
      if (!fr) { favEl.classList.add('drop-root'); return () => favDrop(null); }
      const b = fr.getBoundingClientRect(), before = y - b.top < b.height / 2, p = fr.dataset.path;
      const list = favs.filter((f) => byPath.get(f) && byPath.get(f).type !== 'asset');
      fr.classList.add(before ? 'drop-before' : 'drop-after');
      return () => favDrop(before ? p : list[list.indexOf(p) + 1] ?? null);
    }
    if (!el.contains(at) || dragFav) return null; // a row of the block over the tree — nothing, as with the mouse
    const r = at.closest('.row'), node = r && byPath.get(r.dataset.path);
    if (node) {
      if (d.type === 'asset') { const dir = assetDir(node, false); if (dir == null) return null; showFileDrop(dir); return () => cb.move(d, dir); }
      const zone = dropZone({ clientX: x, clientY: y, ctrlKey: false }, r, node);
      if (!zone) return null;
      r.classList.add(`drop-${zone}`);
      return () => applyDrop(node, zone);
    }
    if (dirname(d.path) === '') return null; // empty space — to the root, at the end
    el.classList.add('drop-root');
    return d.type === 'asset' ? () => cb.move(d, '') : () => cb.move(d, '', [...ordered(root), d.name]);
  }

  /** copy — the original stays; the place of the item in the order is null (the server puts the final name there). */
  function applyDrop(target, zone, copy = false) {
    const moving = drag, item = null; // the place of the moved item or the copy: the target may hold one of the same name
    const rest = (dir) => ordered(dir).filter((n) => copy || !(dirname(moving.path) === dir.path && n === moving.name));
    let dir, order;
    if (zone === 'inside') {
      dir = target;
      order = [...rest(dir), item];
      expanded.add(dir.path); saveExpanded();
    } else {
      dir = parentOf.get(target.path);
      order = rest(dir);
      order.splice(order.indexOf(target.name) + (zone === 'after' ? 1 : 0), 0, item);
    }
    if (copy) cb.copy(moving, dir.path, order); else cb.move(moving, dir.path, order);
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
    renderFavs();
    if (!root) return;
    if (!root.children.length) el.append(h('div', { class: 'tree-empty', text: flat ? t('No files. Open one with «Open file…» or drop it here.') : t('The project has no files yet. Create the first one with «New file».') }));
    else renderInto(el, root, 0);
    el.scrollTop = top;
  }

  // dropping onto empty space — to the root, at the end
  el.ondragover = (e) => {
    if (!drag && hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; showFileDrop(''); return; }
    if (drag && !dragFav && (e.ctrlKey || dirname(drag.path) !== '')) {
      e.preventDefault(); e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move';
      if (drag.type === 'asset') showFileDrop('');
    }
  };
  el.ondragleave = (e) => { if (!el.contains(e.relatedTarget)) clearDrop(); };
  el.ondrop = (e) => {
    if (!drag && hasFiles(e)) { e.preventDefault(); clearDrop(); cb.dropFiles?.('', e.dataTransfer); return; }
    if (!drag || dragFav) return; e.preventDefault();
    if (drag.type === 'asset') { clearDrop(); if (e.ctrlKey) cb.copy(drag, ''); else if (dirname(drag.path) !== '') cb.move(drag, ''); return; }
    if (e.ctrlKey) cb.copy(drag, '', [...ordered(root), null]); else cb.move(drag, '', [...ordered(root), drag.name]);
  };
  el.oncontextmenu = (e) => { e.preventDefault(); cb.menu(null, e.clientX, e.clientY); };
  el.onkeydown = (e) => {
    const node = byPath.get(selected);
    if (!node || !selected) return;
    if (flat && e.key !== 'Delete' && e.key !== 'Enter') return;
    if (e.key === 'F2' && node.type !== 'asset') { e.preventDefault(); cb.key(node, 'rename'); }
    else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'KeyX' || e.code === 'KeyC')) {
      e.preventDefault(); cb.key(node, e.code === 'KeyX' ? 'cut' : 'copy'); // Ctrl+V — the paste event (main.js)
    } else if (e.key === 'Escape' && cutPath) cb.key(node, 'unclip');
    else if (e.key === 'Delete') {
      e.preventDefault();
      // after the deletion the next row (or the one above) is selected and the focus is back in the tree — Delete again goes on
      const rows = [...el.querySelectorAll('.row')].map((r) => r.dataset.path), i = rows.indexOf(node.path);
      const near = [...rows.slice(i + 1), ...rows.slice(0, i).reverse()].filter((x) => !isInside(x, node.path));
      Promise.resolve(cb.key(node, 'delete')).finally(() => {
        if (byPath.has(node.path)) { el.focus({ preventScroll: true }); return; } // cancelled
        const next = near.find((x) => byPath.has(x));
        if (next) { selected = next; render(); }
        el.focus({ preventScroll: true });
      });
    }
    else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (node.type === 'dir') { expanded.has(node.path) ? expanded.delete(node.path) : expanded.add(node.path); saveExpanded(); render(); } else cb.open(node, true);
    }
  };

  return {
    set(newRoot, projectId) {
      if (projectId !== project) {
        project = projectId;
        try { expanded = new Set(JSON.parse(localStorage.getItem(storeKey()) || '[]')); } catch { expanded = new Set(); }
        try { favExp = new Set(JSON.parse(localStorage.getItem(favExpKey()) || '[]')); } catch { favExp = new Set(); }
        selected = null;
      }
      root = newRoot; byPath.clear(); parentOf.clear();
      flat = !!root?.flat;
      favs = root?.favorites || [];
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
    /** Favorites (paths) as the block shows them, and saving a new list (cb.favorites). */
    favorites: () => favs.filter((p) => byPath.has(p)),
    isFavorite: (path) => favs.includes(path),
    setFavorites: saveFavs,
    select(path) { selected = path; render(); },
    get selected() { return selected; },
    /** The row cut with Ctrl+X / «Вырезать» (Cut) is dimmed (null — none). */
    setCut(path) { cutPath = path; render(); },
    get active() { return active; },
  };
}
