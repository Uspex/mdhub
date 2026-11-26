// mdhub: проекты, вкладки, сохранение, слежение за правками на диске.
import { h, $, toast, showMenu } from './dom.js';
import { api } from './api.js';
import { formDialog, confirmDialog, pickFile, linkDialog } from './dialogs.js';
import { createTree, isImage } from './tree.js';
import { createImageTab } from './imgview.js';
import { createFindPanel } from './findpanel.js';
import { locate } from './shared/search.js';
import { createProjectMenu } from './projectmenu.js';
import { loadEditor } from './editor.js';
import { buildToolbar } from './toolbar.js';
import { openSettings, applySettings, prefs, setPref, useOwnSpell } from './settings.js';
import { slugify, isSlug } from './shared/slug.js';
import { dirname, basename, stem, isInside, normalize } from './shared/paths.js';
import { linkTo, folderToc, webHref } from './shared/links.js';
import './sync.js'; // значок синхронизации и выход (режим server)

const SAVE_DELAY = 1200, POLL_MS = 4000;
const CONFIG = await api.config().catch(() => ({})); // pickFolder — окно MDhub для Windows: выбор папки системным окном
const S = { projects: [], project: null, rev: '', tabs: [], active: null };
const { createEditor, kind: editorKind } = await loadEditor();
// значки разметки: скрыты всегда (по умолчанию) или показан исходный текст — режим «Разметка»
let hideMarks = localStorage.getItem('mdhub:marks') !== 'shown';
// своя проверка орфографии — словари Windows (MDhub на ПК: сервер вызывает MDhub.exe --spell); иначе — браузер
const OWN_SPELL = !!CONFIG.spell && editorKind === 'codemirror';
useOwnSpell(OWN_SPELL);

// «Показывать все файлы»: папки без md и прочие файлы в дереве (по умолчанию — только md и папки с ними)
let showAll = localStorage.getItem('mdhub:allfiles') === '1';
const tree = createTree($('#tree'), {
  open: (node) => (node.type === 'asset' ? openAsset(node) : openFile(node.path)),
  menu: nodeMenu,
  move: moveNode,
  key: (node, what) => (what === 'rename' ? renameTitle(node) : removeNode(node)),
});
const tab = (path = S.active) => S.tabs.find((t) => t.path === path);
const isImgTab = (t) => t?.ed.kind === 'image';
/** Активная вкладка, если это документ (а не картинка): в неё вставляют ссылки, таблицы, оглавление. */
const docTab = () => { const t = tab(); return t && !isImgTab(t) ? t : null; };
const projectTitle = () => S.projects.find((p) => p.id === S.project)?.title ?? '';
const fail = (e) => toast(e.message, true);
// демо: всё, кроме правки текста, недоступно — подсказка вместо окна, которое ничего не сохранит

// ---------- проекты ----------
async function loadProjects(selectId) {
  S.projects = (await api.projects()).projects;
  const want = selectId ?? localStorage.getItem('mdhub:project');
  const id = S.projects.some((p) => p.id === want) ? want : S.projects[0]?.id ?? null;
  await loadProject(id);
}
async function loadProject(id) {
  await flushAll();
  for (const t of S.tabs) t.ed.el.remove();
  S.tabs = []; S.active = null; S.project = id; S.rev = '';
  projectMenu.render();
  document.title = id ? `${projectTitle()} — MDhub` : 'MDhub';
  if (!id) { tree.set(null, ''); $('#tree').replaceChildren(h('div', { class: 'tree-empty', text: 'Проектов нет. Откройте список проектов слева вверху и выберите «Открыть…».' })); renderTabs(); return; }
  localStorage.setItem('mdhub:project', id);
  // сохранённые вкладки читаем до первой отрисовки: она перезаписывает их текущим (пустым) набором
  let session = {};
  try { session = JSON.parse(localStorage.getItem(`mdhub:tabs:${id}`) || '{}'); } catch { /* нет сохранённых вкладок */ }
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
  for (const t of S.tabs) {
    const node = tree.node(t.path);
    // картинки в дереве — только в режиме «все файлы»; без него её пропажу видит опрос (poll), а не дерево
    if (isImgTab(t) && !showAll) continue;
    t.gone = !node;
    if (node) t.title = node.title;
  }
  renderTabs();
  return true;
}
async function newProject() {
  // локально на Windows папка выбирается системным окном (MDhub.exe), дальше — то же окно с готовым путём и названием
  let picked = null;
  if (CONFIG.pickFolder) {
    try { picked = await api.pickFolder(); } catch (e) { fail(e); }
    if (picked && !picked.path) return; // выбор отменён
    if (picked?.project) { toast('Эта папка уже подключена'); await loadProjects(picked.project); return; }
  }
  const v = await formDialog({
    title: 'Проект', okLabel: 'Подключить',
    fields: [{ name: 'title', label: 'Название', placeholder: 'Мои заметки', value: picked?.title ?? '' },
      { name: 'root', label: 'Папка с документами', placeholder: 'C:\\project\\Game\\MyGame\\docs', value: picked?.path ?? '', hint: 'Полный путь. Существующая папка подключается как есть; если папки нет — предложу создать.' }],
  });
  if (!v) return;
  try {
    let p;
    try { p = await api.addProject(v); } catch (e) {
      if (!e.data?.missing) throw e;
      if (!(await confirmDialog({ title: 'Папки нет', text: `Создать папку ${v.root}?`, okLabel: 'Создать' }))) return;
      p = await api.addProject({ ...v, create: true });
    }
    await loadProjects(p.id);
  } catch (e) { fail(e); }
}
async function renameProject(p) {
  const v = await formDialog({ title: 'Название проекта', fields: [{ name: 'title', label: 'Название', value: p.title }] });
  if (v?.title) { try { await api.renameProject(p.id, v.title); await loadProjects(S.project); } catch (ex) { fail(ex); } }
}
async function removeProject(p) {
  if (!(await confirmDialog({ title: 'Убрать проект', text: `«${p.title}» исчезнет из списка. Файлы в ${p.root} останутся на диске.`, okLabel: 'Убрать', danger: true }))) return;
  try {
    await api.removeProject(p.id);
    if (p.id === S.project) { localStorage.removeItem('mdhub:project'); await loadProjects(); }
    else S.projects = (await api.projects()).projects;
  } catch (ex) { fail(ex); }
}
const projectMenu = createProjectMenu($('#btn-projects'), {
  projects: () => S.projects, current: () => S.project,
  select: (id) => loadProject(id).catch(fail), open: newProject,
  rename: renameProject, remove: removeProject, copy: (p) => copy(p.root),
  version: () => versionLabel,
});
// версия внизу списка проектов; обновляется при каждом открытии списка (сборка поднимает номер без перезапуска)
let versionLabel = '';
const loadVersion = () => api.config().then((c) => { versionLabel = c.version ? `MDhub ${c.version} · сборка ${c.build}${c.dirty ? ' · есть правки не в git' : ''}` : ''; }).catch(() => {});
loadVersion();
$('#btn-projects').addEventListener('pointerdown', loadVersion);

// ---------- вкладки ----------
function saveSession() {
  if (S.project) localStorage.setItem(`mdhub:tabs:${S.project}`, JSON.stringify({ paths: S.tabs.map((t) => t.path), active: S.active }));
}
function renderTabs() {
  $('#tabs').replaceChildren(...S.tabs.map((t) => {
    const el = h('div', { class: `tab${t.path === S.active ? ' active' : ''}${t.dirty ? ' dirty' : ''}${t.gone ? ' gone' : ''}`, 'data-tip': t.path, onclick: () => activate(t.path) },
      h('span', { class: `ico ${isImgTab(t) ? 'img' : 'md'}` }), h('span', { class: 't', text: t.title }), h('span', { class: 'dot' }),
      h('span', { class: 'x', text: '×', onclick: (e) => { e.stopPropagation(); closeTab(t.path); } }));
    el.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.path); } };
    return el;
  }));
  $('#tabs .tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('#btn-tabs').hidden = S.tabs.length < 2;
  $('#btn-tabs').textContent = S.tabs.length;
  for (const t of S.tabs) t.ed.el.hidden = t.path !== S.active;
  tab()?.ed.shown();
  $('#empty').hidden = !!S.active;
  $('#toolbar').hidden = !S.active || isImgTab(tab()); // у вкладки картинки своя панель
  tree.setTabs(S.tabs.map((t) => t.path), S.active, S.tabs.filter((t) => t.dirty).map((t) => t.path));
  renderNotice(); renderStatus(); saveSession();
}
const narrow = () => innerWidth <= 760;
function showTree(on) { $('#app').classList.toggle('no-tree', !on); }
/** Смахивание пальцем по элементу: fn(dx, dy) по отпусканию; true из fn — жест принят. */
function swipe(el, fn) {
  let x = 0, y = 0, id = null;
  el.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; ({ clientX: x, clientY: y, identifier: id } = t); }, { passive: true });
  el.addEventListener('touchend', (e) => {
    const t = [...e.changedTouches].find((c) => c.identifier === id);
    if (t) fn(t.clientX - x, t.clientY - y);
    id = null;
  }, { passive: true });
}
function activate(path, focus = true) {
  S.active = path;
  if (tab(path) && !isImgTab(tab(path))) S.lastDoc = path; // куда «Вставить в документ» с вкладки картинки
  renderTabs();
  if (focus && !narrow()) tab()?.ed.focus();
}
async function openFile(path, show = true) {
  if (tab(path)) { if (show) { activate(path); if (narrow()) showTree(false); } return; }
  if (isImage(path)) return openImage(path, show);
  let doc;
  try { doc = await api.file(S.project, path); } catch (e) { fail(e); return; }
  const t = { path, title: tree.node(path)?.title ?? stem(basename(path)), hash: doc.hash, eol: doc.eol, saved: doc.content, dirty: false, gone: false, conflict: false, saving: null, timer: 0 };
  t.ed = createEditor(doc.content, { change: () => onChange(t), caret: renderStatus, linkFile, hideMarks: () => hideMarks, spell: OWN_SPELL ? (words) => api.spell(words) : null, openLink: (url) => openLink(t, url), imageUrl: (src) => imageUrl(t, src), pasteImages: (files, block) => insertImages(t, files, block),
    imageCaption, replaceImage: () => replaceImage(t), openImage: openImageUrl });
  t.ed.el.hidden = true;
  $('#editors').append(t.ed.el);
  S.tabs.push(t);
  if (show) { activate(path); if (narrow()) showTree(false); } else renderTabs();
}
/** Картинка — вкладкой, как документ: просмотр с масштабом и действия с файлом на своей панели (imgview.js). */
async function openImage(path, show = true) {
  const name = basename(path);
  const t = { path, title: name, hash: null, eol: '', saved: '', dirty: false, gone: false, conflict: false, saving: null, timer: 0 };
  t.ed = createImageTab(fileUrl(path), name, {
    info: () => { if (tab() === t) renderStatus(); },
    copy: () => copy(t.path),
    insert: () => insertImageLink(t),
    replace: () => replaceImageFile(t),
    remove: () => removeNode({ type: 'asset', name: basename(t.path), title: basename(t.path), path: t.path }),
  });
  api.stat(S.project, path).then((r) => { t.hash = r.hash; }).catch(() => {});
  t.ed.el.hidden = true;
  $('#editors').append(t.ed.el);
  S.tabs.push(t);
  if (show) { activate(path); if (narrow()) showTree(false); } else renderTabs();
}
/** Ссылка на картинку — в последний открытый документ отдельным абзацем у курсора; подпись — имя файла. */
function insertImageLink(img) {
  // документ, где были последним; после перезагрузки — последний открытый из вкладок
  // (tab() без пути вернул бы активную вкладку — саму картинку)
  const d = (S.lastDoc && tab(S.lastDoc)) || S.tabs.filter((x) => !isImgTab(x)).pop();
  if (!d) return toast('Откройте документ, в который вставить картинку, и вернитесь на эту вкладку.', true);
  d.ed.cmd('block', `![${basename(img.path).replace(/\.[^.]+$/, '').replace(/[[\]\\|]+/g, ' ')}](${linkTo(d.path, img.path)})`);
  activate(d.path);
  toast(`Вставлено в «${d.title}»`);
}
/** «Заменить»: другой файл картинки того же вида под тем же именем — ссылки в документах остаются. */
async function replaceImageFile(t) {
  const [file] = await pickImages(false);
  if (!file) return;
  if (file.size > IMAGE_MAX) return toast(`Картинка «${file.name}» больше 15 МБ.`, true);
  setStatus('Загрузка картинки…');
  try {
    const r = await api.replaceImage(S.project, t.path, await toBase64(file));
    t.hash = r.hash;
    await t.ed.reload(fileUrl(t.path));
    setStatus('Картинка заменена');
  } catch (e) { setStatus(''); fail(e); }
}
async function closeTab(path) {
  const t = tab(path);
  if (!t) return;
  if (t.dirty && !t.gone && !t.conflict) await save(t);
  if (t.dirty && !(await confirmDialog({ title: 'Несохранённые правки', text: `Правки в «${t.title}» не сохранены и будут потеряны. Закрыть вкладку?`, okLabel: 'Закрыть', danger: true }))) return;
  clearTimeout(t.timer);
  const i = S.tabs.indexOf(t);
  S.tabs.splice(i, 1);
  t.ed.el.remove();
  t.ed.destroy?.();
  if (S.active === path) S.active = (S.tabs[i] ?? S.tabs[i - 1])?.path ?? null;
  renderTabs();
}

// ---------- сохранение ----------
function onChange(t) {
  const dirty = t.ed.value !== t.saved;
  if (dirty !== t.dirty) { t.dirty = dirty; renderTabs(); } else renderStatus();
  clearTimeout(t.timer);
  if (dirty && !t.conflict && !t.gone) t.timer = setTimeout(() => save(t), SAVE_DELAY);
}
function save(t) {
  if (t.saving) return t.saving.then(() => (t.dirty && !t.conflict && !t.gone ? save(t) : undefined));
  clearTimeout(t.timer);
  if (!t.dirty || t.conflict || t.gone) return Promise.resolve();
  const content = t.ed.value;
  setStatus('Сохранение…');
  t.saving = api.save(S.project, t.path, content, t.hash).then((r) => {
    t.hash = r.hash; t.saved = content;
    setStatus(`Сохранено ${new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}`);
    if (leftMode === 'find') finder.refresh();
  }).catch((e) => {
    if (e.status === 409) { if (e.data?.gone) t.gone = true; else t.conflict = true; setStatus('Не сохранено: файл изменён на диске', true); }
    else { setStatus(`Не сохранено: ${e.message}`, true); t.timer = setTimeout(() => save(t), 5000); }
  }).finally(() => {
    t.saving = null;
    t.dirty = t.ed.value !== t.saved;
    renderTabs();
    if (t.dirty && !t.conflict && !t.gone && !t.timer) t.timer = setTimeout(() => save(t), SAVE_DELAY);
  });
  return t.saving;
}
const flushAll = () => Promise.all(S.tabs.map((t) => save(t)));
function setStatus(text, warn = false) { const el = $('#save-status'); el.textContent = text; el.classList.toggle('warn', warn); }

function renderNotice() {
  const t = tab(), el = $('#notice');
  if (!t || !(t.conflict || t.gone)) { el.hidden = true; return; }
  el.hidden = false;
  if (t.gone && isImgTab(t)) {
    el.replaceChildren(h('span', { class: 'msg', text: 'Файла картинки больше нет на диске: его удалили или переместили мимо MDhub.' }),
      h('button', { class: 'tb', text: 'Закрыть вкладку', onclick: () => closeTab(t.path) }));
  } else if (t.gone) {
    el.replaceChildren(h('span', { class: 'msg', text: 'Файла больше нет на диске: его удалили или переместили мимо MDhub. Текст во вкладке сохранить некуда.' }),
      h('button', { class: 'tb', text: 'Скопировать текст', onclick: () => copy(t.ed.value) }), h('button', { class: 'tb', text: 'Закрыть вкладку', onclick: () => { t.dirty = false; closeTab(t.path); } }));
  } else {
    el.replaceChildren(h('span', { class: 'msg', text: 'Файл изменили на диске, пока здесь были несохранённые правки.' }),
      h('button', { class: 'tb', text: 'Взять с диска', onclick: () => reload(t) }),
      h('button', { class: 'tb accent', text: 'Сохранить мою версию', onclick: async () => {
        try { t.hash = (await api.stat(S.project, t.path)).hash; t.conflict = false; await save(t); renderTabs(); } catch (e) { fail(e); }
      } }));
  }
}
// путь файла «хлебными крошками»: названия папок и файла из дерева, где их нет — имя с диска
function crumbs(path) {
  const parts = path.split('/'), out = [];
  parts.forEach((p, i) => {
    const full = parts.slice(0, i + 1).join('/');
    if (i) out.push(h('span', { class: 'crumb-sep', text: '›' }));
    if (i === parts.length - 1) out.push(h('span', { class: `ico ${isImage(p) ? 'img' : 'md'}` }));
    out.push(h('span', { class: 'crumb', text: tree.node(full)?.title || p }));
  });
  return h('span', { class: 'path', 'data-tip': path }, ...out);
}
function renderStatus() {
  const t = tab(), el = $('#statusbar'), cr = $('#crumbs'); // путь файла — над текстом, остальное — в строке состояния
  cr.hidden = !t;
  if (!t) { cr.replaceChildren(); el.replaceChildren(h('span', { text: S.project ? `${tree.files().length} файлов` : '' })); return; }
  const img = isImgTab(t), c = t.ed.caretInfo;
  if (!img) toolbar.update(c);
  if (cr.firstChild?.dataset.tip !== t.path || cr.dataset.rev !== S.rev) {
    cr.dataset.rev = S.rev;
    // рядом с путём — скопировать адрес файла от корня проекта (как «Скопировать путь» в меню дерева)
    const path = t.path, btn = h('button', { class: 'tb icon crumb-copy', 'data-tip': 'Скопировать адрес файла от корня проекта', 'aria-label': 'Скопировать адрес файла', onclick: () => copy(path) }, h('span', { class: 'ico copy' }));
    cr.replaceChildren(crumbs(path), btn);
  }
  if (img) return el.replaceChildren(h('span', { text: t.ed.info }), h('span', { text: basename(t.path).split('.').pop().toUpperCase() }));
  el.replaceChildren(h('span', { text: c.cell ? `стр. ${c.line}, ячейка ${c.cell.c + 1}, поз. ${c.col}` : `стр. ${c.line}, поз. ${c.col}` }), h('span', { text: `${t.ed.value.length} зн.` }), h('span', { text: t.eol }));
}
async function reload(t) {
  if (isImgTab(t)) { t.gone = false; await t.ed.reload(fileUrl(t.path)); renderTabs(); return; }
  try {
    const doc = await api.file(S.project, t.path);
    t.hash = doc.hash; t.eol = doc.eol; t.saved = doc.content; t.conflict = false; t.gone = false;
    t.ed.reset(doc.content);
    t.dirty = false;
    renderTabs();
  } catch (e) { fail(e); }
}

// ---------- правки на диске мимо редактора (агенты, другие программы) ----------
let polling = false;
async function poll() {
  if (polling || !S.project || document.hidden) return;
  polling = true;
  try {
    await refreshTree();
    const t = tab();
    if (t && !t.saving && !t.conflict) {
      const { hash } = await api.stat(S.project, t.path);
      if (t.saving || tab() !== t) return;
      if (hash == null) { if (!t.gone) { t.gone = true; renderTabs(); } }
      else if (isImgTab(t)) { if (hash !== t.hash || t.gone) { t.hash = hash; await reload(t); } } // картинку поменяли на диске
      else if (hash !== t.hash) { if (t.dirty) { t.conflict = true; clearTimeout(t.timer); renderTabs(); } else await reload(t); }
    }
  } catch { /* сервер недоступен — попробуем в следующий раз */ } finally { polling = false; }
}

// ---------- действия над деревом ----------
async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Скопировано'); } catch { toast('Не удалось скопировать', true); } }

async function newItem(kind, dir = tree.currentDir()) {
  const what = kind === 'file' ? 'Новый файл' : 'Новая папка';
  let touched = false;
  const v = await formDialog({
    title: what, okLabel: 'Создать',
    fields: [{ name: 'title', label: 'Название', placeholder: kind === 'file' ? 'Основной цикл' : 'Игровой дизайн' },
      { name: 'slug', label: 'Имя на диске (слаг)', hint: '' }],
    onInput: (vals, inputs, changed, hints) => {
      if (changed === 'slug') touched = inputs.slug.value !== '';
      if (!touched) inputs.slug.value = vals.title ? slugify(vals.title) : '';
      const s = inputs.slug.value.trim();
      hints.slug.textContent = s ? `${dir ? dir + '/' : ''}${s}${kind === 'file' ? '.md' : ''}` : 'Заполнится транслитом названия. Занятое имя получит номер.';
    },
    submit: async (vals) => {
      if (!vals.title) throw new Error('Введите название.');
      if (touched && !isSlug(vals.slug)) throw new Error('Слаг: только латиница в нижнем регистре, цифры и «_».');
      return api.create(S.project, dir, vals.title, kind, touched ? vals.slug : undefined);
    },
  });
  if (!v) return;
  await refreshTree();
  tree.reveal(v.path);
  if (kind === 'file') await openFile(v.path);
}

async function renameTitle(node) {
  const v = await formDialog({
    title: node.type === 'dir' ? 'Название папки' : 'Название файла', okLabel: 'Сохранить',
    fields: [{ name: 'title', label: 'Название', value: node.titled ? node.title : '', placeholder: node.title, hint: `На диске останется ${node.path}. Пустое название — показывать имя с диска.` }],
    submit: (vals) => api.title(S.project, node.path, vals.title),
  });
  if (v) await refreshTree();
}

/** После перемещения: вкладки получают новые пути, а тексты перечитываются — сервер мог переписать в них ссылки. */
async function afterMove(from, to) {
  await refreshTree();
  for (const t of S.tabs) {
    if (isInside(t.path, from)) { const was = t.path; t.path = to + t.path.slice(from.length); if (S.active === was) S.active = t.path; }
    t.gone = !tree.node(t.path);
    if (!t.gone) { t.title = tree.node(t.path).title; if (!t.dirty) await reload(t); }
  }
  renderTabs();
}
async function changeSlug(node) {
  const isDir = node.type === 'dir', cur = stem(node.name);
  const v = await formDialog({
    title: 'Имя на диске (слаг)', okLabel: 'Переименовать',
    fields: [{ name: 'slug', label: `Слаг для «${node.title}»`, value: cur, hint: 'Ссылки на этот ' + (isDir ? 'раздел' : 'файл') + ' во всех документах проекта будут переписаны.' }],
    submit: async (vals) => {
      if (!isSlug(vals.slug)) throw new Error('Слаг: только латиница в нижнем регистре, цифры и «_».');
      if (vals.slug === cur) return { path: node.path, rewritten: 0 };
      await flushAll();
      return api.move(S.project, node.path, dirname(node.path), { slug: vals.slug });
    },
  });
  if (!v || v.path === node.path) return;
  await afterMove(node.path, v.path);
  tree.select(v.path);
  toast(v.rewritten ? `Переименовано. Ссылки переписаны в ${v.rewritten} файл.` : 'Переименовано.');
}
async function moveNode(node, toDir, order) {
  try {
    await flushAll();
    const r = await api.move(S.project, node.path, toDir, { order });
    await afterMove(node.path, r.path);
    tree.select(r.path);
    if (r.rewritten) toast(`Ссылки переписаны в ${r.rewritten} файл.`);
  } catch (e) { fail(e); await refreshTree(); }
}
async function removeNode(node) {
  const isDir = node.type === 'dir';
  if (!(await confirmDialog({ title: 'Удаление', text: `${isDir ? 'Папка' : 'Файл'} «${node.title}» (${node.path}) ${isDir ? 'со всем содержимым ' : ''}переедет в корзину проекта .mdhub_trash. Ссылки на ${isDir ? 'её файлы' : 'него'} в других документах останутся и перестанут работать.`, okLabel: 'Удалить', danger: true }))) return;
  try {
    await flushAll();
    await api.remove(S.project, node.path);
    for (const t of S.tabs.filter((x) => isInside(x.path, node.path))) { t.dirty = false; await closeTab(t.path); }
    await refreshTree();
  } catch (e) { fail(e); }
}
function insertToc(dirNode) {
  const t = docTab();
  if (!t) return toast('Сначала откройте документ, в который вставить оглавление.', true);
  const text = folderToc(dirNode, t.path);
  if (!text) return toast('В папке нет других файлов.', true);
  t.ed.cmd('block', text);
}
async function moveToDir(node) {
  const from = dirname(node.path);
  const dirs = [{ title: 'Корень проекта', path: '' }, ...tree.dirs().map((d) => ({ title: d.title, path: d.path }))]
    .filter((d) => d.path !== from && !(d.path && isInside(d.path, node.path)));
  if (!dirs.length) return toast('Перемещать некуда: других папок нет.');
  const d = await pickFile({ title: `Переместить «${node.title}» в папку`, files: dirs });
  if (!d) return;
  const target = tree.node(d.path);
  await moveNode(node, d.path, [...(target ? tree.ordered(target) : []), node.name]);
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
  toast(on ? 'Показаны все файлы и папки' : 'Показаны только .md и папки с ними');
}
/** Адрес файла проекта для просмотра (картинки; сервер отдаёт по /files только их). */
const fileUrl = (p) => `/files/${encodeURIComponent(S.project)}/${p.split('/').map(encodeURIComponent).join('/')}`;
function openAsset(node) {
  if (isImage(node.name)) openFile(node.path);
  else toast(`MDhub открывает только .md и картинки. Путь: ${node.path}`);
}
/** Картинка из документа («Открыть», двойной щелчок): её адрес /files/<проект>/<путь> → вкладка картинки. */
function openImageUrl(url) {
  const pre = `/files/${encodeURIComponent(S.project)}/`;
  if (!url?.startsWith(pre)) return;
  let rel;
  try { rel = url.slice(pre.length).split('/').map(decodeURIComponent).join('/'); } catch { return; }
  openFile(rel);
}
function nodeMenu(node, x, y) {
  const dir = !node ? '' : node.type === 'dir' ? node.path : dirname(node.path);
  const items = [];
  const allItem = { label: showAll ? 'Показывать только .md' : 'Показывать все файлы', run: () => setShowAll(!showAll) };
  if (node?.type === 'asset') { // прочий файл: посмотреть, путь, удалить — названия, слага и перемещения у него нет
    if (isImage(node.name)) items.push({ label: 'Открыть', run: () => openAsset(node) }, '-');
    items.push({ label: 'Скопировать путь', run: () => copy(node.path) }, allItem, '-', { label: 'Удалить в корзину…', danger: true, run: () => removeNode(node) });
    return showMenu(x, y, items);
  }
  if (node?.type === 'file') items.push({ label: 'Открыть', run: () => openFile(node.path) }, '-');
  items.push({ label: 'Новый файл…', run: () => newItem('file', dir) }, { label: 'Новая папка…', run: () => newItem('dir', dir) });
  if (node) {
    items.push('-', { label: 'Название…', run: () => renameTitle(node) }, { label: 'Имя на диске (слаг)…', run: () => changeSlug(node) });
    if (node.type === 'dir') items.push({ label: 'Вставить оглавление в документ', run: () => insertToc(node) });
    if (tree.touch) { // перетаскивания пальцем нет — то же пунктами меню
      const sibs = tree.parent(node.path)?.children.filter((c) => c.type !== 'asset') || [], i = sibs.indexOf(node);
      items.push('-', { label: 'Переместить в папку…', run: () => moveToDir(node) });
      if (i > 0) items.push({ label: 'Выше', run: () => reorder(node, -1) });
      if (i >= 0 && i < sibs.length - 1) items.push({ label: 'Ниже', run: () => reorder(node, 1) });
      items.push('-');
    }
    items.push({ label: 'Скопировать путь', run: () => copy(node.path) }, '-', { label: 'Удалить в корзину…', danger: true, run: () => removeNode(node) });
  }
  items.push('-', allItem);
  showMenu(x, y, items);
}

// ---------- действия редактора ----------
/** Ctrl+K — то же окно «Ссылка». */
function linkFile() { return insertLink(); }
/**
 * Окно «Ссылка»: текст и «адрес или файл» — набранное ищется среди файлов проекта, адрес вставляется как есть.
 * Курсор на готовой ссылке — окно правит её; пустой адрес снимает ссылку, оставляя текст.
 */
async function insertLink() {
  const t = docTab();
  if (!t) return;
  const cur = t.ed.linkInfo();
  const v = await linkDialog({
    title: cur.exists ? 'Изменить ссылку' : 'Ссылка', okLabel: cur.exists ? 'Сохранить' : 'Вставить',
    text: cur.text, href: cur.href, exists: cur.exists, files: tree.files().filter((n) => n.path !== t.path),
  });
  if (!v) return t.ed.focus();
  if (v.file) return t.ed.cmd('setLink', v.text || v.file.title, linkTo(t.path, v.file.path), cur.from, cur.to, cur.tail);
  const href = webHref(v.href);
  t.ed.cmd('setLink', v.text || href || cur.text, href, cur.from, cur.to, cur.tail);
}
async function gotoFile() {
  if (!S.project) return;
  const f = await pickFile({ title: 'Перейти к файлу', files: tree.files() });
  if (f) { tree.reveal(f.path); await openFile(f.path); }
}
async function insertTable() {
  const t = docTab();
  if (!t) return;
  const v = await formDialog({ title: 'Таблица', okLabel: 'Вставить', fields: [{ name: 'cols', label: 'Столбцов', value: '3', type: 'number' }, { name: 'rows', label: 'Строк', value: '2', type: 'number' }] });
  if (v) t.ed.cmd('table', Math.min(12, Math.max(1, Number(v.cols) || 3)), Math.min(50, Math.max(1, Number(v.rows) || 2)));
}
/** Щелчок по ссылке (в «Разметке» — Ctrl+щелчок): файл проекта открывается во вкладке, адрес в интернете — в новой вкладке браузера. */
function openLink(t, url) {
  url = url.replace(/^<|>$/g, '');
  if (url.startsWith('wiki:')) {
    // [[имя]] или [[папка/имя]]: файл ищется по имени на диске, сначала в папке документа, потом ближайший к корню
    const name = url.slice(5).split('#')[0].trim().replace(/\.md$/i, '').toLowerCase(), here = dirname(t.path);
    const found = tree.files().filter((f) => { const p = f.path.replace(/\.md$/i, '').toLowerCase(); return p === name || p.endsWith(`/${name}`); })
      .sort((a, b) => (dirname(b.path) === here) - (dirname(a.path) === here) || a.path.split('/').length - b.path.split('/').length)[0];
    if (found) { tree.reveal(found.path); openFile(found.path); } else toast(`По ссылке нет файла: ${name}`, true);
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) { if (/^https?:/i.test(url)) window.open(url, '_blank', 'noopener'); return; }
  let rel = url.split(/[#?]/)[0];
  if (!rel) return;
  try { rel = decodeURI(rel); } catch { /* оставляем как есть */ }
  const target = normalize(dirname(t.path) ? `${dirname(t.path)}/${rel}` : rel);
  if (tree.node(target)?.type === 'file') { tree.reveal(target); openFile(target); } else toast(`По ссылке нет файла: ${target}`, true);
}
/** Адрес картинки документа на сервере mdhub; null — картинка не из проекта (из интернета не грузим). */
function imageUrl(t, src) {
  src = src.replace(/^<|>$/g, '');
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) return null;
  let rel = src.split(/[#?]/)[0];
  if (!rel) return null;
  try { rel = decodeURI(rel); } catch { /* оставляем как есть */ }
  const target = normalize(dirname(t.path) ? `${dirname(t.path)}/${rel}` : rel);
  return `/files/${encodeURIComponent(S.project)}/${target.split('/').map(encodeURIComponent).join('/')}`;
}
// ---------- вставка картинок: кнопкой из файла и из буфера обмена ----------
const IMAGE_MAX = 15 * 1024 * 1024;
const toBase64 = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
  r.onerror = () => reject(new Error(`Не удалось прочитать файл «${file.name}».`));
  r.readAsDataURL(file);
});
/** Положить файл картинки в папку img рядом с документом; возвращает адрес для ссылки из этого документа. */
async function uploadImage(t, file) {
  if (file.size > IMAGE_MAX) throw new Error(`Картинка «${file.name}» больше 15 МБ.`);
  return linkTo(t.path, (await api.image(S.project, t.path, file.name, await toBase64(file))).path);
}
/**
 * Положить картинки в папку img рядом с документом и вставить их разметку на место курсора (или в ячейку таблицы).
 * block — вставить отдельным абзацем, даже одну.
 */
async function insertImages(t, files, block = false) {
  const project = S.project, marks = [];
  setStatus('Загрузка картинки…');
  for (const file of files) {
    try {
      // подпись — исходное имя файла; у картинки из буфера имени нет
      const own = file.name.replace(/\.[^.]+$/, '').replace(/[\[\]\\|\s]+/g, ' ').trim();
      marks.push(`![${/^(image|изображение)$/i.test(own) ? '' : own}](${await uploadImage(t, file)})`);
    } catch (e) { fail(e); }
  }
  setStatus('');
  if (project !== S.project || !S.tabs.includes(t)) return;
  if (marks.length) t.ed.cmd(block ? 'block' : 'insert', marks.join('\n\n')); else t.ed.focus();
}
const imageInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml', hidden: true });
document.body.append(imageInput);
/** Окно выбора файлов картинок: список файлов (пустой, если выбор отменён). */
function pickImages(multiple) {
  return new Promise((resolve) => {
    imageInput.multiple = multiple;
    imageInput.onchange = () => { const files = [...imageInput.files]; imageInput.value = ''; resolve(files); };
    imageInput.oncancel = () => resolve([]);
    imageInput.click();
  });
}
// ---------- действия над картинкой в тексте (кнопки появляются по щелчку на ней) ----------
const imageCaption = (alt) => formDialog({
  title: 'Подпись картинки', okLabel: 'Сохранить',
  fields: [{ name: 'alt', label: 'Подпись', value: alt, hint: 'Видна при наведении на картинку и вместо неё, если файла нет. Можно оставить пустой.' }],
}).then((v) => (v ? v.alt : null));
/** Выбрать другой файл для картинки: кладётся в img, возвращается новый адрес (null — отмена или ошибка). */
async function replaceImage(t) {
  const [file] = await pickImages(false);
  if (!file) return null;
  setStatus('Загрузка картинки…');
  try { return await uploadImage(t, file); } catch (e) { fail(e); return null; } finally { setStatus(''); }
}

const toolbar = buildToolbar($('#toolbar'), (name, ...args) => tab()?.ed.cmd(name, ...args), {
  linkFile,
  link: insertLink,
  table: insertTable,
  image: async () => { const t = docTab(); if (!t) return; const files = await pickImages(true); if (files.length) insertImages(t, files); },
  toc: () => { const t = docTab(); if (t) insertToc(tree.node(dirname(t.path))); },
  // «Проверка орфографии» — та же настройка, что в «Настройках»: включена — проверяются все документы, кнопка горит
  spell: OWN_SPELL ? {
    shown: () => prefs.spell,
    toggle: async () => {
      const t = docTab();
      setPref('spell', !prefs.spell); // редакторы включают или выключают проверку сами (событие mdhub:settings)
      if (prefs.spell && t) {
        try {
          const r = await t.ed.spellCheck(true);
          if (r) toast(r.errors ? `Ошибок: ${r.errors} (разных слов: ${r.words}). Правый щелчок по подчёркнутому слову — варианты` : 'Ошибок не найдено');
        } catch (e) { fail(e); }
      }
      t?.ed.focus();
    },
  } : null,
  marks: editorKind === 'codemirror' ? {
    shown: () => !hideMarks,
    toggle: () => { hideMarks = !hideMarks; localStorage.setItem('mdhub:marks', hideMarks ? 'hidden' : 'shown'); for (const t of S.tabs) t.ed.setMarks(hideMarks); tab()?.ed.focus(); },
  } : null,
});

// ---------- поиск по тексту проекта (задача 23): левая панель «Структура / Поиск» ----------
let leftMode = 'tree';
const finder = createFindPanel($('#find'), {
  search: (q) => api.search(S.project, q),
  titleOf: (p) => tree.node(p)?.title ?? stem(basename(p)),
  files: () => tree.files(),
  escape: () => { setLeft('tree'); tab()?.ed.focus(); },
  open: async (path, hit, q) => {
    await openFile(path);
    const t = tab(path);
    if (!t || !hit) return;
    // текст могли поправить после поиска — найденное ищется рядом со строкой из результата
    const r = locate(t.ed.value, q, hit.line, hit.col);
    if (r) t.ed.select(r.from, r.to); else toast('Совпадения в файле уже нет — повторите поиск.');
  },
});
function setLeft(mode) {
  leftMode = mode;
  $('#tree').hidden = mode !== 'tree';
  $('#find').hidden = mode !== 'find';
  $('#mode-tree').classList.toggle('on', mode === 'tree');
  $('#mode-find').classList.toggle('on', mode === 'find');
  $('#mode-tree').setAttribute('aria-selected', String(mode === 'tree'));
  $('#mode-find').setAttribute('aria-selected', String(mode === 'find'));
}
/** Ctrl+Shift+F: панель поиска; выделенное в документе (одной строкой) — в поле. */
function openFind() {
  if (!S.project) return;
  setLeft('find');
  showTree(true);
  finder.focus(docTab()?.ed.selectedText?.trim());
}
$('#mode-tree').onclick = () => setLeft('tree');
$('#mode-find').onclick = () => openFind();

// ---------- события ----------
$('#btn-new-file').onclick = () => S.project && newItem('file');
$('#btn-new-dir').onclick = () => S.project && newItem('dir');
$('#btn-all-files').onclick = () => setShowAll(!showAll);
$('#btn-all-files').classList.toggle('on', showAll);
$('#btn-goto').onclick = gotoFile;
$('#btn-settings').onclick = () => settings();
addEventListener('mdhub:settings', () => renderStatus()); // кнопка «Орфография» на панели — следом за настройкой
applySettings();
/** Окно «Настройки»; на ПК (MDhub.exe собран) — ещё и языки словаря: ими проверяет кнопка «Орфография», их же ctl.mjs пишет в профиль Edge окна. */
async function settings() {
  let win = null;
  if (CONFIG.mode === 'local' && CONFIG.spell) {
    const st = await api.windowSpell().catch(() => null);
    if (st) win = { langs: st.langs, apply: (langs) => api.setWindowSpell(langs) };
  }
  openSettings(win);
}
// узкий экран: все открытые вкладки списком (полоса вкладок прокручивается, и часть их не видна)
$('#btn-tabs').onclick = (e) => {
  const b = e.currentTarget.getBoundingClientRect();
  showMenu(b.right, b.bottom + 4, [
    ...S.tabs.map((t) => ({ label: `${t.path === S.active ? '● ' : ''}${t.dirty ? '* ' : ''}${t.title}`, run: () => activate(t.path) })),
    '-',
    { label: 'Закрыть текущую', run: () => S.active && closeTab(S.active) },
    { label: 'Закрыть остальные', run: async () => { for (const t of S.tabs.filter((x) => x.path !== S.active)) await closeTab(t.path); } },
    { label: 'Закрыть все', run: async () => { for (const t of [...S.tabs]) await closeTab(t.path); } },
  ]);
};
$('#btn-tree').onclick = () => showTree($('#app').classList.contains('no-tree'));
// узкий экран: структура — выезжающая панель; открыть — плашкой у левого края (щелчок или смахивание вправо),
// закрыть — плашкой у её правого края, щелчком по затемнению или смахиванием влево
$('#rail').onclick = () => showTree(true);
$('#left-close').onclick = () => showTree(false);
$('#main').addEventListener('click', (e) => { if (e.target === $('#main') && narrow()) showTree(false); });
swipe($('#rail'), (dx) => dx > 24 && showTree(true));
swipe($('#left'), (dx, dy) => dx < -50 && Math.abs(dx) > Math.abs(dy) * 1.5 && showTree(false));
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 's' || k === 'ы') { e.preventDefault(); const t = tab(); if (t) save(t); }
  else if (k === 'p' || k === 'з') { e.preventDefault(); gotoFile(); }
  else if (e.shiftKey && (k === 'f' || k === 'а')) { e.preventDefault(); openFind(); }
  else if (k === ',' || k === 'б') { e.preventDefault(); settings(); }
});
addEventListener('keydown', (e) => { if (e.altKey && (e.key.toLowerCase() === 'w' || e.key.toLowerCase() === 'ц') && S.active) { e.preventDefault(); closeTab(S.active); } });
// файл, брошенный мышью мимо редактора, браузер открыл бы вместо mdhub; над редактором показываем, что его примут
for (const type of ['dragover', 'drop']) addEventListener(type, (e) => {
  if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
  e.preventDefault();
  if (type === 'dragover') e.dataTransfer.dropEffect = e.target.closest?.('.ed') ? 'copy' : 'none';
});
addEventListener('focus', poll);
document.addEventListener('visibilitychange', () => (document.hidden ? flushAll() : poll()));
addEventListener('beforeunload', (e) => { if (S.tabs.some((t) => t.dirty)) { flushAll(); e.preventDefault(); } });
setInterval(poll, POLL_MS);
if (narrow()) showTree(false);

// для проверки агентом из консоли страницы
window.__mdhub = { state: S, tab, tree, editorKind, openFile, save, poll };

// окно MDhub для Windows: ?project=&file= — открыть файл (так окно открывается из Проводника); файлы для уже открытого
// окна сервер копит в /api/inbox, окно забирает их, когда его выводят вперёд, и раз в несколько секунд. Забирает только
// окно MDhub (ctl.mjs открывает его с ?window=1, метка живёт в sessionStorage), а не вкладка браузера с тем же адресом
const isWindow = () => sessionStorage.getItem('mdhub:window') === '1';
async function openFrom({ project, file, added, title }) {
  if (added) toast(`Папка подключена как проект «${title ?? project}»`);
  if (added || project !== S.project) await loadProjects(project);
  if (file && S.project === project) { if (tree.node(file)) await openFile(file); else toast(`Файла нет в структуре: ${file}`, true); }
}
let inboxBusy = false;
async function checkInbox() {
  if (CONFIG.mode !== 'local' || !isWindow() || inboxBusy) return;
  inboxBusy = true;
  try { for (const x of (await api.inbox()).items) await openFrom(x); } catch { /* сервер недоступен — в следующий раз */ } finally { inboxBusy = false; }
}
async function boot() {
  const q = new URLSearchParams(location.search), project = q.get('project');
  if (q.get('window')) sessionStorage.setItem('mdhub:window', '1');
  if (location.search) history.replaceState(null, '', location.pathname);
  if (!project) return loadProjects();
  await loadProjects(project);
  await openFrom({ project, file: q.get('file'), added: false });
  if (q.get('added')) toast(`Папка подключена как проект «${projectTitle()}»`);
}
// окно сообщает серверу, развёрнуто ли оно: при следующем запуске ctl.mjs откроет его так же (Edge это не запоминает)
// Сразу, без таймера: окно позади других Edge усыпляет, и отложенный вызов не доходил. Запрос — только когда состояние
// сменилось; при закрытии окна — ещё раз, keepalive (успеет уйти, когда страница уже закрывается)
let lastMax = null;
function reportWindow(e) {
  if (CONFIG.mode !== 'local' || !isWindow()) return;
  // развёрнутое окно (и во весь экран по F11) занимает всю ширину рабочей области. Смотрим innerWidth: у развёрнутого
  // окна --app Edge в outerWidth/outerHeight отдаёт прежний, не развёрнутый размер. Обычное окно во всю ширину не
  // дотягивает до неё на рамки (16px)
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
