// Работа с файлами проекта: дерево, манифесты .kb.json, чтение и запись md, создание, перемещение, корзина.
// Названия и порядок живут в .kb.json каждой папки; сами .md о структуре ничего не хранят.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { slugify, isSlug, uniqueSlug } from '../public/js/shared/slug.js';
import { dirname, basename, stem, isInside } from '../public/js/shared/paths.js';
import { rewriteLinks } from '../public/js/shared/links.js';
import { searchDocs } from '../public/js/shared/search.js';

export const MANIFEST = '.kb.json';
export const TRASH = '.mdhub_trash';

export class HubError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const bad = (msg) => new HubError(400, msg);

// ---------- пути ----------
const BAD_SEG = /[\\/:*?"<>|\x00-\x1f]/;
/** Абсолютный путь по относительному; наружу из корня и в скрытые папки не пускает. */
export function resolveIn(root, rel) {
  if (typeof rel !== 'string') throw bad('Путь не задан.');
  if (rel === '') return root;
  const segs = rel.split('/');
  for (const s of segs) {
    if (!s || s === '.' || s === '..' || s.startsWith('.') || BAD_SEG.test(s) || s.endsWith(' ') || s.endsWith('.')) throw bad(`Недопустимый путь: ${rel}`);
  }
  const abs = path.join(root, ...segs);
  if (!abs.startsWith(root + path.sep)) throw bad(`Путь вне проекта: ${rel}`);
  return abs;
}
const isMd = (name) => /\.md$/i.test(name);
const hashOf = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);

// ---------- манифест ----------
export function readManifest(dirAbs) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dirAbs, MANIFEST), 'utf8'));
    return {
      title: typeof m.title === 'string' && m.title ? m.title : undefined,
      order: Array.isArray(m.order) ? m.order.filter((x) => typeof x === 'string') : [],
      titles: m.titles && typeof m.titles === 'object' ? Object.fromEntries(Object.entries(m.titles).filter(([, v]) => typeof v === 'string' && v)) : {},
    };
  } catch { return { title: undefined, order: [], titles: {} }; }
}
function writeAtomic(abs, data) {
  const tmp = `${abs}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, abs);
}
export function writeManifest(dirAbs, m) {
  const file = path.join(dirAbs, MANIFEST);
  const names = new Set(fs.readdirSync(dirAbs));
  const order = [...new Set(m.order)].filter((n) => names.has(n));
  const titles = {};
  for (const n of [...order, ...Object.keys(m.titles).sort()]) if (m.titles[n] && names.has(n) && !(n in titles)) titles[n] = m.titles[n];
  const out = {};
  if (m.title) out.title = m.title;
  if (order.length) out.order = order;
  if (Object.keys(titles).length) out.titles = titles;
  if (!Object.keys(out).length) { fs.rmSync(file, { force: true }); return; }
  writeAtomic(file, JSON.stringify(out, null, 2) + '\n');
}

// ---------- дерево ----------
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
// all — «Показывать все файлы»: папки без md (с пометкой extra) и прочие файлы (type 'asset') тоже попадают в дерево
function scan(root, rel, all) {
  const abs = rel ? path.join(root, ...rel.split('/')) : root;
  const man = readManifest(abs);
  const items = [];
  let other = 0;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      const sub = scan(root, childRel, all);
      if (sub.visible) items.push(sub.node);
      else if (all) { sub.node.extra = true; items.push(sub.node); other++; } else other++;
    } else if (e.isFile() && isMd(e.name)) {
      items.push({ type: 'file', name: e.name, path: childRel, title: man.titles[e.name] ?? stem(e.name), titled: e.name in man.titles });
    } else {
      if (all && e.isFile()) items.push({ type: 'asset', name: e.name, path: childRel, title: e.name, titled: true });
      other++;
    }
  }
  const pos = new Map(man.order.map((n, i) => [n, i]));
  const rank = { dir: 0, file: 1, asset: 2 };
  items.sort((a, b) => {
    if ((a.type === 'asset') !== (b.type === 'asset')) return a.type === 'asset' ? 1 : -1; // прочие файлы — всегда в конце папки
    const pa = pos.has(a.name) ? pos.get(a.name) : Infinity, pb = pos.has(b.name) ? pos.get(b.name) : Infinity;
    if (pa !== pb) return pa - pb;
    if (a.type !== b.type) return rank[a.type] - rank[b.type];
    return collator.compare(a.title, b.title);
  });
  const name = rel ? basename(rel) : '';
  return {
    node: { type: 'dir', name, path: rel, title: man.title ?? name, titled: !!man.title, children: items },
    // папка с одними картинками и прочим не-md в дереве не нужна; пустая и названная — нужна
    visible: items.some((c) => c.type !== 'asset' && !c.extra) || other === 0 || !!man.title,
  };
}
export function tree(root, { all = false } = {}) {
  const node = scan(root, '', all).node;
  return { tree: node, rev: hashOf(Buffer.from(JSON.stringify(node))) };
}

// ---------- документы ----------
export function readDoc(root, rel) {
  if (!isMd(rel)) throw bad('Открываются только файлы .md.');
  const abs = resolveIn(root, rel);
  let buf;
  try { buf = fs.readFileSync(abs); } catch { throw new HubError(404, `Файла нет: ${rel}`); }
  const text = buf.toString('utf8').replace(/^﻿/, '');
  return { path: rel, content: text.replace(/\r\n?/g, '\n'), hash: hashOf(buf), eol: /\r\n/.test(text) ? 'CRLF' : 'LF' };
}
export function statDoc(root, rel) {
  try { return hashOf(fs.readFileSync(resolveIn(root, rel))); } catch { return null; }
}
/** Запись с проверкой версии. Переводы строк и BOM остаются как в файле на диске; без изменений файл не трогаем. */
export function writeDoc(root, rel, content, baseHash) {
  if (!isMd(rel)) throw bad('Сохраняются только файлы .md.');
  if (typeof content !== 'string') throw bad('Нет содержимого.');
  const abs = resolveIn(root, rel);
  let cur = null;
  try { cur = fs.readFileSync(abs); } catch { /* файла нет */ }
  if (!cur) throw new HubError(409, 'Файл удалён или перемещён на диске.', { gone: true });
  if (hashOf(cur) !== baseHash) throw new HubError(409, 'Файл изменён на диске после открытия.', { hash: hashOf(cur) });
  const curText = cur.toString('utf8');
  let text = content.replace(/\r\n?/g, '\n');
  if (/\r\n/.test(curText)) text = text.replace(/\n/g, '\r\n');
  if (curText.startsWith('﻿')) text = '﻿' + text;
  const buf = Buffer.from(text, 'utf8');
  if (buf.equals(cur)) return { hash: baseHash, changed: false };
  writeAtomic(abs, buf);
  return { hash: hashOf(buf), changed: true };
}

// ---------- картинки документа ----------
export const IMAGE_MAX = 15 * 1024 * 1024;
/** Расширение картинки по содержимому файла (имени и заявленному типу не верим) или null. */
function imageExt(buf) {
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0x89504e47) return '.png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  const head = buf.subarray(0, 12).toString('latin1');
  if (/^GIF8[79]a/.test(head)) return '.gif';
  if (/^RIFF[\s\S]{4}WEBP/.test(head)) return '.webp';
  const text = buf.subarray(0, 2048).toString('utf8').replace(/^﻿/, '');
  if (/^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(text)) return '.svg';
  return null;
}
/**
 * Положить картинку в папку img рядом с документом. Имя на диске — слаг исходного имени; у картинки из буфера
 * своего имени нет — берётся имя документа. Та же картинка второй раз не записывается: возвращается уже лежащая.
 */
export function saveImage(root, docRel, name, buf) {
  if (!isMd(String(docRel ?? '')) || !fs.existsSync(resolveIn(root, docRel))) throw new HubError(404, `Документа нет: ${docRel}`);
  if (!buf.length) throw bad('Пустой файл.');
  if (buf.length > IMAGE_MAX) throw new HubError(413, 'Картинка больше 15 МБ.');
  const ext = imageExt(buf);
  if (!ext) throw bad('Это не картинка. Вставляются PNG, JPG, GIF, WebP и SVG.');
  const dirRel = dirname(docRel) ? `${dirname(docRel)}/img` : 'img';
  const dirAbs = resolveIn(root, dirRel);
  try { fs.mkdirSync(dirAbs, { recursive: true }); } catch { throw bad(`Не удалось создать папку ${dirRel}.`); }
  const names = fs.readdirSync(dirAbs);
  for (const n of names) {
    if (path.extname(n).toLowerCase() !== ext) continue;
    const abs = path.join(dirAbs, n), st = fs.statSync(abs);
    if (st.isFile() && st.size === buf.length && fs.readFileSync(abs).equals(buf)) return { path: `${dirRel}/${n}`, name: n, reused: true };
  }
  const own = path.parse(basename(String(name ?? '').replace(/\\/g, '/'))).name;
  const generic = !own.trim() || /^(image|изображение|untitled)$/i.test(own.trim());
  const stems = new Set(names.map((n) => path.parse(n).name.toLowerCase()));
  const file = uniqueSlug(slugify(generic ? stem(basename(docRel)) : own), (s) => stems.has(s)) + ext;
  fs.writeFileSync(path.join(dirAbs, file), buf, { flag: 'wx' });
  return { path: `${dirRel}/${file}`, name: file, reused: false };
}

/**
 * Заменить содержимое файла картинки другой картинкой (вкладка картинки, «Заменить»). Путь и имя остаются — ссылки на
 * неё в документах не меняются; поэтому вид картинки должен совпасть с расширением файла (jpg и jpeg — одно и то же).
 */
const sameKind = (a, b) => a.replace('.jpeg', '.jpg') === b.replace('.jpeg', '.jpg');
export function replaceImage(root, rel, buf) {
  const abs = resolveIn(root, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new HubError(404, `Файла нет: ${rel}`);
  const have = path.extname(rel).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(have)) throw bad('Заменять можно только картинки.');
  if (!buf.length) throw bad('Пустой файл.');
  if (buf.length > IMAGE_MAX) throw new HubError(413, 'Картинка больше 15 МБ.');
  const ext = imageExt(buf);
  if (!ext) throw bad('Это не картинка. Подходят PNG, JPG, GIF, WebP и SVG.');
  if (!sameKind(ext, have)) throw bad(`Нужна картинка того же вида, что файл (${have.slice(1).toUpperCase()}), а выбрана ${ext.slice(1).toUpperCase()}: имя файла и ссылки на него остаются прежними.`);
  writeAtomic(abs, buf);
  return { path: rel, hash: hashOf(buf) };
}

// ---------- создание ----------
function takenIn(dirAbs) {
  const stems = new Set(fs.readdirSync(dirAbs).map((n) => stem(n).toLowerCase()));
  return (s) => stems.has(s.toLowerCase());
}
function dirOf(root, dirRel) {
  const abs = resolveIn(root, dirRel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new HubError(404, `Папки нет: ${dirRel || '(корень)'}`);
  return abs;
}
export function suggestSlug(root, dirRel, title) {
  return uniqueSlug(slugify(title), takenIn(dirOf(root, dirRel)));
}
/** Новый файл или папка: название — в манифест, имя на диске — слаг. */
export function create(root, dirRel, { title, kind, slug }) {
  title = String(title ?? '').trim();
  if (!title) throw bad('Введите название.');
  if (kind !== 'file' && kind !== 'dir') throw bad('Неизвестный вид элемента.');
  const dirAbs = dirOf(root, dirRel);
  const taken = takenIn(dirAbs);
  if (slug) {
    if (!isSlug(slug)) throw bad('Слаг: только латиница в нижнем регистре, цифры и «_».');
    if (taken(slug)) throw new HubError(409, `Имя «${slug}» в этой папке занято.`);
  } else slug = uniqueSlug(slugify(title), taken);
  const name = kind === 'file' ? `${slug}.md` : slug;
  const abs = path.join(dirAbs, name);
  const man = readManifest(dirAbs);
  if (kind === 'file') {
    fs.writeFileSync(abs, '', { flag: 'wx' });
    man.titles[name] = title;
  } else {
    fs.mkdirSync(abs);
    writeManifest(abs, { title, order: [], titles: {} });
  }
  if (man.order.length) man.order.push(name);
  writeManifest(dirAbs, man);
  return { path: dirRel ? `${dirRel}/${name}` : name, name, kind };
}

// ---------- поиск по тексту (задача 23) ----------
/** Все md проекта (кроме скрытого и корзины), без учёта регистра и «ё/е»; разбор — shared/search.js. */
export function search(root, query) {
  const docs = allDocs(root).map((p) => {
    let text = '';
    try { text = fs.readFileSync(path.join(root, ...p.split('/')), 'utf8'); } catch { /* файл исчез во время обхода */ }
    return { path: p, text };
  });
  return searchDocs(docs, query);
}

// ---------- названия и порядок ----------
export function setTitle(root, rel, title) {
  title = String(title ?? '').trim();
  const abs = resolveIn(root, rel);
  if (!fs.existsSync(abs)) throw new HubError(404, `Нет такого элемента: ${rel}`);
  if (fs.statSync(abs).isDirectory()) {
    const man = readManifest(abs);
    man.title = title || undefined;
    writeManifest(abs, man);
  } else {
    const parent = path.dirname(abs), name = path.basename(abs);
    const man = readManifest(parent);
    if (title) man.titles[name] = title; else delete man.titles[name];
    writeManifest(parent, man);
  }
}
export function setOrder(root, dirRel, order) {
  if (!Array.isArray(order)) throw bad('Порядок не задан.');
  const abs = dirOf(root, dirRel);
  const man = readManifest(abs);
  man.order = order.filter((x) => typeof x === 'string');
  writeManifest(abs, man);
}

// ---------- перемещение и смена слага ----------
function allDocs(root, rel = '', acc = []) {
  const abs = rel ? path.join(root, ...rel.split('/')) : root;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) allDocs(root, r, acc); else if (e.isFile() && isMd(e.name)) acc.push(r);
  }
  return acc;
}
/**
 * Переместить файл или папку в toDir (возможно, с новым слагом). Ссылки во всех md проекта переписываются.
 * order — полный порядок имён в целевой папке после перемещения (необязательно).
 */
export function move(root, from, toDir, { slug, order } = {}) {
  const fromAbs = resolveIn(root, from);
  if (!from || !fs.existsSync(fromAbs)) throw new HubError(404, `Нет такого элемента: ${from}`);
  const isDir = fs.statSync(fromAbs).isDirectory();
  const toDirAbs = dirOf(root, toDir);
  if (isDir && isInside(toDir, from)) throw bad('Папку нельзя переместить внутрь неё самой.');
  const oldName = basename(from);
  let name = oldName;
  if (slug != null && slug !== stem(oldName)) {
    if (!isSlug(slug)) throw bad('Слаг: только латиница в нижнем регистре, цифры и «_».');
    name = isDir ? slug : `${slug}.md`;
  }
  const to = toDir ? `${toDir}/${name}` : name;
  const sameDir = dirname(from) === toDir;
  if (to !== from) {
    const others = fs.readdirSync(toDirAbs).filter((n) => !(sameDir && n === oldName));
    if (others.some((n) => stem(n).toLowerCase() === stem(name).toLowerCase())) throw new HubError(409, `Имя «${stem(name)}» в целевой папке занято.`);

    // тексты читаем до переноса, пишем после — уже по новым путям
    const docs = allDocs(root).map((p) => ({ old: p, text: fs.readFileSync(path.join(root, ...p.split('/')), 'utf8') }));
    const oldParentAbs = path.dirname(fromAbs);
    const oldMan = readManifest(oldParentAbs);
    const title = oldMan.titles[oldName];

    fs.renameSync(fromAbs, path.join(toDirAbs, name));

    let rewritten = 0;
    for (const d of docs) {
      const now = isInside(d.old, from) ? to + d.old.slice(from.length) : d.old;
      const next = rewriteLinks(d.text, d.old, now, from, to);
      if (next != null) { writeAtomic(path.join(root, ...now.split('/')), next); rewritten++; }
    }

    if (sameDir) {
      if (title) { delete oldMan.titles[oldName]; oldMan.titles[name] = title; }
      oldMan.order = oldMan.order.map((n) => (n === oldName ? name : n));
      if (order) oldMan.order = order.map((n) => (n === oldName ? name : n));
      writeManifest(oldParentAbs, oldMan);
    } else {
      delete oldMan.titles[oldName];
      oldMan.order = oldMan.order.filter((n) => n !== oldName);
      writeManifest(oldParentAbs, oldMan);
      const newMan = readManifest(toDirAbs);
      if (title) newMan.titles[name] = title;
      if (order) newMan.order = order.map((n) => (n === oldName ? name : n));
      else if (newMan.order.length) newMan.order.push(name);
      writeManifest(toDirAbs, newMan);
    }
    return { path: to, rewritten };
  }
  if (order) setOrder(root, toDir, order);
  return { path: to, rewritten: 0 };
}

// ---------- удаление: в корзину проекта ----------
export function remove(root, rel) {
  const abs = resolveIn(root, rel);
  if (!rel || !fs.existsSync(abs)) throw new HubError(404, `Нет такого элемента: ${rel}`);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const dest = path.join(root, TRASH, stamp, ...rel.split('/'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const parentAbs = path.dirname(abs), name = path.basename(abs);
  const man = readManifest(parentAbs);
  if (man.titles[name]) fs.writeFileSync(`${dest}.title.txt`, man.titles[name]);
  fs.renameSync(abs, dest);
  delete man.titles[name];
  man.order = man.order.filter((n) => n !== name);
  writeManifest(parentAbs, man);
  return { trashed: path.relative(root, dest).split(path.sep).join('/') };
}
