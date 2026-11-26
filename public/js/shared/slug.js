// Слаг из названия: транслит кириллицы, нижний регистр, разделитель «_».
// Общий модуль: его импортируют и сервер, и клиент.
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

/** Слаг годится как имя: только a-z, 0-9 и «_», не пустой. */
export function isSlug(s) {
  return /^[a-z0-9]+(_[a-z0-9]+)*$/.test(s) && s.length <= 80;
}

/** Свободное имя: slug, slug_2, slug_3… taken(имя) → занято ли. */
export function uniqueSlug(base, taken) {
  if (!taken(base)) return base;
  for (let i = 2; ; i++) if (!taken(`${base}_${i}`)) return `${base}_${i}`;
}
