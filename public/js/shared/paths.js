// Пути внутри проекта: всегда относительные, разделитель «/», корень — пустая строка.
export const dirname = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
export const basename = (p) => p.slice(p.lastIndexOf('/') + 1);
export const stem = (name) => name.replace(/\.md$/i, '');
export const join = (...parts) => normalize(parts.filter((x) => x !== '' && x != null).join('/'));

/** Убирает «.», схлопывает «..»; ведущие «..» сохраняются (путь наружу от корня). */
export function normalize(p) {
  const out = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return out.join('/');
}

/** Относительный путь от папки fromDir до target (оба — от корня проекта). */
export function relative(fromDir, target) {
  const a = normalize(fromDir).split('/').filter(Boolean);
  const b = normalize(target).split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/') || '.';
}

/** Лежит ли path внутри dir (или равен ему). */
export const isInside = (path, dir) => dir === '' || path === dir || path.startsWith(dir + '/');
