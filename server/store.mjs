// Project file operations: tree, .kb.json manifests, reading and writing md, creating, moving, trash.
// Titles and order live in each folder's .kb.json; the .md files themselves store nothing about the structure.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { slugify, isSlug, uniqueSlug } from '../public/js/shared/slug.js';
import { dirname, basename, stem, isInside, freeName, normalize } from '../public/js/shared/paths.js';
import { rewriteLinks, findLinks } from '../public/js/shared/links.js';
import { searchDocs } from '../public/js/shared/search.js';
import { uploadProblem } from '../public/js/shared/upload.js';
import { rewriteFilePaths, parseCanvas } from '../public/js/shared/canvasdoc.js';

export const MANIFEST = '.kb.json';
export const TRASH = '.mdhub_trash';

/** An error for the client. message — English template (translated per request, see server/i18n.mjs), params — its {placeholders}. */
export class HubError extends Error {
  constructor(status, message, extra, params) { super(message); this.status = status; this.extra = extra; this.params = params; }
}
const bad = (msg, params) => new HubError(400, msg, undefined, params);

// ---------- paths ----------
const BAD_SEG = /[\\/:*?"<>|\x00-\x1f]/;
/** Absolute path from a relative one; does not allow escaping the root or entering hidden folders. */
export function resolveIn(root, rel) {
  if (typeof rel !== 'string') throw bad('No path given.');
  if (rel === '') return root;
  const segs = rel.split('/');
  for (const s of segs) {
    if (!s || s === '.' || s === '..' || s.startsWith('.') || BAD_SEG.test(s) || s.endsWith(' ') || s.endsWith('.')) throw bad('Invalid path: {path}', { path: rel });
  }
  const abs = path.join(root, ...segs);
  if (!abs.startsWith(root + path.sep)) throw bad('Path outside the project: {path}', { path: rel });
  return abs;
}
const isMd = (name) => /\.md$/i.test(name);
// files MDhub opens as documents: Markdown, JSON (task 29) and canvases (task 34); links, search and images — only in .md
const isDoc = (name) => /\.(md|json|canvas)$/i.test(name);
const extOf = (name) => (/\.(json|canvas)$/i.exec(name)?.[0].toLowerCase() ?? '.md');
/** A new empty canvas — JSON Canvas 1.0, in the layout canvasdoc.js writes. */
const EMPTY_CANVAS = '{\n\t"nodes":[],\n\t"edges":[]\n}\n';
const hashOf = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);

// ---------- manifest ----------
export function readManifest(dirAbs) {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dirAbs, MANIFEST), 'utf8'));
    return {
      title: typeof m.title === 'string' && m.title ? m.title : undefined,
      order: Array.isArray(m.order) ? m.order.filter((x) => typeof x === 'string') : [],
      titles: m.titles && typeof m.titles === 'object' ? Object.fromEntries(Object.entries(m.titles).filter(([, v]) => typeof v === 'string' && v)) : {},
      favorites: Array.isArray(m.favorites) ? m.favorites.filter((x) => typeof x === 'string' && x) : [],
    };
  } catch { return { title: undefined, order: [], titles: {}, favorites: [] }; }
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
  const favorites = liveFavorites(dirAbs, m.favorites);
  const out = {};
  if (m.title) out.title = m.title;
  if (order.length) out.order = order;
  if (Object.keys(titles).length) out.titles = titles;
  if (favorites.length) out.favorites = favorites;
  if (!Object.keys(out).length) { fs.rmSync(file, { force: true }); return; }
  writeAtomic(file, JSON.stringify(out, null, 2) + '\n');
}

// ---------- favorites: paths from the project root in the root .kb.json («favorites») ----------
const favOk = (p) => typeof p === 'string' && !!p && !p.split('/').some((x) => !x || x === '..' || x.startsWith('.'));
/** Favorites that exist on disk, without repeats. */
function liveFavorites(dirAbs, list = []) {
  const seen = new Set();
  return list.filter((p) => favOk(p) && !seen.has(p) && seen.add(p) && fs.existsSync(path.join(dirAbs, ...p.split('/'))));
}
export function setFavorites(root, list) {
  if (!Array.isArray(list)) throw bad('No list given.');
  const man = readManifest(root);
  man.favorites = list.filter(favOk);
  writeManifest(root, man);
  return { favorites: liveFavorites(root, readManifest(root).favorites) };
}
/** After a move: favorites at «from» or inside it get the new path. */
function moveFavorites(root, from, to) {
  const man = readManifest(root);
  const next = man.favorites.map((p) => (isInside(p, from) ? to + p.slice(from.length) : p));
  if (next.some((p, i) => p !== man.favorites[i])) { man.favorites = next; writeManifest(root, man); }
  return man.favorites;
}
/** After a deletion: the root manifest drops favorites that are gone. */
function pruneFavorites(root) {
  const man = readManifest(root);
  if (liveFavorites(root, man.favorites).length !== man.favorites.length) writeManifest(root, man);
}

// ---------- tree ----------
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
// all — «Показывать все файлы» ("Show all files"): folders without md (marked extra) and other files (type 'asset') also
// go into the tree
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
    } else if (e.isFile() && isDoc(e.name)) {
      items.push({ type: 'file', name: e.name, path: childRel, title: man.titles[e.name] ?? stem(e.name), titled: e.name in man.titles });
    } else {
      if (all && e.isFile()) items.push({ type: 'asset', name: e.name, path: childRel, title: e.name, titled: true });
      other++;
    }
  }
  const pos = new Map(man.order.map((n, i) => [n, i]));
  const rank = { dir: 0, file: 1, asset: 2 };
  items.sort((a, b) => {
    if ((a.type === 'asset') !== (b.type === 'asset')) return a.type === 'asset' ? 1 : -1; // other files always go at the end of the folder
    const pa = pos.has(a.name) ? pos.get(a.name) : Infinity, pb = pos.has(b.name) ? pos.get(b.name) : Infinity;
    if (pa !== pb) return pa - pb;
    if (a.type !== b.type) return rank[a.type] - rank[b.type];
    return collator.compare(a.title, b.title);
  });
  const name = rel ? basename(rel) : '';
  return {
    node: { type: 'dir', name, path: rel, title: man.title ?? name, titled: !!man.title, children: items },
    // a folder with only images and other non-md files is not needed in the tree; an empty folder with a title is
    visible: items.some((c) => c.type !== 'asset' && !c.extra) || other === 0 || !!man.title,
  };
}
export function tree(root, { all = false } = {}) {
  const node = scan(root, '', all).node;
  const favorites = liveFavorites(root, readManifest(root).favorites);
  if (favorites.length) node.favorites = favorites;
  return { tree: node, rev: hashOf(Buffer.from(JSON.stringify(node))) };
}

// ---------- documents ----------
export function readDoc(root, rel) {
  if (!isDoc(rel)) throw bad('Only .md, .json and .canvas files can be opened.');
  return readAt(resolveIn(root, rel), rel);
}
/** A document by its absolute path; shown — its path for the client and the messages. */
export function readAt(abs, shown) {
  if (!isDoc(abs)) throw bad('Only .md, .json and .canvas files can be opened.');
  const rel = shown;
  let buf;
  try { buf = fs.readFileSync(abs); } catch { throw new HubError(404, 'File not found: {path}', undefined, { path: rel }); }
  const text = buf.toString('utf8').replace(/^﻿/, '');
  return { path: rel, content: text.replace(/\r\n?/g, '\n'), hash: hashOf(buf), eol: /\r\n/.test(text) ? 'CRLF' : 'LF' };
}
export function statDoc(root, rel) {
  try { return statAt(resolveIn(root, rel)); } catch { return null; }
}
export function statAt(abs) {
  try { return hashOf(fs.readFileSync(abs)); } catch { return null; }
}
/** Write with a version check. Line endings and BOM stay as in the file on disk; an unchanged file is not touched. */
export function writeDoc(root, rel, content, baseHash) {
  if (!isDoc(rel)) throw bad('Only .md, .json and .canvas files can be saved.');
  const { before, ...r } = writeAt(resolveIn(root, rel), content, baseHash);
  if (!r.changed) return r;
  return { ...r, ...imagesAfterSave(root, rel, before, content.replace(/\r\n?/g, '\n')) };
}
/**
 * Writing by the absolute path, without a project: the version check, line endings and BOM — as in writeDoc; before —
 * the text that was on disk (the image cleanup of a project compares it with the new one).
 */
export function writeAt(abs, content, baseHash) {
  if (!isDoc(abs)) throw bad('Only .md, .json and .canvas files can be saved.');
  if (typeof content !== 'string') throw bad('No content.');
  let cur = null;
  try { cur = fs.readFileSync(abs); } catch { /* no file */ }
  if (!cur) throw new HubError(409, 'The file was deleted or moved on disk.', { gone: true });
  if (hashOf(cur) !== baseHash) throw new HubError(409, 'The file was changed on disk after it was opened.', { hash: hashOf(cur) });
  const curText = cur.toString('utf8');
  let text = content.replace(/\r\n?/g, '\n');
  if (/\r\n/.test(curText)) text = text.replace(/\n/g, '\r\n');
  if (curText.startsWith('﻿')) text = '﻿' + text;
  const buf = Buffer.from(text, 'utf8');
  if (buf.equals(cur)) return { hash: baseHash, changed: false };
  writeAtomic(abs, buf);
  return { hash: hashOf(buf), changed: true, before: curText.replace(/^﻿/, '').replace(/\r\n?/g, '\n') };
}

// ---------- document images ----------
export const IMAGE_MAX = 15 * 1024 * 1024;
/** Image extension by the file contents (the name and the declared type are not trusted), or null. */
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
 * Put an image into the img folder next to the document (md or canvas). The name on disk is the slug of the original name; a clipboard
 * image has no name of its own, so the document name is used. The same image is not written twice: the existing one is
 * returned.
 */
export function saveImage(root, docRel, name, buf) {
  if (!/\.(md|canvas)$/i.test(String(docRel ?? '')) || !fs.existsSync(resolveIn(root, docRel))) throw new HubError(404, 'Document not found: {path}', undefined, { path: docRel });
  const dirRel = dirname(docRel) ? `${dirname(docRel)}/img` : 'img';
  resolveIn(root, dirRel);
  const r = saveImageNear(resolveIn(root, docRel), dirRel, name, buf);
  return { path: `${dirRel}/${r.name}`, ...r };
}
/** saveImage by the absolute path of the document (md or canvas), without a project; shownDir — its img folder for messages. */
export function saveImageNear(docAbs, shownDir, name, buf) {
  if (!/\.(md|canvas)$/i.test(docAbs) || !fs.existsSync(docAbs)) throw new HubError(404, 'Document not found: {path}', undefined, { path: docAbs });
  if (!buf.length) throw bad('Empty file.');
  if (buf.length > IMAGE_MAX) throw new HubError(413, 'The image is larger than 15 MB.');
  const ext = imageExt(buf);
  if (!ext) throw bad('This is not an image. PNG, JPG, GIF, WebP and SVG can be inserted.');
  const dirAbs = path.join(path.dirname(docAbs), 'img');
  try { fs.mkdirSync(dirAbs, { recursive: true }); } catch { throw bad('Could not create the folder {path}.', { path: shownDir }); }
  const names = fs.readdirSync(dirAbs);
  for (const n of names) {
    if (path.extname(n).toLowerCase() !== ext) continue;
    const abs = path.join(dirAbs, n), st = fs.statSync(abs);
    if (st.isFile() && st.size === buf.length && fs.readFileSync(abs).equals(buf)) return { name: n, reused: true };
  }
  const own = path.parse(basename(String(name ?? '').replace(/\\/g, '/'))).name;
  const generic = !own.trim() || /^(image|изображение|untitled)$/i.test(own.trim());
  const stems = new Set(names.map((n) => path.parse(n).name.toLowerCase()));
  const file = uniqueSlug(slugify(generic ? stem(path.basename(docAbs)) : own), (s) => stems.has(s)) + ext;
  fs.writeFileSync(path.join(dirAbs, file), buf, { flag: 'wx' });
  return { name: file, reused: false };
}

/**
 * Replace the contents of an image file with another image (image tab, «Заменить» / "Replace"). The path and name stay,
 * so links to it in documents do not change; hence the image type must match the file extension (jpg and jpeg are the
 * same).
 */
const sameKind = (a, b) => a.replace('.jpeg', '.jpg') === b.replace('.jpeg', '.jpg');
export function replaceImage(root, rel, buf) {
  return replaceImageAt(resolveIn(root, rel), rel, buf);
}
/** replaceImage by the absolute path; rel — the path the client knows (it comes back in the reply). */
export function replaceImageAt(abs, rel, buf) {
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) throw new HubError(404, 'File not found: {path}', undefined, { path: rel });
  const have = path.extname(rel).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(have)) throw bad('Only images can be replaced.');
  if (!buf.length) throw bad('Empty file.');
  if (buf.length > IMAGE_MAX) throw new HubError(413, 'The image is larger than 15 MB.');
  const ext = imageExt(buf);
  if (!ext) throw bad('This is not an image. PNG, JPG, GIF, WebP and SVG are accepted.');
  if (!sameKind(ext, have)) throw bad('The image must be of the same type as the file ({have}), but {ext} was chosen: the file name and links to it stay the same.', { have: have.slice(1).toUpperCase(), ext: ext.slice(1).toUpperCase() });
  writeAtomic(abs, buf);
  return { path: rel, hash: hashOf(buf) };
}

// ---------- transfer of files and folders into the project (task 31) ----------
/**
 * Put a file (buf) or a folder (buf = null) at rel exactly under its own name — no slug, nothing renamed. Missing parent
 * folders are created; an existing file is never overwritten (409). What may be transferred — shared/upload.js.
 */
export function upload(root, rel, buf) {
  const abs = resolveIn(root, String(rel ?? ''));
  if (!rel) throw bad('No path given.');
  const segs = rel.split('/');
  segs.forEach((s, i) => {
    const p = uploadProblem(s, { dir: buf == null || i < segs.length - 1, size: i === segs.length - 1 ? buf?.length ?? 0 : 0 });
    // the dialog has already explained the reason for each item; here — only a refusal of a bypassing request
    if (p) throw new HubError(p.msg === 'Larger than 15 MB' ? 413 : 400, 'This cannot be transferred to the project: {path}', undefined, { path: rel });
  });
  if (buf == null) {
    if (fs.existsSync(abs) && !fs.statSync(abs).isDirectory()) throw new HubError(409, 'A file with this name already exists: {path}', undefined, { path: rel });
    fs.mkdirSync(abs, { recursive: true });
    return { path: rel, dir: true };
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  try { fs.writeFileSync(abs, buf, { flag: 'wx' }); } catch (e) {
    if (e.code === 'EEXIST') throw new HubError(409, 'Already in the project: {path}', undefined, { path: rel });
    throw e;
  }
  return { path: rel, size: buf.length };
}
/** Which of the paths already exist in the project — the transfer dialog marks such files. */
export function existing(root, paths) {
  return (Array.isArray(paths) ? paths : []).filter((p) => { try { return fs.existsSync(resolveIn(root, String(p))); } catch { return false; } });
}

// ---------- creation ----------
function takenIn(dirAbs) {
  const stems = new Set(fs.readdirSync(dirAbs).map((n) => stem(n).toLowerCase()));
  return (s) => stems.has(s.toLowerCase());
}
function dirOf(root, dirRel) {
  const abs = resolveIn(root, dirRel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) {
    throw dirRel ? new HubError(404, 'Folder not found: {path}', undefined, { path: dirRel }) : new HubError(404, 'The project root folder is missing.');
  }
  return abs;
}
export function suggestSlug(root, dirRel, title) {
  return uniqueSlug(slugify(title), takenIn(dirOf(root, dirRel)));
}
/** New file or folder: the title goes to the manifest, the name on disk is the slug. */
export function create(root, dirRel, { title, kind, slug, format }) {
  title = String(title ?? '').trim();
  if (!title) throw bad('Enter a title.');
  if (kind !== 'file' && kind !== 'dir') throw bad('Unknown item kind.');
  const dirAbs = dirOf(root, dirRel);
  const taken = takenIn(dirAbs);
  if (slug) {
    if (!isSlug(slug)) throw bad('Slug: only lowercase Latin letters, digits and "_".');
    if (taken(slug)) throw new HubError(409, 'The name "{name}" is already taken in this folder.', undefined, { name: slug });
  } else slug = uniqueSlug(slugify(title), taken);
  // a data file (task 29) — an empty object; a canvas (task 34) — no nodes and edges
  const ext = kind === 'file' ? ({ json: '.json', canvas: '.canvas' })[format] ?? '.md' : '';
  const name = `${slug}${ext}`;
  const abs = path.join(dirAbs, name);
  const man = readManifest(dirAbs);
  if (kind === 'file') {
    fs.writeFileSync(abs, ext === '.json' ? '{}\n' : ext === '.canvas' ? EMPTY_CANVAS : '', { flag: 'wx' });
    man.titles[name] = title;
  } else {
    fs.mkdirSync(abs);
    writeManifest(abs, { title, order: [], titles: {} });
  }
  if (man.order.length) man.order.push(name);
  writeManifest(dirAbs, man);
  return { path: dirRel ? `${dirRel}/${name}` : name, name, kind };
}

// ---------- text search (task 23) ----------
/** All md files of the project (except hidden ones and trash), case-insensitive, Cyrillic yo (U+0451) = ye (U+0435);
 * parsing — shared/search.js. */
export function search(root, query) {
  const docs = allDocs(root).map((p) => {
    let text = '';
    try { text = fs.readFileSync(path.join(root, ...p.split('/')), 'utf8'); } catch { /* file disappeared during the walk */ }
    return { path: p, text };
  });
  return searchDocs(docs, query);
}

// ---------- titles and order ----------
export function setTitle(root, rel, title) {
  title = String(title ?? '').trim();
  const abs = resolveIn(root, rel);
  if (!fs.existsSync(abs)) throw new HubError(404, 'No such item: {path}', undefined, { path: rel });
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
  if (!Array.isArray(order)) throw bad('No order given.');
  const abs = dirOf(root, dirRel);
  const man = readManifest(abs);
  man.order = order.filter((x) => typeof x === 'string');
  writeManifest(abs, man);
}

// ---------- moving and slug change ----------
function allDocs(root, rel = '', acc = [], test = isMd) {
  const abs = rel ? path.join(root, ...rel.split('/')) : root;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) allDocs(root, r, acc, test); else if (e.isFile() && test(e.name)) acc.push(r);
  }
  return acc;
}
/**
 * Move a file or folder into toDir (possibly with a new slug). Links in all md files of the project are rewritten, and
 * file cards in canvases (task 34) get the new path.
 * order — the full order of names in the target folder after the move (optional).
 */
/**
 * free — the name is taken in toDir: instead of an error take «<name>_2», «_3»… (task 42, a cut pasted onto a duplicate).
 * In order the moved item may be null — then exactly that place is its (the target may hold an item of the same name).
 */
export function move(root, from, toDir, { slug, order, free = false } = {}) {
  const fromAbs = resolveIn(root, from);
  if (!from || !fs.existsSync(fromAbs)) throw new HubError(404, 'No such item: {path}', undefined, { path: from });
  const isDir = fs.statSync(fromAbs).isDirectory();
  const toDirAbs = dirOf(root, toDir);
  if (isDir && isInside(toDir, from)) throw bad('A folder cannot be moved into itself.');
  const oldName = basename(from);
  // other files (images…) have no title and no place in the order of .kb.json
  const inOrder = isDir || isDoc(oldName);
  if (!inOrder) order = undefined;
  let name = oldName;
  if (slug != null && slug !== stem(oldName)) {
    if (!isSlug(slug)) throw bad('Slug: only lowercase Latin letters, digits and "_".');
    name = isDir ? slug : `${slug}${extOf(oldName)}`;
  }
  let to = toDir ? `${toDir}/${name}` : name;
  const sameDir = dirname(from) === toDir;
  const placed = (o) => (o.includes(null) ? o.map((n) => (n === null ? name : n)) : o.map((n) => (n === oldName ? name : n)));
  if (to !== from) {
    const others = fs.readdirSync(toDirAbs).filter((n) => !(sameDir && n === oldName));
    const taken = new Set(others.map((n) => stem(n).toLowerCase()));
    if (taken.has(stem(name).toLowerCase())) {
      if (!free) throw new HubError(409, 'The name "{name}" is already taken in the target folder.', { taken: stem(name) }, { name: stem(name) });
      name = freeName(name, isDir, others);
      to = toDir ? `${toDir}/${name}` : name;
    }

    // texts are read before the move and written after it — already at the new paths
    const docs = allDocs(root).map((p) => ({ old: p, text: fs.readFileSync(path.join(root, ...p.split('/')), 'utf8') }));
    const canvases = allDocs(root, '', [], (n) => /\.canvas$/i.test(n)).map((p) => ({ old: p, text: fs.readFileSync(path.join(root, ...p.split('/')), 'utf8') }));
    const oldParentAbs = path.dirname(fromAbs);
    const oldMan = readManifest(oldParentAbs);
    const title = oldMan.titles[oldName];

    fs.renameSync(fromAbs, path.join(toDirAbs, name));
    // favorites get the new path; the root manifest read before the move must not write the old ones back
    const favorites = moveFavorites(root, from, to);
    if (path.resolve(oldParentAbs) === path.resolve(root)) oldMan.favorites = favorites;

    let rewritten = 0;
    for (const d of docs) {
      const now = isInside(d.old, from) ? to + d.old.slice(from.length) : d.old;
      const next = rewriteLinks(d.text, d.old, now, from, to);
      if (next != null) { writeAtomic(path.join(root, ...now.split('/')), next); rewritten++; }
    }
    for (const c of canvases) {
      const now = isInside(c.old, from) ? to + c.old.slice(from.length) : c.old;
      const next = rewriteFilePaths(c.text, from, to);
      if (next != null) { writeAtomic(path.join(root, ...now.split('/')), next); rewritten++; }
    }

    if (sameDir) {
      if (title) { delete oldMan.titles[oldName]; oldMan.titles[name] = title; }
      oldMan.order = oldMan.order.map((n) => (n === oldName ? name : n));
      if (order) oldMan.order = placed(order);
      writeManifest(oldParentAbs, oldMan);
    } else {
      delete oldMan.titles[oldName];
      oldMan.order = oldMan.order.filter((n) => n !== oldName);
      writeManifest(oldParentAbs, oldMan);
      const newMan = readManifest(toDirAbs);
      if (title) newMan.titles[name] = title;
      if (order) newMan.order = placed(order);
      else if (inOrder && newMan.order.length) newMan.order.push(name);
      writeManifest(toDirAbs, newMan);
    }
    return { path: to, rewritten };
  }
  if (order) setOrder(root, toDir, placed(order));
  return { path: to, rewritten: 0 };
}

// ---------- copying (task 42) ----------
/**
 * Copy a document or a folder (with everything inside) into toDir. The name stays; taken — «<name>_2», «_3»…
 * Links in the copied md are rewritten as on a move of the whole copy: to files inside it — to their copies, to the rest
 * — from the new place; file cards of copied canvases — the same. Titles go along; title — a new title of the copy.
 * order — names of toDir in the new order, the copy's place — null (optional; without it the copy goes to the end).
 */
export function copy(root, from, toDir, { title, order } = {}) {
  const fromAbs = resolveIn(root, from);
  if (!from || !fs.existsSync(fromAbs)) throw new HubError(404, 'No such item: {path}', undefined, { path: from });
  const isDir = fs.statSync(fromAbs).isDirectory();
  if (basename(from).startsWith('.')) throw new HubError(404, 'No such item: {path}', undefined, { path: from });
  const inOrder = isDir || isDoc(basename(from)); // other files (images…) — no title, no place in the order
  const toDirAbs = dirOf(root, toDir);
  if (isDir && isInside(toDir, from)) throw bad('A folder cannot be copied into itself.');
  const oldName = basename(from);
  const taken = new Set(fs.readdirSync(toDirAbs).map((n) => stem(n).toLowerCase()));
  let name = oldName;
  if (taken.has(stem(oldName).toLowerCase())) name = freeName(oldName, isDir, fs.readdirSync(toDirAbs));
  const to = toDir ? `${toDir}/${name}` : name, toAbs = path.join(toDirAbs, name);
  fs.cpSync(fromAbs, toAbs, { recursive: true, errorOnExist: true, force: false });

  const inCopy = (test) => (isDir ? allDocs(root, to, [], test) : test(name) ? [to] : []);
  const read = (p) => fs.readFileSync(path.join(root, ...p.split('/')), 'utf8');
  let rewritten = 0;
  for (const now of inCopy(isMd)) {
    const next = rewriteLinks(read(now), from + now.slice(to.length), now, from, to);
    if (next != null) { writeAtomic(path.join(root, ...now.split('/')), next); rewritten++; }
  }
  for (const now of inCopy((n) => /\.canvas$/i.test(n))) {
    const next = rewriteFilePaths(read(now), from, to);
    if (next != null) { writeAtomic(path.join(root, ...now.split('/')), next); rewritten++; }
  }

  const man = readManifest(toDirAbs);
  if (isDir) {
    if (title) { const own = readManifest(toAbs); own.title = String(title).trim(); writeManifest(toAbs, own); }
  } else {
    const srcTitle = readManifest(path.dirname(fromAbs)).titles[oldName];
    const t = title ? String(title).trim() : srcTitle;
    if (t) man.titles[name] = t;
  }
  if (!inOrder) { /* not in the order */ } else if (Array.isArray(order)) man.order = order.map((n) => (n === null ? name : n)).filter((n) => typeof n === 'string');
  else if (man.order.length) man.order.push(name);
  writeManifest(toDirAbs, man);
  return { path: to, rewritten };
}

// ---------- deletion: into the project trash ----------
const IMG_FILE = /\.(png|jpe?g|gif|webp|svg)$/i;
/** Paths (from the root) a document points to: md — links and HTML src / href, canvas — file cards. */
function docRefs(docRel, text) {
  const out = new Set(), base = dirname(docRel);
  const add = (p) => { const n = normalize(base ? `${base}/${p}` : p); if (n && !n.startsWith('..')) out.add(n); };
  if (/\.md$/i.test(docRel)) {
    for (const l of findLinks(text)) add(l.path);
    for (const m of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"'#?]+)/gi)) {
      if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(m[1]) || m[1].startsWith('/')) continue;
      let v = m[1];
      try { v = decodeURI(v); } catch { /* as is */ }
      add(v);
    }
  } else if (/\.canvas$/i.test(docRel)) {
    try { for (const n of parseCanvas(text).nodes) if (n.type === 'file' && typeof n.file === 'string') { const f = normalize(n.file); if (f) out.add(f); } } catch { /* broken canvas */ }
  }
  return out;
}
/** An image file lying in a folder named img (any level of the project) — such images MDhub may clean up. */
function imgFile(root, p) {
  if (!IMG_FILE.test(p) || basename(dirname(p)).toLowerCase() !== 'img') return false;
  try { return fs.statSync(resolveIn(root, p)).isFile(); } catch { return false; }
}
/**
 * Of the images cands, those no document of the project points to — md and canvas by path, [[name]] links by the file
 * name, json — by the file name anywhere in its text. skip — a document left out; own — its text to check instead of the
 * one on disk (undefined — skip it entirely).
 */
function unusedImages(root, cands, skip, own) {
  const left = new Set(cands);
  const check = (d, t) => {
    if (/\.json$/i.test(d)) { for (const p of left) if (t.includes(basename(p))) left.delete(p); return; }
    for (const p of docRefs(d, t)) left.delete(p);
    if (/\.md$/i.test(d)) for (const m of t.matchAll(/\[\[([^\]|#\n]+)/g)) { const n = basename(m[1].trim()).toLowerCase(); for (const p of left) if (basename(p).toLowerCase() === n) left.delete(p); }
  };
  if (own != null) check(skip, own);
  for (const d of allDocs(root, '', [], isDoc)) {
    if (!left.size) break;
    if (d === skip) continue;
    let t;
    try { t = fs.readFileSync(path.join(root, ...d.split('/')), 'utf8'); } catch { continue; }
    check(d, t);
  }
  return cands.filter((p) => left.has(p));
}
/** Remove the folder of abs when it is empty (an emptied img folder). */
function dropEmptyDir(abs) {
  try { const d = path.dirname(abs); if (!fs.readdirSync(d).length) fs.rmdirSync(d); } catch { /* not empty */ }
}
/**
 * Images that go to the trash together with the document (md or canvas): they lie in a folder named img, the document
 * points to them, and no other document of the project does (unusedImages).
 */
export function ownImages(root, rel) {
  if (!/\.(md|canvas)$/i.test(rel)) return [];
  let text;
  try { text = fs.readFileSync(resolveIn(root, rel), 'utf8'); } catch { return []; }
  const mine = [...docRefs(rel, text)].filter((p) => imgFile(root, p));
  return mine.length ? unusedImages(root, mine, rel) : [];
}
/**
 * After a document (md or canvas) was saved: images whose links left it (oldText → newText) and that lie in a folder
 * named img and are used nowhere else (the new text included) go to the trash, noted with from — the document; links
 * that came back (undo, paste) to such an image missing on disk bring it back from the trash.
 */
function imagesAfterSave(root, rel, oldText, newText) {
  if (!/\.(md|canvas)$/i.test(rel)) return {};
  const before = docRefs(rel, oldText), after = docRefs(rel, newText);
  const restored = [];
  for (const p of after) if (!before.has(p) && IMG_FILE.test(p) && !fs.existsSync(resolveIn(root, p)) && restoreDropped(root, p)) restored.push(p);
  const gone = [...before].filter((p) => !after.has(p) && imgFile(root, p));
  const dropped = gone.length ? unusedImages(root, gone, rel, newText) : [];
  for (const p of dropped) {
    const abs = resolveIn(root, p);
    fs.renameSync(abs, trashDest(root, p, '', { path: p, type: 'file', from: rel }));
    dropEmptyDir(abs);
  }
  return { dropped, restored };
}
/** The newest image dropped from a document (noted with from) at path p — back to its place; false — none in the trash. */
function restoreDropped(root, p) {
  let bins = [];
  try { bins = fs.readdirSync(path.join(root, TRASH), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort().reverse(); } catch { return false; }
  for (const bin of bins) {
    const binAbs = path.join(root, TRASH, bin);
    if (!readNote(binAbs).some((x) => x.path === p && x.from)) continue;
    const abs = resolveIn(binAbs, p);
    if (!fs.existsSync(abs)) continue;
    const to = resolveIn(root, p);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(abs, to);
    forget({ binAbs, rel: p, abs });
    return true;
  }
  return false;
}
/** Remove empty folders from abs's folder up to (not including) stop. */
function pruneUp(abs, stop) {
  for (let d = path.dirname(abs); d.startsWith(stop + path.sep); d = path.dirname(d)) {
    try { if (fs.readdirSync(d).length) break; fs.rmdirSync(d); } catch { break; }
  }
}
/**
 * Into the trash. A document takes along its own images (ownImages): they lie in the same bin and are noted in
 * the document item (with) — restored and deleted forever together with it.
 */
export function remove(root, rel) {
  const abs = resolveIn(root, rel);
  if (!rel || !fs.existsSync(abs)) throw new HubError(404, 'No such item: {path}', undefined, { path: rel });
  const parentAbs = path.dirname(abs), name = path.basename(abs);
  const man = readManifest(parentAbs);
  const isDir = fs.statSync(abs).isDirectory(); // a folder's title is in its own .kb.json and goes along with it
  const images = isDir ? [] : ownImages(root, rel);
  const dest = trashDest(root, rel, '', { path: rel, type: isDir ? 'dir' : 'file', title: isDir ? readManifest(abs).title : man.titles[name], with: images });
  fs.renameSync(abs, dest);
  const binAbs = dest.slice(0, dest.length - path.join(...rel.split('/')).length - 1);
  for (const p of images) {
    const to = path.join(binAbs, ...p.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(resolveIn(root, p), to);
  }
  for (const p of images) dropEmptyDir(resolveIn(root, p)); // an emptied img folder goes too
  delete man.titles[name];
  man.order = man.order.filter((n) => n !== name);
  writeManifest(parentAbs, man);
  pruneFavorites(root);
  return { trashed: path.relative(root, dest).split(path.sep).join('/'), images };
}

// ---------- trash: list, restore, delete forever, empty (task 36) ----------
// .mdhub_trash/<YYYYMMDD-HHMMSS>[-tag]/<path in the project>; tag — sync | conflict (put there by sync.mjs).
// Every bin folder notes what was deleted in it — .items.json: [{ path, type, title, with }]: a folder is one item,
// the title goes back to .kb.json on restore; with — the document's own images lying in the same bin (go with it). Older bins have no note: every file is an item, title — <file>.title.txt.
const TRASH_NOTE = '.items.json';
const trashStamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
function readNote(binAbs) {
  try { const v = JSON.parse(fs.readFileSync(path.join(binAbs, TRASH_NOTE), 'utf8')).items; return Array.isArray(v) ? v.filter((x) => typeof x?.path === 'string') : []; } catch { return []; }
}
function writeNote(binAbs, items) {
  if (items.length) fs.writeFileSync(path.join(binAbs, TRASH_NOTE), JSON.stringify({ items }, null, 2) + '\n');
  else fs.rmSync(path.join(binAbs, TRASH_NOTE), { force: true });
}
/**
 * Where to put rel in the trash (the folder is created, the item is noted); the caller moves it there. tag — '' for
 * deletion in MDhub, 'sync' / 'conflict' for sync. A bin with this path already in it (two deletions within a second)
 * gets a number.
 */
export function trashDest(root, rel, tag, item) {
  const base = trashStamp() + (tag ? `-${tag}` : '');
  const along = Array.isArray(item?.with) ? item.with.filter((p) => typeof p === 'string' && p) : [];
  let bin = base;
  for (let i = 2; [rel, ...along].some((p) => fs.existsSync(path.join(root, TRASH, bin, ...p.split('/')))); i++) bin = `${base}-${i}`;
  const binAbs = path.join(root, TRASH, bin), dest = path.join(binAbs, ...rel.split('/'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const clean = { path: rel, type: item?.type === 'dir' ? 'dir' : 'file' };
  if (item?.title) clean.title = item.title;
  if (along.length) clean.with = along;
  if (typeof item?.from === 'string' && item.from) clean.from = item.from;
  writeNote(binAbs, [...readNote(binAbs).filter((x) => x.path !== rel), clean]);
  return dest;
}
function binTime(name, abs) {
  const m = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)/.exec(name);
  if (m) return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
  try { return fs.statSync(abs).mtime.toISOString(); } catch { return ''; }
}
const binSource = (name) => /^\d{8}-\d{6}-(sync|conflict)\b/.exec(name)?.[1] ?? 'delete';
/** Size (hidden files included — they go with the item) and number of visible files. */
function measure(abs) {
  let size = 0, files = 0;
  (function walk(a) {
    let st;
    try { st = fs.statSync(a); } catch { return; }
    if (!st.isDirectory()) { size += st.size; if (!path.basename(a).startsWith('.')) files++; return; }
    for (const n of fs.readdirSync(a)) walk(path.join(a, n));
  })(abs);
  return { size, files };
}
/** The document's images still lying in the bin: [{ rel, abs, size }]. */
function alongOf(binAbs, x) {
  const out = [];
  for (const rel of Array.isArray(x?.with) ? x.with : []) {
    try { const abs = resolveIn(binAbs, rel), st = fs.statSync(abs); if (st.isFile()) out.push({ rel, abs, size: st.size }); } catch { /* gone */ }
  }
  return out;
}
/**
 * Trash of the project: { items: [{ id, path, type, title, at, source, size, files, images }], size } — newest first;
 * images — how many own images went along with a document (their size is in size).
 */
export function trashList(root) {
  const binRoot = path.join(root, TRASH), items = [];
  let bins = [];
  try { bins = fs.readdirSync(binRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return { items, size: 0 }; }
  for (const bin of bins) {
    const binAbs = path.join(binRoot, bin), at = binTime(bin, binAbs), source = binSource(bin);
    const add = (rel, abs, st, title, extra) => items.push({ id: `${bin}/${rel}`, path: rel, type: st.isDirectory() ? 'dir' : 'file', title: title || undefined, at, source, ...measure(abs), ...extra });
    const noted = [];
    for (const x of readNote(binAbs)) {
      let abs, st;
      try { abs = resolveIn(binAbs, x.path); st = fs.statSync(abs); } catch { continue; }
      noted.push(x.path);
      const along = alongOf(binAbs, x);
      noted.push(...along.map((a) => a.rel));
      const size = along.reduce((n, a) => n + a.size, 0);
      add(x.path, abs, st, x.title, along.length ? { images: along.length } : undefined);
      if (size) items[items.length - 1].size += size;
    }
    // older bins (and anything not noted): every file on its own
    (function walk(abs, rel) {
      for (const d of fs.readdirSync(abs, { withFileTypes: true })) {
        if (d.name.startsWith('.') || (d.isFile() && d.name.endsWith('.title.txt'))) continue;
        const r = rel ? `${rel}/${d.name}` : d.name, a = path.join(abs, d.name);
        if (noted.some((p) => p === r || isInside(r, p))) continue;
        if (d.isDirectory()) { walk(a, r); continue; }
        let title;
        try { title = fs.readFileSync(`${a}.title.txt`, 'utf8').trim(); } catch { /* no title */ }
        add(r, a, fs.statSync(a), title);
      }
    })(binAbs, '');
  }
  items.sort((a, b) => (b.at > a.at ? 1 : b.at < a.at ? -1 : a.path.localeCompare(b.path)));
  return { items, size: items.reduce((s, x) => s + x.size, 0) };
}
/** An item of the trash by its id "<bin>/<path>". */
function trashItem(root, id) {
  const s = String(id ?? ''), i = s.indexOf('/');
  const bin = s.slice(0, i), rel = s.slice(i + 1);
  if (i < 1 || !/^[\w-]+$/.test(bin) || !rel) throw bad('Invalid path: {path}', { path: s });
  const binAbs = path.join(root, TRASH, bin);
  const abs = resolveIn(binAbs, rel);
  if (!fs.existsSync(abs)) throw new HubError(404, 'No such item in the trash: {path}', undefined, { path: rel });
  const note = readNote(binAbs).find((x) => x.path === rel);
  let title = note?.title;
  if (!title) try { title = fs.readFileSync(`${abs}.title.txt`, 'utf8').trim(); } catch { /* no title */ }
  return { binAbs, rel, abs, title, along: alongOf(binAbs, note) };
}
/** After an item left the bin: forget it, remove emptied folders and the bin itself when nothing is left in it. */
function forget(item) {
  const { binAbs, rel, abs } = item;
  fs.rmSync(`${abs}.title.txt`, { force: true });
  writeNote(binAbs, readNote(binAbs).filter((x) => x.path !== rel));
  for (const a of [{ abs }, ...(item.along ?? [])]) pruneUp(a.abs, binAbs);
  try { if (!fs.readdirSync(binAbs).length) fs.rmdirSync(binAbs); } catch { /* already gone */ }
  try { const b = path.dirname(binAbs); if (!fs.readdirSync(b).length) fs.rmdirSync(b); } catch { /* already gone */ }
}
/**
 * The document's own images back to their place. The same image is already there — the trash copy is dropped; another
 * file took the name — the image gets a free name (a_2.png) and the link in the restored document follows it.
 */
function restoreAlong(root, along, docRel) {
  for (const a of along ?? []) {
    const abs = resolveIn(root, a.rel), dirAbs = path.dirname(abs);
    fs.mkdirSync(dirAbs, { recursive: true });
    if (!fs.existsSync(abs)) { fs.renameSync(a.abs, abs); continue; }
    if (fs.statSync(abs).isFile() && fs.readFileSync(abs).equals(fs.readFileSync(a.abs))) { fs.rmSync(a.abs, { force: true }); continue; }
    const name = freeName(basename(a.rel), false, fs.readdirSync(dirAbs));
    const to = dirname(a.rel) ? `${dirname(a.rel)}/${name}` : name;
    fs.renameSync(a.abs, resolveIn(root, to));
    const docAbs = resolveIn(root, docRel), text = fs.readFileSync(docAbs, 'utf8');
    const next = /\.canvas$/i.test(docRel) ? rewriteFilePaths(text, a.rel, to) : rewriteLinks(text, docRel, docRel, a.rel, to);
    if (next != null) writeAtomic(docAbs, next);
  }
}
/**
 * Restore to where it was. Missing folders on the way are created; the place is taken — a free name next to it
 * (name_2.md). The title goes back into .kb.json. Links are not rewritten: they pointed to this path all along.
 */
export function trashRestore(root, id) {
  const item = trashItem(root, id);
  const parentRel = dirname(item.rel);
  const parentAbs = resolveIn(root, parentRel);
  if (fs.existsSync(parentAbs) && !fs.statSync(parentAbs).isDirectory()) throw new HubError(409, 'Already exists: {path}', undefined, { path: parentRel });
  fs.mkdirSync(parentAbs, { recursive: true });
  const name0 = basename(item.rel), dot = fs.statSync(item.abs).isDirectory() ? -1 : name0.lastIndexOf('.');
  const st = dot > 0 ? name0.slice(0, dot) : name0, ext = dot > 0 ? name0.slice(dot) : '';
  const name = `${uniqueSlug(st, (s) => fs.existsSync(path.join(parentAbs, s + ext)))}${ext}`;
  fs.renameSync(item.abs, path.join(parentAbs, name));
  const man = readManifest(parentAbs);
  if (item.title && !fs.statSync(path.join(parentAbs, name)).isDirectory()) man.titles[name] = item.title;
  if (man.order.length && !man.order.includes(name)) man.order.push(name);
  writeManifest(parentAbs, man);
  const docRel = parentRel ? `${parentRel}/${name}` : name;
  restoreAlong(root, item.along, docRel);
  forget(item);
  return { path: docRel, renamed: name !== name0 };
}
const PREVIEW_TEXT = new Set(['.md', '.json', '.canvas', '.txt', '.csv', '.yaml', '.yml']);
const PREVIEW_IMAGES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
/**
 * Look inside the trash: id — an item or a file inside a deleted folder ("<bin>/<path>"). A folder → its visible files
 * ({ kind: 'dir', files: [{ id, path, size }] }, up to 500); a file → as GET /api/sync/preview: md, text (up to 256 KB),
 * an image with its data (the trash is hidden, /files does not serve it; up to 15 MB), others — the size.
 */
export function trashPreview(root, id) {
  const item = trashItem(root, id);
  const st = fs.statSync(item.abs);
  if (st.isDirectory()) {
    const files = [];
    (function walk(abs, rel) {
      for (const d of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => collator.compare(a.name, b.name))) {
        if (files.length >= 500 || d.name.startsWith('.')) continue;
        const r = rel ? `${rel}/${d.name}` : d.name, a = path.join(abs, d.name);
        if (d.isDirectory()) walk(a, r);
        else files.push({ id: `${id}/${r}`, path: r, size: fs.statSync(a).size });
      }
    })(item.abs, '');
    return { path: item.rel, kind: 'dir', files };
  }
  const ext = path.extname(item.abs).toLowerCase(), size = st.size;
  if (PREVIEW_IMAGES[ext] && size <= 15 * 1024 * 1024) return { path: item.rel, kind: 'image', size, src: `data:${PREVIEW_IMAGES[ext]};base64,${fs.readFileSync(item.abs).toString('base64')}` };
  if (!PREVIEW_TEXT.has(ext)) return { path: item.rel, kind: 'binary', size };
  const max = 256 * 1024, fd = fs.openSync(item.abs, 'r'), buf = Buffer.alloc(Math.min(size, max));
  try { fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
  const content = buf.toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  return { path: item.rel, kind: ext === '.md' ? 'md' : 'text', size, content, truncated: size > max };
}
/** Delete forever: ids — list of item ids. */
export function trashDelete(root, ids) {
  if (!Array.isArray(ids)) throw bad('No path given.');
  let removed = 0;
  for (const id of ids) {
    const item = trashItem(root, id);
    fs.rmSync(item.abs, { recursive: true, force: true });
    for (const a of item.along) fs.rmSync(a.abs, { force: true });
    forget(item);
    removed++;
  }
  return { removed };
}
/** Empty the trash: the whole .mdhub_trash folder. */
export function trashEmpty(root) {
  const { items, size } = trashList(root);
  fs.rmSync(path.join(root, TRASH), { recursive: true, force: true });
  return { removed: items.length, size };
}
