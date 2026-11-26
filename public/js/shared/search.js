// Поиск по тексту проекта (задача 23): без учёта регистра, «ё» = «е». Общий для сервера (store.search) и демо (в памяти).

/** Строка для сравнения: нижний регистр, «ё» → «е». Длина та же, что у исходной, — позиции совпадают. */
export function fold(s) {
  s = String(s);
  let low = s.toLowerCase();
  // редкие буквы меняют длину в нижнем регистре («İ») — тогда посимвольно, чтобы позиции не съехали
  if (low.length !== s.length) low = s.replace(/[\s\S]/gu, (c) => { const l = c.toLowerCase(); return l.length === c.length ? l : c; });
  return low.replace(/ё/g, 'е');
}

const BEFORE = 50, AFTER = 110;
/** Кусок строки вокруг совпадения: { before, match, after }; обрезанное помечено «…». */
function snippet(line, at, len) {
  let a = Math.max(0, at - BEFORE), b = Math.min(line.length, at + len + AFTER);
  const before = (a > 0 ? '…' : '') + line.slice(a, at).replace(/^\s+/, '');
  const after = line.slice(at + len, b) + (b < line.length ? '…' : '');
  return { before, match: line.slice(at, at + len), after };
}

/**
 * docs — [{ path, text }]. Возвращает { files: [{ path, count, hits: [{ line, col, len, before, match, after }] }], total,
 * shown, truncated }: строки и позиции — с 1, как в строке состояния редактора. Совпадений в файле показывается не больше
 * perFile, всего — не больше limit (total — сколько их на самом деле).
 */
export function searchDocs(docs, query, { limit = 300, perFile = 30 } = {}) {
  const q = fold(String(query ?? '').trim());
  const out = { files: [], total: 0, shown: 0, truncated: false };
  if (q.length < 2) return out;
  for (const { path, text } of docs) {
    const lines = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
    const hits = [];
    let count = 0;
    lines.forEach((line, i) => {
      const low = fold(line);
      for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, at + q.length)) {
        count++;
        if (hits.length < perFile && out.shown < limit) { hits.push({ line: i + 1, col: at + 1, len: q.length, ...snippet(line, at, q.length) }); out.shown++; }
      }
    });
    if (!count) continue;
    out.total += count;
    if (hits.length < count) out.truncated = true;
    out.files.push({ path, count, hits });
  }
  out.files.sort((a, b) => a.path.localeCompare(b.path, 'ru', { numeric: true }));
  return out;
}

/** Позиция совпадения в тексте документа: сначала в той же строке и колонке, иначе — ближайшее к этой строке. null — нет. */
export function locate(text, query, line, col) {
  const q = fold(String(query ?? '').trim());
  if (!q) return null;
  const low = fold(text), lines = text.split('\n');
  let start = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) start += lines[i].length + 1;
  const exact = start + col - 1;
  if (low.startsWith(q, exact)) return { from: exact, to: exact + q.length };
  let best = null;
  for (let at = low.indexOf(q); at >= 0; at = low.indexOf(q, at + 1)) {
    if (!best || Math.abs(at - start) < Math.abs(best - start)) best = at;
    if (at > start) break;
  }
  return best == null ? null : { from: best, to: best + q.length };
}
