// Slug from a title: Cyrillic transliteration, lower case, «_» separator.
// Shared module: imported by both the server and the client.
const CYR = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
  н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g',
};

export function slugify(title, max = 60) {
  let s = '';
  for (const ch of String(title).toLowerCase()) s += ch in CYR ? CYR[ch] : ch;
  s = s.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  s = s.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (s.length > max) s = s.slice(0, max).replace(/_+$/, '');
  return s || 'untitled';
}

/** A slug is valid as a name: only a-z, 0-9 and «_», not empty. */
export function isSlug(s) {
  return /^[a-z0-9]+(_[a-z0-9]+)*$/.test(s) && s.length <= 80;
}

/** A free name: slug, slug_2, slug_3… taken(name) → whether it's taken. */
export function uniqueSlug(base, taken) {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}_${i}`)) return `${base}_${i}`;
}
