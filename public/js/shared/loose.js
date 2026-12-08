// Files without a project (task 60): the «Файлы» (Files) section of the project list — single files opened by their full
// path, the folder is not connected. To the client it is a project with the id FILES; a file path in it is the absolute
// path with «/» (C:/Docs/note.md, //server/share/note.md). Shared by the server and the client, no DOM.
import { normalize, relative } from './paths.js';

export const FILES = '~files';
/** Files MDhub opens without a project: documents and images. */
export const LOOSE_EXT = /\.(md|json|canvas|png|jpe?g|gif|webp|svg)$/i;

/** An absolute path → [root, the rest]: «C:/a/b» → ['C:', 'a/b'], «//srv/share/a» → ['//srv/share', 'a'], «/home/a» → ['', 'home/a']. */
export function splitRoot(p) {
  const unc = /^\/\/[^/]+\/[^/]+/.exec(p);
  if (unc) return [unc[0], p.slice(unc[0].length).replace(/^\/+/, '')];
  const drive = /^[A-Za-z]:/.exec(p);
  if (drive) return [drive[0], p.slice(2).replace(/^\/+/, '')];
  return ['', p.replace(/^\/+/, '')];
}
const join = (root, rest) => (rest ? `${root}/${rest}` : root || '/');
/** A path relative to the folder dir (absolute) → absolute; null — it climbs above the disk root. */
export function resolveFrom(dir, rel) {
  const [root, rest] = splitRoot(dir);
  const n = normalize(rest ? `${rest}/${rel}` : rel);
  if (n === '..' || n.startsWith('../')) return null;
  return join(root, n);
}
/** A relative path from the folder dir to target (both absolute); null — different disks. */
export function relativeFrom(dir, target) {
  const [ra, a] = splitRoot(dir), [rb, b] = splitRoot(target);
  if (ra.toLowerCase() !== rb.toLowerCase()) return null;
  return relative(a, b);
}
/** The path as Windows shows it (backslashes); other systems — as is. */
export const osPath = (p) => (/^([A-Za-z]:|\/\/)/.test(p) ? p.replace(/\//g, '\\') : p);
