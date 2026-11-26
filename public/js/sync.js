// Sync icon in the header and its menu: status, "Sync now", linking a project to a server project, conflicts, the mdhub
// version on the PC and on the server; in server mode — version, git update and "Log out".
// The status is fetched from the server every 5 s.
import { h, $, toast, showMenu } from './dom.js';
import { api } from './api.js';
import { compareBuilds } from './shared/version.js';
import { t, lang } from './i18n.js';

const POLL_MS = 5000;
const hub = () => window.__mdhub;
let config = null, status = null;

const badge = h('button', { class: 'tb sync-badge', hidden: true });
$('#save-status').after(badge);

const ver = (v) => (v?.version ? `${v.version} · ${v.build}` : '—');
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
  const show = config && (config.mode === 'server' || (config.sync && status && hub()?.state.project));
  badge.hidden = !show;
  if (!show) return;
  let text = '', cls = '', tip = '';
  if (!config.sync) { text = t('Server'); tip = t('MDhub on a server. Click to log out'); }
  else if (!p) { text = t('Not synced'); cls = 'off'; tip = t('The project is not linked to a server. Click to link'); }
  else if (p.state === 'running') { text = t('Syncing…'); cls = 'run'; tip = t('Syncing with the server'); }
  else if (p.state === 'error') { text = t('Offline'); cls = 'err'; tip = t('Sync error: {error}', { error: p.error }); }
  else if (p.conflicts.length) { text = t('Conflicts: {n}', { n: p.conflicts.length }); cls = 'warn'; tip = t('Some files were changed on both sides. Click for the list'); }
  else { text = t('Synced'); cls = 'ok'; tip = t('Synced with {url} at {time}', { url: status.url, time: timeOf(p.lastOk) }); }
  const cmp = status?.self && compareBuilds(status.self, status.server);
  if (cmp && cmp.level !== 'same') tip += `. ${t('Server version {version}: {status}', { version: ver(status.server), status: t(cmp.text) })}`;
  badge.textContent = text;
  badge.className = `tb sync-badge ${cls}`;
  badge.dataset.tip = tip;
}

async function refresh() {
  try {
    config ??= await api.config();
    if (config.sync) status = await api.syncStatus();
  } catch { /* the server is restarting — try next time */ }
  render();
}

async function linkMenu(x, y) {
  const id = hub().state.project;
  let remotes;
  try { remotes = (await api.syncRemotes()).projects; } catch (e) { return toast(e.message, true); }
  if (!remotes.length) return toast(t('There are no projects on the server. Connect a project folder in MDhub on the server.'), true);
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
  if (config.sync && id) {
    if (status?.self) items.push(...versionLines());
    if (p) {
      items.push({ label: t('Server: {url} · project "{project}"', { url: status.url, project: p.remote }) });
      items.push({ label: p.state === 'error' ? t('Error: {error}', { error: p.error }) : t('Last sync: {time}', { time: timeOf(p.lastOk) }) });
      if (p.skipped.length) items.push({ label: t('Not synced (larger than 15 MB): {n}', { n: p.skipped.length }), run: () => toast(p.skipped.join(', ')) });
      items.push('-');
      items.push({ label: t('Sync now'), run: async () => { badge.textContent = t('Syncing…'); try { status = await api.syncNow(id); } catch (e) { toast(e.message, true); } render(); hub().poll?.(); } });
      for (const c of p.conflicts) {
        items.push({ label: t('Conflict: {path} — the server version is in {copy}', { path: c.path, copy: c.copy.split('/').pop() }), run: () => { hub().tree.reveal?.(c.copy); hub().openFile(c.copy); } });
      }
      if (p.conflicts.length) items.push({ label: t('Remove the conflicts from the list'), run: async () => { status = await api.syncDismiss(id); render(); } });
      items.push('-');
      items.push({ label: t('Link to another project…'), run: () => linkMenu(x, y) });
      items.push({ label: t('Unlink from the server'), danger: true, run: async () => { status = await api.syncLink(id, null); render(); toast(t('The project is unlinked. The files on the PC and on the server stay as they are.')); } });
    } else items.push({ label: t('Link to a project on the server…'), run: () => linkMenu(x, y) });
  }
  if (config.mode === 'server') {
    if (items.length) items.push('-');
    try { items.push(...updateLines(await api.update())); } catch (e) { items.push({ label: t('Updates: {error}', { error: e.message }), warn: true }); }
    items.push('-');
    items.push({ label: t('Log out'), run: async () => { await api.logout(); location.replace('/'); } });
  }
  if (items.length) showMenu(x, y, items);
};

/** PC: own version and the server version. */
function versionLines() {
  const cmp = compareBuilds(status.self, status.server);
  const out = [{ label: t('MDhub on the PC: {version}', { version: ver(status.self) }) + (status.self.dirty ? ` · ${t('has changes not in git')}` : '') }];
  if (status.server) out.push({ label: t('On the server: {version} — {status}', { version: ver(status.server), status: t(cmp.text) }), warn: cmp.level !== 'same' });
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
setInterval(() => { const id = hub()?.state.project; if (id !== shown) { shown = id; render(); } }, 300);
addEventListener('focus', refresh);
