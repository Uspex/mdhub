// Server control: mdhub.cmd (= node app/scripts/ctl.mjs) [start] | stop | restart | status | logs | window
// window [--file <path>] [--existing] — the MDhub window for Windows (called by MDhub.exe): starts the server if needed and
// opens Edge in app mode with its own profile; --file — open a file (in its project, outside the projects — in «Файлы») or a folder (added as a project if missing);
// --existing — a window is already open: the file is handed to it, no new window.
// No argument — start (this is how mdhub.cmd works on double click): server in the background, log logs/mdhub.log.
// Port and the rest — from .env (server/env.mjs); --env <file> is passed on to the server.
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSettings } from '../server/env.mjs';
import { translate, pickLang } from '../public/js/shared/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // code: mdhub\app
const HOME = path.dirname(ROOT); // instance: mdhub (.env, data, logs, .run, .tmp, dist)
let settings;
try { settings = loadSettings(); } catch (e) { console.log(e.message); process.exit(1); } // already in MDHUB_LANG (env.mjs)
// messages in the instance language: MDHUB_LANG from the environment (MDhub.exe passes the one it read from .env),
// otherwise from .env, otherwise English
const LANG = pickLang(process.env.MDHUB_LANG || settings.lang || 'en');
const t = (text, params) => translate(LANG, text, params);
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
  child.on('error', () => console.log(t('Open in the browser: {url}', { url: URL })));
  child.unref();
}

async function start(open = !noOpen) {
  if (await alive()) { console.log(t('MDhub is already running: {url}', { url: URL })); if (open) openBrowser(); return true; }
  fs.mkdirSync(path.dirname(PID), { recursive: true }); fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const logStart = fs.existsSync(LOG) ? fs.statSync(LOG).size : 0;
  const out = fs.openSync(LOG, 'a');
  const child = spawn(process.execPath, [path.join(ROOT, 'server', 'main.mjs'), ...envArgs], { cwd: HOME, detached: true, stdio: ['ignore', out, out], windowsHide: true });
  fs.writeFileSync(PID, String(child.pid));
  child.unref();
  let exited = false;
  child.on('exit', () => { exited = true; });
  for (let i = 0; i < 40 && !exited; i++) {
    if (await alive()) { console.log(t('MDhub started: {url}', { url: URL })); if (open) openBrowser(); return true; }
    await sleep(250);
  }
  let fresh = '';
  try { fresh = fs.readFileSync(LOG, 'utf8').slice(logStart).trim(); } catch { /* no log */ }
  fail(`${exited ? t('MDhub did not start — the server exited right away.') : t('MDhub did not start within 10 s.')}\n${fresh ? `${t('Log ({path}):', { path: LOG })}\n${fresh}` : t('Log: {path}', { path: LOG })}`);
  return false;
}

// ---------- the MDhub window for Windows: Edge (or Chrome) in app mode ----------
function appBrowser() {
  const env = process.env, roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean);
  for (const rel of ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']) {
    for (const r of roots) { const p = path.join(r, rel); if (fs.existsSync(p)) return p; }
  }
  return null;
}
/**
 * Spell-check dictionary languages ("Settings" dialog → data\window.json) go into the Edge profile settings of the MDhub
 * window. A page cannot pick a dictionary, and Edge reads them at startup; while the profile is in use (Edge runs with it
 * and holds the lockfile) we leave it alone — on exit Edge would write its own settings over ours.
 */
function spellLangs(profile, langs) {
  const lock = path.join(profile, 'lockfile');
  try { fs.closeSync(fs.openSync(lock, 'r+')); } catch (e) { if (e.code !== 'ENOENT') return; }
  const file = path.join(profile, 'Default', 'Preferences');
  let p = {};
  try { p = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') return; } // corrupted — leave it alone
  const list = (s) => String(s ?? '').split(',').filter(Boolean);
  const add = (s) => [...new Set([...list(s), ...langs])].join(',');
  if (JSON.stringify(p.spellcheck?.dictionaries ?? []) === JSON.stringify(langs) && langs.every((l) => list(p.intl?.selected_languages).includes(l))) return;
  p.spellcheck = { ...p.spellcheck, dictionaries: langs };
  // a dictionary is enabled only for languages in the browser's language list
  p.intl = { ...p.intl, selected_languages: add(p.intl?.selected_languages ?? 'ru'), accept_languages: add(p.intl?.accept_languages ?? 'ru') };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.mdhub-tmp', JSON.stringify(p));
    fs.renameSync(file + '.mdhub-tmp', file);
  } catch (e) { console.log(t('Dictionary languages were not saved: {error}', { error: e.message })); }
}
async function windowCmd() {
  if (!(await start(false))) return;
  const file = argOf('--file'), existing = process.argv.includes('--existing');
  let query = '';
  if (file) {
    const res = await fetch(URL + 'api/open-path', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MDHub': '1', 'X-MDHub-Lang': LANG }, body: JSON.stringify({ path: file, deliver: existing }) });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) return fail(r.error || t('Could not open {file}', { file }));
    query = `&${new URLSearchParams({ project: r.project, ...(r.file ? { file: r.file } : {}), ...(r.added ? { added: '1' } : {}) })}`;
  }
  if (existing) return; // the open window picks up the file itself (GET /api/inbox); MDhub.exe brings it to the front
  const browser = appBrowser();
  if (!browser) { console.log(t('Edge or Chrome was not found — opening in the default browser.')); spawn('cmd', ['/c', 'start', '', URL + query.replace(/^&/, '?')], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return; }
  // own profile: a separate window and taskbar icon; the browser remembers the window size and position itself
  const profile = path.join(process.env.LOCALAPPDATA || path.join(HOME, '.tmp'), 'MDhub', 'window');
  const first = !fs.existsSync(profile);
  query = `?window=1${query}`; // MDhub window marker: only this window picks up files handed over from Explorer
  // the window reports "maximized" to the server itself (POST /api/window-state); Edge remembers a normal window's position and size
  const st = await fetch(URL + 'api/window-state').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  if (st.spellLangs?.length) spellLangs(profile, st.spellLangs);
  const args = [`--app=${URL}${query}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    ...(st.maximized ? ['--start-maximized'] : first ? ['--window-size=1400,900'] : [])];
  spawn(browser, args, { detached: true, stdio: 'ignore' }).unref();
  console.log(t('MDhub window: {url}', { url: `${URL}${query}` }));
}

async function stop() {
  let killed = false;
  if (fs.existsSync(PID)) {
    const pid = fs.readFileSync(PID, 'utf8').trim();
    try {
      if (process.platform === 'win32') execSync(`taskkill /PID ${pid} /T /F`, { stdio: 'ignore' });
      else process.kill(Number(pid), 'SIGTERM');
      console.log(t('Stopped (PID {pid}).', { pid })); killed = true;
    } catch { /* the process is already gone */ }
    fs.rmSync(PID, { force: true });
  }
  if (await alive()) {
    try { await fetch(URL + 'api/server/stop', { method: 'POST', headers: { 'X-MDHub': '1' } }); } catch { /* already closed */ }
    for (let i = 0; i < 20 && await alive(); i++) await sleep(250);
    console.log((await alive()) ? t('Could not stop it.') : t('Stopped.'));
  } else if (!killed) console.log(t('Not running.'));
}

if (cmd === 'start') await start();
else if (cmd === 'stop') await stop();
else if (cmd === 'restart') { await stop(); await sleep(400); await start(); }
else if (cmd === 'logs') console.log(fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').split('\n').slice(-40).join('\n') : t('No log yet.'));
else if (cmd === 'window') await windowCmd();
else if (cmd === 'status') console.log((await alive()) ? t('Running: {url}', { url: URL }) : t('Not running.'));
else fail(t('Unknown command “{cmd}”. Available: start, stop, restart, status, logs, window.', { cmd }));
