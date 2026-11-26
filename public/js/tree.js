// Дерево проекта: русские названия поверх слагов, раскрытие папок, перетаскивание для порядка и перемещения.
import { h } from './dom.js';
import { dirname, isInside } from './shared/paths.js';

/**
 * cb: open(node), menu(node | null, x, y), move(node, toDir, order), key(node, 'rename' | 'delete')
 * Узлы: 'dir' (extra — папка без md, видна только в режиме «Показывать все файлы»), 'file' — md, 'asset' — прочий файл
 * (только в том же режиме; open получает и его — main.js решает, что с ним делать).
 */
const IMG = /.(png|jpe?g|gif|webp|svg)$/i;
export const isImage = (name) => IMG.test(name);
export function createTree(el, cb) {
  // палец: перетаскивания нет (HTML5 drag на касании не работает) — у строк кнопка «⋯» с тем же меню, что по правому щелчку;
  // переместить и поменять порядок — пунктами меню (main.js)
  const touch = matchMedia('(pointer: coarse)').matches;
  let root = null, project = '', selected = null, drag = null;
  let expanded = new Set(), openTabs = new Set(), dirtyTabs = new Set(), active = null;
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
    const tip = asset ? `${node.path} — ${img ? 'картинка: щелчок — открыть во вкладке' : 'MDhub открывает только .md и картинки'}`
      : node.extra ? `${node.path} — в папке нет .md, видна в режиме «Показывать все файлы»`
      : node.titled ? node.path : `${node.path} — названия нет, показано имя с диска`;
    const r = h('div', {
      class: `row ${isDir ? 'dir' : asset ? 'file asset' : 'file'}${isDir && expanded.has(node.path) ? ' open' : ''}${node.titled ? '' : ' untitled'}${node.extra ? ' extra' : ''}${selected === node.path ? ' sel' : ''}${openTabs.has(node.path) ? ' open-tab' : ''}`,
      style: `padding-left:${6 + depth * (innerWidth <= 760 ? 14 : 18)}px`, draggable: touch || asset ? null : 'true', dataset: { path: node.path },
      'data-tip': tip,
    },
    h('span', { class: 'chev' }),
    h('span', { class: `ico ${isDir ? 'dir' : img ? 'img' : asset ? 'other' : 'md'}` }),
    h('span', { class: 'name', text: node.title }),
    dirtyTabs.has(node.path) ? h('span', { class: 'mod', 'data-tip': 'Есть несохранённые правки' }) : null,
    touch ? h('button', { class: 'more', type: 'button', 'aria-label': 'Действия', onclick: (e) => {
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
    r.ondragstart = (e) => { drag = node; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', node.path); r.classList.add('dragging'); };
    r.ondragend = () => { drag = null; clearDrop(); r.classList.remove('dragging'); };
    r.ondragover = (e) => {
      const zone = dropZone(e, r, node);
      clearDrop();
      if (!zone) return;
      e.preventDefault(); e.stopPropagation();
      r.classList.add(`drop-${zone}`);
    };
    r.ondrop = (e) => {
      const zone = dropZone(e, r, node);
      clearDrop();
      if (!zone) return;
      e.preventDefault(); e.stopPropagation();
      applyDrop(node, zone);
    };
    return r;
  }

  function dropZone(e, r, node) {
    if (!drag || drag.path === node.path || node.type === 'asset') return null;
    if (drag.type === 'dir' && isInside(node.path, drag.path)) return null;
    const b = r.getBoundingClientRect(), y = (e.clientY - b.top) / b.height;
    if (node.type === 'dir') return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
    return y < 0.5 ? 'before' : 'after';
  }
  /** Имена для порядка в .kb.json: прочие файлы в порядке не участвуют. */
  const ordered = (dir) => dir.children.filter((c) => c.type !== 'asset').map((c) => c.name);
  function clearDrop() { for (const x of el.querySelectorAll('.drop-before,.drop-after,.drop-inside')) x.classList.remove('drop-before', 'drop-after', 'drop-inside'); }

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
    for (const c of node.children) {
      parent.append(row(c, depth));
      if (c.type === 'dir' && expanded.has(c.path)) renderInto(parent, c, depth + 1);
    }
  }
  function render() {
    const top = el.scrollTop;
    el.replaceChildren();
    if (!root) return;
    if (!root.children.length) el.append(h('div', { class: 'tree-empty', text: 'В проекте пока нет файлов. Создайте первый кнопкой «Новый файл».' }));
    else renderInto(el, root, 0);
    el.scrollTop = top;
  }

  // перетаскивание на свободное место — в корень, в конец
  el.ondragover = (e) => { if (drag && dirname(drag.path) !== '') e.preventDefault(); };
  el.ondrop = (e) => { if (!drag) return; e.preventDefault(); cb.move(drag, '', [...ordered(root), drag.name]); };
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
    /** Открытые во вкладках файлы, активный и те, где есть несохранённые правки (точка справа). */
    setTabs(paths, activePath, dirtyPaths = []) { openTabs = new Set(paths); dirtyTabs = new Set(dirtyPaths); active = activePath; render(); },
    /** Раскрыть папки до файла и выделить его. */
    reveal(path) {
      for (let d = dirname(path); d; d = dirname(d)) expanded.add(d);
      selected = path; saveExpanded(); render();
      el.querySelector('.row.sel')?.scrollIntoView({ block: 'nearest' });
    },
    node: (path) => byPath.get(path),
    parent: (path) => parentOf.get(path),
    /** Папка для нового элемента: выбранная папка или папка выбранного файла. */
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
