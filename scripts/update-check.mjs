// End-to-end check of updating from git, on the PC, in .tmp\update-check (the real repository is not touched):
// a bare repository instead of GitHub ← a working copy with commits; "VPS" — a site folder with an app clone and .env as
// after deploy/install.sh, a running mdhub and deploy/update.mjs: same version, "Available" with commits, interval,
// button → install and restart, after-update.mjs, npm when package-lock.json changes, broken server → rollback (and no
// retry loop), broken after-update → rollback before restart.
// Run: node app\scripts\update-check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // code: mdhub\app
const HOME = path.dirname(ROOT);
const T = path.join(HOME, '.tmp', 'update-check');
const ORIGIN = path.join(T, 'origin.git'), WORK = path.join(T, 'work'), OPT = path.join(T, 'site', 'app'), SRV = path.join(T, 'site'); // as on the VPS: /var/www/<domain>/app with .env next to it
const PORT = 34911;
let ok = 0;
const pass = (msg) => { ok++; console.log(`✔ ${msg}`); };
const fail = (msg) => { console.error(`✘ ${msg}`); cleanup(); process.exit(1); };
const git = (dir, ...args) => {
  const r = spawnSync('git', ['-C', dir, '-c', 'user.name=check', '-c', 'user.email=check@local', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
  if (r.status !== 0) fail(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const commit = (msg, edit) => { edit(); git(WORK, 'add', '-A'); git(WORK, 'commit', '-qm', msg); git(WORK, 'push', '-q', 'origin', 'master'); return git(WORK, 'rev-parse', 'HEAD').slice(0, 12); };
const W = (...p) => path.join(WORK, ...p); // repository root = the app folder

// ---------- "GitHub" and the working copy ----------
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });
spawnSync('git', ['init', '-q', '--bare', '-b', 'master', ORIGIN]);
fs.mkdirSync(WORK, { recursive: true });
for (const item of ['server', 'public', 'deploy', 'package.json', 'package-lock.json', 'mdhub.config.json', '.env.example', '.gitignore', '.gitattributes']) {
  fs.cpSync(path.join(ROOT, item), W(item), { recursive: true });
}
git(WORK, 'init', '-q', '-b', 'master');
git(WORK, 'remote', 'add', 'origin', ORIGIN);
const b1 = commit('First version', () => {});

// ---------- "VPS": clone, libraries, stamp (like deploy/install.sh) ----------
fs.mkdirSync(path.dirname(OPT), { recursive: true });
spawnSync('git', ['clone', '-q', '--branch', 'master', ORIGIN, OPT]);
fs.cpSync(path.join(ROOT, 'node_modules'), path.join(OPT, 'node_modules'), { recursive: true });
spawnSync(process.execPath, [path.join(OPT, 'deploy', 'update.mjs'), '--stamp']);
fs.mkdirSync(SRV, { recursive: true });
// "service" restart: kill the server and start it again from OPT (on the VPS this is supervisorctl restart mdhub)
const PID = path.join(T, 'server.pid'), NPM_MARK = path.join(T, 'npm-ran');
fs.writeFileSync(path.join(T, 'restart.mjs'), `
import fs from 'node:fs'; import { spawn } from 'node:child_process';
try { process.kill(Number(fs.readFileSync(${JSON.stringify(PID)}, 'utf8'))); } catch {}
await new Promise((r) => setTimeout(r, 300));
const out = fs.openSync(${JSON.stringify(path.join(T, 'server.log'))}, 'a');
const c = spawn(process.execPath, [${JSON.stringify(path.join(OPT, 'server', 'main.mjs'))}, '--env', ${JSON.stringify(path.join(SRV, '.env'))}], { cwd: ${JSON.stringify(T)}, detached: true, stdio: ['ignore', out, out], windowsHide: true });
fs.writeFileSync(${JSON.stringify(PID)}, String(c.pid)); c.unref();
`);
fs.writeFileSync(path.join(SRV, '.env'), [
  `MDHUB_PORT=${PORT}`, 'MDHUB_DATA=data', 'MDHUB_UPDATE_BRANCH=master', 'MDHUB_UPDATE_USER=',
  `MDHUB_UPDATE_RESTART='"${process.execPath}" "${path.join(T, 'restart.mjs')}"'`,
  // offline: instead of npm ci — a marker that the step ran (node_modules stay from the copy)
  `MDHUB_UPDATE_NPM='"${process.execPath}" -e "require('fs').writeFileSync(process.argv[1], process.cwd())" "${NPM_MARK}"'`, '',
].join('\n'));

function cleanup() { try { process.kill(Number(fs.readFileSync(PID, 'utf8'))); } catch { /* already gone */ } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cfg() { try { return await (await fetch(`http://127.0.0.1:${PORT}/api/config`)).json(); } catch { return null; } }
async function waitBoot(b) { for (let i = 0; i < 40; i++) { if ((await cfg())?.boot === b) return true; await sleep(250); } return false; }
const update = (...args) => new Promise((resolve) => {
  // no --env: the updater picks up <site>/.env next to the app folder itself
  // without MDHUB_* from this shell: the language and the rest come from <site>/.env only
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MDHUB_')));
  const c = spawn(process.execPath, [path.join(OPT, 'deploy', 'update.mjs'), ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  c.on('close', () => resolve(out));
});
const state = () => JSON.parse(fs.readFileSync(path.join(SRV, 'data', 'update.json'), 'utf8'));
const ask = () => fs.writeFileSync(path.join(SRV, 'data', 'update-request'), 'x'); // "Check for updates" in mdhub
const head = () => git(OPT, 'rev-parse', 'HEAD').slice(0, 12);

// ---------- checks ----------
spawnSync(process.execPath, [path.join(T, 'restart.mjs')]);
if (!(await waitBoot(b1))) fail('the installed mdhub did not come up');
const c1 = await cfg();
if (c1.version !== '0.1.1' || c1.source !== 'stamp') fail(`version after install: ${JSON.stringify(c1)}`);
pass(`installed as a clone: ${c1.version} · ${c1.build} (from version.json), answers`);

let out = await update('--check');
if (state().state !== 'current' || !/The latest is installed: 0\.1\.1/.test(out)) fail(`same version — expected "current", got ${state().state}\n${out}`);
pass('no new commits — "no updates"; the log is in English by default');

const b2 = commit('New menu button', () => fs.appendFileSync(W('public', 'js', 'dom.js'), '\n// update-check 2\n'));
out = await update('--check');
let s = state();
if (s.state !== 'available' || s.latest?.version !== '0.1.2' || !s.changes?.[0]?.includes('New menu button') || !/Available: 0\.1\.2/.test(out)) fail(`--check: ${JSON.stringify(s)}\n${out}`);
if ((await cfg()).boot !== b1) fail('--check installed the update');
pass(`--check: "Available: 0.1.2", the list has commit "${s.changes[0].split(' ').slice(2).join(' ')}", nothing installed`);
await update();
if (state().state !== 'available' || head() !== b1) fail('the scheduled check did not wait for the interval');
pass('on schedule — waits MDHUB_UPDATE_EVERY minutes after the previous check');

ask();
out = await update();
s = state();
if (s.state !== 'installed' || !(await waitBoot(b2)) || head() !== b2) fail(`not installed by the button: ${s.state} ${s.error ?? ''}\n${out}`);
if ((await cfg()).version !== '0.1.2' || s.previous?.version !== '0.1.1') fail(`after install: ${JSON.stringify(await cfg())} ${JSON.stringify(s)}`);
if (s.steps.at(-1) !== 'restart, the new build answers') fail(`steps are not in English: ${s.steps.join(' → ')}`);
pass(`"Check for updates" → 0.1.1 → 0.1.2, restart, ${b2} answers; steps: ${s.steps.join(' → ')}`);

// custom commands on update: after-update.mjs as the mdhub user (here — as ourselves)
const b3 = commit('After-update hook', () => fs.writeFileSync(W('deploy', 'after-update.mjs'),
  "import fs from 'node:fs'; import path from 'node:path';\nfs.writeFileSync(path.join(process.env.MDHUB_DATA, 'hook.txt'), `${process.env.MDHUB_FROM.slice(0, 12)}→${process.env.MDHUB_TO.slice(0, 12)}`);\nconsole.log('data migration: ok');\n"));
await update('--install');
const hook = fs.existsSync(path.join(SRV, 'data', 'hook.txt')) ? fs.readFileSync(path.join(SRV, 'data', 'hook.txt'), 'utf8') : '(no hook.txt)';
if (state().state !== 'installed' || hook !== `${b2}→${b3}` || !(await waitBoot(b3))) fail(`after-update.mjs: ${state().state} ${hook} ${state().error ?? ''}`);
pass(`after-update.mjs ran (${hook}), its output in the steps: "${state().steps.find((x) => x.startsWith('after-update'))}"`);

// package-lock.json changed → npm ci (here — a marker)
const b4 = commit('Libraries updated', () => fs.appendFileSync(W('package-lock.json'), '\n'));
await update('--install');
if (state().state !== 'installed' || !fs.existsSync(NPM_MARK) || !(await waitBoot(b4))) fail(`npm when package-lock.json changes: ${state().state} ${state().error ?? ''}`);
pass('package-lock.json changed → npm ci in the new code before the switch');

// broken server — rollback, and no retry loop
const b5 = commit('Broken server', () => fs.appendFileSync(W('server', 'main.mjs'), '\nthrow new Error("broken for the check");\n'));
out = await update('--install');
s = state();
if (s.state !== 'rolled-back' || s.failed?.slice(0, 12) !== b5 || !(await waitBoot(b4)) || head() !== b4) fail(`broken server: ${s.state} ${s.error ?? ''}\n${out}`);
ask();
out = await update();
if (state().state !== 'rolled-back' || (await cfg()).boot !== b4 || head() !== b4) fail(`the repeated check installed the broken one again: ${state().state}\n${out}`);
pass(`the broken 0.1.5 did not come up — rolled back to ${b4}; the repeated check does not install it again`);

// broken after-update — rollback before restart
const b6 = commit('Server fixed, hook broken', () => {
  const f = W('server', 'main.mjs');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('\nthrow new Error("broken for the check");\n', ''));
  fs.writeFileSync(W('deploy', 'after-update.mjs'), "console.error('migration failed'); process.exit(3);\n");
});
const pidBefore = fs.readFileSync(PID, 'utf8');
ask();
out = await update();
s = state();
if (s.state !== 'rolled-back' || !/after-update\.mjs failed/.test(s.error) || head() !== b4 || fs.readFileSync(PID, 'utf8') !== pidBefore) fail(`broken hook: ${s.state} ${s.error ?? ''}\n${out}`);
pass(`after-update.mjs failed — rolled back to ${b4} without restarting the service (${b6} did not go in)`);

// MDHUB_LANG=ru in <site>/.env — the log and data/update.json in Russian
fs.appendFileSync(path.join(SRV, '.env'), 'MDHUB_LANG=ru\n');
const b7 = commit('Hook fixed', () => fs.rmSync(W('deploy', 'after-update.mjs')));
out = await update('--install');
if (state().state !== 'installed' || !(await waitBoot(b7)) || (await cfg()).version !== '0.1.7') fail(`after the fix: ${state().state} ${state().error ?? ''}`);
const RU_STEP = 'перезапуск, отвечает новая сборка'; // i18n-ok — the Russian translation (MDHUB_LANG=ru)
if (state().steps.at(-1) !== RU_STEP || !/ставлю 0\.1\.7/.test(out)) fail(`MDHUB_LANG=ru: ${state().steps.join(' → ')}\n${out}`); // i18n-ok — the Russian translation
pass(`the next commit went in: ${(await cfg()).version} · ${b7}; with MDHUB_LANG=ru the steps are in Russian: ${state().steps.join(' → ')}`);

cleanup();
await sleep(300);
fs.rmSync(T, { recursive: true, force: true });
console.log(`\nAll checks passed: ${ok}.`);
