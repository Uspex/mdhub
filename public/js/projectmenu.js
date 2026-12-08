// Project button in the header and its dropdown: «Открыть…», projects with paths, «Редактировать проекты» at the bottom.
// In edit mode each project has rename, copy path, remove from list (files stay on disk).
import { h } from './dom.js';
import { t, tn } from './i18n.js';
import { FILES } from './shared/loose.js';

const COLORS = ['#1f8f9c', '#b7791f', '#a3438f', '#c8643a', '#5a64c8', '#7c9a3a', '#3f8fbf', '#9a5bd0'];

/** Icon letters: first letters of two words or CamelCase parts («MyNotes» → «MN», «Песочница» → «П»). */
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
 * btn — the header button; cb: projects(), current(), select(id), open(), rename(p), copy(p), remove(p);
 * remote() — server projects not on this PC ([{ id, title }], the «On the server» section), adopt(r), ignore(r);
 * files() — how many files the «Файлы» (Files) list has (null — no such list: a server), openFile() — «Открыть файл…».
 * rename and remove return a promise; after them the list reopens in edit mode.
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
      // on a server the folder path is not sent at all (p.root is missing) — nothing to show
      p.root ? h('span', { class: 'pm-path', text: p.available ? p.root : t('{path} — folder unavailable', { path: p.root }) })
        : p.available ? null : h('span', { class: 'pm-path', text: t('Folder unavailable') }));
    const r = h('div', { class: `pm-proj${cur ? ' cur' : ''}${p.available ? '' : ' gone'}`, 'data-tip': editing || !p.root ? null : p.root }, badge(p), text);
    if (editing) {
      const act = (label, tip, run, danger) => h('button', { class: `mini-btn${danger ? ' danger' : ''}`, text: label, 'data-tip': tip,
        onclick: async (e) => { e.stopPropagation(); close(); await run(p); show(true); } });
      r.append(h('span', { class: 'pm-acts' },
        act('✎', t('Rename'), cb.rename),
        p.root ? h('button', { class: 'mini-btn', text: '⧉', 'data-tip': t('Copy the folder path'), onclick: (e) => { e.stopPropagation(); cb.copy(p); } }) : null,
        act('×', t('Remove from the list (files stay on disk)'), cb.remove, true)));
    } else r.onclick = () => { close(); if (!cur) cb.select(p.id); };
    return r;
  }
  // the «Файлы» list (files without a project, task 60): a row under the projects while it has files or is open
  function filesRow() {
    const cur = cb.current() === FILES, n = cb.files();
    const r = h('div', { class: `pm-proj files${cur ? ' cur' : ''}` }, h('span', { class: 'pbadge files' }, h('span', { class: 'ico other' })),
      h('span', { class: 'pm-text' }, h('span', { class: 'pm-title', text: t('Files') }), h('span', { class: 'pm-path', text: tn(n, '{n} file', '{n} files') })));
    if (!editing) r.onclick = () => { close(); if (!cur) cb.select(FILES); };
    return r;
  }
  // a server project not on this PC: a click — add it (folder + link); in edit mode «×» — don't offer it again
  function remoteRow(r) {
    const el2 = h('div', { class: 'pm-proj remote', 'data-tip': editing ? null : t('Add to this PC') },
      badge({ id: r.id, title: r.title || r.id }), h('span', { class: 'pm-text' },
        h('span', { class: 'pm-title', text: r.title || r.id }), h('span', { class: 'pm-path', text: r.id })));
    if (editing) {
      el2.append(h('span', { class: 'pm-acts' }, h('button', { class: 'mini-btn danger', text: '×', 'data-tip': t("Don't offer"),
        onclick: async (e) => { e.stopPropagation(); close(); await cb.ignore(r); show(true); } })));
    } else el2.onclick = () => { close(); cb.adopt(r); };
    return el2;
  }
  function show(edit = false) {
    close();
    editing = edit;
    const list = cb.projects(), remote = cb.remote?.() ?? [];
    el = h('div', { class: `pmenu${editing ? ' editing' : ''}` },
      // on a server there is no folder to open — a new project is created in the server's projects folder
      cb.server ? item('', 'dir-plus', t('New project…'), () => { close(); cb.open(); })
        : item('', 'dir', t('Open…'), () => { close(); cb.open(); }),
      cb.files ? item('', 'other', t('Open file…'), () => { close(); cb.openFile(); }) : null,
      h('div', { class: 'sep' }),
      h('div', { class: 'pm-head', text: t('Projects') }),
      list.length ? h('div', { class: 'pm-list' }, list.map(row))
        : h('div', { class: 'pm-empty', text: cb.server ? t('The list is empty — create a project with «New project…».') : t('The list is empty — add a folder with «Open…».') }),
      cb.files && (cb.files() || cb.current() === FILES) ? h('div', { class: 'pm-list' }, filesRow()) : null,
      remote.length ? [h('div', { class: 'pm-head', text: t('On the server') }), h('div', { class: 'pm-list' }, remote.map(remoteRow))] : null,
      h('div', { class: 'sep' }),
      editing ? item('pm-edit', 'check', t('Done'), () => show(false))
        : item('pm-edit', 'edit', t('Edit projects'), () => show(true)),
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
    /** Update the button: icon and title of the current project. */
    render() {
      if (cb.current() === FILES) {
        btn.replaceChildren(h('span', { class: 'pbadge sm files' }, h('span', { class: 'ico other' })), h('span', { class: 'pb-title', text: t('Files') }), h('span', { class: 'ico chev-down' }));
        btn.dataset.tip = t('Open the project list');
        return;
      }
      const p = cb.projects().find((x) => x.id === cb.current());
      btn.replaceChildren(...(p ? [badge(p, 'sm'), h('span', { class: 'pb-title', text: p.title })] : [h('span', { class: 'pb-title', text: t('Projects') })]),
        h('span', { class: 'ico chev-down' }));
      btn.dataset.tip = p?.root ? t('{path} — open the project list', { path: p.root }) : t('Open the project list');
    },
    close,
  };
}
