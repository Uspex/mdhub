// Значок синхронизации в шапке и его меню: состояние, «Сверить сейчас», привязка проекта к проекту на сервере,
// конфликты, версия mdhub на ПК и на сервере; в режиме server — версия, обновление из git и «Выйти».
// Состояние берётся с сервера раз в 5 с.
import { h, $, toast, showMenu } from './dom.js';
import { api } from './api.js';
import { compareBuilds } from './shared/version.js';

const POLL_MS = 5000;
const hub = () => window.__mdhub;
let config = null, status = null;

const badge = h('button', { class: 'tb sync-badge', hidden: true });
$('#save-status').after(badge);

const ver = (v) => (v?.version ? `${v.version} · ${v.build}` : '—');
const pad2 = (n) => String(n).padStart(2, '0');
const whenOf = (iso) => { // ДД-ММ-ГГГГ ЧЧ:ММ
  if (!iso) return '—';
  const d = new Date(iso);
  return `${pad2(d.getDate())}-${pad2(d.getMonth() + 1)}-${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const current = () => status?.projects?.[hub()?.state.project] ?? null;

function render() {
  const p = current();
  // проект ещё не открыт (main.js грузится) — синхронизацию не показываем, иначе мелькнёт «Не синхр.»
  const show = config && (config.mode === 'server' || (config.sync && status && hub()?.state.project));
  badge.hidden = !show;
  if (!show) return;
  let text = '', cls = '', tip = '';
  if (!config.sync) { text = 'Сервер'; tip = 'MDhub на сервере. Щелчок — выход'; }
  else if (!p) { text = 'Не синхр.'; cls = 'off'; tip = 'Проект не привязан к серверу. Щелчок — привязать'; }
  else if (p.state === 'running') { text = 'Сверка…'; cls = 'run'; tip = 'Идёт сверка с сервером'; }
  else if (p.state === 'error') { text = 'Нет связи'; cls = 'err'; tip = `Ошибка синхронизации: ${p.error}`; }
  else if (p.conflicts.length) { text = `Конфликты: ${p.conflicts.length}`; cls = 'warn'; tip = 'Есть файлы, изменённые с обеих сторон. Щелчок — список'; }
  else { text = 'Синхр.'; cls = 'ok'; tip = `Синхронизировано с ${status.url} в ${timeOf(p.lastOk)}`; }
  const cmp = status?.self && compareBuilds(status.self, status.server);
  if (cmp && cmp.level !== 'same') tip += `. Версия сервера ${ver(status.server)}: ${cmp.text}`;
  badge.textContent = text;
  badge.className = `tb sync-badge ${cls}`;
  badge.dataset.tip = tip;
}

async function refresh() {
  try {
    config ??= await api.config();
    if (config.sync) status = await api.syncStatus();
  } catch { /* сервер перезапускается — в следующий раз */ }
  render();
}

async function linkMenu(x, y) {
  const id = hub().state.project;
  let remotes;
  try { remotes = (await api.syncRemotes()).projects; } catch (e) { return toast(e.message, true); }
  if (!remotes.length) return toast('На сервере нет проектов. Подключите папку проекта в MDhub на сервере.', true);
  showMenu(x, y, remotes.map((r) => ({
    label: `${r.title} (${r.id})`,
    run: async () => {
      try { status = await api.syncLink(id, r.id); render(); toast(`Проект привязан к «${r.title}» на сервере. Первая сверка: совпадающие файлы связываются, разные — копией-конфликтом.`); }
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
      items.push({ label: `Сервер: ${status.url} · проект «${p.remote}»` });
      items.push({ label: p.state === 'error' ? `Ошибка: ${p.error}` : `Последняя сверка: ${timeOf(p.lastOk)}` });
      if (p.skipped.length) items.push({ label: `Не синхронизируются (больше 15 МБ): ${p.skipped.length}`, run: () => toast(p.skipped.join(', ')) });
      items.push('-');
      items.push({ label: 'Сверить сейчас', run: async () => { badge.textContent = 'Сверка…'; try { status = await api.syncNow(id); } catch (e) { toast(e.message, true); } render(); hub().poll?.(); } });
      for (const c of p.conflicts) {
        items.push({ label: `Конфликт: ${c.path} — серверная версия в ${c.copy.split('/').pop()}`, run: () => { hub().tree.reveal?.(c.copy); hub().openFile(c.copy); } });
      }
      if (p.conflicts.length) items.push({ label: 'Убрать конфликты из списка', run: async () => { status = await api.syncDismiss(id); render(); } });
      items.push('-');
      items.push({ label: 'Привязать к другому проекту…', run: () => linkMenu(x, y) });
      items.push({ label: 'Отвязать от сервера', danger: true, run: async () => { status = await api.syncLink(id, null); render(); toast('Проект отвязан. Файлы на ПК и на сервере остались как есть.'); } });
    } else items.push({ label: 'Привязать к проекту на сервере…', run: () => linkMenu(x, y) });
  }
  if (config.mode === 'server') {
    if (items.length) items.push('-');
    try { items.push(...updateLines(await api.update())); } catch (e) { items.push({ label: `Обновления: ${e.message}`, warn: true }); }
    items.push('-');
    items.push({ label: 'Выйти', run: async () => { await api.logout(); location.replace('/'); } });
  }
  if (items.length) showMenu(x, y, items);
};

/** ПК: своя версия и версия сервера. */
function versionLines() {
  const cmp = compareBuilds(status.self, status.server);
  const out = [{ label: `MDhub на ПК: ${ver(status.self)}${status.self.dirty ? ' · есть правки не в git' : ''}` }];
  if (status.server) out.push({ label: `На сервере: ${ver(status.server)} — ${cmp.text}`, warn: cmp.level !== 'same' });
  out.push('-');
  return out;
}

/** Сервер: версия и обновление из git (состояние и список коммитов пишет deploy/update.mjs на VPS). */
function updateLines(u) {
  const out = [{ label: `MDhub ${ver(u)}${u.subject ? ` — ${u.subject}` : ''}` }];
  const st = u.state, latest = st?.latest?.version;
  const changes = (list, title) => {
    if (!list?.length) return;
    out.push({ label: title });
    for (const c of list.slice(0, 8)) out.push({ label: `   ${c}` });
    if (list.length > 8) out.push({ label: `   … и ещё ${list.length - 8}` });
  };
  if (!u.configured) out.push({ label: 'Обновление из git не настроено: MDhub поставлен не через deploy/install.sh' });
  else if (u.requested) out.push({ label: 'Проверка обновлений запрошена — в течение минуты' });
  else if (!st) out.push({ label: 'Обновления ещё не проверялись' });
  else if (st.state === 'installed' && st.installedAt) {
    out.push({ label: `Обновлено с ${st.previous?.version ?? '—'} до ${st.current?.version} ${whenOf(st.installedAt)} · проверено ${whenOf(st.checkedAt)}` });
    changes(st.changes, 'Что нового:');
    if (st.steps?.length) out.push({ label: `Шаги: ${st.steps.join(' → ')}` });
  } else if (st.state === 'current' || st.state === 'installed') out.push({ label: `Обновлений нет (ветка ${st.branch ?? 'master'}) · проверено ${whenOf(st.checkedAt)}` });
  else if (st.state === 'available') {
    out.push({ label: `Доступна ${latest}${st.auto ? ' — поставится при следующей проверке' : ' — автоустановка выключена (update.mjs --install)'}`, warn: true });
    changes(st.changes, 'Что нового:');
  } else if (st.state === 'installing') out.push({ label: `Ставится ${latest}…` });
  else if (st.state === 'rolled-back') {
    out.push({ label: `Обновление до ${latest} не встало, откат: ${st.error}`, warn: true });
    changes(st.changes, 'Не встало:');
  } else out.push({ label: `Ошибка обновления: ${st.error} · ${whenOf(st.checkedAt)}`, warn: true });
  if (u.configured) out.push({ label: 'Проверить обновления', run: async () => { try { await api.updateCheck(); toast('Проверка запрошена: VPS посмотрит ветку в git в течение минуты и поставит новые коммиты, если они есть.'); } catch (e) { toast(e.message, true); } } });
  return out;
}

refresh();
setInterval(refresh, POLL_MS);
// сменили проект — значок сразу про него
let shown;
setInterval(() => { const id = hub()?.state.project; if (id !== shown) { shown = id; render(); } }, 300);
addEventListener('focus', refresh);
