// Кнопка проекта в шапке и её выпадающий список: «Открыть…», проекты с путями, внизу «Редактировать проекты».
// В режиме правки у каждого проекта — переименовать, скопировать путь, убрать из списка (файлы остаются на диске).
import { h } from './dom.js';

const COLORS = ['#1f8f9c', '#b7791f', '#a3438f', '#c8643a', '#5a64c8', '#7c9a3a', '#3f8fbf', '#9a5bd0'];

/** Буквы значка: первые буквы двух слов или частей CamelCase («MyNotes» → «MN», «Песочница» → «П»). */
export function initials(title) {
  let parts = String(title).trim().split(/[\s_\-.]+/).filter(Boolean);
  if (parts.length === 1 && /^[A-ZА-ЯЁ0-9]{2,}$/.test(parts[0])) return parts[0].slice(0, 2); // «QRPAY» → «QR»
  if (parts.length === 1) parts = parts[0].split(/(?<=[a-zа-яё0-9])(?=[A-ZА-ЯЁ])/);
  return parts.slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
}
function color(id) {
  let n = 0;
  for (const ch of String(id)) n = (n * 31 + ch.codePointAt(0)) >>> 0;
  return COLORS[n % COLORS.length];
}
const badge = (p, cls = '') => h('span', { class: `pbadge ${cls}`, style: `background:${color(p.id)}`, text: initials(p.title) });

/**
 * btn — кнопка в шапке; cb: projects(), current(), select(id), open(), rename(p), copy(p), remove(p).
 * rename и remove возвращают промис; после них список открывается снова в режиме правки.
 */
export function createProjectMenu(btn, cb) {
  let el = null, editing = false;

  function close() { el?.remove(); el = null; btn.classList.remove('on'); }
  function item(cls, icon, label, run) {
    return h('div', { class: `pm-item ${cls}`, onclick: run }, h('span', { class: `ico ${icon}` }), h('span', { class: 'pm-label', text: label }));
  }
  function row(p) {
    const cur = p.id === cb.current();
    const text = h('span', { class: 'pm-text' },
      h('span', { class: 'pm-title', text: p.title }),
      h('span', { class: 'pm-path', text: p.available ? p.root : `${p.root} — папка недоступна` }));
    const r = h('div', { class: `pm-proj${cur ? ' cur' : ''}${p.available ? '' : ' gone'}`, 'data-tip': editing ? null : p.root }, badge(p), text);
    if (editing) {
      const act = (label, tip, run, danger) => h('button', { class: `mini-btn${danger ? ' danger' : ''}`, text: label, 'data-tip': tip,
        onclick: async (e) => { e.stopPropagation(); close(); await run(p); show(true); } });
      r.append(h('span', { class: 'pm-acts' },
        act('✎', 'Переименовать', cb.rename),
        h('button', { class: 'mini-btn', text: '⧉', 'data-tip': 'Скопировать путь к папке', onclick: (e) => { e.stopPropagation(); cb.copy(p); } }),
        act('×', 'Убрать из списка (файлы останутся на диске)', cb.remove, true)));
    } else r.onclick = () => { close(); if (!cur) cb.select(p.id); };
    return r;
  }
  function show(edit = false) {
    close();
    editing = edit;
    const list = cb.projects();
    el = h('div', { class: `pmenu${editing ? ' editing' : ''}` },
      item('', 'dir', 'Открыть…', () => { close(); cb.open(); }),
      h('div', { class: 'sep' }),
      h('div', { class: 'pm-head', text: 'Проекты' }),
      list.length ? h('div', { class: 'pm-list' }, list.map(row)) : h('div', { class: 'pm-empty', text: 'Список пуст — подключите папку через «Открыть…».' }),
      h('div', { class: 'sep' }),
      editing ? item('pm-edit', 'check', 'Готово', () => show(false))
        : item('pm-edit', 'edit', 'Редактировать проекты', () => show(true)),
      cb.version?.() ? h('div', { class: 'pm-ver', text: cb.version() }) : null);
    document.body.append(el);
    const b = btn.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(b.left, innerWidth - el.offsetWidth - 4))}px`;
    el.style.top = `${b.bottom + 4}px`;
    btn.classList.add('on');
  }

  btn.onclick = () => (el ? close() : show(false));
  addEventListener('pointerdown', (e) => { if (el && !el.contains(e.target) && !btn.contains(e.target)) close(); }, true);
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && el) close(); });

  return {
    /** Обновить кнопку: значок и название текущего проекта. */
    render() {
      const p = cb.projects().find((x) => x.id === cb.current());
      btn.replaceChildren(...(p ? [badge(p, 'sm'), h('span', { class: 'pb-title', text: p.title })] : [h('span', { class: 'pb-title', text: 'Проекты' })]),
        h('span', { class: 'ico chev-down' }));
      btn.dataset.tip = p ? `${p.root} — открыть список проектов` : 'Открыть список проектов';
    },
    close,
  };
}
