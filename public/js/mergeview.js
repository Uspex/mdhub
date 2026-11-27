// Manual merge window (conflicts.js): the PC version on the left, the server version on the right, the result in the
// middle. The result is an ordinary text field — it can be edited freely. Lines that differ have buttons on the side
// facing the result: take (→ / ←) and reject (×); a taken or rejected line can be returned (↶). Which lines are taken is
// found in the result anew after every edit (shared/merge.js), so typing by hand and the buttons work together.
import { h } from './dom.js';
import { openOverlay } from './dialogs.js';
import { t, tn } from './i18n.js';
import { toLines } from './shared/linediff.js';
import { mergeStart, lineMap, regions, placed, takeLine, dropLine, takeBlock } from './shared/merge.js';

/** Can these two texts be merged here (not too different)? */
export const canMerge = (mine, theirs) => !!mergeStart(toLines(mine), toLines(theirs));

/**
 * title — the file title; mine, theirs — the PC and the server text; save(content) → true when written; done() — after
 * the window closed on a save; back() — return to the conflict list (also on Esc and «Back»).
 */
export function mergeDialog({ title, mine, theirs, save, done, back }) {
  const A = toLines(mine), B = toLines(theirs);
  const { hunks: H, start } = mergeStart(A, B);
  const eol = /\n$/.test(mine) || /\n$/.test(theirs) ? '\n' : '';
  const rejected = new Set(); // 'a<index in A>' / 'b<index in B>'
  const where = { a: new Map(), b: new Map() }; // index in A / B → { hunk, n }
  for (const hk of H) for (const side of ['a', 'b']) hk[side].forEach((l, n) => where[side].set(l.i, { hunk: hk, n }));
  let C = start, view = null, busy = false;

  const counter = h('span', { class: 'mg-count' });
  const left = h('div', { class: 'mg-side mg-a' }), right = h('div', { class: 'mg-side mg-b' });
  const ta = h('textarea', { class: 'mg-text', spellcheck: 'false', 'aria-label': t('Result') });
  const back2 = h('div', { class: 'mg-back', 'aria-hidden': 'true' });
  const setText = () => { const p = ta.selectionStart; ta.value = C.length ? C.join('\n') + eol : ''; ta.selectionStart = ta.selectionEnd = Math.min(p, ta.value.length); };

  /** Lines taken / rejected / waiting, the place of each block in C — from C as it is now. */
  function compute() {
    const R = regions(A, B, C, H);
    if (!R) return null;
    const pos = H.map((hk, i) => placed(C, R[i], hk));
    const state = (side, i) => {
      const w = where[side].get(i);
      if (pos[w.hunk.id][side][w.n] >= 0) return 'taken';
      return rejected.has(side + i) ? 'rejected' : 'pending';
    };
    return { R, pos, state, ma: lineMap(A, C), mb: lineMap(B, C) };
  }

  const act = (fn) => () => { if (!view) return; C = fn(); setText(); draw(); };
  const lineAct = (side, i, what) => act(() => {
    const { hunk, n } = where[side].get(i), r = view.R[hunk.id];
    rejected.delete(side + i);
    if (what === 'take') return takeLine(C, r, hunk, side, n);
    if (what === 'drop') return dropLine(C, r, hunk, side, n);
    if (what === 'reject') rejected.add(side + i);
    return C;
  });
  const btn = (text, tip, run) => h('button', { class: 'mg-btn', type: 'button', text, 'data-tip': tip, 'aria-label': tip, onclick: run });

  function sideRows(side, lines) {
    const out = [];
    lines.forEach((text, i) => {
      const w = where[side].get(i);
      if (w && w.n === 0) { // block start: take the whole side of the block
        out.push(h('div', { class: 'mg-hunk' }, btn(side === 'a' ? '»' : '«', t('Take the block'), act(() => { for (let n = 0; n < w.hunk[side].length; n++) rejected.delete(side + w.hunk[side][n].i); return takeBlock(A, B, C, H, w.hunk.id, side); }))));
      }
      if (!w) { out.push(h('div', { class: 'mg-row eq', dataset: { i } }, h('span', { class: 'tx', text: text || ' ' }))); return; }
      const st = view ? view.state(side, i) : 'pending';
      const btns = st === 'pending'
        ? [btn('×', t('Reject'), lineAct(side, i, 'reject')), btn(side === 'a' ? '→' : '←', t('Take'), lineAct(side, i, 'take'))]
        : [btn('↶', st === 'taken' ? t('Remove from the result') : t('Return'), lineAct(side, i, st === 'taken' ? 'drop' : 'undo'))];
      if (side === 'b') btns.reverse();
      const bx = h('span', { class: 'mg-btns' }, btns);
      const tx = h('span', { class: 'tx', text: text || ' ' });
      out.push(h('div', { class: `mg-row diff ${st}`, dataset: { i } }, side === 'a' ? [tx, bx] : [bx, tx]));
    });
    return out;
  }

  function draw() {
    view = compute();
    const keepA = left.scrollTop, keepB = right.scrollTop;
    left.replaceChildren(...sideRows('a', A));
    right.replaceChildren(...sideRows('b', B));
    left.scrollTop = keepA; right.scrollTop = keepB;
    // the result: where the lines came from, and the place of a block still waiting for a decision
    const cls = new Array(C.length).fill('');
    let waiting = 0;
    if (view) {
      H.forEach((hk, id) => {
        const p = view.pos[id];
        p.a.forEach((k) => { if (k >= 0) cls[k] = 'pc'; });
        p.b.forEach((k) => { if (k >= 0) cls[k] = 'srv'; });
        const left2 = ['a', 'b'].reduce((s, side) => s + hk[side].filter((l) => view.state(side, l.i) === 'pending').length, 0);
        waiting += left2;
        if (left2) { const r = view.R[id]; if (r.from < C.length) cls[r.from] += ' gap'; else if (C.length) cls[C.length - 1] += ' gap-end'; }
      });
    }
    back2.replaceChildren(...C.map((l, k) => h('div', { class: `ln ${cls[k]}`, text: l || ' ' })));
    back2.scrollTop = ta.scrollTop;
    counter.textContent = !view ? t('The result is too different from both versions to show the lines') : waiting ? tn(waiting, '{n} line left', '{n} lines left') : t('All lines decided');
    counter.classList.toggle('left', !!waiting || !view);
  }

  // scrolling: the panes follow each other by the shared lines
  let driver = null, timer = 0;
  const lead = (el) => { if (driver && driver !== el) return false; driver = el; clearTimeout(timer); timer = setTimeout(() => { driver = null; }, 150); return true; };
  const topIndex = (rows, scrollTop) => { let best = 0; for (const r of rows) { if (r.offsetTop > scrollTop + 2) break; best = r; } return best; };
  const rowOf = (pane, i) => pane.querySelector(`.mg-row[data-i="${i}"]`);
  function fromCenter() {
    if (!view) return;
    const lines = [...back2.children], top = topIndex(lines, ta.scrollTop), c = top ? lines.indexOf(top) : 0;
    for (const [pane, map] of [[left, view.ma], [right, view.mb]]) {
      let best = null;
      for (const [x, cc] of map) if (cc >= c && (best === null || cc < best[1])) best = [x, cc];
      const r = best && rowOf(pane, best[0]);
      if (r) pane.scrollTop = r.offsetTop - (lines[best[1]].offsetTop - ta.scrollTop);
    }
  }
  function fromSide(pane, map, other, otherMap) {
    if (!view) return;
    const top = topIndex([...pane.querySelectorAll('.mg-row')], pane.scrollTop);
    if (!top) return;
    let i = +top.dataset.i;
    while (i < 1e9 && !map.has(i)) { i++; if (!rowOf(pane, i)) return; }
    const c = map.get(i), line = back2.children[c];
    if (line) ta.scrollTop = back2.scrollTop = line.offsetTop - (rowOf(pane, i).offsetTop - pane.scrollTop);
    const back = [...otherMap].find(([, cc]) => cc === c);
    const r = back && rowOf(other, back[0]);
    if (r) other.scrollTop = r.offsetTop - (line.offsetTop - ta.scrollTop);
  }
  ta.addEventListener('scroll', () => { back2.scrollTop = ta.scrollTop; back2.scrollLeft = ta.scrollLeft; if (lead(ta)) fromCenter(); });
  left.addEventListener('scroll', () => { if (lead(left)) fromSide(left, view.ma, right, view.mb); });
  right.addEventListener('scroll', () => { if (lead(right)) fromSide(right, view.mb, left, view.ma); });
  ta.addEventListener('input', () => { C = toLines(ta.value); draw(); });

  const all = (side) => act(() => { let c = C; for (const hk of H) { for (const l of hk[side]) rejected.delete(side + l.i); c = takeBlock(A, B, c, H, hk.id, side); } return c; });
  const saveBtn = h('button', { class: 'tb accent', type: 'button', text: t('Save the result'), onclick: async () => {
    if (busy) return;
    busy = true; saveBtn.disabled = true;
    const ok = await save(C.length ? C.join('\n') + eol : '');
    busy = false; saveBtn.disabled = false;
    if (ok) { close(true); done?.(); }
  } });
  const col = (cls, head, body) => h('div', { class: `mg-col ${cls}` }, h('div', { class: 'mg-head' }, head), body);
  const dialog = h('div', { class: 'dialog merge-dialog' },
    h('h2', { text: t('Merge by hand: «{title}»', { title }) }),
    h('div', { class: 'body' },
      h('div', { class: 'mg-tools' },
        h('button', { class: 'tb', type: 'button', text: t('All from the PC'), onclick: all('a') }),
        h('button', { class: 'tb', type: 'button', text: t('All from the server'), onclick: all('b') }),
        h('button', { class: 'tb', type: 'button', text: t('Start over'), onclick: () => { rejected.clear(); C = start; setText(); draw(); } }),
        counter),
      h('div', { class: 'mg-grid' },
        col('a', [h('span', { class: 'sw pc' }), t('On the PC')], left),
        col('c', t('Result'), h('div', { class: 'mg-center' }, back2, ta)),
        col('b', [h('span', { class: 'sw srv' }), t('On the server')], right))),
    h('div', { class: 'btns' },
      h('button', { class: 'tb', type: 'button', text: t('Back'), onclick: () => close(null) }),
      saveBtn));
  const close = openOverlay(dialog, (v) => { if (v !== true) back?.(); });
  setText();
  draw();
  ta.focus();
  ta.setSelectionRange(0, 0);
  return dialog;
}
