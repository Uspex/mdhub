#!/usr/bin/env node
// Обновление mdhub на VPS из git (ветка MDHUB_UPDATE_BRANCH; корень репозитория — папка app с кодом). Ставит deploy/install.sh; запускается от root из cron раз в
// минуту (/etc/cron.d/mdhub) и сам решает, пора ли: смотрит ветку раз в MDHUB_UPDATE_EVERY минут или сразу, если в mdhub
// нажали «Проверить обновления» (файл data/update-request). Вручную:
//   node update.mjs --env <файл> --check     только посмотреть, что нового, и записать состояние
//   node update.mjs --env <файл> --install   поставить, если есть новые коммиты (даже при MDHUB_UPDATE_AUTO=0)
//   node update.mjs --env <файл> --force     переставить текущий коммит ветки, даже если он уже стоит
//   node update.mjs --stamp                  записать version.json по текущему коммиту (для install.sh)
//
// Папка сайта (MDHUB_SITE_DIR): app — клон (владелец root; mdhub в него писать не может), .env, data, projects, logs.
// Порядок: git fetch → копия app.new на коммит ветки → npm ci, если поменялся package-lock.json → version.json → app → app.old, новый на
// место → deploy/after-update.mjs, если есть (от пользователя mdhub) → перезапуск службы → mdhub ответил новой
// сборкой, иначе откат. Состояние и список новых коммитов — data/update.json (их показывает mdhub в меню «Сервер»).
// Данные и настройки (.env, data, projects) не трогаются. Только Node и git, без внешних пакетов.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEnv } from '../server/env.mjs';
import { versionInfo, gitVersion, stamp, git } from '../server/version.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // <сайт>/app — клон репозитория
const REPO = APP;
const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const arg = (f) => { const i = argv.indexOf(f); return i !== -1 ? argv[i + 1] : undefined; };
const log = (msg) => console.log(`${new Date().toISOString()} ${msg}`);

if (flag('--stamp')) {
  const v = stamp(APP);
  console.log(`${v.version} · ${v.build} — ${v.subject ?? ''}`);
  process.exit(0);
}

const envPath = path.resolve(arg('--env') || process.env.MDHUB_ENV || path.join(path.dirname(APP), '.env')); // <сайт>/.env
const env = { ...parseEnv(fs.readFileSync(envPath, 'utf8')), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('MDHUB_'))) };
const abs = (p) => (path.isAbsolute(p) ? p : path.resolve(path.dirname(envPath), p));
const DATA = abs(env.MDHUB_DATA || 'data');
const STATE = path.join(DATA, 'update.json'), REQUEST = path.join(DATA, 'update-request'), LOCK = path.join(DATA, 'update.lock');
const BRANCH = env.MDHUB_UPDATE_BRANCH || 'master';
const REMOTE = env.MDHUB_UPDATE_REMOTE || 'origin';
const SSH_KEY = abs(env.MDHUB_GIT_SSH_KEY || '/root/.ssh/mdhub_deploy_key');
const AUTO = (env.MDHUB_UPDATE_AUTO ?? '1') !== '0';
const EVERY = Math.max(1, Number(env.MDHUB_UPDATE_EVERY || 5));
const RESTART = env.MDHUB_UPDATE_RESTART || 'supervisorctl restart mdhub';
const NPM = env.MDHUB_UPDATE_NPM || 'npm ci --ignore-scripts --omit=dev --no-audit --no-fund';
// от кого запускать after-update.mjs: не от root — иначе любой, кто может пушить в репозиторий, получит root на VPS
const HOOK_USER = env.MDHUB_UPDATE_USER ?? 'mdhub';
const PORT = Number(env.MDHUB_PORT || 34901);
const HOST = String(env.MDHUB_HOSTS || `127.0.0.1:${PORT}`).split(',')[0].trim();
const gitEnv = {
  ...process.env, GIT_TERMINAL_PROMPT: '0',
  ...(fs.existsSync(SSH_KEY) ? { GIT_SSH_COMMAND: `ssh -i "${SSH_KEY}" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes` } : {}),
};
const G = (repo, ...args) => git(repo, args, { throw: true, env: gitEnv, timeout: 120000 });

function readState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
function writeState(st) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(`${STATE}.tmp`, JSON.stringify(st, null, 1) + '\n', { mode: 0o644 });
  fs.renameSync(`${STATE}.tmp`, STATE);
}
/** Блокировка от двух запусков сразу (cron + вручную); зависшая старше 30 мин снимается. */
function lock() {
  fs.mkdirSync(DATA, { recursive: true });
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return true; } catch {
    try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 30 * 60000) { fs.rmSync(LOCK, { force: true }); return lock(); } } catch { /* сняли рядом */ }
    return false;
  }
}

/** Сборка, с которой запущен работающий mdhub (boot), или null. */
function running() {
  return new Promise((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/api/config', headers: { Host: HOST }, timeout: 3000 }, (res) => {
      let s = '';
      res.on('data', (c) => { s += c; });
      res.on('end', () => { try { const j = JSON.parse(s); resolve(j.boot ?? j.build ?? null); } catch { resolve(null); } });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(build, seconds = 30) {
  for (let i = 0; i < seconds; i++) { if ((await running()) === build) return true; await sleep(1000); }
  return false;
}
/** Команда оболочки; вывод — в журнал шагов. */
function sh(cmd, opts = {}) {
  const r = spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: opts.timeout ?? 600000, cwd: opts.cwd, env: opts.env });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) throw new Error(`«${cmd}»: ${out.split('\n').slice(-5).join(' / ') || r.error?.message || `код ${r.status}`}`);
  return out;
}
function copyDir(from, to) {
  if (process.platform === 'win32') fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  else sh(`cp -a "${from}" "${to}"`);
}
const fileText = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };

async function install(head, target) {
  const NEW = `${REPO}.new`, OLD = `${REPO}.old`, BAD = `${REPO}.bad`;
  const steps = [];
  fs.rmSync(NEW, { recursive: true, force: true });
  try {
    copyDir(REPO, NEW);
    G(NEW, 'reset', '--hard', '--quiet', target.commit);
    G(NEW, 'clean', '-fdq'); // неотслеживаемое — прочь; игнорируемое (node_modules, version.json) остаётся
    steps.push(`код ${target.build}`);
    const lockOld = fileText(path.join(APP, 'package-lock.json')), lockNew = fileText(path.join(NEW, 'package-lock.json'));
    if (lockOld !== lockNew || !fs.existsSync(path.join(NEW, 'node_modules'))) {
      log(`библиотеки: ${NPM}`);
      sh(NPM, { cwd: NEW });
      steps.push('библиотеки по package-lock.json');
    }
    const v = stamp(NEW);
    if (v.build !== target.build) throw new Error(`после переключения стоит ${v.build}, а нужен ${target.build}.`);
  } catch (e) {
    fs.rmSync(NEW, { recursive: true, force: true });
    throw e;
  }
  // замена: со старым кодом процесс продолжает работать, пока его не перезапустят
  fs.rmSync(OLD, { recursive: true, force: true });
  fs.renameSync(REPO, OLD);
  fs.renameSync(NEW, REPO);
  const rollback = (why, restart) => {
    log(`${why} — откат на ${head.build}`);
    fs.rmSync(BAD, { recursive: true, force: true });
    fs.renameSync(REPO, BAD);
    fs.renameSync(OLD, REPO);
    if (restart) try { sh(RESTART); } catch (e) { log(`перезапуск после отката: ${e.message}`); }
    return { ok: false, steps, error: `${why}; возвращена ${head.version} (неудачная — в ${BAD})` };
  };
  const hook = path.join(APP, 'deploy', 'after-update.mjs');
  if (fs.existsSync(hook)) {
    const asUser = HOOK_USER && process.platform !== 'win32' && process.getuid?.() === 0;
    const cmd = `${asUser ? `runuser -u ${HOOK_USER} -- ` : ''}"${process.execPath}" "${hook}"`;
    log(`after-update.mjs${asUser ? ` от ${HOOK_USER}` : ''}`);
    try {
      const out = sh(cmd, { cwd: APP, env: { ...process.env, MDHUB_ENV: envPath, MDHUB_DATA: DATA, MDHUB_APP: APP, MDHUB_FROM: head.commit, MDHUB_TO: target.commit } });
      steps.push(`after-update.mjs${out ? `: ${out.split('\n').slice(-3).join(' / ')}` : ''}`);
    } catch (e) { return rollback(`after-update.mjs не прошёл (${e.message})`, false); }
  }
  log(`перезапуск: ${RESTART}`);
  try { sh(RESTART); } catch (e) { log(`перезапуск: ${e.message}`); }
  if (await waitFor(target.build)) { steps.push('перезапуск, отвечает новая сборка'); return { ok: true, steps }; }
  return rollback('после перезапуска mdhub не ответил новой сборкой за 30 с', true);
}

async function main() {
  const manual = flag('--check') || flag('--install') || flag('--force');
  const prev = readState();
  const requested = fs.existsSync(REQUEST);
  if (!fs.existsSync(path.join(REPO, '.git'))) {
    if (manual || requested) {
      writeState({ ...prev, state: 'off', checkedAt: new Date().toISOString(), error: `${REPO} — не клон git; поставьте MDhub через deploy/install.sh.` });
      fs.rmSync(REQUEST, { force: true });
      log(`${REPO} — не клон git; обновлять нечем.`);
    }
    return;
  }
  // по расписанию — не чаще раза в EVERY минут, если не просили
  if (!manual && !requested && prev.checkedAt && Date.now() - Date.parse(prev.checkedAt) < EVERY * 60000) return;
  if (!lock()) { if (manual) log('Уже идёт другая проверка.'); return; }
  let cur = versionInfo(APP, { fresh: true });
  const head = gitVersion(APP) ?? {};
  // код подтянули мимо обновлялки (ручной git pull) — version.json отстал: переписать, иначе MDhub покажет старый номер
  if (head.build && cur.build !== head.build) {
    stamp(APP);
    log(`version.json отставал (${cur.version} · ${cur.build}) — записан по git: ${head.version} · ${head.build}; перезапустите службу, чтобы её номер сменился`);
    cur = versionInfo(APP, { fresh: true });
  }
  const st = { checkedAt: new Date().toISOString(), auto: AUTO, branch: BRANCH, current: { version: cur.version, build: cur.build, date: cur.date, subject: cur.subject },
    latest: prev.latest ?? null, changes: prev.changes ?? [], state: 'current', error: null, installedAt: prev.installedAt ?? null, previous: prev.previous ?? null, steps: prev.steps ?? [] };
  try {
    fs.rmSync(REQUEST, { force: true });
    G(REPO, 'fetch', '--quiet', REMOTE, `+refs/heads/${BRANCH}:refs/remotes/${REMOTE}/${BRANCH}`);
    const target = gitVersion(APP, `${REMOTE}/${BRANCH}`);
    if (!target) throw new Error(`Нет ветки ${REMOTE}/${BRANCH}.`);
    st.latest = { version: target.version, build: target.build, date: target.date, subject: target.subject };
    if (target.commit === head.commit && !flag('--force')) {
      st.state = 'current';
      if (manual) log(`Стоит последняя: ${cur.version} · ${cur.build}.`);
    } else if (prev.failed === target.commit && !flag('--install') && !flag('--force')) {
      // этот коммит уже не встал — не перезапускать службу по кругу; ждём следующий коммит или --install
      Object.assign(st, { state: 'rolled-back', error: prev.error, failed: prev.failed, changes: prev.changes ?? [] });
      if (manual) log(`${target.build} уже не встал: ${prev.error}. Повторить: --install.`);
    } else {
      const list = git(REPO, ['log', '--format=%h %cs %s', '-n', '30', `${head.commit}..${target.commit}`]) ?? '';
      const changes = list ? list.split('\n') : [];
      if (!changes.length && target.commit !== head.commit) changes.push(`ветка ${BRANCH} переставлена назад, на ${target.build} ${target.subject ?? ''}`.trim());
      if ((!AUTO || flag('--check')) && !flag('--install') && !flag('--force')) {
        st.state = 'available';
        st.changes = changes;
        log(`Доступна ${target.version} · ${target.build} (стоит ${cur.version}), изменений: ${changes.length} — поставить: --install.`);
      } else {
        log(`ставлю ${target.version} · ${target.build} вместо ${cur.version} · ${cur.build}`);
        st.state = 'installing';
        st.changes = changes;
        writeState(st);
        const r = await install(head, target);
        st.steps = r.steps;
        if (r.ok) {
          st.state = 'installed'; st.installedAt = new Date().toISOString(); st.previous = st.current;
          st.current = { ...st.latest };
          log(`готово: ${target.version}`);
        } else { st.state = 'rolled-back'; st.error = r.error; st.failed = target.commit; process.exitCode = 1; }
      }
    }
  } catch (e) {
    st.state = 'error';
    st.error = e.message;
    log(`ошибка: ${e.message}`);
    process.exitCode = 1;
  } finally {
    writeState(st);
    fs.rmSync(LOCK, { force: true });
  }
}

await main();
