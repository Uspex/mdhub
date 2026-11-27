// Paths inside a project: always relative, «/» separator, the root is an empty string.
export const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const basename = (p) => p.slice(p.lastIndexOf('/') + 1);
export const stem = (name) => name.replace(/\.(md|json|canvas)$/i, ''); // documents: .md, .json (task 29), .canvas (task 34)
export const join = (...parts) => normalize(parts.filter((x) => x !== '' && x != null).join('/'));

/** Removes «.», collapses «..»; leading «..» are kept (a path out of the root). */
export function normalize(p) {
  const out = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

/** Relative path from folder fromDir to target (both relative to the project root). */
export function relative(fromDir, target) {
  const a = normalize(fromDir).split('/').filter(Boolean);
  const b = normalize(target).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/') || '.';
}

/** Whether path lies inside dir (or equals it). */
export const isInside = (path, dir) => dir === '' || path === dir || path.startsWith(dir + '/');
