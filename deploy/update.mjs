#!/usr/bin/env node
// Updating mdhub on the VPS from git (branch MDHUB_UPDATE_BRANCH; the repository root is the app folder with the code).
// Installed by deploy/install.sh; runs as root from cron every minute (/etc/cron.d/mdhub) and decides itself whether it's
// time: checks the branch once every MDHUB_UPDATE_EVERY minutes, or right away if "Check for updates" was pressed in mdhub
// (the data/update-request file). By hand:
//   node update.mjs --env <file> --check     only see what's new and record the state
//   node update.mjs --env <file> --install   install if there are new commits (even with MDHUB_UPDATE_AUTO=0)
//   node update.mjs --env <file> --force     reinstall the branch's current commit even if it's already installed
//   node update.mjs --stamp                  write version.json for the current commit (for install.sh)
//
// Site folder (MDHUB_SITE_DIR): app — the clone (owned by root; mdhub cannot write to it), .env, data, projects, logs.
// Order: git fetch → copy app.new at the branch commit → npm ci if package-lock.json changed → version.json → app →
// app.old, the new one in its place → deploy/after-update.mjs if present (as the mdhub user) → service restart → mdhub
// answered with the new build, otherwise rollback. State and the list of new commits — data/update.json (mdhub shows them
// in the "Server" menu). Data and settings (.env, data, projects) are not touched. Node and git only, no external packages.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseEnv } from '../server/env.mjs';
import { versionInfo, gitVersion, stamp, git } from '../server/version.mjs';
import { setDefaultLang, trSrv as t } from '../server/i18n.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // <site>/app — the repository clone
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

const envPath = path.resolve(arg('--env') || process.env.MDHUB_ENV || path.join(path.dirname(APP), '.env')); // <site>/.env
const env = { ...parseEnv(fs.readFileSync(envPath, 'utf8')), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('MDHUB_'))) };
const abs = (p) => (path.isAbsolute(p) ? p : path.resolve(path.dirname(envPath), p));
// messages in the log and data/update.json (mdhub shows them as they are) — in the instance language MDHUB_LANG
setDefaultLang(String(env.MDHUB_LANG || 'en').trim());
const DATA = abs(env.MDHUB_DATA || 'data');
const STATE = path.join(DATA, 'update.json'), REQUEST = path.join(DATA, 'update-request'), LOCK = path.join(DATA, 'update.lock');
const BRANCH = env.MDHUB_UPDATE_BRANCH || 'master';
const REMOTE = env.MDHUB_UPDATE_REMOTE || 'origin';
const SSH_KEY = abs(env.MDHUB_GIT_SSH_KEY || '/root/.ssh/mdhub_deploy_key');
const AUTO = (env.MDHUB_UPDATE_AUTO ?? '1') !== '0';
const EVERY = Math.max(1, Number(env.MDHUB_UPDATE_EVERY || 5));
const RESTART = env.MDHUB_UPDATE_RESTART || 'supervisorctl restart mdhub';
const NPM = env.MDHUB_UPDATE_NPM || 'npm ci --ignore-scripts --omit=dev --no-audit --no-fund';
// user to run after-update.mjs as: not root — otherwise anyone who can push to the repository gets root on the VPS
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
/** Lock against two runs at once (cron + manual); a stale lock older than 30 min is removed. */
function lock() {
  fs.mkdirSync(DATA, { recursive: true });
  try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); return true; } catch {
    try { if (Date.now() - fs.statSync(LOCK).mtimeMs > 30 * 60000) { fs.rmSync(LOCK, { force: true }); return lock(); } } catch { /* removed concurrently */ }
    return false;
  }
}

/** The build the running mdhub was started with (boot), or null. */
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
/** Shell command; output goes to the step log. */
function sh(cmd, opts = {}) {
  const r = spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: opts.timeout ?? 600000, cwd: opts.cwd, env: opts.env });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) throw new Error(`"${cmd}": ${out.split('\n').slice(-5).join(' / ') || r.error?.message || t('code {code}', { code: r.status })}`);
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
    G(NEW, 'clean', '-fdq'); // untracked files go; ignored ones (node_modules, version.json) stay
    steps.push(t('code {build}', { build: target.build }));
    const lockOld = fileText(path.join(APP, 'package-lock.json')), lockNew = fileText(path.join(NEW, 'package-lock.json'));
    if (lockOld !== lockNew || !fs.existsSync(path.join(NEW, 'node_modules'))) {
      log(t('libraries: {cmd}', { cmd: NPM }));
      sh(NPM, { cwd: NEW });
      steps.push(t('libraries from package-lock.json'));
    }
    const v = stamp(NEW);
    if (v.build !== target.build) throw new Error(t('after switching, {have} is installed, but {need} is required.', { have: v.build, need: target.build }));
  } catch (e) {
    fs.rmSync(NEW, { recursive: true, force: true });
    throw e;
  }
  // swap: the process keeps running on the old code until it is restarted
  fs.rmSync(OLD, { recursive: true, force: true });
  fs.renameSync(REPO, OLD);
  fs.renameSync(NEW, REPO);
  const rollback = (why, restart) => {
    log(t('{why} — rolling back to {build}', { why, build: head.build }));
    fs.rmSync(BAD, { recursive: true, force: true });
    fs.renameSync(REPO, BAD);
    fs.renameSync(OLD, REPO);
    if (restart) try { sh(RESTART); } catch (e) { log(t('restart after rollback: {error}', { error: e.message })); }
    return { ok: false, steps, error: t('{why}; {version} restored (the failed one is in {path})', { why, version: head.version, path: BAD }) };
  };
  const hook = path.join(APP, 'deploy', 'after-update.mjs');
  if (fs.existsSync(hook)) {
    const asUser = HOOK_USER && process.platform !== 'win32' && process.getuid?.() === 0;
    const cmd = `${asUser ? `runuser -u ${HOOK_USER} -- ` : ''}"${process.execPath}" "${hook}"`;
    log(asUser ? t('after-update.mjs as {user}', { user: HOOK_USER }) : 'after-update.mjs');
    try {
      const out = sh(cmd, { cwd: APP, env: { ...process.env, MDHUB_ENV: envPath, MDHUB_DATA: DATA, MDHUB_APP: APP, MDHUB_FROM: head.commit, MDHUB_TO: target.commit } });
      steps.push(`after-update.mjs${out ? `: ${out.split('\n').slice(-3).join(' / ')}` : ''}`);
    } catch (e) { return rollback(t('after-update.mjs failed ({error})', { error: e.message }), false); }
  }
  log(t('restart: {cmd}', { cmd: RESTART }));
  try { sh(RESTART); } catch (e) { log(t('restart failed: {error}', { error: e.message })); }
  if (await waitFor(target.build)) { steps.push(t('restart, the new build answers')); return { ok: true, steps }; }
  return rollback(t('after the restart mdhub did not answer with the new build within 30 s'), true);
}

async function main() {
  const manual = flag('--check') || flag('--install') || flag('--force');
  const prev = readState();
  const requested = fs.existsSync(REQUEST);
  if (!fs.existsSync(path.join(REPO, '.git'))) {
    if (manual || requested) {
      writeState({ ...prev, state: 'off', checkedAt: new Date().toISOString(), error: t('{path} is not a git clone; install MDhub with deploy/install.sh.', { path: REPO }) });
      fs.rmSync(REQUEST, { force: true });
      log(t('{path} is not a git clone; nothing to update from.', { path: REPO }));
    }
    return;
  }
  // on schedule — no more than once every EVERY minutes unless requested
  if (!manual && !requested && prev.checkedAt && Date.now() - Date.parse(prev.checkedAt) < EVERY * 60000) return;
  if (!lock()) { if (manual) log(t('Another check is already running.')); return; }
  let cur = versionInfo(APP, { fresh: true });
  const head = gitVersion(APP) ?? {};
  // code was pulled bypassing the updater (manual git pull) — version.json is stale: rewrite it, or MDhub shows the old number
  if (head.build && cur.build !== head.build) {
    stamp(APP);
    log(t('version.json was behind ({old}) — rewritten from git: {new}; restart the service to change its number', { old: `${cur.version} · ${cur.build}`, new: `${head.version} · ${head.build}` }));
    cur = versionInfo(APP, { fresh: true });
  }
  const st = { checkedAt: new Date().toISOString(), auto: AUTO, branch: BRANCH, current: { version: cur.version, build: cur.build, date: cur.date, subject: cur.subject },
    latest: prev.latest ?? null, changes: prev.changes ?? [], state: 'current', error: null, installedAt: prev.installedAt ?? null, previous: prev.previous ?? null, steps: prev.steps ?? [] };
  try {
    fs.rmSync(REQUEST, { force: true });
    G(REPO, 'fetch', '--quiet', REMOTE, `+refs/heads/${BRANCH}:refs/remotes/${REMOTE}/${BRANCH}`);
    const target = gitVersion(APP, `${REMOTE}/${BRANCH}`);
    if (!target) throw new Error(t('No branch {branch}.', { branch: `${REMOTE}/${BRANCH}` }));
    st.latest = { version: target.version, build: target.build, date: target.date, subject: target.subject };
    if (target.commit === head.commit && !flag('--force')) {
      st.state = 'current';
      if (manual) log(t('The latest is installed: {version}.', { version: `${cur.version} · ${cur.build}` }));
    } else if (prev.failed === target.commit && !flag('--install') && !flag('--force')) {
      // this commit already failed to start — don't restart the service in a loop; wait for the next commit or --install
      Object.assign(st, { state: 'rolled-back', error: prev.error, failed: prev.failed, changes: prev.changes ?? [] });
      if (manual) log(t('{build} already failed to start: {error}. To retry: --install.', { build: target.build, error: prev.error }));
    } else {
      const list = git(REPO, ['log', '--format=%h %cs %s', '-n', '30', `${head.commit}..${target.commit}`]) ?? '';
      const changes = list ? list.split('\n') : [];
      if (!changes.length && target.commit !== head.commit) changes.push(t('branch {branch} was moved back, to {build} {subject}', { branch: BRANCH, build: target.build, subject: target.subject ?? '' }).trim());
      if ((!AUTO || flag('--check')) && !flag('--install') && !flag('--force')) {
        st.state = 'available';
        st.changes = changes;
        log(t('Available: {version} (installed {current}), changes: {n} — to install: --install.', { version: `${target.version} · ${target.build}`, current: cur.version, n: changes.length }));
      } else {
        log(t('installing {version} instead of {current}', { version: `${target.version} · ${target.build}`, current: `${cur.version} · ${cur.build}` }));
        st.state = 'installing';
        st.changes = changes;
        writeState(st);
        const r = await install(head, target);
        st.steps = r.steps;
        if (r.ok) {
          st.state = 'installed'; st.installedAt = new Date().toISOString(); st.previous = st.current;
          st.current = { ...st.latest };
          log(t('done: {version}', { version: target.version }));
        } else { st.state = 'rolled-back'; st.error = r.error; st.failed = target.commit; process.exitCode = 1; }
      }
    }
  } catch (e) {
    st.state = 'error';
    st.error = e.message;
    log(t('error: {error}', { error: e.message }));
    process.exitCode = 1;
  } finally {
    writeState(st);
    fs.rmSync(LOCK, { force: true });
  }
}

await main();
