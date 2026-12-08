// Sync icon in the header and its menu: status, "Sync now", linking a project to a server project, conflicts, the mdhub
// version on the PC and on the server; in server mode — version, git update and "Log out".
// The status is fetched from the server every 5 s.
import { h, $, toast, showMenu } from './dom.js';
import { api } from './api.js';
import { openOverlay, formDialog } from './dialogs.js';
import { compareBuilds } from './shared/version.js';
import { slugify, isSlug } from './shared/slug.js';
import { t, lang } from './i18n.js';
import { FILES } from './shared/loose.js';
import { conflictDialog, previewNodes, fileRow } from './conflicts.js';

const POLL_MS = 5000;
const hub = () => window.__mdhub;
let config = null, status = null;

const badge = h('button', { class: 'tb icon sync-badge', hidden: true }, h('span', { class: 'ico sync' }));
const setBadge = (cls, label) => { badge.className = `tb icon sync-badge ${cls}`; badge.setAttribute('aria-label', label); };
$('#btn-settings').after(badge);

// the version number only: the commit hash is not shown
const ver = (v) => v?.version ?? '—';
const pad2 = (n) => String(n).padStart(2, '0');
const whenOf = (iso) => { // DD-MM-YYYY HH:MM
  if (!iso) return '—';
  const d = new Date(iso);
  return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString(lang === 'ru' ? 'ru-RU' : 'en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const current = () => status?.projects?.[hub()?.state.project] ?? null;

function render() {
  const p = current();
  // no project open yet (main.js is loading) — don't show sync, otherwise "Not synced" would flash
  // the «Файлы» list (files without a project) is not synced
  const show = config && (config.mode === 'server' || (config.sync && status && hub()?.state.project && hub().state.project !== FILES));
  badge.hidden = !show;
  if (!show) return;
  let text = '', cls = '', tip = '';
  if (!config.sync) { text = t('Server'); tip = t('MDhub on a server. Click to log out'); }
  else if (!p) { text = t('Not synced'); cls = 'off'; tip = t('The project is not linked to a server. Click to link'); }
  else if (p.state === 'running') { text = t('Syncing…'); cls = 'run'; tip = t('Syncing with the server'); }
  else if (p.state === 'error') { text = t('Offline'); cls = 'err'; tip = t('Sync error: {error}', { error: p.error }); }
  else if (p.pending?.length) { text = t('Deleted on the server: {n}', { n: p.pending.length }); cls = 'warn'; tip = t('Files were deleted on the server. Click to confirm'); }
  else if (p.conflicts.length) { text = t('Conflicts: {n}', { n: p.conflicts.length }); cls = 'warn'; tip = t('Some files were changed on both sides. Click for the list'); }
  else { text = t('Synced'); cls = 'ok'; tip = t('Synced with {url} at {time}', { url: status.url, time: timeOf(p.lastOk) }); }
  const cmp = status?.self && compareBuilds(status.self, status.server);
  if (cmp && cmp.level !== 'same') tip += `. ${t('Server version {version}: {status}', { version: ver(status.server), status: t(cmp.text) })}`;
  setBadge(cls, text);
  // the badge is an icon only: counters and "Offline" go into the tip
  badge.dataset.tip = cls === 'warn' || cls === 'err' ? `${text}. ${tip}` : tip;
}

async function refresh() {
  try {
    config ??= await api.config();
    if (config.sync) status = await api.syncStatus();
  } catch { /* the server is restarting — try next time */ }
  render();
  renderSigns();
  askDeletions();
  askConflicts();
  askFresh();
}

// ---------- decisions: files deleted on the server and conflicts ----------
// The window pops up by itself once for each new file. Closed without a decision — the header chips, the tree marks and
// the bar above an open file stay until the decision.
const asked = { del: new Map(), cf: new Map() }; // project → keys the owner has already seen (closed the window)
let dlg = null; // the open decision window; replaced by another window — it pops up again later
const projectId = () => hub()?.state.project;
const basename = (p) => p.split('/').pop();
function shouldAsk(kind, keys, force) {
  if (!keys.length) return false;
  if (force) return true;
  if (dlg?.isConnected || !$('#overlay').hidden) return false;
  const seen = asked[kind].get(projectId()) ?? new Set();
  return keys.some((k) => !seen.has(k));
}
const markSeen = (kind, id, keys) => asked[kind].set(id, new Set([...(asked[kind].get(id) ?? []), ...keys]));

/** Files deleted on the server: the PC copies are deleted only after the owner confirms. */
function askDeletions(force = false) {
  const id = projectId(), list = current()?.pending ?? [];
  const keys = list.map((x) => x.path);
  if (!shouldAsk('del', keys, force)) return;
  const resolve = async (action) => {
    try { status = await api.syncDeletions(id, action, keys); render(); renderSigns(); } catch (e) { toast(e.message, true); }
    if (action === 'delete') hub().poll?.();
  };
  const btn = (cls, label, run) => h('button', { class: `tb ${cls}`, text: label, onclick: () => { close(true); run?.(); } });
  const del = btn('danger', t('Delete on the PC'), () => resolve('delete'));
  // each file — its title from .kb.json (remembered by the sync) and the path; a click shows the file below the list
  const view = h('div', { class: 'del-view', hidden: true });
  let shown = null;
  const rows = list.map((x) => { const r = fileRow(x.title || basename(x.path), x.path, () => show(x.path, r)); return r; });
  async function show(rel, row) {
    for (const r of rows) r.classList.toggle('on', r === row);
    shown = rel;
    view.hidden = false;
    view.replaceChildren(h('div', { class: 'del-note', text: t('Loading…') }));
    let f;
    try { f = await api.syncPreview(id, rel); } catch (e) { if (shown === rel) view.replaceChildren(h('div', { class: 'err', text: e.message })); return; }
    if (shown === rel) view.replaceChildren(...previewNodes(f, id, rel));
  }
  const dialog = h('div', { class: 'dialog del-dialog' },
    h('h2', { text: t('Files were deleted on the server') }),
    h('div', { class: 'body' },
      h('div', { class: 'text', text: t('Delete them on the PC too? They go to the .mdhub_trash bin. If you keep them, they are sent back to the server.') }),
      h('ul', { class: 'del-list' }, rows),
      view),
    h('div', { class: 'btns' },
      btn('', t('Later')),
      btn('', t('Keep and restore on the server'), () => resolve('keep')),
      del));
  dlg = dialog;
  const close = openOverlay(dialog, () => markSeen('del', id, keys));
  if (rows.length === 1) show(list[0].path, rows[0]);
  del.focus();
}

/**
 * Projects created on the server (phone, web) that no project on this PC is linked to: the window pops up only once for
 * each (the server remembers it — offered), after that they wait in the project list under «On the server».
 * «Add…» — a local folder linked to it (the first sync brings the files), «Don't offer» — hidden for good.
 */
const freshList = () => (config?.sync ? status?.fresh ?? [] : []);
/** Server projects not on this PC — for the project list. */
export const serverProjects = () => freshList();
let offering = false;
function askFresh() {
  const list = freshList().filter((r) => !r.offered);
  if (!list.length || offering || dlg?.isConnected || !$('#overlay').hidden) return;
  offering = true;
  api.syncOffered(list.map((r) => r.id)).then((st) => { status = st; }).catch(() => {}).finally(() => { offering = false; });
  const btn = (cls, label, run) => h('button', { class: `tb ${cls}`, type: 'button', text: label, onclick: () => { close(true); run?.(); } });
  const rows = list.map((r) => h('li', { class: 'del-row fresh-row' },
    h('span', { class: 'fresh-name' }, h('span', { class: 'del-title', text: r.title || r.id }), h('span', { class: 'del-path', text: r.id })),
    btn('', t("Don't offer"), () => ignoreFresh(r)),
    btn('accent', t('Add…'), () => adoptFresh(r))));
  const dialog = h('div', { class: 'dialog del-dialog' },
    h('h2', { text: t('New projects on the server') }),
    h('div', { class: 'body' }, h('ul', { class: 'del-list' }, rows)),
    h('div', { class: 'btns' }, btn('', t('Later'))));
  dlg = dialog;
  const close = openOverlay(dialog, () => {});
  rows[0]?.querySelector('.accent')?.focus();
}
export async function ignoreFresh(r) {
  try { status = await api.syncIgnore(r.id); } catch (e) { toast(e.message, true); }
}
export async function adoptFresh(r) {
  const dir = status?.projectsDir ?? '', sep = dir.includes('\\') ? '\\' : '/';
  const browse = config?.pickFolder ? async () => (await api.pickFolder())?.path ?? null : null;
  const res = await formDialog({
    title: t('Add project'), okLabel: t('Add'),
    fields: [{ name: 'title', label: t('Title'), value: r.title || r.id },
      { name: 'root', label: t('Documents folder'), value: dir ? `${dir}${sep}${r.id}` : '', browse }],
    submit: async (v) => {
      if (!v.title) throw new Error(t('Enter a title.'));
      return api.syncAdopt(r.id, v.title, v.root);
    },
  });
  if (!res) return;
  status = res;
  render();
  try { await hub().loadProjects?.(res.project); } catch (e) { toast(e.message, true); }
  toast(t('The project «{title}» is added: the files come with the first sync.', { title: r.title || r.id }));
}

/** Conflicts: the window with the differences (conflicts.js); focus — the file to show first, merge — open its manual merge. */
function askConflicts(force = false, focus = null, merge = false) {
  const id = projectId(), list = current()?.conflicts ?? [];
  const keys = list.map((c) => `${c.path}|${c.at}`);
  if (!shouldAsk('cf', keys, force)) return;
  dlg = conflictDialog({ id, conflicts: list, titleOf: conflictTitle, whenOf, resolve: resolveConflict, focus, merge, reopen: (f) => askConflicts(true, f), onClose: () => markSeen('cf', id, keys) });
}
const conflictTitle = (c) => c.title || hub()?.tree.node(c.path)?.title || basename(c.path);
async function resolveConflict(c, action, content) {
  const id = projectId(), x = hub().tab(c.path);
  if (x?.dirty) { try { await hub().save(x); } catch { /* the editor shows its own save error */ } } // unsaved edits go into the decision
  try { status = await api.syncConflict(id, c.path, action, content); } catch (e) { toast(e.message, true); return false; }
  render(); renderSigns(); hub().poll?.();
  return true;
}

// ---------- signs that stay until the decision ----------
const chips = h('span', { class: 'sync-chips' });
badge.before(chips);
const bar = h('div', { class: 'sync-notice', hidden: true });
$('#notice').after(bar);
let signsKey = '';
function renderSigns() {
  const p = config?.sync ? current() : null;
  const cf = p?.conflicts ?? [], del = p?.pending ?? [], active = hub()?.state.active ?? null;
  if (!hub()?.tree) return;
  const key = JSON.stringify([projectId(), active, cf.map((c) => [c.path, c.copy, c.at, conflictTitle(c)]), del.map((x) => x.path)]);
  if (key === signsKey) return;
  signsKey = key;
  // header: what is waiting for a decision — always visible, a click opens the window
  const chip = (label, n, run) => h('button', { class: 'tb sync-chip', type: 'button', 'aria-label': `${label}: ${n}`, onclick: run }, h('span', { class: 'l', text: label }), h('span', { class: 'n', text: n }));
  chips.replaceChildren(
    cf.length ? chip(t('Conflicts'), cf.length, () => askConflicts(true)) : '',
    del.length ? chip(t('Server deletions'), del.length, () => askDeletions(true)) : '');
  // tree: a mark at the file; the server copy goes right under its file
  const marks = new Map();
  for (const c of cf) {
    const run = () => askConflicts(true, c.path);
    marks.set(c.path, { kind: 'conflict', tip: t('Conflict with the server'), run });
    marks.set(c.copy, { kind: 'copy', of: c.path, tip: t('Server version of «{title}»', { title: conflictTitle(c) }), run });
  }
  for (const x of del) marks.set(x.path, { kind: 'gone', tip: t('Deleted on the server'), run: () => askDeletions(true) });
  hub().tree.setMarks?.(marks);
  // the bar above an open file in a conflict or deleted on the server
  const c = cf.find((x) => x.path === active || x.copy === active), gone = del.find((x) => x.path === active);
  if (c) {
    const act = (label, action) => h('button', { class: 'tb', text: label, onclick: () => resolveConflict(c, action) });
    bar.replaceChildren(
      h('span', { class: 'msg', text: active === c.path ? t('Conflict: the server has another version') : t('Server version of «{title}»', { title: conflictTitle(c) }) }),
      h('button', { class: 'tb accent', text: t('Compare'), onclick: () => askConflicts(true, c.path) }),
      act(t('Take PC'), 'mine'), act(t('Take server'), 'theirs'), act(t('Keep both'), 'both'),
      h('button', { class: 'tb', text: t('Merge by hand'), onclick: () => askConflicts(true, c.path, true) }));
  } else if (gone) {
    bar.replaceChildren(h('span', { class: 'msg', text: t('The file was deleted on the server') }),
      h('button', { class: 'tb accent', text: t('Decide…'), onclick: () => askDeletions(true) }));
  }
  bar.hidden = !c && !gone;
}

/**
 * A local project that is not on the server yet: the server creates a project with this title (slug — the folder name in
 * its projects folder, by default a transliteration of the title, a taken one gets a number) and this project is linked
 * to it; the first sync uploads the files.
 */
async function publishProject() {
  const id = hub().state.project, local = hub().state.projects.find((p) => p.id === id);
  let touched = false;
  const res = await formDialog({
    title: t('Publish to the server'), okLabel: t('Publish'),
    fields: [{ name: 'title', label: t('Title'), value: local?.title ?? '' },
      { name: 'slug', label: t('Name on disk (slug)'), hint: '' }],
    onInput: (vals, inputs, changed, hints) => {
      if (changed === 'slug') touched = inputs.slug.value !== '';
      if (!touched) inputs.slug.value = vals.title ? slugify(vals.title) : '';
      const s = inputs.slug.value.trim();
      hints.slug.textContent = s ? `projects/${s}` : t('Filled in with a transliteration of the title. A taken name gets a number.');
    },
    submit: async (vals) => {
      if (!vals.title) throw new Error(t('Enter a title.'));
      if (touched && !isSlug(vals.slug)) throw new Error(t('Slug: lowercase Latin letters, digits and "_" only.'));
      return api.syncPublish(id, vals.title, touched ? vals.slug : undefined);
    },
  });
  if (!res) return;
  status = res;
  render();
  toast(t('The project is published to the server as «{title}»: the files go with the first sync.', { title: res.remote.title }));
}

async function linkMenu(x, y) {
  const id = hub().state.project;
  let remotes;
  try { remotes = (await api.syncRemotes()).projects; } catch (e) { return toast(e.message, true); }
  if (!remotes.length) return publishProject();
  showMenu(x, y, remotes.map((r) => ({
    label: `${r.title} (${r.id})`,
    run: async () => {
      try { status = await api.syncLink(id, r.id); render(); toast(t('The project is linked to "{title}" on the server. First sync: matching files are linked, different ones become conflict copies.', { title: r.title })); }
      catch (e) { toast(e.message, true); }
    },
  })));
}

badge.onclick = async () => {
  const r = badge.getBoundingClientRect(), x = r.left, y = r.bottom + 4;
  const id = hub()?.state.project, p = current();
  const items = [];
  if (config.sync && id && id !== FILES) {
    const synced = p && p.state !== 'error' ? ` · ${t('Last sync: {time}', { time: timeOf(p.lastOk) })}` : '';
    if (status?.self) items.push(...versionLines(synced));
    if (p) {
      items.push({ label: t('Server: {url} · project "{project}"', { url: status.url, project: p.remote }) });
      if (p.state === 'error') items.push({ label: t('Error: {error}', { error: p.error }) });
      if (p.skipped.length) items.push({ label: t('Not synced (larger than 15 MB): {n}', { n: p.skipped.length }), run: () => toast(p.skipped.join(', ')) });
      items.push('-');
      items.push({ label: t('Sync now'), run: async () => { setBadge('run', t('Syncing…')); try { status = await api.syncNow(id); } catch (e) { toast(e.message, true); } render(); hub().poll?.(); } });
      if (p.conflicts.length) items.push({ label: t('Conflicts: {n} — decide…', { n: p.conflicts.length }), warn: true, run: () => askConflicts(true) });
      if (p.conflicts.length) items.push({ label: t('Remove the conflicts from the list'), run: async () => { status = await api.syncDismiss(id); render(); } });
      if (p.pending?.length) items.push({ label: t('Deleted on the server: {n} — decide…', { n: p.pending.length }), warn: true, run: () => askDeletions(true) });
      items.push('-');
      items.push({ label: t('Link to another project…'), run: () => linkMenu(x, y) });
      items.push({ label: t('Unlink from the server'), danger: true, run: async () => { status = await api.syncLink(id, null); render(); toast(t('The project is unlinked. The files on the PC and on the server stay as they are.')); } });
    } else {
      items.push({ label: t('Publish to the server…'), run: publishProject });
      items.push({ label: t('Link to a project on the server…'), run: () => linkMenu(x, y) });
    }
  }
  if (config.mode === 'server') {
    if (items.length) items.push('-');
    try { items.push(...updateLines(await api.update())); } catch (e) { items.push({ label: t('Updates: {error}', { error: e.message }), warn: true }); }
    items.push('-');
    items.push({ label: t('Log out'), run: async () => { await api.logout(); location.replace('/'); } });
  }
  if (items.length) showMenu(x, y, items);
};

/** PC: the current version and the last sync time; the PC and the server lines only when the server runs different code. */
function versionLines(synced) {
  const cmp = compareBuilds(status.self, status.server);
  const out = [];
  if (!cmp || cmp.level === 'same') out.push({ label: `MDhub ${ver(status.self)}${synced}` });
  else {
    out.push({ label: t('MDhub on the PC: {version}', { version: ver(status.self) }) + synced });
    out.push({ label: t('On the server: {version} — {status}', { version: ver(status.server), status: t(cmp.text) }), warn: true });
  }
  out.push('-');
  return out;
}

/** Server: version and updating from git (state and the commit list are written by deploy/update.mjs on the VPS). */
function updateLines(u) {
  const out = [{ label: `MDhub ${ver(u)}${u.subject ? ` — ${u.subject}` : ''}` }];
  const st = u.state, latest = st?.latest?.version;
  const changes = (list, title) => {
    if (!list?.length) return;
    out.push({ label: title });
    for (const c of list.slice(0, 8)) out.push({ label: `   ${c}` });
    if (list.length > 8) out.push({ label: `   ${t('… and {n} more', { n: list.length - 8 })}` });
  };
  if (!u.configured) out.push({ label: t('Updating from git is not set up: MDhub was not installed with deploy/install.sh') });
  else if (u.requested) out.push({ label: t('Update check requested — within a minute') });
  else if (!st) out.push({ label: t('Updates have not been checked yet') });
  else if (st.state === 'installed' && st.installedAt) {
    out.push({ label: t('Updated from {from} to {to} {when} · checked {checked}', { from: st.previous?.version ?? '—', to: st.current?.version, when: whenOf(st.installedAt), checked: whenOf(st.checkedAt) }) });
    changes(st.changes, t("What's new:"));
    if (st.steps?.length) out.push({ label: t('Steps: {steps}', { steps: st.steps.join(' → ') }) });
  } else if (st.state === 'current' || st.state === 'installed') out.push({ label: t('No updates (branch {branch}) · checked {checked}', { branch: st.branch ?? 'master', checked: whenOf(st.checkedAt) }) });
  else if (st.state === 'available') {
    out.push({ label: st.auto ? t('Available: {version} — will be installed at the next check', { version: latest }) : t('Available: {version} — auto-install is off (update.mjs --install)', { version: latest }), warn: true });
    changes(st.changes, t("What's new:"));
  } else if (st.state === 'installing') out.push({ label: t('Installing {version}…', { version: latest }) });
  else if (st.state === 'rolled-back') {
    out.push({ label: t('The update to {version} failed, rolled back: {error}', { version: latest, error: st.error }), warn: true });
    changes(st.changes, t('Failed to install:'));
  } else out.push({ label: t('Update error: {error} · {when}', { error: st.error, when: whenOf(st.checkedAt) }), warn: true });
  if (u.configured) out.push({ label: t('Check for updates'), run: async () => { try { await api.updateCheck(); toast(t('Check requested: the VPS will look at the git branch within a minute and install new commits, if there are any.')); } catch (e) { toast(e.message, true); } } });
  return out;
}

refresh();
setInterval(refresh, POLL_MS);
// the project changed — update the icon for it right away
let shown;
setInterval(() => { const id = hub()?.state.project; if (id !== shown) { shown = id; render(); } renderSigns(); }, 300);
addEventListener('focus', refresh);
