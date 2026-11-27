// Transfer of files and folders into a project (task 31): what may be transferred. Shared by the server (the final check)
// and the client (the list before transfer). Names are kept as they are — no slugs, no renaming.

export const UPLOAD_MAX = 15 * 1024 * 1024;
/** Extensions that can be transferred: documents and data MDhub opens, images, and plain reference files. */
export const UPLOAD_EXT = ['md', 'json', 'canvas', 'txt', 'csv', 'yaml', 'yml', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'];
// the same characters store.mjs refuses in a path segment
const BAD = /[\\/:*?"<>|\x00-\x1f]/;

export const extOf = (name) => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i + 1).toLowerCase() : ''; };

/**
 * Why an item can't be transferred: { msg, params } — an English template — or null. dir — a folder (its size and
 * extension don't matter).
 */
export function uploadProblem(name, { dir = false, size = 0 } = {}) {
  if (name.startsWith('.')) return { msg: dir ? 'Hidden folder' : 'Hidden file' };
  if (dir && name === 'node_modules') return { msg: 'Libraries folder' };
  if (BAD.test(name) || /[ .]$/.test(name) || name.length > 200) return { msg: 'The name is not allowed on disk' };
  if (dir) return null;
  const ext = extOf(name);
  if (!UPLOAD_EXT.includes(ext)) return { msg: ext ? 'Type .{ext} is not supported' : 'A file without an extension', params: { ext } };
  if (size > UPLOAD_MAX) return { msg: 'Larger than 15 MB' };
  return null;
}
