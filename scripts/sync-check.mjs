// Проверка сервера и синхронизации на ПК: два экземпляра mdhub — «VPS» (режим server, порт 34902) и «ПК» (34903,
// синхронизируется с ним). Папки — копии «Песочницы» в .tmp\sync-check, документы проектов не трогаются.
// Запуск: node app/scripts/sync-check.mjs
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { scanFiles } from '../server/sync.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // код: mdhub\app
const HOME = path.dirname(ROOT); // экземпляр: mdhub (.env, data, logs, .run, .tmp, dist)
const BASE = path.join(HOME, '.tmp', 'sync-check');
const VPS = { port: 34902, dir: path.join(BASE, 'vps') }, PC = { port: 34903, dir: path.join(BASE, 'pc') };
const PASSWORD = crypto.randomBytes(9).toString('base64url'), TOKEN = crypto.randomBytes(24).toString('base64url');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0;
const step = (name) => { ok++; console.log(`✔ ${name}`); };

// ---------- подготовка ----------
fs.rmSync(BASE, { recursive: true, force: true });
function setup(inst, env, withSandbox) {
  const docs = path.join(inst.dir, 'docs');
  fs.mkdirSync(path.join(inst.dir, 'data'), { recursive: true });
  if (withSandbox) fs.cpSync(path.join(HOME, '.tmp', 'sandbox'), docs, { recursive: true, filter: (s) => !s.includes('.mdhub_trash') });
  else fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(inst.dir, 'data', 'projects.json'), JSON.stringify({ projects: [{ id: 'docs', title: 'Проверка', root: docs }] }));
  fs.writeFileSync(path.join(inst.dir, '.env'), Object.entries({ MDHUB_PORT: inst.port, MDHUB_DATA: 'data', ...env }).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
  inst.docs = docs;
}
// «сервер», как на VPS: вход по паролю, токен устройства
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
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://127.0.0.1:${inst.port}/api/config`)).ok) return; } catch { /* ещё нет */ } await sleep(150); }
  throw new Error(`не запустился ${inst.port}:\n${inst.log}`);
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
  assert.deepEqual(a, b, 'папки ПК и сервера разошлись');
  return Object.keys(a).length;
}

try {
  await start(VPS); await start(PC);

  // ---------- защита сервера ----------
  assert.equal((await req(VPS, 'GET', '/api/tree?project=docs')).status, 401);
  assert.equal((await req(VPS, 'GET', '/api/projects')).status, 401);
  // гостю — сразу вход; публичных страниц (лендинг, демо) в MDhub нет
  let guest = await req(VPS, 'GET', '/');
  assert.equal(guest.status, 302); assert.equal(guest.headers.get('location'), '/login');
  assert.match((await req(VPS, 'GET', '/login')).data, /MDhub — вход/);
  for (const p of ['/demo', '/about', '/api/demo/bundle', '/landing.html']) assert.equal((await req(VPS, 'GET', p)).status, 404, `${p} — нет`);
  assert.equal((await req(VPS, 'PUT', '/api/file', { project: 'docs', path: 'welcome.md', content: 'x', hash: '' })).status, 401);
  assert.equal((await req(VPS, 'GET', '/files/docs/img/x.png')).status, 401);
  assert.equal((await req(VPS, 'GET', '/api/config')).data.authed, false);
  assert.equal((await req(VPS, 'POST', '/api/login', { password: 'не тот' })).status, 401);
  assert.equal((await req(VPS, 'POST', '/api/login', { password: PASSWORD }, { 'X-MDHub': '' })).status, 403);
  assert.equal((await req(VPS, 'POST', '/api/login', { password: PASSWORD }, { Origin: 'https://evil.example' })).status, 403);
  const login = await req(VPS, 'POST', '/api/login', { password: PASSWORD });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Strict/); assert.match(setCookie, /Secure/);
  VPS.cookie = setCookie.split(';')[0];
  assert.equal((await req(VPS, 'GET', '/api/projects')).status, 200);
  assert.match((await req(VPS, 'GET', '/')).data, /id="topbar"/);
  assert.equal((await req(VPS, 'POST', '/api/title', { project: 'docs', path: 'x.md', title: 'x' }, { 'X-MDHub': '' })).status, 403);
  assert.equal((await req(VPS, 'GET', '/api/projects', null, { Cookie: VPS.cookie.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) })).status, 401);
  assert.equal((await req({ port: VPS.port }, 'GET', '/sync/v1/index?project=docs')).status, 401);
  assert.equal((await req({ port: VPS.port }, 'GET', '/sync/v1/index?project=docs', null, { Authorization: 'Bearer wrong-token' })).status, 401);
  assert.equal((await req({ port: VPS.port }, 'GET', '/sync/v1/file?project=docs&path=../.env', null, { Authorization: `Bearer ${TOKEN}` })).status, 400);
  assert.equal((await req({ port: PC.port }, 'GET', '/sync/v1/index?project=docs', null, { Authorization: `Bearer ${TOKEN}` })).status, 404);
  // чужой Host (fetch его не подменяет — через http.request)
  const hostStatus = await new Promise((res, rej) => http.get({ host: '127.0.0.1', port: VPS.port, path: '/api/projects', headers: { Host: 'evil.example', Cookie: VPS.cookie } }, (r) => { r.resume(); res(r.statusCode); }).on('error', rej));
  assert.equal(hostStatus, 403);
  step('сервер на два домена: публичный — только лендинг и демо (вход, API, файлы, синхронизация — 404), редактор — вход /login, без входа 401; неверный пароль, чужой Origin и подделанная cookie — отказ; токен устройства обязателен');

  // ---------- первая сверка: всё с ПК уходит на пустой сервер ----------
  assert.equal((await req(PC, 'GET', '/api/sync/status')).data.enabled, true);
  assert.deepEqual((await req(PC, 'GET', '/api/sync/remotes')).data.projects, [{ id: 'docs', title: 'Проверка' }]);
  await req(PC, 'POST', '/api/sync/link', { project: 'docs', remote: 'docs' });
  let st = await pcSync();
  assert.equal(st.state, 'idle', st.error);
  const n = same();
  step(`первая сверка: ${n} файлов (md, картинки, .kb.json) ушли на пустой сервер`);

  // ---------- версия сервера видна на ПК ----------
  const vpsCfg = (await req(VPS, 'GET', '/api/config')).data, pcStatus = (await req(PC, 'GET', '/api/sync/status')).data;
  assert.match(vpsCfg.build, /^[0-9a-f]{12}$/);
  assert.deepEqual(pcStatus.server && { version: pcStatus.server.version, build: pcStatus.server.build }, { version: vpsCfg.version, build: vpsCfg.build });
  assert.deepEqual({ version: pcStatus.self.version, build: pcStatus.self.build }, { version: vpsCfg.version, build: vpsCfg.build });
  // обновление из git «настроено», если код — клон git (как после deploy/install.sh)
  assert.equal((await req(VPS, 'GET', '/api/update')).data.configured, fs.existsSync(path.join(ROOT, '.git')));
  step(`версия: ПК видит версию сервера ${vpsCfg.version} · ${vpsCfg.build} (та же, что у себя)`);

  // ---------- правка с ПК через mdhub ----------
  const f = (await req(PC, 'GET', '/api/file?project=docs&path=primer.md')).data;
  assert.equal((await req(PC, 'PUT', '/api/file', { project: 'docs', path: 'primer.md', content: f.content + '\nПравка с ПК.\n', hash: f.hash })).status, 200);
  await sleep(1600); // сверка после правки — сама, через секунду
  assert.match(read(VPS, 'primer.md'), /Правка с ПК\./); same();
  step('правка в mdhub на ПК сама уходит на сервер (сверка через секунду после сохранения)');

  // ---------- правка на сервере через mdhub ----------
  const g = (await req(VPS, 'GET', '/api/file?project=docs&path=shapka.md')).data;
  await req(VPS, 'PUT', '/api/file', { project: 'docs', path: 'shapka.md', content: g.content + '\nПравка с телефона.\n', hash: g.hash });
  await req(VPS, 'POST', '/api/create', { project: 'docs', dir: '', title: 'Заметка с телефона', kind: 'file' });
  st = await pcSync();
  assert.match(read(PC, 'shapka.md'), /Правка с телефона\./);
  assert.ok(exists(PC, 'zametka_s_telefona.md')); same();
  assert.match(read(PC, '.kb.json'), /Заметка с телефона/);
  step('правка и новый файл в mdhub на сервере приходят на ПК вместе с названием в .kb.json');

  // ---------- правка агентом в обход mdhub ----------
  write(PC, 'osnovnoy_tsikl.md', read(PC, 'osnovnoy_tsikl.md') + '\nДописал агент.\n');
  await pcSync();
  assert.match(read(VPS, 'osnovnoy_tsikl.md'), /Дописал агент\./); same();
  step('правка файла на диске в обход mdhub уходит на сервер');

  // ---------- конфликт ----------
  write(PC, 'primer.md', 'Версия ПК\n');
  write(VPS, 'primer.md', 'Версия сервера\n');
  st = await pcSync();
  await pcSync();
  const copy = st.conflicts.at(-1)?.copy;
  assert.ok(copy && /^primer\.konflikt-\d\d-\d\d-\d{4}-\d{4}\.md$/.test(copy), JSON.stringify(st.conflicts));
  assert.equal(read(PC, 'primer.md'), 'Версия ПК\n');
  assert.equal(read(VPS, 'primer.md'), 'Версия ПК\n');
  assert.equal(read(PC, copy), 'Версия сервера\n');
  assert.equal(read(VPS, copy), 'Версия сервера\n'); same();
  step(`одновременная правка: под своим именем — версия ПК, серверная — рядом (${copy}) с обеих сторон`);

  // ---------- конфликт манифестов сливается ----------
  await req(PC, 'POST', '/api/title', { project: 'docs', path: 'primer.md', title: 'Пример (ПК)' });
  await req(VPS, 'POST', '/api/title', { project: 'docs', path: 'shapka.md', title: 'Шапка (сервер)' });
  await sleep(1600); await pcSync();
  for (const inst of [PC, VPS]) { const m = read(inst, '.kb.json'); assert.match(m, /Пример \(ПК\)/); assert.match(m, /Шапка \(сервер\)/); }
  same();
  step('названия, изменённые с обеих сторон в одной папке, сливаются в .kb.json без конфликта');

  // ---------- удаление и перемещение ----------
  await req(VPS, 'POST', '/api/delete', { project: 'docs', path: 'zametka_s_telefona.md' });
  await pcSync();
  assert.ok(!exists(PC, 'zametka_s_telefona.md'));
  const trashed = fs.readdirSync(path.join(PC.docs, '.mdhub_trash'));
  assert.ok(trashed.some((d) => fs.existsSync(path.join(PC.docs, '.mdhub_trash', d, 'zametka_s_telefona.md'))));
  const mv = await req(PC, 'POST', '/api/move', { project: 'docs', from: 'osnovnoy_tsikl.md', toDir: 'design' });
  assert.equal(mv.status, 200, JSON.stringify(mv.data));
  await sleep(1600); await pcSync();
  assert.ok(!exists(VPS, 'osnovnoy_tsikl.md') && exists(VPS, 'design/osnovnoy_tsikl.md')); same();
  step('удаление на сервере — на ПК файл в корзине .mdhub_trash; перемещение на ПК — на сервере файл переехал');

  // ---------- удалили с одной стороны, правили с другой ----------
  write(VPS, 'shapka.md', read(VPS, 'shapka.md') + '\nЕщё правка на сервере.\n');
  fs.rmSync(path.join(PC.docs, 'shapka.md'));
  await pcSync();
  assert.match(read(PC, 'shapka.md'), /Ещё правка на сервере\./); same();
  step('удалён на ПК, но правился на сервере — правка возвращается на ПК');

  // ---------- нет связи ----------
  await stop(VPS);
  write(PC, 'primer.md', 'Правка без связи\n');
  st = await pcSync();
  assert.equal(st.state, 'error'); assert.ok(st.error);
  await start(VPS);
  st = await pcSync();
  assert.equal(st.state, 'idle', st.error);
  assert.equal(read(VPS, 'primer.md'), 'Правка без связи\n'); same();
  step('сервер недоступен — состояние «ошибка», правка ждёт; сервер вернулся — правка дошла');

  // ---------- сессия переживает перезапуск, смена пароля её сбрасывает ----------
  assert.equal((await req(VPS, 'GET', '/api/projects')).status, 200);
  await stop(VPS);
  fs.writeFileSync(path.join(VPS.dir, '.env'), fs.readFileSync(path.join(VPS.dir, '.env'), 'utf8').replace(PASSWORD, PASSWORD + 'x'));
  await start(VPS);
  assert.equal((await req(VPS, 'GET', '/api/projects')).status, 401);
  step('сессия держится после перезапуска сервера; смена пароля в .env её сбрасывает');

  // ---------- ограничение попыток ----------
  const codes = [];
  for (let i = 0; i < 6; i++) codes.push((await req(VPS, 'POST', '/api/login', { password: 'неверный' })).status);
  assert.deepEqual(codes, [401, 401, 401, 401, 429, 429]);
  assert.equal((await req(VPS, 'POST', '/api/login', { password: PASSWORD + 'x' })).status, 429);
  step('5 неверных паролей — пауза, во время паузы не пускает и с верным');

  // ---------- без пароля сервер не стартует ----------
  const bad = path.join(BASE, 'bad.env');
  fs.writeFileSync(bad, 'MDHUB_MODE=server\nMDHUB_PORT=34904\nMDHUB_PASSWORD=short\n');
  const r = spawn(process.execPath, [path.join(ROOT, 'server', 'main.mjs'), '--env', bad], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; r.stderr.on('data', (d) => { out += d; });
  const code = await new Promise((res) => r.on('exit', res));
  assert.equal(code, 1); assert.match(out, /MDHUB_PASSWORD/);
  step('режим server без пароля (или с паролем короче 8) не запускается');

  console.log(`\nВсе проверки прошли: ${ok}.`);
} catch (e) {
  console.error(`\n✘ ${e.stack}\n--- лог VPS ---\n${VPS.log}\n--- лог ПК ---\n${PC.log}`);
  process.exitCode = 1;
} finally {
  await stop(VPS); await stop(PC);
}
