// Управление сервером: mdhub.cmd (= node app/scripts/ctl.mjs) [start] | stop | restart | status | logs | window
// window [--file <путь>] [--existing] — окно MDhub для Windows (его зовёт MDhub.exe): сервер, если не запущен, и окно Edge
// в режиме приложения со своим профилем; --file — открыть .md (папка подключается проектом, если её нет); --existing —
// окно уже открыто: файл передаётся ему, нового окна нет.
// Без аргумента — start (так mdhub.cmd работает по двойному клику): сервер фоном, лог logs/mdhub.log.
// Порт и прочее — из .env (server/env.mjs); --env <файл> передаётся серверу.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSettings } from '../server/env.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // код: mdhub\app
const HOME = path.dirname(ROOT); // экземпляр: mdhub (.env, data, logs, .run, .tmp, dist)
let settings;
try { settings = loadSettings(); } catch (e) { console.log(e.message); process.exit(1); }
const { port } = settings;
const URL = `http://127.0.0.1:${port}/`;
const envArgs = process.argv.includes('--env') ? ['--env', settings.file] : [];
const PID = path.join(HOME, '.run', 'mdhub.pid'), LOG = path.join(HOME, 'logs', 'mdhub.log');
const cmd = process.argv.slice(2).find((a, i, arr) => !a.startsWith('--') && arr[i - 1] !== '--env') ?? 'start';
const noOpen = process.argv.includes('--no-open');
const argOf = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };

async function alive() { try { return (await fetch(URL + 'api/config')).ok; } catch { return false; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function fail(msg) { console.log(msg); process.exitCode = 1; }
function openBrowser() {
  const [bin, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', URL]]
    : process.platform === 'darwin' ? ['open', [URL]] : ['xdg-open', [URL]];
  const child = spawn(bin, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => console.log(`Откройте в браузере: ${URL}`));
  child.unref();
}

async function start(open = !noOpen) {
  if (await alive()) { console.log(`MDhub уже работает: ${URL}`); if (open) openBrowser(); return true; }
  fs.mkdirSync(path.dirname(PID), { recursive: true }); fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const logStart = fs.existsSync(LOG) ? fs.statSync(LOG).size : 0;
  const out = fs.openSync(LOG, 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'main.mjs'), ...envArgs], { cwd: HOME, detached: true, stdio: ['ignore', out, out], windowsHide: true });
  fs.writeFileSync(PID, String(child.pid));
  child.unref();
  let exited = false;
  child.on('exit', () => { exited = true; });
  for (let i = 0; i < 40 && !exited; i++) {
    if (await alive()) { console.log(`MDhub запущен: ${URL}`); if (open) openBrowser(); return true; }
    await sleep(250);
  }
  let fresh = '';
  try { fresh = fs.readFileSync(LOG, 'utf8').slice(logStart).trim(); } catch { /* лога нет */ }
  fail(`MDhub не запустился${exited ? ' — сервер сразу завершился' : ' за 10 с'}.\n${fresh ? `Лог (${LOG}):\n${fresh}` : `Лог: ${LOG}`}`);
  return false;
}

// ---------- окно MDhub для Windows: Edge (или Chrome) в режиме приложения ----------
function appBrowser() {
  const env = process.env, roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean);
  for (const rel of ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']) {
    for (const r of roots) { const p = path.join(r, rel); if (fs.existsSync(p)) return p; }
  }
  return null;
}
/**
 * Языки словаря орфографии (окно «Настройки» → data\window.json) — в настройки профиля Edge окна MDhub. Страница выбрать
 * словарь не может, а Edge читает их при запуске; пока профиль занят (Edge с ним запущен, держит lockfile), не трогаем —
 * при выходе он записал бы свои настройки поверх.
 */
function spellLangs(profile, langs) {
  const lock = path.join(profile, 'lockfile');
  try { fs.closeSync(fs.openSync(lock, 'r+')); } catch (e) { if (e.code !== 'ENOENT') return; }
  const file = path.join(profile, 'Default', 'Preferences');
  let p = {};
  try { p = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return; } // испорчен — не трогаем
  const list = (s) => String(s ?? '').split(',').filter(Boolean);
  const add = (s) => [...new Set([...list(s), ...langs])].join(',');
  if (JSON.stringify(p.spellcheck?.dictionaries ?? []) === JSON.stringify(langs) && langs.every((l) => list(p.intl?.selected_languages).includes(l))) return;
  p.spellcheck = { ...p.spellcheck, dictionaries: langs };
  // словарь включается только для языков из списка языков браузера
  p.intl = { ...p.intl, selected_languages: add(p.intl?.selected_languages ?? 'ru'), accept_languages: add(p.intl?.accept_languages ?? 'ru') };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.mdhub-tmp', JSON.stringify(p));
    fs.renameSync(file + '.mdhub-tmp', file);
  } catch (e) { console.log(`Языки словаря не записаны: ${e.message}`); }
}
async function windowCmd() {
  if (!(await start(false))) return;
  const file = argOf('--file'), existing = process.argv.includes('--existing');
  let query = '';
  if (file) {
    const res = await fetch(URL + 'api/open-path', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MDHub': '1' }, body: JSON.stringify({ path: file, deliver: existing }) });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) return fail(r.error || `Не удалось открыть ${file}`);
    query = `&${new URLSearchParams({ project: r.project, ...(r.file ? { file: r.file } : {}), ...(r.added ? { added: '1' } : {}) })}`;
  }
  if (existing) return; // открытое окно заберёт файл само (GET /api/inbox), а вперёд его выведет MDhub.exe
  const browser = appBrowser();
  if (!browser) { console.log('Не найден Edge или Chrome — открываю в браузере по умолчанию.'); spawn('cmd', ['/c', 'start', '', URL + query.replace(/^&/, '?')], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return; }
  // свой профиль: отдельное окно и значок на панели задач; размер и место окна браузер запоминает сам
  const profile = path.join(process.env.LOCALAPPDATA || path.join(HOME, '.tmp'), 'MDhub', 'window');
  const first = !fs.existsSync(profile);
  query = `?window=1${query}`; // метка окна MDhub: только оно забирает файлы, переданные из Проводника
  // «развёрнуто» окно сообщает серверу само (POST /api/window-state); место и размер обычного окна Edge помнит сам
  const st = await fetch(URL + 'api/window-state').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  if (st.spellLangs?.length) spellLangs(profile, st.spellLangs);
  const args = [`--app=${URL}${query}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    ...(st.maximized ? ['--start-maximized'] : first ? ['--window-size=1400,900'] : [])];
  spawn(browser, args, { detached: true, stdio: 'ignore' }).unref();
  console.log(`Окно MDhub: ${URL}${query}`);
}

async function stop() {
  let killed = false;
  if (fs.existsSync(PID)) {
    const pid = fs.readFileSync(PID, 'utf8').trim();
    try {
      if (process.platform === 'win32') execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
      else process.kill(Number(pid), 'SIGTERM');
      console.log(`Остановлен (PID ${pid}).`); killed = true;
    } catch { /* процесса уже нет */ }
    fs.rmSync(PID, { force: true });
  }
  if (await alive()) {
    try { await fetch(URL + 'api/server/stop', { method: 'POST', headers: { 'X-MDHub': '1' } }); } catch { /* уже закрылся */ }
    for (let i = 0; i < 20 && await alive(); i++) await sleep(250);
    console.log((await alive()) ? 'Не удалось остановить.' : 'Остановлен.');
  } else if (!killed) console.log('Не запущен.');
}

if (cmd === 'start') await start();
else if (cmd === 'stop') await stop();
else if (cmd === 'restart') { await stop(); await sleep(400); await start(); }
else if (cmd === 'logs') console.log(fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').slice(-40).join('\n') : 'Лога нет.');
else if (cmd === 'window') await windowCmd();
else if (cmd === 'status') console.log((await alive()) ? `Работает: ${URL}` : 'Не запущен.');
else fail(`Неизвестная команда «${cmd}». Есть: start, stop, restart, status, logs, window.`);
