// Project file operations: tree, .kb.json manifests, reading and writing md, creating, moving, trash.
// Titles and order live in each folder's .kb.json; the .md files themselves store nothing about the structure.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { slugify, isSlug, uniqueSlug } from '../public/js/shared/slug.js';
import { dirname, basename, stem, isInside } from '../public/js/shared/paths.js';
import { rewriteLinks } from '../public/js/shared/links.js';
import { searchDocs } from '../public/js/shared/search.js';
import { uploadProblem } from '../public/js/shared/upload.js';
import { rewriteFilePaths } from '../public/js/shared/canvasdoc.js';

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
  return { tree: node, rev: hashOf(Buffer.from(JSON.stringify(node))) };
}

// ---------- documents ----------
export function readDoc(root, rel) {
  if (!isDoc(rel)) throw bad('Only .md, .json and .canvas files can be opened.');
  const abs = resolveIn(root, rel);
  let buf;
  try { buf = fs.readFileSync(abs); } catch { throw new HubError(404, 'File not found: {path}', undefined, { path: rel }); }
  const text = buf.toString('utf8').replace(/^﻿/, '');
  return { path: rel, content: text.replace(/\r\n?/g, '\n'), hash: hashOf(buf), eol: /\r\n/.test(text) ? 'CRLF' : 'LF' };
}
export function statDoc(root, rel) {
  try { return hashOf(fs.readFileSync(resolveIn(root, rel))); } catch { return null; }
}
/** Write with a version check. Line endings and BOM stay as in the file on disk; an unchanged file is not touched. */
export function writeDoc(root, rel, content, baseHash) {
  if (!isDoc(rel)) throw bad('Only .md, .json and .canvas files can be saved.');
  if (typeof content !== 'string') throw bad('No content.');
  const abs = resolveIn(root, rel);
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
  return { hash: hashOf(buf), changed: true };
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
 * Put an image into the img folder next to the document. The name on disk is the slug of the original name; a clipboard
 * image has no name of its own, so the document name is used. The same image is not written twice: the existing one is
 * returned.
 */
export function saveImage(root, docRel, name, buf) {
  if (!isMd(String(docRel ?? '')) || !fs.existsSync(resolveIn(root, docRel))) throw new HubError(404, 'Document not found: {path}', undefined, { path: docRel });
  if (!buf.length) throw bad('Empty file.');
  if (buf.length > IMAGE_MAX) throw new HubError(413, 'The image is larger than 15 MB.');
  const ext = imageExt(buf);
  if (!ext) throw bad('This is not an image. PNG, JPG, GIF, WebP and SVG can be inserted.');
  const dirRel = dirname(docRel) ? `${dirname(docRel)}/img` : 'img';
  const dirAbs = resolveIn(root, dirRel);
  try { fs.mkdirSync(dirAbs, { recursive: true }); } catch { throw bad('Could not create the folder {path}.', { path: dirRel }); }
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
 * Replace the contents of an image file with another image (image tab, «Заменить» / "Replace"). The path and name stay,
 * so links to it in documents do not change; hence the image type must match the file extension (jpg and jpeg are the
 * same).
 */
const sameKind = (a, b) => a.replace('.jpeg', '.jpg') === b.replace('.jpeg', '.jpg');
export function replaceImage(root, rel, buf) {
  const abs = resolveIn(root, rel);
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
export function move(root, from, toDir, { slug, order } = {}) {
  const fromAbs = resolveIn(root, from);
  if (!from || !fs.existsSync(fromAbs)) throw new HubError(404, 'No such item: {path}', undefined, { path: from });
  const isDir = fs.statSync(fromAbs).isDirectory();
  const toDirAbs = dirOf(root, toDir);
  if (isDir && isInside(toDir, from)) throw bad('A folder cannot be moved into itself.');
  const oldName = basename(from);
  let name = oldName;
  if (slug != null && slug !== stem(oldName)) {
    if (!isSlug(slug)) throw bad('Slug: only lowercase Latin letters, digits and "_".');
    name = isDir ? slug : `${slug}${extOf(oldName)}`;
  }
  const to = toDir ? `${toDir}/${name}` : name;
  const sameDir = dirname(from) === toDir;
  if (to !== from) {
    const others = fs.readdirSync(toDirAbs).filter((n) => !(sameDir && n === oldName));
    if (others.some((n) => stem(n).toLowerCase() === stem(name).toLowerCase())) throw new HubError(409, 'The name "{name}" is already taken in the target folder.', undefined, { name: stem(name) });

    // texts are read before the move and written after it — already at the new paths
    const docs = allDocs(root).map((p) => ({ old: p, text: fs.readFileSync(path.join(root, ...p.split('/')), 'utf8') }));
    const canvases = allDocs(root, '', [], (n) => /\.canvas$/i.test(n)).map((p) => ({ old: p, text: fs.readFileSync(path.join(root, ...p.split('/')), 'utf8') }));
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
    for (const c of canvases) {
      const now = isInside(c.old, from) ? to + c.old.slice(from.length) : c.old;
      const next = rewriteFilePaths(c.text, from, to);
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

// ---------- deletion: into the project trash ----------
export function remove(root, rel) {
  const abs = resolveIn(root, rel);
  if (!rel || !fs.existsSync(abs)) throw new HubError(404, 'No such item: {path}', undefined, { path: rel });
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
