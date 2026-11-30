// Document outline: a panel to the right of the editor with the headings of the open document. A click on a heading moves
// the caret to it and scrolls it to the top; the section visible at the top of the editor is highlighted.
import { h } from './dom.js';
import { t } from './i18n.js';
import { outline, sectionAt } from './shared/outline.js';

/** el — the panel; hooks: goto(item) — a heading clicked, close(). Returns { show(text, line) }. */
export function createOutline(el, hooks) {
  const list = h('div', { class: 'panel-body ol-list' });
  el.replaceChildren(
    h('div', { class: 'panel-title' }, h('span', { text: t('Document outline') }),
      h('div', { class: 'panel-title-btns' }, h('button', { class: 'mini-btn', type: 'button', text: '×', 'data-tip': t('Hide the outline'), 'aria-label': t('Hide the outline'), onclick: () => hooks.close() }))),
    list);
  let text = null, items = [], rows = [], cur = -2;

  function build() {
    items = outline(text);
    cur = -2;
    if (!items.length) { rows = []; list.replaceChildren(h('div', { class: 'ol-empty', text: t('No headings') })); return; }
    const top = Math.min(...items.map((x) => x.level));
    rows = items.map((x) => h('div', {
      class: `ol-row l${x.level}`, style: `padding-left: ${10 + (x.level - top) * 14}px`, 'data-tip': x.text, text: x.text,
      onmousedown: (e) => e.preventDefault(), onclick: () => hooks.goto(x),
    }));
    list.replaceChildren(...rows);
  }
  return {
    /** Show the headings of the text; line — the line at the top of the editor (the current section). */
    show(next, line) {
      if (next !== text) { text = next; build(); }
      const k = Math.max(0, sectionAt(items, line)); // above the first heading (frontmatter, intro) — the first one
      if (k === cur) return;
      rows[cur]?.classList.remove('cur');
      cur = k;
      const r = rows[k];
      if (!r) return;
      r.classList.add('cur');
      // keep the current heading in view without jumping the list around
      const lt = list.getBoundingClientRect(), rt = r.getBoundingClientRect();
      if (rt.top < lt.top || rt.bottom > lt.bottom) list.scrollTop += rt.top - lt.top - list.clientHeight / 3;
    },
  };
}
