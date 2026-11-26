// Сервер mdhub: статика клиента и файловый API. Только Node, без внешних пакетов.
// Слушает 127.0.0.1; изменяющие запросы принимает только со своей страницы.
// Настройки экземпляра — из .env (server/env.mjs): режим local (ПК, без входа) или server (VPS: вход по паролю,
// API синхронизации для устройств). ПК с MDHUB_SYNC_URL синхронизирует привязанные проекты с сервером.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as store from './store.mjs';
import { HubError } from './store.mjs';
import { slugify, uniqueSlug } from '../public/js/shared/slug.js';
import { loadSettings, HOME } from './env.mjs';
import { createAuth } from './auth.mjs';
import { createSyncServer, createSyncClient } from './sync.mjs';
import { versionInfo } from './version.mjs';
import { createDesktop } from './desktop.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // код: mdhub\app
const PUBLIC = path.join(ROOT, 'public');
let settings;
try { settings = loadSettings(); } catch (e) { console.error(e.message); process.exit(1); }
// версия (server/version.mjs): на ПК — из git на лету (новый коммит виден без перезапуска), на VPS — app/version.json
const self = () => versionInfo(ROOT);
// сборка, с которой процесс запущен: по ней обновлялка на VPS узнаёт, что поднялся новый сервер, а не старый процесс,
// читающий уже подменённые файлы
const BOOT = versionInfo(ROOT, { fresh: true }).build;
// код поставлен клоном git (deploy/install.sh) — значит, обновляется из git обновлялкой deploy/update.mjs
const GIT_INSTALL = fs.existsSync(path.join(ROOT, '.git'));
const PORT = settings.port;
const REGISTRY = settings.registry;
const HOSTS = new Set(settings.hosts);
const SERVER = settings.mode === 'server';
const auth = SERVER ? createAuth(settings) : null;
const log = (msg) => console.log(`${new Date().toISOString()} ${msg}`);

// ---------- реестр проектов ----------
function loadProjects() {
  try { return JSON.parse(fs.readFileSync(REGISTRY, 'utf8')).projects ?? []; } catch { return []; }
}
function saveProjects(projects) {
  fs.mkdirSync(path.dirname(REGISTRY), { recursive: true });
  fs.writeFileSync(REGISTRY, JSON.stringify({ projects }, null, 2) + '\n');
}
function projectRoot(id) {
  const p = loadProjects().find((x) => x.id === id);
  if (!p) throw new HubError(404, `Проект не найден: ${id}`);
  if (!fs.existsSync(p.root)) throw new HubError(404, `Папка проекта недоступна: ${p.root}`);
  return p.root;
}
function addProject({ title, root, create }) {
  title = String(title ?? '').trim();
  root = String(root ?? '').trim();
  if (!title) throw new HubError(400, 'Введите название проекта.');
  if (!path.isAbsolute(root)) throw new HubError(400, 'Укажите полный путь к папке, например C:\\project\\Game\\MyGame\\docs.');
  root = path.resolve(root);
  if (!fs.existsSync(root)) {
    if (!create) throw new HubError(404, `Папки нет: ${root}`, { missing: true });
    fs.mkdirSync(root, { recursive: true });
  } else if (!fs.statSync(root).isDirectory()) throw new HubError(400, 'Это файл, а не папка.');
  const projects = loadProjects();
  if (projects.some((p) => p.root.toLowerCase() === root.toLowerCase())) throw new HubError(409, 'Эта папка уже подключена.');
  const id = uniqueSlug(slugify(title), (s) => projects.some((p) => p.id === s));
  projects.push({ id, title, root });
  saveProjects(projects);
  return { id, title, root };
}

// окно MDhub для Windows (локальный режим): .md из Проводника, выбор папки системным окном (server/desktop.mjs)
const desktop = createDesktop({ settings, loadProjects, addProject, home: HOME });

function setRemote(id, remote) {
  const projects = loadProjects();
  const p = projects.find((x) => x.id === id);
  if (!p) throw new HubError(404, 'Проект не найден.');
  if (remote) p.sync = String(remote); else delete p.sync;
  saveProjects(projects);
}

// без входа из API доступна только версия (её показывает страница входа)
const PUBLIC_API = new Set(['GET /api/config']);

function updateState() {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(path.join(settings.data, 'update.json'), 'utf8')); } catch { /* ещё не проверялось */ }
  return { server: SERVER, configured: SERVER && GIT_INSTALL, requested: fs.existsSync(path.join(settings.data, 'update-request')), ...self(), state: st };
}

// ---------- синхронизация ----------
const syncServer = SERVER ? createSyncServer({ projects: loadProjects, projectRoot, self }) : {};
const sync = createSyncClient(settings, { projects: loadProjects, setRemote, log, self });
const touched = (fn) => (q, b) => { const r = fn(q, b); sync.soon(b.project); return r; };

// ---------- API ----------
const routes = {
  'GET /api/config': () => ({ name: 'mdhub', ...self(), boot: BOOT, port: PORT, mode: settings.mode, sync: sync.enabled, pickFolder: desktop.pickFolder(), spell: desktop.spell() }),
  ...desktop.routes,
  // обновления на VPS: состояние пишет deploy/update.mjs, «Проверить» оставляет ему файл-просьбу (cron подхватит за минуту)
  'GET /api/update': () => updateState(),
  'POST /api/update/check': () => {
    if (!SERVER) throw new HubError(400, 'Обновление из git — только у MDhub на сервере.');
    fs.mkdirSync(settings.data, { recursive: true });
    fs.writeFileSync(path.join(settings.data, 'update-request'), new Date().toISOString());
    return updateState();
  },
  'POST /api/logout': () => ({}),
  'GET /api/sync/status': () => sync.status(),
  'GET /api/sync/remotes': () => sync.remotes(),
  'POST /api/sync/link': (q, b) => { projectRoot(b.project); sync.link(b.project, b.remote); return sync.status(); },
  'POST /api/sync/now': async (q, b) => { await sync.run(b.project); return sync.status(); },
  'POST /api/sync/dismiss': (q, b) => { sync.dismiss(b.project, b.path); return sync.status(); },
  'GET /api/projects': () => ({ projects: loadProjects().map((p) => ({ ...p, available: fs.existsSync(p.root) })) }),
  'POST /api/projects': (q, b) => addProject(b),
  'POST /api/projects/rename': (q, b) => {
    const projects = loadProjects();
    const p = projects.find((x) => x.id === b.id);
    if (!p) throw new HubError(404, 'Проект не найден.');
    if (!String(b.title ?? '').trim()) throw new HubError(400, 'Введите название проекта.');
    p.title = String(b.title).trim();
    saveProjects(projects);
    return p;
  },
  // убирает проект только из списка; файлы остаются на диске
  'POST /api/projects/remove': (q, b) => { saveProjects(loadProjects().filter((p) => p.id !== b.id)); return {}; },
  'GET /api/tree': (q) => store.tree(projectRoot(q.project), { all: q.all === '1' }),
  'GET /api/file': (q) => store.readDoc(projectRoot(q.project), q.path),
  'GET /api/search': (q) => store.search(projectRoot(q.project), q.q),
  'GET /api/stat': (q) => ({ hash: store.statDoc(projectRoot(q.project), q.path) }),
  'PUT /api/file': touched((q, b) => store.writeDoc(projectRoot(b.project), b.path, b.content, b.hash)),
  'GET /api/slug': (q) => ({ slug: store.suggestSlug(projectRoot(q.project), q.dir ?? '', q.title ?? '') }),
  'POST /api/create': touched((q, b) => store.create(projectRoot(b.project), b.dir ?? '', b)),
  'POST /api/title': touched((q, b) => { store.setTitle(projectRoot(b.project), b.path, b.title); return {}; }),
  'POST /api/order': touched((q, b) => { store.setOrder(projectRoot(b.project), b.dir ?? '', b.order); return {}; }),
  'POST /api/move': touched((q, b) => store.move(projectRoot(b.project), b.from, b.toDir ?? '', { slug: b.slug, order: b.order })),
  'POST /api/delete': touched((q, b) => store.remove(projectRoot(b.project), b.path)),
  // картинка в папку img рядом с документом; data — содержимое файла в base64
  'POST /api/image': touched((q, b) => store.saveImage(projectRoot(b.project), b.doc, b.name, Buffer.from(String(b.data ?? ''), 'base64'))),
  // вкладка картинки, «Заменить»: другое содержимое под тем же именем
  'POST /api/image/replace': touched((q, b) => store.replaceImage(projectRoot(b.project), b.path, Buffer.from(String(b.data ?? ''), 'base64'))),
  'POST /api/server/stop': () => { setTimeout(() => process.exit(0), 100); return {}; },
};

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
// ---------- внешние библиотеки редактора ----------
// Раздаются из node_modules как есть, без сборки: страница получает карту импортов «имя пакета → файл».
// В карту попадают только пакеты из package-lock.json; нет node_modules — карты нет, клиент берёт простое поле.
const NODE_MODULES = path.join(ROOT, 'node_modules');
function vendorImports() {
  try {
    const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')).packages;
    const imports = {};
    for (const key of Object.keys(lock)) {
      if (!key.startsWith('node_modules/') || key.indexOf('node_modules/', 1) !== -1) continue;
      const name = key.slice('node_modules/'.length);
      const pkg = JSON.parse(fs.readFileSync(path.join(NODE_MODULES, ...name.split('/'), 'package.json'), 'utf8'));
      const root = pkg.exports?.['.'] ?? pkg.exports;
      const imp = typeof root === 'string' ? root : root?.import;
      const entry = (typeof imp === 'string' ? imp : imp?.default) ?? pkg.module ?? pkg.main ?? 'index.js';
      imports[name] = `/vendor/${name}/${entry.replace(/^\.\//, '')}`;
    }
    return imports;
  } catch { return {}; }
}
const VENDOR = vendorImports();
const IMPORTMAP = Object.keys(VENDOR).length ? JSON.stringify({ imports: VENDOR }) : '';
const IMPORTMAP_HASH = IMPORTMAP ? ` 'sha256-${crypto.createHash('sha256').update(IMPORTMAP).digest('base64')}'` : '';
const indexHtml = () => fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace('<!--importmap-->', IMPORTMAP ? `<script type="importmap">${IMPORTMAP}</script>` : '');

// страница говорит только со своим сервером: сторонний код в браузере ничего не отправит наружу
const CSP = `default-src 'self'; script-src 'self'${IMPORTMAP_HASH}; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

function send(res, status, body, type = 'application/json; charset=utf-8', extra = {}) {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer', ...extra,
  });
  res.end(data);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 25 * 1024 * 1024) { reject(new HubError(413, 'Слишком большой запрос.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new HubError(400, 'Некорректный JSON.')); } });
    req.on('error', reject);
  });
}
function serveFile(res, abs, base) {
  if (!abs.startsWith(base + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return send(res, 404, 'Не найдено', 'text/plain; charset=utf-8');
  send(res, 200, fs.readFileSync(abs), MIME[path.extname(abs).toLowerCase()] ?? 'application/octet-stream');
}

const server = http.createServer(async (req, res) => {
  try {
    if (!HOSTS.has(req.headers.host ?? '')) return send(res, 403, { error: 'Недопустимый адрес.' });
    const url = new URL(req.url, `http://${req.headers.host}`);
    const key = `${req.method} ${url.pathname}`;
    // API синхронизации для устройств (только сервер): токен из .env вместо входа и cookie
    if (url.pathname.startsWith('/sync/')) {
      const handler = syncServer[key];
      if (!SERVER || !handler) return send(res, 404, { error: 'Нет такого метода.' });
      if (!auth.device(req)) return send(res, 401, { error: 'Нужен токен устройства.' });
      const body = req.method === 'GET' ? {} : await readBody(req);
      return send(res, 200, (await handler(Object.fromEntries(url.searchParams), body)) ?? {});
    }
    const authed = !SERVER || auth.valid(req);
    if (url.pathname.startsWith('/api/')) {
      const handler = key === 'POST /api/login' ? true : routes[key];
      if (!handler) return send(res, 404, { error: 'Нет такого метода.' });
      if (req.method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && !HOSTS.has(origin.replace(/^https?:\/\//, ''))) return send(res, 403, { error: 'Запрос с чужой страницы.' });
        if (req.headers['x-mdhub'] !== '1') return send(res, 403, { error: 'Нет служебного заголовка.' });
      }
      if (key === 'POST /api/login') {
        if (!SERVER) return send(res, 200, {});
        const r = auth.login(req, (await readBody(req)).password);
        if (r.ok) { log('вход выполнен'); return send(res, 200, {}, undefined, { 'Set-Cookie': r.cookie }); }
        log(`неверный пароль${r.wait ? `, пауза ${r.wait} с` : ''}`);
        return send(res, r.wait ? 429 : 401, { error: r.wait ? `Слишком много попыток. Подождите ${r.wait} с.` : 'Неверный пароль.', wait: r.wait });
      }
      if (key === 'POST /api/logout' && SERVER) return send(res, 200, {}, undefined, { 'Set-Cookie': auth.clear() });
      if (!authed && !PUBLIC_API.has(key)) return send(res, 401, { error: 'Нужен вход.', login: true });
      const body = req.method === 'GET' ? {} : await readBody(req);
      const out = (await handler(Object.fromEntries(url.searchParams), body)) ?? {};
      return send(res, 200, key === 'GET /api/config' ? { ...out, authed } : out);
    }
    if (req.method !== 'GET') return send(res, 405, 'Метод не поддерживается', 'text/plain; charset=utf-8');
    // вход: на сервере без входа — страница входа, иначе входить незачем
    if (url.pathname === '/login') return SERVER && !authed ? serveFile(res, path.join(PUBLIC, 'login.html'), PUBLIC) : send(res, 302, '', 'text/plain', { Location: '/' });
    // без входа на «/» — страница входа; файлов проектов без входа не отдаём
    if (!authed && (url.pathname === '/' || url.pathname === '/index.html')) return send(res, 302, '', 'text/plain', { Location: '/login' });
    if (!authed && url.pathname.startsWith('/files/')) return send(res, 401, 'Нужен вход', 'text/plain; charset=utf-8');
    // картинки проекта: /files/<проект>/<путь>
    if (url.pathname.startsWith('/files/')) {
      const [, , id, ...rest] = decodeURIComponent(url.pathname).split('/');
      const rel = rest.join('/');
      if (!IMAGES.has(path.extname(rel).toLowerCase())) return send(res, 403, 'Только изображения', 'text/plain; charset=utf-8');
      const root = projectRoot(id);
      return serveFile(res, store.resolveIn(root, rel), root);
    }
    if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, indexHtml(), MIME['.html']);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    // библиотеки редактора: только .js и только пакеты из карты импортов
    if (rel.startsWith('vendor/')) {
      const file = rel.slice('vendor/'.length);
      const known = Object.keys(VENDOR).some((name) => file.startsWith(name + '/'));
      if (!known || !file.endsWith('.js')) return send(res, 404, 'Не найдено', 'text/plain; charset=utf-8');
      return serveFile(res, path.join(NODE_MODULES, ...file.split('/')), NODE_MODULES);
    }
    return serveFile(res, path.join(PUBLIC, ...rel.split('/')), PUBLIC);
  } catch (e) {
    if (e instanceof HubError) return send(res, e.status, { error: e.message, ...e.extra });
    console.error(new Date().toISOString(), req.method, req.url, e);
    send(res, 500, { error: `Внутренняя ошибка: ${e.message}` });
  }
});

server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Порт ${PORT} занят.` : e); process.exit(1); });
server.listen(PORT, settings.listen, () => {
  log(`mdhub: http://${settings.listen}:${PORT}/ · режим ${settings.mode}${settings.exists ? ` · настройки ${settings.file}` : ''}${sync.enabled ? ` · синхронизация с ${settings.syncUrl} раз в ${settings.syncInterval} с` : ''}`);
  sync.start();
});
