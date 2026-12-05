// mdhub: projects, tabs, saving, watching for edits on disk.
import { h, $, toast, showMenu } from './dom.js';
import { api } from './api.js';
import { formDialog, confirmDialog, pickFile, linkDialog } from './dialogs.js';
import { createTree, isImage } from './tree.js';
import { createImageTab } from './imgview.js';
import { createJsonTab } from './jsonview.js';
import { createCanvasTab } from './canvasview.js';
import { itemsFromDrop, itemsFromFiles, transferDialog } from './transfer.js';
import { createFindPanel } from './findpanel.js';
import { createOutline } from './outlinepanel.js';
import { openTrash } from './trash.js';
import { locate } from './shared/search.js';
import { createProjectMenu } from './projectmenu.js';
import { loadEditor, loadJsonText } from './editor.js';
import { buildToolbar } from './toolbar.js';
import { openSettings, applySettings, prefs, setPref, useOwnSpell } from './settings.js';
import { slugify, isSlug } from './shared/slug.js';
import { dirname, basename, stem, isInside, normalize, freeName } from './shared/paths.js';
import { linkTo, folderToc, webHref } from './shared/links.js';
import { serverProjects, adoptFresh, ignoreFresh } from './sync.js'; // sync indicator and logout (server mode); server projects not on this PC
import { t, tn, lang, applyDom } from './i18n.js';
import { askLanguageOnce } from './langpick.js';

applyDom(); // static markup of index.html — before the first render

const SAVE_DELAY = 1200, POLL_MS = 4000;
const CONFIG = await api.config().catch(() => ({})); // pickFolder — the MDhub window for Windows: folder picked with the system dialog
const S = { projects: [], project: null, rev: '', tabs: [], active: null };
const { createEditor, kind: editorKind } = await loadEditor();
const { createJsonText } = await loadJsonText(); // JSON tab text: CodeMirror with JSON or a plain field
// markup marks: always hidden (default) or the source text shown — the «Разметка» (Markdown) mode
let hideMarks = localStorage.getItem('mdhub:marks') !== 'shown';
// our own spell check — Windows dictionaries (MDhub on PC: the server calls MDhub.exe --spell); otherwise — the browser
const OWN_SPELL = !!CONFIG.spell && editorKind === 'codemirror';
useOwnSpell(OWN_SPELL);

// «Показывать все файлы» (Show all files): folders without md and other files in the tree (default: md only)
let showAll = localStorage.getItem('mdhub:allfiles') === '1';
const tree = createTree($('#tree'), {
  // focus: false — a single click: the file opens, the focus stays in the tree; true — double click or Enter: the caret into the text
  open: (node, focus = true) => (node.type === 'asset' ? openAsset(node, focus) : openFile(node.path, focus || 'tree')),
  menu: nodeMenu,
  move: moveNode,
  copy: copyNode,
  key: (node, what) => (what === 'rename' ? renameTitle(node) : what === 'cut' || what === 'copy' ? toClip(what, node)
    : what === 'paste' ? pasteClip(node) : what === 'unclip' ? setClip(null) : removeNode(node)),
  // files and folders from Explorer: the entries are taken right away, the browser empties dataTransfer after the drop
  dropFiles: (dir, dt) => transferInto(dir, itemsFromDrop(dt)),
  favorites: saveFavorites,
}, $('#favs'));
/** «Избранное» (Favorites): the list goes into the root .kb.json; the tree is reread — the block shows what the server kept. */
async function saveFavorites(paths) {
  const project = S.project;
  try { await api.favorites(project, paths); } catch (e) { fail(e); }
  if (S.project === project) { S.rev = ''; await refreshTree().catch(fail); }
}
function toggleFavorite(node) {
  const list = tree.favorites();
  tree.setFavorites(tree.isFavorite(node.path) ? list.filter((p) => p !== node.path) : [...list, node.path]);
}
/** Finger: the order of favorites — «Выше» / «Ниже» (Move up / Move down) in the menu of a favorites row. */
function moveFavorite(node, step) {
  const list = tree.favorites(), i = list.indexOf(node.path), j = i + step;
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  tree.setFavorites(list);
}
const tab = (path = S.active) => S.tabs.find((x) => x.path === path);
const isImgTab = (x) => x?.ed.kind === 'image';
const isJsonTab = (x) => x?.ed.kind === 'json';
const isCanvasTab = (x) => x?.ed.kind === 'canvas';
const isDocTab = (x) => !!x && !isImgTab(x) && !isJsonTab(x) && !isCanvasTab(x);
const isJson = (path) => /\.json$/i.test(path);
const isCanvas = (path) => /\.canvas$/i.test(path);
/** The active tab if it is a Markdown document (not an image, JSON or a canvas): links, tables and the table of contents go into it. */
const docTab = () => { const x = tab(); return isDocTab(x) ? x : null; };
// ---------- document outline: the panel to the right of the editor (outlinepanel.js), on — mdhub:outline ----------
let outlineOn = innerWidth > 760 && localStorage.getItem('mdhub:outline') === 'shown'; // on a phone it would cover the text at start
let outlineT = 0;
const outlinePanel = createOutline($('#outline'), {
  goto: (it) => { const x = docTab(); if (!x) return; if (innerWidth <= 760) setOutline(false); x.ed.goto(it.from); },
  close: () => { setOutline(false); tab()?.ed.focus(); },
});
function setOutline(on) {
  outlineOn = on;
  localStorage.setItem('mdhub:outline', on ? 'shown' : 'hidden');
  renderOutline();
  renderStatus(); // the toolbar button
}
function renderOutline() {
  clearTimeout(outlineT); outlineT = 0;
  const x = docTab(), on = outlineOn && !!x;
  $('#app').classList.toggle('with-outline', on);
  if (on) outlinePanel.show(x.ed.value, x.ed.topLine ?? x.ed.caretInfo.line);
}
/** Typing and scrolling: the panel catches up a moment later, not on every key or scroll step. */
const outlineSoon = () => { if (!outlineT) outlineT = setTimeout(renderOutline, 80); };
$('#editors').addEventListener('scroll', () => { if (outlineOn) outlineSoon(); }, true);
const tabIcon = (path) => (isImage(path) ? 'img' : isJson(path) ? 'json' : isCanvas(path) ? 'canvas' : 'md');
const projectTitle = () => S.projects.find((p) => p.id === S.project)?.title ?? '';
const fail = (e) => toast(e.message, true);
// demo: everything except text editing is unavailable — a hint instead of a dialog that would save nothing

// ---------- projects ----------
async function loadProjects(selectId) {
  S.projects = (await api.projects()).projects;
  const want = selectId ?? localStorage.getItem('mdhub:project');
  const id = S.projects.some((p) => p.id === want) ? want : S.projects[0]?.id ?? null;
  await loadProject(id);
}
async function loadProject(id) {
  await flushAll();
  for (const x of S.tabs) x.ed.el.remove();
  S.tabs = []; S.active = null; S.project = id; S.rev = '';
  projectMenu.render();
  document.title = id ? `${projectTitle()} — MDhub` : 'MDhub';
  if (!id) { tree.set(null, ''); $('#tree').replaceChildren(h('div', { class: 'tree-empty', text: CONFIG.mode === 'server'
    ? t('No projects. Open the project list at the top left and choose "New project…".')
    : t('No projects. Open the project list at the top left and choose "Open…".') })); renderTabs(); return; }
  localStorage.setItem('mdhub:project', id);
  // saved tabs are read before the first render: it overwrites them with the current (empty) set
  let session = {};
  try { session = JSON.parse(localStorage.getItem(`mdhub:tabs:${id}`) || '{}'); } catch { /* no saved tabs */ }
  try { await refreshTree(); } catch (e) { tree.set(null, id); fail(e); renderTabs(); return; }
  for (const p of session.paths || []) if (tree.node(p) || isImage(p)) await openFile(p, false);
  if (session.active && tab(session.active)) activate(session.active);
  renderTabs();
}
async function refreshTree() {
  const r = await api.tree(S.project, showAll);
  if (r.rev === S.rev) return false;
  S.rev = r.rev;
  tree.set(r.tree, S.project);
  if (leftMode === 'find') finder.refresh();
  for (const x of S.tabs) {
    const node = tree.node(x.path);
    // images are in the tree only in "all files" mode; otherwise their disappearance is caught by poll, not the tree
    if (isImgTab(x) && !showAll) continue;
    x.gone = !node;
    if (node) x.title = node.title;
    x.ed.refresh?.(); // canvases: file cards show titles and files from the tree
  }
  renderTabs();
  return true;
}
async function newProject() {
  if (CONFIG.mode === 'server') return newServerProject();
  // locally on Windows the folder comes from the system dialog (MDhub.exe), then the same dialog with path and title filled
  let picked = null;
  if (CONFIG.pickFolder) {
    try { picked = await api.pickFolder(); } catch (e) { fail(e); }
    if (picked && !picked.path) return; // selection cancelled
    if (picked?.project) { toast(t('This folder is already connected')); await loadProjects(picked.project); return; }
  }
  const v = await formDialog({
    title: t('Project'), okLabel: t('Connect'),
    fields: [{ name: 'title', label: t('Title'), placeholder: t('My notes'), value: picked?.title ?? '' },
      { name: 'root', label: t('Documents folder'), placeholder: 'D:\\Docs\\MyProject', value: picked?.path ?? '', hint: t('Full path. An existing folder is connected as is; if there is no such folder, I will offer to create it.') }],
  });
  if (!v) return;
  try {
    let p;
    try { p = await api.addProject(v); } catch (e) {
      if (!e.data?.missing) throw e;
      if (!(await confirmDialog({ title: t('Folder not found'), text: t('Create folder {root}?', { root: v.root }), okLabel: t('Create') }))) return;
      p = await api.addProject({ ...v, create: true });
    }
    await loadProjects(p.id);
  } catch (e) { fail(e); }
}
// on a server (phone, web) a project is a folder in the server's projects folder: title + slug, as with folders in the tree
async function newServerProject() {
  let touched = false;
  const p = await formDialog({
    title: t('New project'), okLabel: t('Create'),
    fields: [{ name: 'title', label: t('Title'), placeholder: t('My notes') },
      { name: 'slug', label: t('Name on disk (slug)'), hint: '' }],
    onInput: (vals, inputs, changed, hints) => {
      if (changed === 'slug') touched = inputs.slug.value !== '';
      if (!touched) inputs.slug.value = vals.title ? slugify(vals.title) : '';
      const s = inputs.slug.value.trim();
      hints.slug.textContent = s ? `projects/${s}` : t('Filled in with a transliteration of the title. A taken name gets a number.');
    },
    submit: async (vals) => {
      if (!vals.title) throw new Error(t('Enter a title.'));
      if (touched && !isSlug(vals.slug)) throw new Error(t('Slug: lowercase Latin letters, digits and "_" only.'));
      return api.addProject({ title: vals.title, slug: touched ? vals.slug : undefined });
    },
  });
  if (p) { try { await loadProjects(p.id); } catch (e) { fail(e); } }
}
async function renameProject(p) {
  const v = await formDialog({ title: t('Project title'), fields: [{ name: 'title', label: t('Title'), value: p.title }] });
  if (v?.title) { try { await api.renameProject(p.id, v.title); await loadProjects(S.project); } catch (ex) { fail(ex); } }
}
async function removeProject(p) {
  if (!(await confirmDialog({ title: t('Remove project'), text: p.root ? t('"{title}" will disappear from the list. The files in {root} will stay on disk.', { title: p.title, root: p.root })
    : t('"{title}" will disappear from the list. Its files will stay on the server.', { title: p.title }), okLabel: t('Remove'), danger: true }))) return;
  try {
    await api.removeProject(p.id);
    if (p.id === S.project) { localStorage.removeItem('mdhub:project'); await loadProjects(); }
    else S.projects = (await api.projects()).projects;
  } catch (ex) { fail(ex); }
}
const projectMenu = createProjectMenu($('#btn-projects'), {
  projects: () => S.projects, current: () => S.project,
  select: (id) => loadProject(id).catch(fail), open: newProject, server: CONFIG.mode === 'server',
  rename: renameProject, remove: removeProject, copy: (p) => copy(p.root),
  remote: serverProjects, adopt: adoptFresh, ignore: ignoreFresh,
  version: () => versionLabel,
});
// version at the bottom of the project list; refreshed on every list open (a build bumps the number without a restart)
let versionLabel = '';
const loadVersion = () => api.config().then((c) => { versionLabel = c.version ? `${`MDhub ${c.version}`}${c.dirty ? ` · ${t('has changes not in git')}` : ''}` : ''; }).catch(() => {});
loadVersion();
$('#btn-projects').addEventListener('pointerdown', loadVersion);

// ---------- tabs ----------
function saveSession() {
  if (S.project) localStorage.setItem(`mdhub:tabs:${S.project}`, JSON.stringify({ paths: S.tabs.map((x) => x.path), active: S.active }));
}
function renderTabs() {
  $('#tabs').replaceChildren(...S.tabs.map((x) => {
    const el = h('div', { class: `tab${x.path === S.active ? ' active' : ''}${x.dirty ? ' dirty' : ''}${x.gone ? ' gone' : ''}`, 'data-tip': x.path, onclick: () => activate(x.path) },
      h('span', { class: `ico ${tabIcon(x.path)}` }), h('span', { class: 't', text: x.title }), h('span', { class: 'dot' }),
      h('span', { class: 'x', text: '×', onclick: (e) => { e.stopPropagation(); closeTab(x.path); } }));
    el.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); closeTab(x.path); } };
    return el;
  }));
  $('#tabs .tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('#btn-tabs').hidden = S.tabs.length < 2;
  $('#btn-tabs').textContent = S.tabs.length;
  for (const x of S.tabs) x.ed.el.hidden = x.path !== S.active;
  tab()?.ed.shown();
  $('#empty').hidden = !!S.active;
  $('#toolbar').hidden = !S.active || !isDocTab(tab()); // image, JSON and canvas tabs have their own toolbars
  tree.setTabs(S.tabs.map((x) => x.path), S.active, S.tabs.filter((x) => x.dirty).map((x) => x.path));
  renderNotice(); renderStatus(); renderOutline(); saveSession();
}
const narrow = () => innerWidth <= 760;
function showTree(on) { $('#app').classList.toggle('no-tree', !on); }
/** Finger swipe on an element: fn(dx, dy) on release; true from fn — gesture accepted. */
function swipe(el, fn) {
  let x = 0, y = 0, id = null;
  el.addEventListener('touchstart', (e) => { const p = e.changedTouches[0]; ({ clientX: x, clientY: y, identifier: id } = p); }, { passive: true });
  el.addEventListener('touchend', (e) => {
    const p = [...e.changedTouches].find((c) => c.identifier === id);
    if (p) fn(p.clientX - x, p.clientY - y);
    id = null;
  }, { passive: true });
}
function activate(path, focus = true) {
  S.active = path;
  if (isDocTab(tab(path))) S.lastDoc = path; // target for «Вставить в документ» (Insert into document) from an image tab
  renderTabs();
  if (focus && !narrow()) tab()?.ed.focus();
}
const opening = new Map(); // path → the open in progress: a double click must not make two tabs of one file
/** show: true — open and put the caret into it; 'tree' — open, the focus stays in the tree (Delete, F2 work there); false — in the background. */
async function openFile(path, show = true) {
  if (opening.has(path)) await opening.get(path).catch(() => {});
  if (tab(path)) { if (show) { activate(path, show !== 'tree'); if (narrow()) showTree(false); } return; }
  const job = openNew(path, show);
  opening.set(path, job);
  try { await job; } finally { opening.delete(path); }
}
async function openNew(path, show) {
  if (isImage(path)) return openImage(path, show);
  if (isJson(path)) return openJson(path, show);
  if (isCanvas(path)) return openCanvas(path, show);
  let doc;
  try { doc = await api.file(S.project, path); } catch (e) { fail(e); return; }
  const d = { path, title: tree.node(path)?.title ?? stem(basename(path)), hash: doc.hash, eol: doc.eol, saved: doc.content, dirty: false, gone: false, conflict: false, saving: null, timer: 0 };
  d.ed = createEditor(doc.content, { change: () => onChange(d), caret: renderStatus, linkFile, hideMarks: () => hideMarks, spell: OWN_SPELL ? (words) => api.spell(words) : null, openLink: (url) => openLink(d, url), imageUrl: (src) => imageUrl(d, src), pasteImages: (files, block) => insertImages(d, files, block),
    imageCaption, replaceImage: () => replaceImage(d), openImage: openImageUrl });
  d.ed.el.hidden = true;
  $('#editors').append(d.ed.el);
  S.tabs.push(d);
  if (show) { activate(path, show !== 'tree'); if (narrow()) showTree(false); } else renderTabs();
}
/** JSON — a tab with tree, table and text views (jsonview.js); saving and edits on disk — as for documents. */
async function openJson(path, show = true) {
  let doc;
  try { doc = await api.file(S.project, path); } catch (e) { fail(e); return; }
  const d = { path, title: tree.node(path)?.title ?? stem(basename(path)), hash: doc.hash, eol: doc.eol, saved: doc.content, dirty: false, gone: false, conflict: false, saving: null, timer: 0 };
  d.ed = createJsonTab(doc.content, createJsonText, {
    change: () => onChange(d), status: () => { if (tab() === d) renderStatus(); }, copy,
    get viewKey() { return `mdhub:jsonview:${S.project}:${d.path}`; },
  });
  d.ed.el.hidden = true;
  $('#editors').append(d.ed.el);
  S.tabs.push(d);
  if (show) { activate(path, show !== 'tree'); if (narrow()) showTree(false); } else renderTabs();
}
/** A canvas (task 34) — the board and the text of the file (canvasview.js); saving and edits on disk — as for documents. */
async function openCanvas(path, show = true) {
  let doc;
  try { doc = await api.file(S.project, path); } catch (e) { fail(e); return; }
  const d = { path, title: tree.node(path)?.title ?? stem(basename(path)), hash: doc.hash, eol: doc.eol, saved: doc.content, dirty: false, gone: false, conflict: false, saving: null, timer: 0 };
  d.ed = createCanvasTab(doc.content, createJsonText, {
    change: () => onChange(d), status: () => { if (tab() === d) renderStatus(); },
    get viewKey() { return `mdhub:canvasview:${S.project}:${d.path}`; },
    openLink: (url) => openLink(d, url),
    // a file card: the path is from the project root (JSON Canvas)
    openFile: (p) => { const target = normalize(p); if (tree.node(target)?.type === 'file' || isImage(target)) { tree.reveal(target); openFile(target); } else toast(t('No file at this link: {path}', { path: target }), true); },
    // file cards: title from the tree, md text, image address, a file picked from the project
    fileInfo: (p) => { const n = tree.node(normalize(p)); return { title: n?.title ?? basename(p), exists: !!n || isImage(p) }; },
    readFile: (p) => api.file(S.project, normalize(p)).then((r) => r.content),
    fileUrl: (p) => fileUrl(normalize(p)),
    pickFile: async () => (await pickFile({ title: t('File on the canvas'), files: tree.files() }))?.path ?? null,
    saveImages: (files) => saveCanvasImages(d, files),
  });
  d.ed.el.hidden = true;
  $('#editors').append(d.ed.el);
  S.tabs.push(d);
  if (show) { activate(path, show !== 'tree'); if (narrow()) showTree(false); } else renderTabs();
}
/** An image opens as a tab, like a document: a zoomable view and file actions on its own toolbar (imgview.js). */
async function openImage(path, show = true) {
  const name = basename(path);
  const im = { path, title: name, hash: null, eol: '', saved: '', dirty: false, gone: false, conflict: false, saving: null, timer: 0 };
  im.ed = createImageTab(fileUrl(path), name, {
    info: () => { if (tab() === im) renderStatus(); },
    copy: () => copy(im.path),
    insert: () => insertImageLink(im),
    replace: () => replaceImageFile(im),
    remove: () => removeNode({ type: 'asset', name: basename(im.path), title: basename(im.path), path: im.path }),
  });
  api.stat(S.project, path).then((r) => { im.hash = r.hash; }).catch(() => {});
  im.ed.el.hidden = true;
  $('#editors').append(im.ed.el);
  S.tabs.push(im);
  if (show) { activate(path, show !== 'tree'); if (narrow()) showTree(false); } else renderTabs();
}
/** Link to an image — into the last opened document as a separate paragraph at the caret; caption — the file name. */
function insertImageLink(img) {
  // the document visited last; after a reload — the last opened one among the tabs
  // (tab() without a path would return the active tab — the image itself)
  const d = (S.lastDoc && tab(S.lastDoc)) || S.tabs.filter(isDocTab).pop();
  if (!d) return toast(t('Open the document to insert the image into, then come back to this tab.'), true);
  d.ed.cmd('block', `![${basename(img.path).replace(/\.[^.]+$/, '').replace(/[[\]\\|]+/g, ' ')}](${linkTo(d.path, img.path)})`);
  activate(d.path);
  toast(t('Inserted into "{title}"', { title: d.title }));
}
/** «Заменить» (Replace): another image file of the same type under the same name — links in documents stay intact. */
async function replaceImageFile(im) {
  const [file] = await pickImages(false);
  if (!file) return;
  if (file.size > IMAGE_MAX) return toast(t('Image "{name}" is larger than 15 MB.', { name: file.name }), true);
  setBusy(t('Uploading image…'));
  try {
    const r = await api.replaceImage(S.project, im.path, await toBase64(file));
    im.hash = r.hash;
    await im.ed.reload(fileUrl(im.path));
    setBusy('');
  } catch (e) { setBusy(''); fail(e); }
}
async function closeTab(path) {
  const x = tab(path);
  if (!x) return;
  if (x.dirty && !x.gone && !x.conflict) await save(x);
  if (x.dirty && !(await confirmDialog({ title: t('Unsaved edits'), text: t('Changes in "{title}" are not saved and will be lost. Close the tab?', { title: x.title }), okLabel: t('Close'), danger: true }))) return;
  clearTimeout(x.timer);
  const i = S.tabs.indexOf(x);
  S.tabs.splice(i, 1);
  x.ed.el.remove();
  x.ed.destroy?.();
  if (S.active === path) S.active = (S.tabs[i] ?? S.tabs[i - 1])?.path ?? null;
  renderTabs();
}

// ---------- saving ----------
function onChange(x) {
  const dirty = x.ed.value !== x.saved;
  if (dirty !== x.dirty) { x.dirty = dirty; renderTabs(); } else renderStatus();
  clearTimeout(x.timer);
  if (dirty && !x.conflict && !x.gone) x.timer = setTimeout(() => save(x), SAVE_DELAY);
}
function save(x) {
  if (x.saving) return x.saving.then(() => (x.dirty && !x.conflict && !x.gone ? save(x) : undefined));
  clearTimeout(x.timer);
  if (!x.dirty || x.conflict || x.gone) return Promise.resolve();
  const content = x.ed.value;
  x.saving = api.save(S.project, x.path, content, x.hash).then((r) => {
    x.hash = r.hash; x.saved = content; x.saveError = '';
    if (leftMode === 'find') finder.refresh();
  }).catch((e) => {
    if (e.status === 409) { if (e.data?.gone) x.gone = true; else x.conflict = true; x.saveError = t('Not saved: the file was changed on disk'); }
    else { x.saveError = t('Not saved: {error}', { error: e.message }); x.timer = setTimeout(() => save(x), 5000); }
  }).finally(() => {
    x.saving = null;
    x.dirty = x.ed.value !== x.saved;
    renderTabs();
    if (x.dirty && !x.conflict && !x.gone && !x.timer) x.timer = setTimeout(() => save(x), SAVE_DELAY);
  });
  return x.saving;
}
const flushAll = () => Promise.all(S.tabs.map((x) => save(x)));
// the status bar shows only what needs attention: a save error of the tab (x.saveError) and an image upload in progress
let busy = '';
function setBusy(text) { busy = text; renderStatus(); }
const statusExtra = (x) => [busy && h('span', { text: busy }), x?.saveError && h('span', { class: 'st-err', text: x.saveError })].filter(Boolean);

function renderNotice() {
  const x = tab(), el = $('#notice');
  if (!x || !(x.conflict || x.gone)) { el.hidden = true; return; }
  el.hidden = false;
  if (x.gone && isImgTab(x)) {
    el.replaceChildren(h('span', { class: 'msg', text: t('The image file is no longer on disk: it was deleted or moved outside MDhub.') }),
      h('button', { class: 'tb', text: t('Close tab'), onclick: () => closeTab(x.path) }));
  } else if (x.gone) {
    el.replaceChildren(h('span', { class: 'msg', text: t('The file is no longer on disk: it was deleted or moved outside MDhub. The text in the tab has nowhere to be saved.') }),
      h('button', { class: 'tb', text: t('Copy text'), onclick: () => copy(x.ed.value) }), h('button', { class: 'tb', text: t('Close tab'), onclick: () => { x.dirty = false; closeTab(x.path); } }));
  } else {
    el.replaceChildren(h('span', { class: 'msg', text: t('The file was changed on disk while there were unsaved edits here.') }),
      h('button', { class: 'tb', text: t('Take from disk'), onclick: () => reload(x) }),
      h('button', { class: 'tb accent', text: t('Save my version'), onclick: async () => {
        try { x.hash = (await api.stat(S.project, x.path)).hash; x.conflict = false; await save(x); renderTabs(); } catch (e) { fail(e); }
      } }));
  }
}
// file path as breadcrumbs: folder and file titles from the tree, the on-disk name where there is none
function crumbs(path) {
  const parts = path.split('/'), out = [];
  parts.forEach((p, i) => {
    const full = parts.slice(0, i + 1).join('/');
    if (i) out.push(h('span', { class: 'crumb-sep', text: '›' }));
    if (i === parts.length - 1) out.push(h('span', { class: `ico ${tabIcon(p)}` }));
    out.push(h('span', { class: 'crumb', text: tree.node(full)?.title || p }));
  });
  return h('span', { class: 'path', 'data-tip': path }, ...out);
}
function renderStatus() {
  const x = tab(), el = $('#statusbar'), cr = $('#crumbs'); // file path goes above the text, the rest — into the status bar
  cr.hidden = !x;
  if (!x) { cr.replaceChildren(); el.replaceChildren(...statusExtra(), h('span', { text: S.project ? tn(tree.files().length, '{n} file', '{n} files') : '' })); return; }
  const img = isImgTab(x), c = x.ed.caretInfo;
  if (isDocTab(x)) { toolbar.update(c); if (outlineOn) outlineSoon(); }
  if (cr.firstChild?.dataset.tip !== x.path || cr.dataset.rev !== S.rev) {
    cr.dataset.rev = S.rev;
    // next to the path — copy the file address from the project root (like «Скопировать путь» (Copy path) in the tree menu)
    const path = x.path, btn = h('button', { class: 'tb icon crumb-copy', 'data-tip': t('Copy the file address from the project root'), 'aria-label': t('Copy the file address'), onclick: () => copy(path) }, h('span', { class: 'ico copy' }));
    cr.replaceChildren(crumbs(path), btn);
  }
  if (isJsonTab(x) || isCanvasTab(x)) return el.replaceChildren(...statusExtra(x), ...x.ed.statusParts.map((p) => h('span', { class: p.err ? 'st-err' : '', text: p.text })), h('span', { text: t('{n} chars', { n: x.ed.value.length }) }), h('span', { text: x.eol }));
  if (img) return el.replaceChildren(...statusExtra(x), h('span', { text: x.ed.info }), h('span', { text: basename(x.path).split('.').pop().toUpperCase() }));
  el.replaceChildren(...statusExtra(x), h('span', { text: c.cell ? t('Ln {line}, cell {cell}, col {col}', { line: c.line, cell: c.cell.c + 1, col: c.col }) : t('Ln {line}, col {col}', { line: c.line, col: c.col }) }), h('span', { text: t('{n} chars', { n: x.ed.value.length }) }), h('span', { text: x.eol }));
}
async function reload(x) {
  if (isImgTab(x)) { x.gone = false; await x.ed.reload(fileUrl(x.path)); renderTabs(); return; }
  try {
    const doc = await api.file(S.project, x.path);
    x.hash = doc.hash; x.eol = doc.eol; x.saved = doc.content; x.conflict = false; x.gone = false; x.saveError = '';
    x.ed.reset(doc.content);
    x.dirty = false;
    renderTabs();
  } catch (e) { fail(e); }
}

// ---------- edits on disk bypassing the editor (agents, other programs) ----------
let polling = false;
async function poll() {
  if (polling || !S.project || document.hidden) return;
  polling = true;
  try {
    await refreshTree();
    const x = tab();
    if (x && !x.saving && !x.conflict) {
      const { hash } = await api.stat(S.project, x.path);
      if (x.saving || tab() !== x) return;
      if (hash == null) { if (!x.gone) { x.gone = true; renderTabs(); } }
      else if (isImgTab(x)) { if (hash !== x.hash || x.gone) { x.hash = hash; await reload(x); } } // the image was changed on disk
      else if (hash !== x.hash) { if (x.dirty) { x.conflict = true; clearTimeout(x.timer); renderTabs(); } else await reload(x); }
    }
  } catch { /* server unavailable — we'll try next time */ } finally { polling = false; }
}

// ---------- tree actions ----------
async function copy(text) { try { await navigator.clipboard.writeText(text); toast(t('Copied')); } catch { toast(t('Could not copy'), true); } }

async function newItem(kind, dir = tree.currentDir()) {
  const what = kind === 'file' ? t('New file') : t('New folder');
  let touched = false;
  const v = await formDialog({
    title: what, okLabel: t('Create'),
    fields: [{ name: 'title', label: t('Title'), placeholder: kind === 'file' ? t('Core loop') : t('Game design') },
      // a file is a Markdown document, JSON data (task 29) or a canvas (task 34)
      kind === 'file' ? { name: 'format', label: t('Kind'), value: 'md', choices: [{ value: 'md', label: t('Document'), icon: 'md', note: '.md' },
        { value: 'json', label: t('Data'), icon: 'json', note: '.json' }, { value: 'canvas', label: t('Canvas'), icon: 'canvas', note: '.canvas' }] } : null,
      { name: 'slug', label: t('Name on disk (slug)'), hint: '' }].filter(Boolean),
    onInput: (vals, inputs, changed, hints) => {
      if (changed === 'slug') touched = inputs.slug.value !== '';
      if (!touched) inputs.slug.value = vals.title ? slugify(vals.title) : '';
      const s = inputs.slug.value.trim();
      hints.slug.textContent = s ? `${dir ? dir + '/' : ''}${s}${kind === 'file' ? ({ json: '.json', canvas: '.canvas' })[vals.format] ?? '.md' : ''}` : t('Filled in with a transliteration of the title. A taken name gets a number.');
    },
    submit: async (vals) => {
      if (!vals.title) throw new Error(t('Enter a title.'));
      if (touched && !isSlug(vals.slug)) throw new Error(t('Slug: lowercase Latin letters, digits and "_" only.'));
      return api.create(S.project, dir, vals.title, kind, touched ? vals.slug : undefined, vals.format);
    },
  });
  if (!v) return;
  await refreshTree();
  tree.reveal(v.path);
  if (kind === 'file') await openFile(v.path);
}

async function renameTitle(node) {
  const v = await formDialog({
    title: node.type === 'dir' ? t('Folder title') : t('File title'), okLabel: t('Save'),
    fields: [{ name: 'title', label: t('Title'), value: node.titled ? node.title : '', placeholder: node.title, hint: t('On disk it stays {path}. An empty title shows the name from disk.', { path: node.path }) }],
    submit: (vals) => api.title(S.project, node.path, vals.title),
  });
  if (v) await refreshTree();
}

/** After a move: tabs get the new paths, and texts are re-read — the server may have rewritten links in them. */
async function afterMove(from, to) {
  await refreshTree();
  for (const x of S.tabs) {
    if (isInside(x.path, from)) { const was = x.path; x.path = to + x.path.slice(from.length); if (S.active === was) S.active = x.path; }
    x.gone = !tree.node(x.path);
    if (!x.gone) { x.title = tree.node(x.path).title; if (!x.dirty) await reload(x); }
  }
  renderTabs();
}
async function changeSlug(node) {
  const isDir = node.type === 'dir', cur = stem(node.name);
  const v = await formDialog({
    title: t('Name on disk (slug)'), okLabel: t('Rename'),
    fields: [{ name: 'slug', label: t('Slug for "{title}"', { title: node.title }), value: cur, hint: isDir ? t('Links to this section in all project documents will be rewritten.') : t('Links to this file in all project documents will be rewritten.') }],
    submit: async (vals) => {
      if (!isSlug(vals.slug)) throw new Error(t('Slug: lowercase Latin letters, digits and "_" only.'));
      if (vals.slug === cur) return { path: node.path, rewritten: 0 };
      await flushAll();
      return api.move(S.project, node.path, dirname(node.path), { slug: vals.slug });
    },
  });
  if (!v || v.path === node.path) return;
  await afterMove(node.path, v.path);
  tree.select(v.path);
  toast(v.rewritten ? tn(v.rewritten, 'Renamed. Links rewritten in {n} file.', 'Renamed. Links rewritten in {n} files.') : t('Renamed.'));
}
/**
 * order — names of the target folder; the moved item — null (exactly its place). The name is taken in the target folder
 * (a cut pasted onto a duplicate, a drag, «Переместить в папку…») — MDhub says so and offers the name with a number.
 */
async function moveNode(node, toDir, order) {
  try {
    await flushAll();
    let r;
    try { r = await api.move(S.project, node.path, toDir, { order }); } catch (e) {
      if (!e.data?.taken) throw e;
      const dirNode = tree.node(toDir);
      const named = freeName(node.name, node.type === 'dir', (dirNode?.children || []).map((c) => c.name));
      const ok = await confirmDialog({
        title: t('Name taken'),
        text: t('«{dir}» already has «{name}». Add a number to the name: {named}?', { dir: toDir ? dirNode?.title ?? toDir : t('Project root'), name: node.name, named }),
        okLabel: t('Add number'),
      });
      if (!ok) { await refreshTree(); return; }
      r = await api.move(S.project, node.path, toDir, { order, free: true });
    }
    await afterMove(node.path, r.path);
    tree.select(r.path);
    if (r.rewritten) toast(tn(r.rewritten, 'Links rewritten in {n} file.', 'Links rewritten in {n} files.'));
  } catch (e) { fail(e); await refreshTree(); }
}
/**
 * Copy of a document or a folder (task 42): menu «Дублировать» / «Копировать в папку…» or Ctrl + drag in the tree.
 * order — names of the target folder, the copy's place — null. A copy next to the original gets «(копия)» in the title.
 */
async function copyNode(node, toDir, order) {
  try {
    await flushAll();
    const title = node.type !== 'asset' && node.titled && dirname(node.path) === toDir ? t('{title} (copy)', { title: node.title }) : undefined;
    const r = await api.copy(S.project, node.path, toDir, { order, title });
    await refreshTree();
    tree.reveal(r.path);
    toast(t('Copied: {path}', { path: r.path }));
  } catch (e) { fail(e); await refreshTree(); }
}
// ---------- cut / copy / paste in the tree (task 42): menu and Ctrl+X / Ctrl+C / Ctrl+V; the buffer is MDhub's own ----------
let clip = null; // { op: 'cut' | 'copy', path, project }
function setClip(v) { clip = v; tree.setCut(v?.op === 'cut' ? v.path : null); }
/** What lies in the buffer, if it is still in this project's tree. */
const clipNode = () => (clip && clip.project === S.project ? tree.node(clip.path) ?? null : null);
function toClip(op, node) {
  setClip({ op, path: node.path, project: S.project });
  toast(op === 'cut' ? t('Cut: {title}', { title: node.title }) : t('Copied to clipboard: {title}', { title: node.title }));
}
/** Paste next to target: a folder — inside it at the end, a file — after it; null — the selected place of the tree. */
async function pasteClip(target) {
  const node = clipNode();
  if (!node) { setClip(null); return; }
  if (target === null) { const sel = tree.node(tree.selected); target = sel?.path ? sel : null; }
  if (clip.op === 'cut' && target?.path === node.path) { setClip(null); return; } // onto itself — stays where it is
  const dir = target ? (target.type === 'dir' ? target : tree.parent(target.path)) : tree.node('');
  if (node.type === 'dir' && isInside(dir.path, node.path)) return toast(t('A folder cannot be pasted into itself.'), true);
  const cut = clip.op === 'cut', item = null; // the item's place — null: the folder may hold one of the same name
  if (node.type === 'asset') { // other file: no place in the order
    if (cut && dirname(node.path) === dir.path) { setClip(null); return; }
    if (cut) { setClip(null); await moveNode(node, dir.path); } else await copyNode(node, dir.path);
    return;
  }
  const order = tree.ordered(dir).filter((n) => !(cut && dirname(node.path) === dir.path && n === node.name));
  const at = target && target.type === 'file' ? order.indexOf(target.name) + 1 : order.length;
  order.splice(at, 0, item);
  if (cut) { setClip(null); await moveNode(node, dir.path, order); } else await copyNode(node, dir.path, order);
}
/** «Дублировать» (Duplicate): a copy right under the original. */
function duplicate(node) {
  const parent = tree.parent(node.path);
  if (node.type === 'asset') return copyNode(node, parent.path);
  const order = tree.ordered(parent);
  order.splice(order.indexOf(node.name) + 1, 0, null);
  copyNode(node, parent.path, order);
}
async function copyToDir(node) {
  const dirs = [{ title: t('Project root'), path: '' }, ...tree.dirs().map((d) => ({ title: d.title, path: d.path }))]
    .filter((d) => !(node.type === 'dir' && d.path && isInside(d.path, node.path)));
  const d = await pickFile({ title: t('Copy "{title}" to folder', { title: node.title }), files: dirs });
  if (!d) return;
  const target = tree.node(d.path); // '' — the root
  await copyNode(node, d.path, node.type === 'asset' ? undefined : [...(target ? tree.ordered(target) : []), null]);
}
async function removeNode(node) {
  const isDir = node.type === 'dir';
  const p = { title: node.title, path: node.path };
  const text = isDir
    ? t('Folder "{title}" ({path}) with all its contents will be moved to the project trash .mdhub_trash. Links to its files in other documents will remain and stop working.', p)
    : t('File "{title}" ({path}) will be moved to the project trash .mdhub_trash. Links to it in other documents will remain and stop working.', p);
  // images in its img folder that no other document uses go to the trash with it (store.ownImages)
  const own = isDir ? 0 : await api.ownImages(S.project, node.path).then((r) => r.images.length, () => 0);
  const more = own ? ` ${tn(own, 'Along with it: {n} image used nowhere else.', 'Along with it: {n} images used nowhere else.')}` : '';
  if (!(await confirmDialog({ title: t('Deletion'), text: text + more, okLabel: t('Delete'), danger: true }))) return;
  try {
    await flushAll();
    await api.remove(S.project, node.path);
    for (const x of S.tabs.filter((y) => isInside(y.path, node.path))) { x.dirty = false; await closeTab(x.path); }
    await refreshTree();
  } catch (e) { fail(e); }
}
/** Project trash (task 36): restored items reappear in the tree and get selected. */
function showTrash() {
  if (!S.project) return;
  openTrash({
    project: S.project, title: projectTitle(), fail,
    onRestored: async (p, renamed) => {
      await refreshTree();
      tree.select(p);
      toast(renamed ? t('Restored under a new name: {path}', { path: p }) : t('Restored: {path}', { path: p }));
    },
  });
}
function insertToc(dirNode) {
  const d = docTab();
  if (!d) return toast(t('First open the document to insert the table of contents into.'), true);
  const text = folderToc(dirNode, d.path);
  if (!text) return toast(t('There are no other files in the folder.'), true);
  d.ed.cmd('block', text);
}
async function moveToDir(node) {
  const from = dirname(node.path);
  const dirs = [{ title: t('Project root'), path: '' }, ...tree.dirs().map((d) => ({ title: d.title, path: d.path }))]
    .filter((d) => d.path !== from && !(d.path && isInside(d.path, node.path)));
  if (!dirs.length) return toast(t('Nowhere to move: there are no other folders.'));
  const d = await pickFile({ title: t('Move "{title}" to folder', { title: node.title }), files: dirs });
  if (!d) return;
  const target = tree.node(d.path);
  await moveNode(node, d.path, node.type === 'asset' ? undefined : [...(target ? tree.ordered(target) : []), null]);
}
function reorder(node, step) {
  const parent = tree.parent(node.path);
  const order = tree.ordered(parent), i = order.indexOf(node.name), j = i + step;
  if (i < 0 || j < 0 || j >= order.length) return;
  [order[i], order[j]] = [order[j], order[i]];
  moveNode(node, parent.path, order);
}
function setShowAll(on) {
  showAll = on;
  localStorage.setItem('mdhub:allfiles', on ? '1' : '0');
  $('#btn-all-files').classList.toggle('on', on);
  S.rev = '';
  if (S.project) refreshTree().catch(fail);
  toast(on ? t('Showing all files and folders') : t('Showing only .md files and folders with them'));
}
/** Address of a project file for viewing (images; /files serves only those). */
const fileUrl = (p) => `/files/${encodeURIComponent(S.project)}/${p.split('/').map(encodeURIComponent).join('/')}`;
function openAsset(node, focus = true) {
  if (isImage(node.name)) openFile(node.path, focus || 'tree');
  else toast(t('MDhub opens only .md files and images. Path: {path}', { path: node.path }));
}
/** Image from a document («Открыть» (Open), double click): its address /files/<project>/<path> → image tab. */
function openImageUrl(url) {
  const pre = `/files/${encodeURIComponent(S.project)}/`;
  if (!url?.startsWith(pre)) return;
  let rel;
  try { rel = url.slice(pre.length).split('/').map(decodeURIComponent).join('/'); } catch { return; }
  openFile(rel);
}
function nodeMenu(node, x, y, { fav = false } = {}) {
  const dir = !node ? '' : node.type === 'dir' ? node.path : dirname(node.path);
  const items = [];
  const allItem = { label: showAll ? t('Show only .md') : t('Show all files'), run: () => setShowAll(!showAll) };
  if (node?.type === 'asset') { // other file: no title and slug; moved and copied — menu, Ctrl+X / C / V, dragging
    if (isImage(node.name)) items.push({ label: t('Open'), run: () => openAsset(node) }, '-');
    items.push({ label: t('Cut'), run: () => toClip('cut', node) }, { label: t('Copy'), run: () => toClip('copy', node) });
    if (clipNode()) items.push({ label: t('Paste'), run: () => pasteClip(node) });
    items.push({ label: t('Duplicate'), run: () => duplicate(node) }, { label: t('Move to folder…'), run: () => moveToDir(node) }, { label: t('Copy to folder…'), run: () => copyToDir(node) }, '-');
    items.push({ label: t('Copy path'), run: () => copy(node.path) }, allItem, '-', { label: t('Move to trash…'), danger: true, run: () => removeNode(node) });
    return showMenu(x, y, items);
  }
  const favItem = node && (tree.isFavorite(node.path)
    ? { label: t('Remove from favorites'), icon: 'star-fill', run: () => toggleFavorite(node) }
    : { label: t('Add to favorites'), icon: 'star', run: () => toggleFavorite(node) });
  if (fav) { // a row of the «Избранное» (Favorites) block
    if (node.type === 'file') items.push({ label: t('Open'), run: () => openFile(node.path) });
    else items.push({ label: t('Show in structure'), run: () => { tree.reveal(node.path); } });
    items.push('-', favItem);
    if (tree.touch) {
      const list = tree.favorites(), i = list.indexOf(node.path);
      if (i > 0) items.push({ label: t('Move up'), run: () => moveFavorite(node, -1) });
      if (i >= 0 && i < list.length - 1) items.push({ label: t('Move down'), run: () => moveFavorite(node, 1) });
    }
    items.push('-', { label: t('Copy path'), run: () => copy(node.path) });
    return showMenu(x, y, items);
  }
  if (node?.type === 'file') items.push({ label: t('Open'), run: () => openFile(node.path) });
  if (node) items.push(favItem, '-');
  items.push({ label: t('New file…'), run: () => newItem('file', dir) }, { label: t('New folder…'), run: () => newItem('dir', dir) });
  items.push({ label: t('Upload files…'), run: () => pickUpload(dir, false) });
  if (FOLDER_PICK) items.push({ label: t('Upload a folder…'), run: () => pickUpload(dir, true) });
  if (!node && clipNode()) items.push('-', { label: t('Paste'), run: () => pasteClip(null) });
  if (node) {
    items.push('-', { label: t('Title…'), run: () => renameTitle(node) }, { label: t('Name on disk (slug)…'), run: () => changeSlug(node) });
    items.push('-', { label: t('Cut'), run: () => toClip('cut', node) }, { label: t('Copy'), run: () => toClip('copy', node) });
    if (clipNode()) items.push({ label: t('Paste'), run: () => pasteClip(node) });
    items.push({ label: t('Duplicate'), run: () => duplicate(node) }, { label: t('Copy to folder…'), run: () => copyToDir(node) });
    if (node.type === 'dir') items.push({ label: t('Insert table of contents into document'), run: () => insertToc(node) });
    if (tree.touch) { // no finger drag-and-drop — the same via menu items
      const sibs = tree.parent(node.path)?.children.filter((c) => c.type !== 'asset') || [], i = sibs.indexOf(node);
      items.push('-', { label: t('Move to folder…'), run: () => moveToDir(node) });
      if (i > 0) items.push({ label: t('Move up'), run: () => reorder(node, -1) });
      if (i >= 0 && i < sibs.length - 1) items.push({ label: t('Move down'), run: () => reorder(node, 1) });
      items.push('-');
    }
    items.push({ label: t('Copy path'), run: () => copy(node.path) }, '-', { label: t('Move to trash…'), danger: true, run: () => removeNode(node) });
  }
  items.push('-', allItem, { label: t('Trash…'), run: showTrash });
  showMenu(x, y, items);
}

// ---------- editor actions ----------
/** Ctrl+K — the same «Ссылка» (Link) dialog. */
function linkFile() { return insertLink(); }
/**
 * The «Ссылка» (Link) dialog: text and "address or file" — the input is matched against project files, an address is
 * inserted as is. Caret on an existing link — the dialog edits it; an empty address removes the link, keeping the text.
 */
async function insertLink() {
  const d = docTab();
  if (!d) return;
  const cur = d.ed.linkInfo();
  const v = await linkDialog({
    title: cur.exists ? t('Edit link') : t('Link'), okLabel: cur.exists ? t('Save') : t('Insert'),
    text: cur.text, href: cur.href, exists: cur.exists, files: tree.files().filter((n) => n.path !== d.path),
  });
  if (!v) return d.ed.focus();
  if (v.file) return d.ed.cmd('setLink', v.text || v.file.title, linkTo(d.path, v.file.path), cur.from, cur.to, cur.tail);
  const href = webHref(v.href);
  d.ed.cmd('setLink', v.text || href || cur.text, href, cur.from, cur.to, cur.tail);
}
async function gotoFile() {
  if (!S.project) return;
  const f = await pickFile({ title: t('Go to file'), files: tree.files() });
  if (f) { tree.reveal(f.path); await openFile(f.path); }
}
async function insertTable() {
  const d = docTab();
  if (!d) return;
  const v = await formDialog({ title: t('Table'), okLabel: t('Insert'), fields: [{ name: 'cols', label: t('Columns'), value: '3', type: 'number' }, { name: 'rows', label: t('Rows'), value: '2', type: 'number' }] });
  if (v) d.ed.cmd('table', Math.min(12, Math.max(1, Number(v.cols) || 3)), Math.min(50, Math.max(1, Number(v.rows) || 2)));
}
/** Click on a link (in «Разметка» — Ctrl+click): a project file opens in a tab, a web address — in a new browser tab. */
function openLink(d, url) {
  url = url.replace(/^<|>$/g, '');
  if (url.startsWith('wiki:')) {
    // [[name]] or [[folder/name]]: the file is looked up by name on disk, first in the document folder, then nearest the root
    const name = url.slice(5).split('#')[0].trim().replace(/\.md$/i, '').toLowerCase(), here = dirname(d.path);
    const found = tree.files().filter((f) => { const p = f.path.replace(/\.md$/i, '').toLowerCase(); return p === name || p.endsWith(`/${name}`); })
      .sort((a, b) => (dirname(b.path) === here) - (dirname(a.path) === here) || a.path.split('/').length - b.path.split('/').length)[0];
    if (found) { tree.reveal(found.path); openFile(found.path); } else toast(t('No file at this link: {path}', { path: name }), true);
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) { if (/^https?:/i.test(url)) window.open(url, '_blank', 'noopener'); return; }
  let rel = url.split(/[#?]/)[0];
  if (!rel) return;
  try { rel = decodeURI(rel); } catch { /* leave as is */ }
  const target = normalize(dirname(d.path) ? `${dirname(d.path)}/${rel}` : rel);
  if (tree.node(target)?.type === 'file') { tree.reveal(target); openFile(target); } else toast(t('No file at this link: {path}', { path: target }), true);
}
/** Address of a document image on the mdhub server; null — the image is not from the project (no loading from the web). */
function imageUrl(d, src) {
  src = src.replace(/^<|>$/g, '');
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) return null;
  let rel = src.split(/[#?]/)[0];
  if (!rel) return null;
  try { rel = decodeURI(rel); } catch { /* leave as is */ }
  const target = normalize(dirname(d.path) ? `${dirname(d.path)}/${rel}` : rel);
  return `/files/${encodeURIComponent(S.project)}/${target.split('/').map(encodeURIComponent).join('/')}`;
}
// ---------- transfer of files and folders into the project (task 31; transfer.js) ----------
const uploadInput = h('input', { type: 'file', multiple: true, hidden: true });
document.body.append(uploadInput);
// picking a whole folder — where the browser can (on phones usually not)
const FOLDER_PICK = 'webkitdirectory' in uploadInput && !tree.touch;
function pickUpload(dir, folder) {
  uploadInput.webkitdirectory = folder;
  uploadInput.onchange = () => { const files = [...uploadInput.files]; uploadInput.value = ''; if (files.length) transferInto(dir, Promise.resolve(itemsFromFiles(files))); };
  uploadInput.click();
}
/** The list of what is transferred into folder dir → the dialog → transfer one by one with progress in the status bar. */
async function transferInto(dir, itemsPromise) {
  const project = S.project;
  if (!project) return;
  let items;
  try { items = await itemsPromise; } catch (e) { return fail(e); }
  if (!items.length) return;
  const ops = await transferDialog({ target: dir, targetTitle: dir ? tree.node(dir)?.title ?? basename(dir) : projectTitle(), items, existing: (paths) => api.uploadExisting(project, paths).then((r) => r.paths) });
  if (!ops?.length || project !== S.project) return;
  const errors = [];
  let done = 0;
  for (const [i, op] of ops.entries()) {
    setBusy(t('Transferring: {i} of {n}', { i: i + 1, n: ops.length }));
    try {
      if (op.dir) await api.upload(project, op.path, null, true);
      else { await api.upload(project, op.path, await toBase64(op.file)); done++; }
    } catch (e) { errors.push(e.message); }
  }
  setBusy('');
  await refreshTree();
  const first = ops[0].path.split('/').slice(0, dir ? dir.split('/').length + 1 : 1).join('/');
  if (tree.node(first)) tree.reveal(first);
  if (errors.length) toast(t('Not transferred: {n}. {first}', { n: errors.length, first: errors[0] }), true);
  // files MDhub doesn't open are visible only in «Показывать все файлы» (Show all files)
  const hidden = !showAll && ops.some((op) => !op.dir && !/\.(md|json)$/i.test(op.path));
  toast(tn(done, 'Transferred {n} file', 'Transferred {n} files') + (hidden ? ` · ${t('some are visible only with «Show all files»')}` : ''));
}
// Ctrl+V in the tree: files copied in Explorer go into the selected folder
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (!$('#tree').contains(document.activeElement)) return;
  // no files from Explorer — what was cut or copied in the tree itself (task 42)
  if (!files.length) { if (clipNode()) { e.preventDefault(); pasteClip(null); } return; }
  e.preventDefault();
  transferInto(tree.currentDir(), Promise.resolve(itemsFromFiles(files)));
});

// ---------- inserting images: via button from a file and from the clipboard ----------
const IMAGE_MAX = 15 * 1024 * 1024;
const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
  r.onerror = () => reject(new Error(t('Could not read the file "{name}".', { name: file.name })));
  r.readAsDataURL(file);
});
/** Put an image file into the img folder next to the document; returns the address for a link from this document. */
async function uploadImage(d, file) {
  if (file.size > IMAGE_MAX) throw new Error(t('Image "{name}" is larger than 15 MB.', { name: file.name }));
  return linkTo(d.path, (await api.image(S.project, d.path, file.name, await toBase64(file))).path);
}
/**
 * Put images into the img folder next to the document and insert their markup at the caret (or into a table cell).
 * block — insert as a separate paragraph, even a single one.
 */
async function insertImages(d, files, block = false) {
  const project = S.project, marks = [];
  setBusy(t('Uploading image…'));
  for (const file of files) {
    try {
      // caption — the original file name; a clipboard image has no name (the browser calls it "image" in its own language)
      const own = file.name.replace(/\.[^.]+$/, '').replace(/[\[\]\\|\s]+/g, ' ').trim();
      marks.push(`![${/^(image|изображение)$/i.test(own) ? '' : own}](${await uploadImage(d, file)})`); // i18n-ok: the browser's default name, not shown
    } catch (e) { fail(e); }
  }
  setBusy('');
  if (project !== S.project || !S.tabs.includes(d)) return;
  if (marks.length) d.ed.cmd(block ? 'block' : 'insert', marks.join('\n\n')); else d.ed.focus();
}
/** Images pasted on a canvas: into the img folder next to it; paths from the project root (as in JSON Canvas). */
async function saveCanvasImages(d, files) {
  const project = S.project, paths = [];
  setBusy(t('Uploading image…'));
  for (const file of files) {
    try {
      if (file.size > IMAGE_MAX) throw new Error(t('Image "{name}" is larger than 15 MB.', { name: file.name }));
      paths.push((await api.image(S.project, d.path, file.name, await toBase64(file))).path);
    } catch (e) { fail(e); }
  }
  setBusy('');
  if (project !== S.project || !S.tabs.includes(d)) return [];
  if (paths.length && showAll) refreshTree();
  return paths;
}
const imageInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml', hidden: true });
document.body.append(imageInput);
/** File picker for images: a list of files (empty if the selection was cancelled). */
function pickImages(multiple) {
  return new Promise((resolve) => {
    imageInput.multiple = multiple;
    imageInput.onchange = () => { const files = [...imageInput.files]; imageInput.value = ''; resolve(files); };
    imageInput.oncancel = () => resolve([]);
    imageInput.click();
  });
}
// ---------- actions on an image in the text (buttons appear on click) ----------
const imageCaption = (alt) => formDialog({
  title: t('Image caption'), okLabel: t('Save'),
  fields: [{ name: 'alt', label: t('Caption'), value: alt, hint: t('Shown on hover over the image and in its place if the file is missing. Can be left empty.') }],
}).then((v) => (v ? v.alt : null));
/** Pick another file for an image: it goes into img, the new address is returned (null — cancelled or error). */
async function replaceImage(d) {
  const [file] = await pickImages(false);
  if (!file) return null;
  setBusy(t('Uploading image…'));
  try { return await uploadImage(d, file); } catch (e) { fail(e); return null; } finally { setBusy(''); }
}

const toolbar = buildToolbar($('#toolbar'), (name, ...args) => tab()?.ed.cmd(name, ...args), {
  linkFile,
  link: insertLink,
  table: insertTable,
  image: async () => { const d = docTab(); if (!d) return; const files = await pickImages(true); if (files.length) insertImages(d, files); },
  toc: () => { const d = docTab(); if (d) insertToc(tree.node(dirname(d.path))); },
  // «Проверка орфографии» — the same setting as in «Настройки» (Settings): on — all documents are checked, the button is lit
  spell: OWN_SPELL ? {
    shown: () => prefs.spell,
    toggle: async () => {
      const d = docTab();
      setPref('spell', !prefs.spell); // editors turn the check on or off themselves (the mdhub:settings event)
      if (prefs.spell && d) {
        try {
          const r = await d.ed.spellCheck(true);
          if (r) toast(r.errors ? t('Errors: {errors} (distinct words: {words}). Right-click an underlined word for suggestions', { errors: r.errors, words: r.words }) : t('No errors found'));
        } catch (e) { fail(e); }
      }
      d?.ed.focus();
    },
  } : null,
  undo: () => docTab()?.ed.undo(),
  redo: () => docTab()?.ed.redo(),
  outline: { shown: () => outlineOn, toggle: () => setOutline(!outlineOn) },
  marks: editorKind === 'codemirror' ? {
    shown: () => !hideMarks,
    toggle: () => { hideMarks = !hideMarks; localStorage.setItem('mdhub:marks', hideMarks ? 'hidden' : 'shown'); for (const x of S.tabs) x.ed.setMarks(hideMarks); tab()?.ed.focus(); },
  } : null,
});

// ---------- project text search (task 23): left panel «Структура / Поиск» (Structure / Search) ----------
let leftMode = 'tree';
const finder = createFindPanel($('#find'), {
  search: (q) => api.search(S.project, q),
  titleOf: (p) => tree.node(p)?.title ?? stem(basename(p)),
  files: () => tree.files(),
  escape: () => { setLeft('tree'); tab()?.ed.focus(); },
  open: async (path, hit, q) => {
    await openFile(path);
    const x = tab(path);
    if (!x || !hit) return;
    // the text may have been edited after the search — the match is looked for near the line from the result
    const r = locate(x.ed.value, q, hit.line, hit.col);
    if (r) x.ed.select(r.from, r.to); else toast(t('The match is no longer in the file — search again.'));
  },
});
function setLeft(mode) {
  leftMode = mode;
  $('#tree').hidden = mode !== 'tree';
  $('#find').hidden = mode !== 'find';
  $('#favs').hidden = mode !== 'tree';
  $('#mode-tree').classList.toggle('on', mode === 'tree');
  $('#mode-find').classList.toggle('on', mode === 'find');
  $('#mode-tree').setAttribute('aria-selected', String(mode === 'tree'));
  $('#mode-find').setAttribute('aria-selected', String(mode === 'find'));
}
/** Ctrl+Shift+F: search panel; the selection in the document (single line) goes into the field. */
function openFind() {
  if (!S.project) return;
  setLeft('find');
  showTree(true);
  finder.focus(docTab()?.ed.selectedText?.trim());
}
$('#mode-tree').onclick = () => setLeft('tree');
$('#mode-find').onclick = () => openFind();

// ---------- events ----------
$('#btn-new-file').onclick = () => S.project && newItem('file');
$('#btn-new-dir').onclick = () => S.project && newItem('dir');
$('#btn-all-files').onclick = () => setShowAll(!showAll);
$('#btn-trash').onclick = showTrash;
$('#btn-all-files').classList.toggle('on', showAll);
$('#btn-goto').onclick = gotoFile;
$('#btn-settings').onclick = () => settings();
addEventListener('mdhub:settings', () => renderStatus()); // the «Орфография» (Spelling) toolbar button follows the setting
// interface language changed in Settings: save unsaved edits first, then reload (i18n.js would reload at once otherwise)
addEventListener('mdhub:lang', async (e) => {
  e.preventDefault();
  const { lang: next, reload } = e.detail ?? {};
  // on a PC the language is also stored as MDHUB_LANG in .env — mdhub.cmd, MDhub.exe and the logs follow it
  if (CONFIG.mode === 'local' && next) await api.setServerLang(next).catch(() => {});
  if (reload) { await flushAll(); location.reload(); }
});
applySettings();
askLanguageOnce(CONFIG.langSet ? CONFIG.lang : lang); // first start on this device: pick the interface language
/**
 * «Настройки» (Settings) dialog; on PC (MDhub.exe built) also dictionary languages: the «Орфография» button checks
 * with them, and ctl.mjs writes them into the window's Edge profile.
 */
async function settings() {
  let win = null;
  if (CONFIG.mode === 'local' && CONFIG.spell) {
    const st = await api.windowSpell().catch(() => null);
    if (st) win = { langs: st.langs, apply: (langs) => api.setWindowSpell(langs) };
  }
  openSettings(win);
}
// narrow screen: all open tabs as a list (the tab strip scrolls, and some tabs are not visible)
$('#btn-tabs').onclick = (e) => {
  const b = e.currentTarget.getBoundingClientRect();
  showMenu(b.right, b.bottom + 4, [
    ...S.tabs.map((x) => ({ label: `${x.path === S.active ? '● ' : ''}${x.dirty ? '* ' : ''}${x.title}`, run: () => activate(x.path) })),
    '-',
    { label: t('Close current'), run: () => S.active && closeTab(S.active) },
    { label: t('Close others'), run: async () => { for (const x of S.tabs.filter((y) => y.path !== S.active)) await closeTab(x.path); } },
    { label: t('Close all'), run: async () => { for (const x of [...S.tabs]) await closeTab(x.path); } },
  ]);
};
$('#btn-tree').onclick = () => showTree($('#app').classList.contains('no-tree'));
// narrow screen: the structure is a slide-out panel; open — with the handle at the left edge (click or swipe right),
// close — with the handle at its right edge, a click on the backdrop or a swipe left
$('#rail').onclick = () => showTree(true);
$('#left-close').onclick = () => showTree(false);
$('#main').addEventListener('click', (e) => { if (e.target === $('#main') && narrow()) showTree(false); });
swipe($('#rail'), (dx) => dx > 24 && showTree(true));
swipe($('#left'), (dx, dy) => dx < -50 && Math.abs(dx) > Math.abs(dy) * 1.5 && showTree(false));
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  // the second key of each pair — the same key on the Russian keyboard layout
  if (k === 's' || k === 'ы') { e.preventDefault(); const x = tab(); if (x) save(x); } // i18n-ok: keyboard layout key
  else if (k === 'p' || k === 'з') { e.preventDefault(); gotoFile(); } // i18n-ok: keyboard layout key
  else if (e.shiftKey && (k === 'f' || k === 'а')) { e.preventDefault(); openFind(); } // i18n-ok: keyboard layout key
  else if (k === ',' || k === 'б') { e.preventDefault(); settings(); } // i18n-ok: keyboard layout key
});
addEventListener('keydown', (e) => { if (e.altKey && (e.key.toLowerCase() === 'w' || e.key.toLowerCase() === 'ц') && S.active) { e.preventDefault(); closeTab(S.active); } }); // i18n-ok: keyboard layout key
// Ctrl+W, Ctrl+F4 — close the tab, not the window. The MDhub window (Edge --app) passes these keys to the page; a regular
// browser tab keeps Ctrl+W for itself — there it still closes the browser tab. With a dialog open — nothing.
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || (e.code !== 'KeyW' && e.key !== 'F4')) return;
  e.preventDefault();
  if (!document.querySelector('.dialog') && S.active) closeTab(S.active);
});
// a file dropped outside the editor would be opened by the browser instead of mdhub; over the editor we show it is accepted
for (const type of ['dragover', 'drop']) addEventListener(type, (e) => {
  if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  if (type === 'dragover') e.dataTransfer.dropEffect = e.target.closest?.('.ed, #tree') ? 'copy' : 'none';
});
addEventListener('focus', poll);
document.addEventListener('visibilitychange', () => (document.hidden ? flushAll() : poll()));
addEventListener('beforeunload', (e) => { if (S.tabs.some((x) => x.dirty)) { flushAll(); e.preventDefault(); } });
setInterval(poll, POLL_MS);
if (narrow()) showTree(false);

// for agent checks from the page console
window.__mdhub = { state: S, tab, tree, editorKind, openFile, save, poll, loadProjects };

// MDhub window for Windows: ?project=&file= — open a file (how the window opens from Explorer); files for an already open
// window are queued by the server in /api/inbox; the window takes them when brought to front and every few seconds. Only the
// MDhub window takes them (ctl.mjs opens it with ?window=1, the flag lives in sessionStorage), not a browser tab at that address
const isWindow = () => sessionStorage.getItem('mdhub:window') === '1';
async function openFrom({ project, file, added, title }) {
  if (added) toast(t('Folder connected as project "{title}"', { title: title ?? project }));
  if (added || project !== S.project) await loadProjects(project);
  if (file && S.project === project) { if (tree.node(file)) await openFile(file); else toast(t('The file is not in the structure: {path}', { path: file }), true); }
}
let inboxBusy = false;
async function checkInbox() {
  if (CONFIG.mode !== 'local' || !isWindow() || inboxBusy) return;
  inboxBusy = true;
  try { for (const x of (await api.inbox()).items) await openFrom(x); } catch { /* server unavailable — next time */ } finally { inboxBusy = false; }
}
async function boot() {
  const q = new URLSearchParams(location.search), project = q.get('project');
  if (q.get('window')) sessionStorage.setItem('mdhub:window', '1');
  if (location.search) history.replaceState(null, '', location.pathname);
  if (!project) return loadProjects();
  await loadProjects(project);
  await openFrom({ project, file: q.get('file'), added: false });
  if (q.get('added')) toast(t('Folder connected as project "{title}"', { title: projectTitle() }));
}
// the window tells the server whether it is maximized: next launch ctl.mjs opens it the same way (Edge does not remember this)
// Immediately, no timer: Edge sleeps a window behind others, and a deferred call never arrived. Request only when the state
// has changed; once more when the window closes, with keepalive (it gets sent while the page is already closing)
let lastMax = null;
function reportWindow(e) {
  if (CONFIG.mode !== 'local' || !isWindow()) return;
  // a maximized window (and F11 full screen) takes the whole width of the work area. We check innerWidth: for a maximized
  // --app window Edge reports the previous, non-maximized size in outerWidth/outerHeight. A normal full-width window falls
  // short of it by the frame (16px)
  const max = innerWidth >= screen.availWidth - 2 && innerHeight >= screen.availHeight - 80;
  if (max === lastMax && e?.type !== 'pagehide') return;
  lastMax = max;
  api.windowState(max).catch(() => { lastMax = null; });
}
addEventListener('resize', reportWindow);
addEventListener('focus', reportWindow);
addEventListener('pagehide', reportWindow);
addEventListener('focus', checkInbox);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkInbox(); });
setInterval(checkInbox, POLL_MS);
boot().then(() => { reportWindow(); return checkInbox(); }).catch(fail);
