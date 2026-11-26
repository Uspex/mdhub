// Проверка обновления из git целиком, на ПК, в .tmp\update-check (настоящий репозиторий не трогается):
// bare-репозиторий вместо GitHub ← рабочая копия с коммитами; «VPS» — папка сайта с клоном app и .env, как после deploy/install.sh, работающий mdhub и
// deploy/update.mjs: та же версия, «Доступна» с коммитами, интервал, кнопка → установка и перезапуск, after-update.mjs,
// npm при смене package-lock.json, сломанный сервер → откат (и не по кругу), сломанный after-update → откат до перезапуска.
// Запуск: node app\scripts\update-check.mjs
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // код: mdhub\app
const HOME = path.dirname(ROOT);
const T = path.join(HOME, '.tmp', 'update-check');
const ORIGIN = path.join(T, 'origin.git'), WORK = path.join(T, 'work'), OPT = path.join(T, 'site', 'app'), SRV = path.join(T, 'site'); // как на VPS: /var/www/<домен>/app и .env рядом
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
const W = (...p) => path.join(WORK, ...p); // корень репозитория = папка app

// ---------- «GitHub» и рабочая копия ----------
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });
spawnSync('git', ['init', '-q', '--bare', '-b', 'master', ORIGIN]);
fs.mkdirSync(WORK, { recursive: true });
for (const item of ['server', 'public', 'deploy', 'package.json', 'package-lock.json', 'mdhub.config.json', '.env.example', '.gitignore', '.gitattributes']) {
  fs.cpSync(path.join(ROOT, item), W(item), { recursive: true });
}
git(WORK, 'init', '-q', '-b', 'master');
git(WORK, 'remote', 'add', 'origin', ORIGIN);
const b1 = commit('первая версия', () => {});

// ---------- «VPS»: клон, библиотеки, штамп (как deploy/install.sh) ----------
fs.mkdirSync(path.dirname(OPT), { recursive: true });
spawnSync('git', ['clone', '-q', '--branch', 'master', ORIGIN, OPT]);
fs.cpSync(path.join(ROOT, 'node_modules'), path.join(OPT, 'node_modules'), { recursive: true });
spawnSync(process.execPath, [path.join(OPT, 'deploy', 'update.mjs'), '--stamp']);
fs.mkdirSync(SRV, { recursive: true });
// перезапуск «службы»: убить и поднять сервер из OPT заново (на VPS это supervisorctl restart mdhub)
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
  // без сети: вместо npm ci — отметка, что шаг был (node_modules остаются из копии)
  `MDHUB_UPDATE_NPM='"${process.execPath}" -e "require('fs').writeFileSync(process.argv[1], process.cwd())" "${NPM_MARK}"'`, '',
].join('\n'));

function cleanup() { try { process.kill(Number(fs.readFileSync(PID, 'utf8'))); } catch { /* уже нет */ } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function cfg() { try { return await (await fetch(`http://127.0.0.1:${PORT}/api/config`)).json(); } catch { return null; } }
async function waitBoot(b) { for (let i = 0; i < 40; i++) { if ((await cfg())?.boot === b) return true; await sleep(250); } return false; }
const update = (...args) => new Promise((resolve) => {
  // без --env: обновлялка сама берёт <сайт>/.env рядом с папкой app
  const c = spawn(process.execPath, [path.join(OPT, 'deploy', 'update.mjs'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
  c.on('close', () => resolve(out));
});
const state = () => JSON.parse(fs.readFileSync(path.join(SRV, 'data', 'update.json'), 'utf8'));
const ask = () => fs.writeFileSync(path.join(SRV, 'data', 'update-request'), 'x'); // «Проверить обновления» в mdhub
const head = () => git(OPT, 'rev-parse', 'HEAD').slice(0, 12);

// ---------- проверки ----------
spawnSync(process.execPath, [path.join(T, 'restart.mjs')]);
if (!(await waitBoot(b1))) fail('поставленный mdhub не поднялся');
const c1 = await cfg();
if (c1.version !== '0.1.1' || c1.source !== 'stamp') fail(`версия после установки: ${JSON.stringify(c1)}`);
pass(`установлен клоном: ${c1.version} · ${c1.build} (из version.json), отвечает`);

let out = await update('--check');
if (state().state !== 'current') fail(`та же версия — ожидалось «current», а ${state().state}\n${out}`);
pass('новых коммитов нет — «обновлений нет»');

const b2 = commit('Новая кнопка в меню', () => fs.appendFileSync(W('public', 'js', 'dom.js'), '\n// update-check 2\n'));
out = await update('--check');
let s = state();
if (s.state !== 'available' || s.latest?.version !== '0.1.2' || !s.changes?.[0]?.includes('Новая кнопка в меню')) fail(`--check: ${JSON.stringify(s)}\n${out}`);
if ((await cfg()).boot !== b1) fail('--check поставил обновление');
pass(`--check: «Доступна 0.1.2», в списке коммит «${s.changes[0].split(' ').slice(2).join(' ')}», ничего не поставлено`);
await update();
if (state().state !== 'available' || head() !== b1) fail('по расписанию проверка не выждала интервал');
pass('по расписанию — ждёт MDHUB_UPDATE_EVERY минут после прошлой проверки');

ask();
out = await update();
s = state();
if (s.state !== 'installed' || !(await waitBoot(b2)) || head() !== b2) fail(`по кнопке не поставилось: ${s.state} ${s.error ?? ''}\n${out}`);
if ((await cfg()).version !== '0.1.2' || s.previous?.version !== '0.1.1') fail(`после установки: ${JSON.stringify(await cfg())} ${JSON.stringify(s)}`);
pass(`«Проверить обновления» → 0.1.1 → 0.1.2, перезапуск, отвечает ${b2}; шаги: ${s.steps.join(' → ')}`);

// свои команды при обновлении: after-update.mjs от пользователя mdhub (здесь — от себя)
const b3 = commit('Хук после обновления', () => fs.writeFileSync(W('deploy', 'after-update.mjs'),
  "import fs from 'node:fs'; import path from 'node:path';\nfs.writeFileSync(path.join(process.env.MDHUB_DATA, 'hook.txt'), `${process.env.MDHUB_FROM.slice(0, 12)}→${process.env.MDHUB_TO.slice(0, 12)}`);\nconsole.log('миграция данных: ок');\n"));
await update('--install');
const hook = fs.readFileSync(path.join(SRV, 'data', 'hook.txt'), 'utf8');
if (state().state !== 'installed' || hook !== `${b2}→${b3}` || !(await waitBoot(b3))) fail(`after-update.mjs: ${state().state} ${hook}`);
pass(`after-update.mjs выполнен (${hook}), вывод в шагах: «${state().steps.find((x) => x.startsWith('after-update'))}»`);

// package-lock.json поменялся → npm ci (здесь — отметка)
const b4 = commit('Обновлены библиотеки', () => fs.appendFileSync(W('package-lock.json'), '\n'));
await update('--install');
if (state().state !== 'installed' || !fs.existsSync(NPM_MARK) || !(await waitBoot(b4))) fail(`npm при смене package-lock.json: ${state().state} ${state().error ?? ''}`);
pass('package-lock.json изменился → npm ci в новом коде до переключения');

// сломанный сервер — откат, и не по кругу
const b5 = commit('Сломанный сервер', () => fs.appendFileSync(W('server', 'main.mjs'), '\nthrow new Error("сломано для проверки");\n'));
out = await update('--install');
s = state();
if (s.state !== 'rolled-back' || s.failed?.slice(0, 12) !== b5 || !(await waitBoot(b4)) || head() !== b4) fail(`сломанный сервер: ${s.state} ${s.error ?? ''}\n${out}`);
ask();
out = await update();
if (state().state !== 'rolled-back' || (await cfg()).boot !== b4 || head() !== b4) fail(`повторная проверка снова ставила сломанную: ${state().state}\n${out}`);
pass(`сломанная 0.1.5 не поднялась — откат на ${b4}; повторная проверка её не ставит снова`);

// сломанный after-update — откат до перезапуска
const b6 = commit('Починен сервер, сломан хук', () => {
  const f = W('server', 'main.mjs');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('\nthrow new Error("сломано для проверки");\n', ''));
  fs.writeFileSync(W('deploy', 'after-update.mjs'), "console.error('миграция упала'); process.exit(3);\n");
});
const pidBefore = fs.readFileSync(PID, 'utf8');
ask();
out = await update();
s = state();
if (s.state !== 'rolled-back' || !/after-update/.test(s.error) || head() !== b4 || fs.readFileSync(PID, 'utf8') !== pidBefore) fail(`сломанный хук: ${s.state} ${s.error ?? ''}\n${out}`);
pass(`after-update.mjs упал — откат на ${b4} без перезапуска службы (${b6} не встал)`);

const b7 = commit('Починен хук', () => fs.rmSync(W('deploy', 'after-update.mjs')));
await update('--install');
if (state().state !== 'installed' || !(await waitBoot(b7)) || (await cfg()).version !== '0.1.7') fail(`после починки: ${state().state} ${state().error ?? ''}`);
pass(`следующий коммит встал: ${(await cfg()).version} · ${b7}`);

cleanup();
await sleep(300);
fs.rmSync(T, { recursive: true, force: true });
console.log(`\nВсе проверки прошли: ${ok}.`);
