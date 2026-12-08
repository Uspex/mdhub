// Files without a project (task 60) — the «Файлы» (Files) section: single files opened by their full path, the folder is
// not connected. The list lives in data\files.json (newest first); to the client it is the project FILES, a file path in
// it is the absolute path with «/» (public/js/shared/loose.js). Only on a PC (mode local).
// Saving is as in a project (version check, line endings, BOM); there is no trash, so images whose links left a document
// stay on disk — MDhub doesn't know who else uses them outside a project.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as store from './store.mjs';
import { HubError } from './store.mjs';
import { LOOSE_EXT } from '../public/js/shared/loose.js';
import { searchDocs } from '../public/js/shared/search.js';
import { stem } from '../public/js/shared/paths.js';

const bad = (msg, params) => new HubError(400, msg, undefined, params);
const IMAGES = /\.(png|jpe?g|gif|webp|svg)$/i;
/** The path for the client: absolute, with «/». */
export const keyOf = (abs) => abs.split(path.sep).join('/');
/** The client's path → an absolute path on disk. */
export function absOf(key) {
  key = String(key ?? '');
  if (!key || !path.isAbsolute(key) || /^[A-Za-z]:$/.test(key)) throw bad('Invalid path: {path}', { path: key });
  return path.resolve(key);
}

export function createLoose({ data }) {
  const file = path.join(data, 'files.json');
  const same = process.platform === 'win32' ? (a, b) => a.toLowerCase() === b.toLowerCase() : (a, b) => a === b;
  function load() {
    try { const v = JSON.parse(fs.readFileSync(file, 'utf8')).files; return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x) : []; } catch { return []; }
  }
  function save(list) {
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ files: list }, null, 2) + '\n');
  }
  /** Into the list (a new one goes first, a known one keeps its place); returns the path as the list keeps it. */
  function add(abs) {
    abs = path.resolve(abs);
    let st;
    try { st = fs.statSync(abs); } catch { throw new HubError(404, 'No such file: {path}', undefined, { path: abs }); }
    if (!st.isFile()) throw bad('This is not a file: {path}', { path: abs });
    if (!LOOSE_EXT.test(abs)) throw bad('MDhub opens .md, .json, .canvas files and images, and this is {name}.', { name: path.basename(abs) });
    const list = load(), key = keyOf(abs);
    const have = list.find((x) => same(x, key));
    if (have) return have;
    list.unshift(key);
    save(list);
    return key;
  }
  function remove(key) {
    const list = load(), next = list.filter((x) => !same(x, String(key ?? '')));
    if (next.length !== list.length) save(next);
  }
  /** Files of the list that are on disk now (a missing one stays in the list — a drive may come back). */
  function present() {
    return load().filter((key) => { try { return fs.statSync(path.resolve(key)).isFile(); } catch { return false; } });
  }
  /** The list as a flat tree: a title from the .kb.json of the file's folder, otherwise the name; folder — the folder name. */
  function tree() {
    const children = present().map((key) => {
      const abs = path.resolve(key), name = path.basename(abs), dir = path.dirname(abs);
      const title = IMAGES.test(name) ? name : store.readManifest(dir).titles[name] ?? stem(name);
      return { type: 'file', name, path: key, title, titled: true, folder: path.basename(dir) || dir };
    });
    const node = { type: 'dir', name: '', path: '', title: '', titled: true, flat: true, children };
    return { tree: node, rev: crypto.createHash('sha1').update(JSON.stringify(node)).digest('hex').slice(0, 16) };
  }
  /** Text search over the md files of the list (shared/search.js). */
  function search(q) {
    const docs = present().filter((k) => /\.md$/i.test(k)).map((k) => {
      let text = '';
      try { text = fs.readFileSync(path.resolve(k), 'utf8'); } catch { /* disappeared */ }
      return { path: k, text };
    });
    return searchDocs(docs, q);
  }
  const buf = (b) => Buffer.from(String(b.data ?? ''), 'base64');
  // the API of a project for project FILES: the same requests, the path — absolute
  const routes = {
    'GET /api/tree': () => tree(),
    'GET /api/file': (q) => store.readAt(absOf(q.path), String(q.path)),
    'GET /api/stat': (q) => ({ hash: store.statAt(absOf(q.path)) }),
    'PUT /api/file': (q, b) => { const { before, ...r } = store.writeAt(absOf(b.path), b.content, b.hash); return r; },
    'GET /api/search': (q) => search(q.q),
    'POST /api/image': (q, b) => {
      const doc = absOf(b.doc), dir = keyOf(path.join(path.dirname(doc), 'img'));
      const r = store.saveImageNear(doc, dir, b.name, buf(b));
      return { path: `${dir}/${r.name}`, ...r };
    },
    'POST /api/image/replace': (q, b) => store.replaceImageAt(absOf(b.path), String(b.path), buf(b)),
    'GET /api/delete/images': () => ({ images: [] }),
  };
  /** Absolute path of an image for /files/<FILES>/<path>; null — not an image. */
  const image = (key) => (IMAGES.test(key) ? absOf(key) : null);
  return { add, remove, load, present, tree, routes, image };
}
