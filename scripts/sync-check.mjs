// Server and sync check on the PC: two mdhub instances — "VPS" (server mode, port 34902) and "PC" (34903, syncs with
// it). Folders are copies of the Sandbox project (`pesochnitsa`) in .tmp\sync-check; project documents are not touched.
// Run: node app/scripts/sync-check.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { scanFiles } from '../server/sync.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // code: mdhub\app
const HOME = path.dirname(ROOT); // instance: mdhub (.env, data, logs, .run, .tmp, dist)
const BASE = path.join(HOME, '.tmp', 'sync-check');
const VPS = { port: 34902, dir: path.join(BASE, 'vps') }, PC = { port: 34903, dir: path.join(BASE, 'pc') };
const PASSWORD = crypto.randomBytes(9).toString('base64url'), TOKEN = crypto.randomBytes(24).toString('base64url');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0;
const step = (name) => { ok++; console.log(`✔ ${name}`); };

// ---------- setup ----------
fs.rmSync(BASE, { recursive: true, force: true });
function setup(inst, env, withSandbox) {
  const docs = path.join(inst.dir, 'docs');
  fs.mkdirSync(path.join(inst.dir, 'data'), { recursive: true });
  if (withSandbox) fs.cpSync(path.join(HOME, '.tmp', 'sandbox'), docs, { recursive: true, filter: (s) => !s.includes('.mdhub_trash') });
  else fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(inst.dir, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: 'docs', title: 'Проверка', root: docs }] })); // i18n-ok — Cyrillic test data
  fs.writeFileSync(path.join(inst.dir, '.env'), Object.entries({ MDHUB_PORT: inst.port, MDHUB_DATA: 'data', ...env }).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  inst.docs = docs;
}
// a "server" as on the VPS: password login, device token
setup(VPS, { MDHUB_MODE: 'server', MDHUB_PASSWORD: PASSWORD, MDHUB_SYNC_TOKENS: `pc:${TOKEN}`, MDHUB_HOSTS: `127.0.0.1:${VPS.port},localhost:${VPS.port}` }, false);
setup(PC, { MDHUB_SYNC_URL: `http://127.0.0.1:${VPS.port}`, MDHUB_SYNC_TOKEN: TOKEN, MDHUB_SYNC_INTERVAL: 3600 }, true);

function start(inst) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MDHUB_')));
  inst.proc = spawn(process.execPath, [path.join(ROOT, 'server', 'main.mjs'), '--env', path.join(inst.dir, '.env')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  inst.log = '';
  inst.proc.stdout.on('data', (d) => { inst.log += d; });
  inst.proc.stderr.on('data', (d) => { inst.log += d; });
  return waitUp(inst);
}
async function waitUp(inst) {
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://127.0.0.1:${inst.port}/api/config`)).ok) return; } catch { /* not up yet */ } await sleep(150); }
  throw new Error(`did not start ${inst.port}:\n${inst.log}`);
}
function stop(inst) { inst.proc?.kill(); inst.proc = null; return sleep(300); }

async function req(inst, method, url, body, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${inst.port}${url}`, {
    method, redirect: 'manual',
    headers: { ...(method !== 'GET' ? { 'Content-Type': 'application/json', 'X-MDHub': '1' } : {}), ...(inst.cookie ? { Cookie: inst.cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
}
const pcSync = async () => (await req(PC, 'POST', '/api/sync/now', { project: 'docs' })).data.projects.docs;
const read = (inst, rel) => fs.readFileSync(path.join(inst.docs, ...rel.split('/')), 'utf8');
const write = (inst, rel, text) => fs.writeFileSync(path.join(inst.docs, ...rel.split('/')), text);
const exists = (inst, rel) => fs.existsSync(path.join(inst.docs, ...rel.split('/')));
function same() {
  const a = scanFiles(PC.docs).files, b = scanFiles(VPS.docs).files;
  assert.deepEqual(a, b, 'the PC and server folders diverged');
  return Object.keys(a).length;
}

try {
  await start(VPS); await start(PC);

  // ---------- server protection ----------
  assert.equal((await req(VPS, 'GET', '/api/tree?project=docs')).status, 401);
  assert.equal((await req(VPS, 'GET', '/api/projects')).status, 401);
  // a guest goes straight to login; MDhub has no public pages (landing, demo)
  let guest = await req(VPS, 'GET', '/');
  assert.equal(guest.status, 302); assert.equal(guest.headers.get('location'), '/login');
  assert.match((await req(VPS, 'GET', '/login')).data, /MDhub — sign in/); // login.html: English source, translated on the page
  for (const p of ['/demo', '/about', '/api/demo/bundle', '/landing.html']) assert.equal((await req(VPS, 'GET', p)).status, 404, `${p} — must be absent`);
  assert.equal((await req(VPS, 'PUT', '/api/file', { project: 'docs', path: 'welcome.md', content: 'x', hash: '' })).status, 401);
  assert.equal((await req(VPS, 'GET', '/files/docs/img/x.png')).status, 401);
  assert.equal((await req(VPS, 'GET', '/api/config')).data.authed, false);
  // server messages: without X-MDHub-Lang (devices, old clients) — the instance language (MDHUB_LANG, English by
  // default), with it — in the client's language
  let wrong = await req(VPS, 'POST', '/api/login', { password: 'не тот' }); // i18n-ok — Cyrillic test data
  assert.equal(wrong.status, 401); assert.equal(wrong.data.error, 'Wrong password.');
  wrong = await req(VPS, 'POST', '/api/login', { password: 'не тот' }, { 'X-MDHub-Lang': 'ru' }); // i18n-ok — test data
  assert.equal(wrong.status, 401); assert.equal(wrong.data.error, 'Неверный пароль.'); // i18n-ok — the Russian translation
  assert.equal((await req(VPS, 'POST', '/api/login', { password: PASSWORD }, { 'X-MDHub': '' })).status, 403);
  assert.equal((await req(VPS, 'POST', '/api/login', { password: PASSWORD }, { Origin: 'https://evil.example' })).status, 403);
  const login = await req(VPS, 'POST', '/api/login', { password: PASSWORD });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Strict/); assert.match(setCookie, /Secure/);
  VPS.cookie = setCookie.split(';')[0];
  const vpsProjects = await req(VPS, 'GET', '/api/projects');
  assert.equal(vpsProjects.status, 200);
  // the server keeps folder paths to itself: the list has no root
  assert.ok(vpsProjects.data.projects.length && vpsProjects.data.projects.every((p) => p.id && p.title && !('root' in p)), JSON.stringify(vpsProjects.data));
  assert.match((await req(VPS, 'GET', '/')).data, /id="topbar"/);
  assert.equal((await req(VPS, 'GET', '/api/tree?project=nope')).data.error, 'Project not found: nope');
  assert.equal((await req(VPS, 'GET', '/api/tree?project=nope', null, { 'X-MDHub-Lang': 'ru' })).data.error, 'Проект не найден: nope'); // i18n-ok — the Russian translation
  assert.equal((await req(VPS, 'POST', '/api/title', { project: 'docs', path: 'x.md', title: 'x' }, { 'X-MDHub': '' })).status, 403);
  assert.equal((await req(VPS, 'GET', '/api/projects', null, { Cookie: VPS.cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) })).status, 401);
  assert.equal((await req({ port: VPS.port }, 'GET', '/sync/v1/index?project=docs')).status, 401);
  assert.equal((await req({ port: VPS.port }, 'GET', '/sync/v1/index?project=docs', null, { Authorization: 'Bearer wrong-token' })).status, 401);
  assert.equal((await req({ port: VPS.port }, 'GET', '/sync/v1/file?project=docs&path=../.env', null, { Authorization: `Bearer ${TOKEN}` })).status, 400);
  assert.equal((await req({ port: PC.port }, 'GET', '/sync/v1/index?project=docs', null, { Authorization: `Bearer ${TOKEN}` })).status, 404);
  // a foreign Host (fetch won't override it — use http.request)
  const hostStatus = await new Promise((res, rej) => http.get({ host: '127.0.0.1', port: VPS.port, path: '/api/projects', headers: { Host: 'evil.example', Cookie: VPS.cookie } }, (r) => { r.resume(); res(r.statusCode); }).on('error', rej));
  assert.equal(hostStatus, 403);
  assert.match(VPS.log, /login succeeded/); assert.match(VPS.log, /wrong password/); assert.match(VPS.log, / · mode server/);
  step('server: a guest goes to /login, no public pages (404), without login 401; a wrong password, a foreign Origin and a forged cookie are refused; a device token is required; the log is in English by default');

  // ---------- first sync: everything from the PC goes to the empty server ----------
  assert.equal((await req(PC, 'GET', '/api/sync/status')).data.enabled, true);
  assert.deepEqual((await req(PC, 'GET', '/api/sync/remotes')).data.projects, [{ id: 'docs', title: 'Проверка' }]); // i18n-ok — test data
  await req(PC, 'POST', '/api/sync/link', { project: 'docs', remote: 'docs' });
  let st = await pcSync();
  assert.equal(st.state, 'idle', st.error);
  const n = same();
  step(`first sync: ${n} files (md, images, .kb.json) went to the empty server`);

  // ---------- the server version is visible on the PC ----------
  const vpsCfg = (await req(VPS, 'GET', '/api/config')).data, pcStatus = (await req(PC, 'GET', '/api/sync/status')).data;
  assert.match(vpsCfg.build, /^[0-9a-f]{12}$/);
  assert.deepEqual(pcStatus.server && { version: pcStatus.server.version, build: pcStatus.server.build }, { version: vpsCfg.version, build: vpsCfg.build });
  assert.deepEqual({ version: pcStatus.self.version, build: pcStatus.self.build }, { version: vpsCfg.version, build: vpsCfg.build });
  // updates from git are "configured" if the code is a git clone (as after deploy/install.sh)
  assert.equal((await req(VPS, 'GET', '/api/update')).data.configured, fs.existsSync(path.join(ROOT, '.git')));
  step(`version: the PC sees the server version ${vpsCfg.version} · ${vpsCfg.build} (the same as its own)`);

  // ---------- edit on the PC via mdhub ----------
  const f = (await req(PC, 'GET', '/api/file?project=docs&path=formatting_example.md')).data;
  assert.equal((await req(PC, 'PUT', '/api/file', { project: 'docs', path: 'formatting_example.md', content: f.content + '\nПравка с ПК.\n', hash: f.hash })).status, 200); // i18n-ok — test data
  await sleep(1600); // sync after an edit runs by itself, one second later
  assert.match(read(VPS, 'formatting_example.md'), /Правка с ПК\./); same();
  step('an edit in mdhub on the PC goes to the server by itself (sync one second after saving)');

  // ---------- edit on the server via mdhub ----------
  const g = (await req(VPS, 'GET', '/api/file?project=docs&path=frontmatter_example.md')).data;
  await req(VPS, 'PUT', '/api/file', { project: 'docs', path: 'frontmatter_example.md', content: g.content + '\nПравка с телефона.\n', hash: g.hash }); // i18n-ok — test data
  await req(VPS, 'POST', '/api/create', { project: 'docs', dir: '', title: 'Заметка с телефона', kind: 'file' }); // i18n-ok — test data
  st = await pcSync();
  assert.match(read(PC, 'frontmatter_example.md'), /Правка с телефона\./);
  assert.ok(exists(PC, 'zametka_s_telefona.md')); same();
  assert.match(read(PC, '.kb.json'), /Заметка с телефона/);
  step('an edit and a new file in mdhub on the server reach the PC together with the title in .kb.json');

  // ---------- edit by an agent bypassing mdhub ----------
  write(PC, 'main_loop.md', read(PC, 'main_loop.md') + '\nДописал агент.\n'); // i18n-ok — test data
  await pcSync();
  assert.match(read(VPS, 'main_loop.md'), /Дописал агент\./); same();
  step('an edit of a file on disk bypassing mdhub goes to the server');

  // ---------- conflict ----------
  const PC_TEXT = 'Версия ПК\n', VPS_TEXT = 'Версия сервера\n'; // i18n-ok — Cyrillic test data
  write(PC, 'formatting_example.md', PC_TEXT);
  write(VPS, 'formatting_example.md', VPS_TEXT);
  st = await pcSync();
  await pcSync();
  const copy = st.conflicts.at(-1)?.copy;
  assert.ok(copy && /^formatting_example\.konflikt-\d\d-\d\d-\d{4}-\d{4}\.md$/.test(copy), JSON.stringify(st.conflicts));
  assert.equal(read(PC, 'formatting_example.md'), PC_TEXT);
  assert.equal(read(VPS, 'formatting_example.md'), PC_TEXT);
  assert.equal(read(PC, copy), VPS_TEXT);
  assert.equal(read(VPS, copy), VPS_TEXT); same();
  step(`simultaneous edit: the PC version keeps the name, the server one lies next to it (${copy}) on both sides`);

  // ---------- a manifest conflict is merged ----------
  await req(PC, 'POST', '/api/title', { project: 'docs', path: 'formatting_example.md', title: 'Пример (ПК)' }); // i18n-ok — test data
  await req(VPS, 'POST', '/api/title', { project: 'docs', path: 'frontmatter_example.md', title: 'Шапка (сервер)' }); // i18n-ok — test data
  await sleep(1600); await pcSync();
  for (const inst of [PC, VPS]) { const m = read(inst, '.kb.json'); assert.match(m, /Пример \(ПК\)/); assert.match(m, /Шапка \(сервер\)/); }
  same();
  step('titles changed on both sides in one folder are merged in .kb.json without a conflict');

  // ---------- deletion and move ----------
  await req(VPS, 'POST', '/api/delete', { project: 'docs', path: 'zametka_s_telefona.md' });
  st = await pcSync();
  // a deletion on the server waits for confirmation on the PC
  assert.ok(exists(PC, 'zametka_s_telefona.md'));
  assert.deepEqual(st.pending.map((x) => x.path), ['zametka_s_telefona.md']);
  st = (await req(PC, 'POST', '/api/sync/deletions', { project: 'docs', action: 'delete' })).data.projects.docs;
  assert.equal(st.pending.length, 0);
  assert.ok(!exists(PC, 'zametka_s_telefona.md'));
  const trashed = fs.readdirSync(path.join(PC.docs, '.mdhub_trash'));
  assert.ok(trashed.some((d) => fs.existsSync(path.join(PC.docs, '.mdhub_trash', d, 'zametka_s_telefona.md'))));
  const mv = await req(PC, 'POST', '/api/move', { project: 'docs', from: 'main_loop.md', toDir: 'design' });
  assert.equal(mv.status, 200, JSON.stringify(mv.data));
  await sleep(1600); await pcSync();
  assert.ok(!exists(VPS, 'main_loop.md') && exists(VPS, 'design/main_loop.md')); same();
  step('a deletion on the server waits for confirmation on the PC, then the file goes to the .mdhub_trash bin; a move on the PC — the file moved on the server');

  // ---------- deleted on one side, edited on the other ----------
  write(VPS, 'frontmatter_example.md', read(VPS, 'frontmatter_example.md') + '\nЕщё правка на сервере.\n'); // i18n-ok — test data
  fs.rmSync(path.join(PC.docs, 'frontmatter_example.md'));
  await pcSync();
  assert.match(read(PC, 'frontmatter_example.md'), /Ещё правка на сервере\./); same();
  step('deleted on the PC but edited on the server — the edit comes back to the PC');

  // ---------- no connection ----------
  await stop(VPS);
  const OFFLINE = 'Правка без связи\n'; // i18n-ok — Cyrillic test data
  write(PC, 'formatting_example.md', OFFLINE);
  st = await pcSync();
  assert.equal(st.state, 'error'); assert.ok(st.error);
  await start(VPS);
  st = await pcSync();
  assert.equal(st.state, 'idle', st.error);
  assert.equal(read(VPS, 'formatting_example.md'), OFFLINE); same();
  step('the server is unavailable — state "error", the edit waits; the server is back — the edit arrived');

  // ---------- a new project from the browser / phone: only a title and a slug, the folder is in the projects folder ----------
  const PROJ_DIR = path.join(VPS.dir, 'projects');
  const evil = path.join(VPS.dir, 'evil');
  let np = await req(VPS, 'POST', '/api/projects', { title: 'Мой проект', root: evil, create: true }); // i18n-ok — Cyrillic test data
  assert.equal(np.status, 200, JSON.stringify(np.data));
  assert.deepEqual(np.data, { id: 'moy_proekt', title: 'Мой проект', slug: 'moy_proekt' }); // i18n-ok — test data
  assert.ok(fs.statSync(path.join(PROJ_DIR, 'moy_proekt')).isDirectory());
  assert.ok(!fs.existsSync(evil), 'a path from the browser must be ignored');
  np = await req(VPS, 'POST', '/api/projects', { title: 'Мой проект' }); // i18n-ok — test data
  assert.equal(np.data.slug, 'moy_proekt_2');
  fs.mkdirSync(path.join(PROJ_DIR, 'old_notes'));
  fs.writeFileSync(path.join(PROJ_DIR, 'old_notes', 'a.md'), '# A\n');
  np = await req(VPS, 'POST', '/api/projects', { title: 'Old notes', slug: 'old_notes' });
  assert.equal(np.status, 200); assert.equal(np.data.slug, 'old_notes');
  assert.equal(fs.readFileSync(path.join(PROJ_DIR, 'old_notes', 'a.md'), 'utf8'), '# A\n');
  np = await req(VPS, 'POST', '/api/projects', { title: 'Again', slug: 'old_notes' });
  assert.equal(np.status, 409); assert.equal(np.data.error, 'The folder old_notes is already a project.');
  for (const slug of ['../x', 'Bad', 'a b', 'a/b']) assert.equal((await req(VPS, 'POST', '/api/projects', { title: 'X', slug })).status, 400, slug);
  assert.equal((await req(VPS, 'POST', '/api/projects', { title: ' ' })).status, 400);
  assert.deepEqual(fs.readdirSync(PROJ_DIR).sort(), ['moy_proekt', 'moy_proekt_2', 'old_notes']);
  const listed = (await req(VPS, 'GET', '/api/projects')).data.projects.map((p) => p.id);
  assert.ok(['moy_proekt', 'moy_proekt_2', 'old_notes'].every((id) => listed.includes(id)), listed.join());
  assert.equal((await req(VPS, 'GET', '/api/tree?project=old_notes')).status, 200);
  step('server: a new project is a folder <projects>/<slug>: the slug from the title (a taken one gets a number) or given; an existing folder is connected; a path from the browser is ignored, a bad slug — 400');

  // ---------- a project created on the server shows up on the PC: add it (folder + link) or hide it ----------
  await req(PC, 'GET', '/api/sync/remotes'); // the PC asks the server list once a minute; here — at once
  let ps = (await req(PC, 'GET', '/api/sync/status')).data;
  assert.deepEqual(ps.fresh.map((r) => r.id).sort(), ['moy_proekt', 'moy_proekt_2', 'old_notes'], JSON.stringify(ps.fresh));
  const adoptDir = path.join(PC.dir, 'adopted', 'old_notes');
  const ad = await req(PC, 'POST', '/api/sync/adopt', { remote: 'old_notes', title: 'Old notes', root: adoptDir });
  assert.equal(ad.status, 200, JSON.stringify(ad.data));
  assert.ok(!ad.data.fresh.some((r) => r.id === 'old_notes'));
  assert.equal(ad.data.projects[ad.data.project].remote, 'old_notes');
  for (let i = 0; i < 40 && !fs.existsSync(path.join(adoptDir, 'a.md')); i++) await sleep(150);
  assert.equal(fs.readFileSync(path.join(adoptDir, 'a.md'), 'utf8'), '# A\n');
  assert.equal((await req(PC, 'POST', '/api/sync/adopt', { remote: 'nope', title: 'X', root: path.join(PC.dir, 'nope') })).status, 404);
  assert.ok(!fs.existsSync(path.join(PC.dir, 'nope')));
  ps = (await req(PC, 'POST', '/api/sync/ignore', { remote: 'moy_proekt_2' })).data;
  assert.deepEqual(ps.fresh.map((r) => r.id), ['moy_proekt']);
  step('a project created on the server is offered on the PC: "add" makes a local folder, links it and brings the files; "don\'t offer" hides it');

  // ---------- a project created on the PC is published: the server makes a project, the first sync uploads the files ----------
  const localDir = path.join(PC.dir, 'local', 'notes');
  fs.mkdirSync(path.join(localDir, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(localDir, 'a.md'), '# Local\n');
  fs.writeFileSync(path.join(localDir, 'sub', 'b.md'), '# B\n');
  const lp = await req(PC, 'POST', '/api/projects', { title: 'Local notes', root: localDir });
  assert.equal(lp.status, 200, JSON.stringify(lp.data));
  assert.equal((await req({ port: VPS.port }, 'POST', '/sync/v1/projects', { title: 'X' })).status, 401);
  let pub = await req(PC, 'POST', '/api/sync/publish', { project: lp.data.id, title: 'Local notes', slug: 'old_notes' });
  assert.equal(pub.status, 409, JSON.stringify(pub.data));
  assert.ok(!(await req(PC, 'GET', '/api/sync/status')).data.projects[lp.data.id], 'a failed publish must not link the project');
  assert.equal((await req(PC, 'POST', '/api/sync/publish', { project: lp.data.id, title: 'X', slug: 'Bad' })).status, 400);
  pub = await req(PC, 'POST', '/api/sync/publish', { project: lp.data.id, title: 'Local notes' });
  assert.equal(pub.status, 200, JSON.stringify(pub.data));
  assert.deepEqual(pub.data.remote, { id: 'local_notes', title: 'Local notes' });
  assert.equal(pub.data.projects[lp.data.id].remote, 'local_notes');
  assert.ok(!pub.data.fresh.some((r) => r.id === 'local_notes'));
  const pubDir = path.join(PROJ_DIR, 'local_notes');
  for (let i = 0; i < 40 && !fs.existsSync(path.join(pubDir, 'sub', 'b.md')); i++) await sleep(150);
  assert.equal(fs.readFileSync(path.join(pubDir, 'a.md'), 'utf8'), '# Local\n');
  assert.equal(fs.readFileSync(path.join(pubDir, 'sub', 'b.md'), 'utf8'), '# B\n');
  assert.equal((await req(PC, 'POST', '/api/sync/publish', { project: 'nope', title: 'X' })).status, 404);
  step('a project created on the PC is published: the server makes <projects>/<slug>, the PC links it and the first sync uploads the files; a taken or bad slug — an error, nothing is linked');

  // ---------- the session survives a restart, a password change resets it ----------
  assert.equal((await req(VPS, 'GET', '/api/projects')).status, 200);
  await stop(VPS);
  fs.writeFileSync(path.join(VPS.dir, '.env'), fs.readFileSync(path.join(VPS.dir, '.env'), 'utf8').replace(PASSWORD, PASSWORD + 'x'));
  await start(VPS);
  assert.equal((await req(VPS, 'GET', '/api/projects')).status, 401);
  step('the session survives a server restart; a password change in .env resets it');

  // ---------- login rate limiting ----------
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await req(VPS, 'POST', '/api/login', { password: 'неверный' })).status); // i18n-ok — test data
  assert.deepEqual(codes, [401, 401, 401, 401, 429, 429]);
  assert.equal((await req(VPS, 'POST', '/api/login', { password: PASSWORD + 'x' })).status, 429);
  step('5 wrong passwords — a pause; during the pause even the right one is refused');

  // ---------- the server won't start without a password ----------
  // the error is in the instance language: English by default, Russian with MDHUB_LANG=ru; an unknown language — refused
  const badStart = async (extra) => {
    const bad = path.join(BASE, 'bad.env');
    fs.writeFileSync(bad, `MDHUB_MODE=server\nMDHUB_PORT=34904\nMDHUB_PASSWORD=short\n${extra}`);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('MDHUB_')));
    const r = spawn(process.execPath, [path.join(ROOT, 'server', 'main.mjs'), '--env', bad], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; r.stderr.on('data', (d) => { out += d; });
    return { code: await new Promise((res) => r.on('exit', res)), out };
  };
  let b = await badStart('');
  assert.equal(b.code, 1); assert.match(b.out, /Server mode: set MDHUB_PASSWORD/);
  b = await badStart('MDHUB_LANG=ru\n');
  assert.equal(b.code, 1); assert.match(b.out, /Режим server: задайте MDHUB_PASSWORD/); // i18n-ok — the Russian translation
  b = await badStart('MDHUB_LANG=de\n');
  assert.equal(b.code, 1); assert.match(b.out, /MDHUB_LANG: expected en or ru/);
  step('server mode without a password (or with one shorter than 8) does not start; the message is in MDHUB_LANG');

  console.log(`\nAll checks passed: ${ok}.`);
} catch (e) {
  console.error(`\n✘ ${e.stack}\n--- VPS log ---\n${VPS.log}\n--- PC log ---\n${PC.log}`);
  process.exitCode = 1;
} finally {
  await stop(VPS); await stop(PC);
}
