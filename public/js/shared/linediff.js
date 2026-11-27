// Line diff of two texts without DOM (conflict window, sync.js): common start and end are cut off, the middle is compared
// by the longest common subsequence. Too large a middle is not compared — null.

const MAX_CELLS = 4_000_000; // middle lines a × b

/**
 * a, b — texts. → [{ op: '=' | '-' | '+', text }] ('-' — only in a, '+' — only in b), or null when the texts are too
 * different to compare quickly.
 */
export function diffLines(a, b) {
  return diffArrays(toLines(a), toLines(b));
}

/** The same over arrays of lines. */
export function diffArrays(A, B) {
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let ea = A.length, eb = B.length;
  while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
  const out = A.slice(0, s).map((text) => ({ op: '=', text }));
  const n = ea - s, m = eb - s;
  if (n * m > MAX_CELLS) return null;
  // lcs[i][j] — common lines of A[s+i..ea) and B[s+j..eb), in one flat array
  const w = m + 1, lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = A[s + i] === B[s + j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[s + i] === B[s + j]) { out.push({ op: '=', text: A[s + i] }); i++; j++; }
    else if (i < n && (j === m || lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) { out.push({ op: '-', text: A[s + i] }); i++; } // a's lines first
    else { out.push({ op: '+', text: B[s + j] }); j++; }
  }
  for (let k = ea; k < A.length; k++) out.push({ op: '=', text: A[k] });
  return out;
}

/**
 * Only the changes with `context` equal lines around them; longer equal runs become { op: 'skip', count }.
 */
export function hunks(diff, context = 3) {
  const keep = diff.map(() => false);
  diff.forEach((d, i) => {
    if (d.op === '=') return;
    for (let k = Math.max(0, i - context); k <= Math.min(diff.length - 1, i + context); k++) keep[k] = true;
  });
  const out = [];
  for (let i = 0; i < diff.length;) {
    if (keep[i]) { out.push(diff[i++]); continue; }
    let k = i;
    while (k < diff.length && !keep[k]) k++;
    out.push({ op: 'skip', count: k - i });
    i = k;
  }
  return out;
}

/** Text → lines; line endings do not count, the final line break is not a line. */
export function toLines(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop(); // the final line break is not a line
  return lines;
}
