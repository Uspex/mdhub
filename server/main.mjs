// mdhub server: client static files and the file API. Node only, no external packages.
// Listens on 127.0.0.1; accepts modifying requests only from its own page.
// Instance settings come from .env (server/env.mjs): mode local (the PC, no login) or server (VPS: password login,
// sync API for devices). A PC with MDHUB_SYNC_URL syncs its linked projects with the server.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as store from './store.mjs';
import { HubError } from './store.mjs';
import { slugify, uniqueSlug, isSlug } from '../public/js/shared/slug.js';
import { loadSettings, setEnvValue, HOME } from './env.mjs';
import { LANGS } from '../public/js/shared/i18n.js';
import { createAuth } from './auth.mjs';
import { createSyncServer, createSyncClient } from './sync.mjs';
import { versionInfo } from './version.mjs';
import { createDesktop } from './desktop.mjs';
import { createLoose } from './loose.mjs';
import { FILES } from '../public/js/shared/loose.js';
import { tr, trSrv, setDefaultLang } from './i18n.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // code: mdhub\app
const PUBLIC = path.join(ROOT, 'public');
let settings;
try { settings = loadSettings(); } catch (e) { console.error(e.message); process.exit(1); }
// logs, console and replies to requests without X-MDHub-Lang (devices) — in the instance language (MDHUB_LANG)
setDefaultLang(settings.lang);
// version (server/version.mjs): on the PC — from git on the fly (a new commit shows up without a restart), on the VPS —
// app/version.json
const self = () => versionInfo(ROOT);
// build the process was started with: the VPS updater uses it to tell that the new server is up, rather than the old
// process reading already-replaced files
const BOOT = versionInfo(ROOT, { fresh: true }).build;
// code installed as a git clone (deploy/install.sh) — so it is updated from git by the updater deploy/update.mjs
const GIT_INSTALL = fs.existsSync(path.join(ROOT, '.git'));
const PORT = settings.port;
const REGISTRY = settings.registry;
const HOSTS = new Set(settings.hosts);
const SERVER = settings.mode === 'server';
const auth = SERVER ? createAuth(settings) : null;
const log = (msg) => console.log(`${new Date().toISOString()} ${msg}`);

// ---------- project registry ----------
function loadProjects() {
  try { return JSON.parse(fs.readFileSync(REGISTRY, 'utf8')).projects ?? []; } catch { return []; }
}
function saveProjects(projects) {
  fs.mkdirSync(path.dirname(REGISTRY), { recursive: true });
  fs.writeFileSync(REGISTRY, JSON.stringify({ projects }, null, 2) + '\n');
}
function projectRoot(id) {
  const p = loadProjects().find((x) => x.id === id);
  if (!p) throw new HubError(404, 'Project not found: {id}', undefined, { id });
  if (!fs.existsSync(p.root)) {
    // on a server the folder path is not shown to the browser
    if (SERVER) throw new HubError(404, 'The project folder is unavailable.');
    throw new HubError(404, 'The project folder is unavailable: {path}', undefined, { path: p.root });
  }
  return p.root;
}
/**
 * Server: a new project from the browser (phone, web) — a folder in the projects folder (MDHUB_PROJECTS_DIR). The browser
 * sends a title and, if the owner edited it, a slug — never a path. Without a slug it comes from the title, and a taken
 * one gets a number; a given slug of an existing folder that is not a project yet connects that folder.
 */
function addServerProject({ title, slug }) {
  title = String(title ?? '').trim();
  slug = String(slug ?? '').trim();
  if (!title) throw new HubError(400, 'Enter a project name.');
  const dir = settings.projectsDir;
  const projects = loadProjects();
  const connected = (s) => projects.some((p) => path.resolve(p.root).toLowerCase() === path.join(dir, s).toLowerCase());
  if (slug) {
    if (!isSlug(slug)) throw new HubError(400, 'Slug: lowercase Latin letters, digits and "_" only.');
    if (connected(slug)) throw new HubError(409, 'The folder {slug} is already a project.', undefined, { slug });
  } else slug = uniqueSlug(slugify(title), (s) => connected(s) || fs.existsSync(path.join(dir, s)));
  const root = path.join(dir, slug);
  if (fs.existsSync(root) && !fs.statSync(root).isDirectory()) throw new HubError(400, 'This is a file, not a folder.');
  fs.mkdirSync(root, { recursive: true });
  const id = uniqueSlug(slug, (s) => projects.some((p) => p.id === s));
  projects.push({ id, title, root });
  saveProjects(projects);
  return { id, title, slug };
}
function addProject({ title, root, create }) {
  title = String(title ?? '').trim();
  root = String(root ?? '').trim();
  if (!title) throw new HubError(400, 'Enter a project name.');
  if (!path.isAbsolute(root)) throw new HubError(400, 'Enter the full path to the folder, for example D:\\Docs\\MyProject.');
  root = path.resolve(root);
  if (!fs.existsSync(root)) {
    if (!create) throw new HubError(404, 'Folder not found: {path}', { missing: true }, { path: root });
    fs.mkdirSync(root, { recursive: true });
  } else if (!fs.statSync(root).isDirectory()) throw new HubError(400, 'This is a file, not a folder.');
  const projects = loadProjects();
  if (projects.some((p) => p.root.toLowerCase() === root.toLowerCase())) throw new HubError(409, 'This folder is already connected.');
  const id = uniqueSlug(slugify(title), (s) => projects.some((p) => p.id === s));
  projects.push({ id, title, root });
  saveProjects(projects);
  return SERVER ? { id, title } : { id, title, root };
}

// files without a project (task 60): the «Файлы» (Files) list — project FILES, only on a PC (server/loose.mjs)
const loose = SERVER ? null : createLoose({ data: settings.data });
// MDhub window for Windows (local mode): a file from Explorer, folder and file picking via the system dialog (server/desktop.mjs)
const desktop = createDesktop({ settings, loadProjects, addProject, home: HOME, loose });

function setRemote(id, remote) {
  const projects = loadProjects();
  const p = projects.find((x) => x.id === id);
  if (!p) throw new HubError(404, 'Project not found.');
  if (remote) p.sync = String(remote); else delete p.sync;
  saveProjects(projects);
}

// without login only the version is available from the API (the login page shows it)
const PUBLIC_API = new Set(['GET /api/config']);

function updateState() {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(path.join(settings.data, 'update.json'), 'utf8')); } catch { /* not checked yet */ }
  return { server: SERVER, configured: SERVER && GIT_INSTALL, requested: fs.existsSync(path.join(settings.data, 'update-request')), ...self(), state: st };
}

// ---------- sync ----------
const syncServer = SERVER ? createSyncServer({ projects: loadProjects, projectRoot, self, create: addServerProject }) : {};
const sync = createSyncClient(settings, { projects: loadProjects, setRemote, log, self });
const touched = (fn) => (q, b) => { const r = fn(q, b); sync.soon(b.project); return r; };

// ---------- API ----------
const routes = {
  'GET /api/config': () => ({ name: 'mdhub', ...self(), boot: BOOT, port: PORT, mode: settings.mode, sync: sync.enabled, pickFolder: desktop.pickFolder(), spell: desktop.spell(), loose: !SERVER, dropOpen: desktop.drop(), lang: settings.lang, langSet: settings.langSet }),
  // the language chosen in the editor (first start, Settings) → MDHUB_LANG in .env: logs, mdhub.cmd and MDhub.exe follow it.
  // Only on a PC (local); on a server the installer manages MDHUB_LANG.
  'POST /api/lang': (q, b) => {
    const lang = String(b.lang ?? '');
    if (!LANGS.includes(lang)) throw new HubError(400, 'Unknown language: {lang}', undefined, { lang });
    if (SERVER) return { saved: false };
    if (lang !== settings.lang || !settings.langSet) setEnvValue(settings.file, 'MDHUB_LANG', lang);
    settings.lang = lang; settings.langSet = true; setDefaultLang(lang);
    return { saved: true };
  },
  ...desktop.routes,
  // VPS updates: the state is written by deploy/update.mjs; «Проверить» ("Check") leaves it a request file (cron picks it
// up within a minute)
  'GET /api/update': () => updateState(),
  'POST /api/update/check': () => {
    if (!SERVER) throw new HubError(400, 'Updating from git is only for MDhub on a server.');
    fs.mkdirSync(settings.data, { recursive: true });
    fs.writeFileSync(path.join(settings.data, 'update-request'), new Date().toISOString());
    return updateState();
  },
  'POST /api/logout': () => ({}),
  'GET /api/sync/status': (q, b, req) => sync.status(req),
  'GET /api/sync/remotes': (q, b, req) => sync.remotes(req),
  'POST /api/sync/link': (q, b, req) => { projectRoot(b.project); sync.link(b.project, b.remote); return sync.status(req); },
  // a project created on the server (phone, web) and not on this PC yet: a local folder + link, the first sync brings the files
  'POST /api/sync/adopt': async (q, b, req) => {
    const remote = String(b.remote ?? '');
    if (!(await sync.remotes(req)).projects.some((r) => r.id === remote)) throw new HubError(404, 'Project not found: {id}', undefined, { id: remote });
    const p = addProject({ title: b.title, root: b.root, create: true });
    sync.link(p.id, remote);
    return { project: p.id, ...sync.status(req) };
  },
  // a local project that is not on the server yet: the server creates one (title, slug) and this one is linked to it
  'POST /api/sync/publish': async (q, b, req) => {
    projectRoot(b.project);
    const r = await sync.publish(b.project, String(b.title ?? '').trim(), String(b.slug ?? '').trim(), req);
    return { remote: r, ...sync.status(req) };
  },
  'POST /api/sync/ignore': (q, b, req) => { sync.ignoreRemote(b.remote); return sync.status(req); },
  'POST /api/sync/offered': (q, b, req) => { sync.offeredRemotes(b.remotes); return sync.status(req); },
  'POST /api/sync/now': async (q, b, req) => { await sync.run(b.project); return sync.status(req); },
  'POST /api/sync/dismiss': (q, b, req) => { sync.dismiss(b.project, b.path); return sync.status(req); },
  'POST /api/sync/conflict': async (q, b, req) => { projectRoot(b.project); await sync.resolveConflict(b.project, b.path, b.action, b.content); return sync.status(req); },
  'GET /api/sync/preview': (q) => { projectRoot(q.project); return sync.preview(q.project, q.path); },
  'POST /api/sync/deletions':async (q, b, req) => { projectRoot(b.project); await sync.resolveDeletions(b.project, b.action, b.paths); return sync.status(req); },
  // on a server folder paths stay on the server: the list carries only id, title and availability; on a PC — also how many
  // files the «Файлы» list has
  'GET /api/projects': () => ({ projects: loadProjects().map((p) => {
    const available = fs.existsSync(p.root);
    return SERVER ? { id: p.id, title: p.title, available } : { ...p, available };
  }), ...(SERVER ? {} : { files: loose.present().length }) }),
  // a file by its full path (Open file…, dropped into the window): its project or the «Файлы» list
  'POST /api/open-file': (q, b) => { if (SERVER) throw new HubError(404, 'No such method.'); return desktop.openPath(b.path); },
  'POST /api/loose/add': (q, b) => { if (SERVER) throw new HubError(404, 'No such method.'); return { path: loose.add(path.resolve(String(b.path ?? ''))) }; },
  'POST /api/loose/remove': (q, b) => { if (SERVER) throw new HubError(404, 'No such method.'); loose.remove(b.path); return {}; },
  'POST /api/loose/project': (q, b) => { if (SERVER) throw new HubError(404, 'No such method.'); return desktop.connect(b.path); },
  // on a server a project folder is only a slug inside the projects folder; a full path comes only on a PC
  'POST /api/projects': (q, b) => (SERVER ? addServerProject(b) : addProject(b)),
  'POST /api/projects/rename': (q, b) => {
    const projects = loadProjects();
    const p = projects.find((x) => x.id === b.id);
    if (!p) throw new HubError(404, 'Project not found.');
    if (!String(b.title ?? '').trim()) throw new HubError(400, 'Enter a project name.');
    p.title = String(b.title).trim();
    saveProjects(projects);
    return p;
  },
  // removes the project from the list only; the files stay on disk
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
  'POST /api/move': touched((q, b) => store.move(projectRoot(b.project), b.from, b.toDir ?? '', { slug: b.slug, order: b.order, free: !!b.free })),
  'POST /api/copy': touched((q, b) => store.copy(projectRoot(b.project), b.from, b.toDir ?? '', { title: b.title, order: b.order })),
  'POST /api/favorites': touched((q, b) => store.setFavorites(projectRoot(b.project), b.paths)),
  'POST /api/delete': touched((q, b) => store.remove(projectRoot(b.project), b.path)),
  // own images of a document that go to the trash with it (for the confirmation)
  'GET /api/delete/images': (q) => ({ images: store.ownImages(projectRoot(q.project), String(q.path ?? '')) }),
  // project trash (task 36): list, restore — back to its place, delete forever, empty
  'GET /api/trash': (q) => store.trashList(projectRoot(q.project)),
  'GET /api/trash/preview': (q) => store.trashPreview(projectRoot(q.project), q.id),
  'POST /api/trash/restore': touched((q, b) => store.trashRestore(projectRoot(b.project), b.id)),
  'POST /api/trash/delete': (q, b) => store.trashDelete(projectRoot(b.project), b.ids),
  'POST /api/trash/empty': (q, b) => store.trashEmpty(projectRoot(b.project)),
  // image into the img folder next to the document; data — file contents in base64
  'POST /api/image': touched((q, b) => store.saveImage(projectRoot(b.project), b.doc, b.name, Buffer.from(String(b.data ?? ''), 'base64'))),
  // image tab, «Заменить» ("Replace"): different contents under the same name
  // transfer of files and folders (task 31): one item per request, names as they are; data — base64, no data — a folder
  'POST /api/upload': touched((q, b) => store.upload(projectRoot(b.project), b.path, b.dir ? null : Buffer.from(String(b.data ?? ''), 'base64'))),
  'POST /api/upload/existing': (q, b) => ({ paths: store.existing(projectRoot(b.project), b.paths) }),
  'POST /api/image/replace': touched((q, b) => store.replaceImage(projectRoot(b.project), b.path, Buffer.from(String(b.data ?? ''), 'base64'))),
  'POST /api/server/stop': () => { setTimeout(() => process.exit(0), 100); return {}; },
};

// requests about a project that make no sense for files without one (the «Файлы» list refuses them)
const PROJECT_API = new Set(Object.keys(routes).filter((k) => /^(GET|POST|PUT) \/api\/(slug|create|title|order|move|copy|favorites|delete|trash|upload|sync\/)/.test(k)));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};
const IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
// ---------- editor libraries ----------
// Served from node_modules as is, without a build: the page gets an import map "package name → file".
// Only packages from package-lock.json go into the map; no node_modules — no map, the client falls back to a plain field.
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

// the page talks only to its own server: third-party code in the browser cannot send anything out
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
    req.on('data', (c) => { size += c.length; if (size > 25 * 1024 * 1024) { reject(new HubError(413, 'The request is too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new HubError(400, 'Invalid JSON.')); } });
    req.on('error', reject);
  });
}
function serveFile(req, res, abs, base) {
  if (!abs.startsWith(base + path.sep) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return send(res, 404, tr(req, 'Not found'), 'text/plain; charset=utf-8');
  send(res, 200, fs.readFileSync(abs), MIME[path.extname(abs).toLowerCase()] ?? 'application/octet-stream');
}

const server = http.createServer(async (req, res) => {
  try {
    if (!HOSTS.has(req.headers.host ?? '')) return send(res, 403, { error: tr(req, 'Invalid address.') });
    const url = new URL(req.url, `http://${req.headers.host}`);
    const key = `${req.method} ${url.pathname}`;
    // sync API for devices (server only): a token from .env instead of login and cookie
    if (url.pathname.startsWith('/sync/')) {
      const handler = syncServer[key];
      if (!SERVER || !handler) return send(res, 404, { error: tr(req, 'No such method.') });
      if (!auth.device(req)) return send(res, 401, { error: tr(req, 'A device token is required.') });
      const body = req.method === 'GET' ? {} : await readBody(req);
      return send(res, 200, (await handler(Object.fromEntries(url.searchParams), body, req)) ?? {});
    }
    const authed = !SERVER || auth.valid(req);
    if (url.pathname.startsWith('/api/')) {
      const handler = key === 'POST /api/login' ? true : routes[key];
      if (!handler) return send(res, 404, { error: tr(req, 'No such method.') });
      if (req.method !== 'GET') {
        const origin = req.headers.origin;
        if (origin && !HOSTS.has(origin.replace(/^https?:\/\//, ''))) return send(res, 403, { error: tr(req, 'Request from a foreign page.') });
        if (req.headers['x-mdhub'] !== '1') return send(res, 403, { error: tr(req, 'The service header is missing.') });
      }
      if (key === 'POST /api/login') {
        if (!SERVER) return send(res, 200, {});
        const r = auth.login(req, (await readBody(req)).password);
        if (r.ok) { log(trSrv('login succeeded')); return send(res, 200, {}, undefined, { 'Set-Cookie': r.cookie }); }
        log(r.wait ? trSrv('wrong password, pause {wait} s', { wait: r.wait }) : trSrv('wrong password'));
        return send(res, r.wait ? 429 : 401, { error: r.wait ? tr(req, 'Too many attempts. Wait {wait} s.', { wait: r.wait }) : tr(req, 'Wrong password.'), wait: r.wait });
      }
      if (key === 'POST /api/logout' && SERVER) return send(res, 200, {}, undefined, { 'Set-Cookie': auth.clear() });
      if (!authed && !PUBLIC_API.has(key)) return send(res, 401, { error: tr(req, 'Login required.'), login: true });
      const body = req.method === 'GET' ? {} : await readBody(req);
      const query = Object.fromEntries(url.searchParams);
      // the «Файлы» list (project FILES): its own handlers for the project requests it supports, the rest — refused
      let run = handler;
      if (loose && (req.method === 'GET' ? query : body).project === FILES) {
        run = loose.routes[key] ?? (PROJECT_API.has(key) ? () => { throw new HubError(400, 'Not available for files without a project.'); } : handler);
      }
      const out = (await run(query, body, req)) ?? {};
      return send(res, 200, key === 'GET /api/config' ? { ...out, authed } : out);
    }
    if (req.method !== 'GET') return send(res, 405, tr(req, 'Method not supported'), 'text/plain; charset=utf-8');
    // login: on the server without login — the login page; otherwise there is no need to log in
    if (url.pathname === '/login') return SERVER && !authed ? serveFile(req, res, path.join(PUBLIC, 'login.html'), PUBLIC) : send(res, 302, '', 'text/plain', { Location: '/' });
    // without login, "/" gives the login page; project files are not served without login
    if (!authed && (url.pathname === '/' || url.pathname === '/index.html')) return send(res, 302, '', 'text/plain', { Location: '/login' });
    if (!authed && url.pathname.startsWith('/files/')) return send(res, 401, tr(req, 'Login required'), 'text/plain; charset=utf-8');
    // project images: /files/<project>/<path>
    if (url.pathname.startsWith('/files/')) {
      const [, , id, ...rest] = decodeURIComponent(url.pathname).split('/');
      const rel = rest.join('/');
      if (!IMAGES.has(path.extname(rel).toLowerCase())) return send(res, 403, tr(req, 'Images only'), 'text/plain; charset=utf-8');
      if (id === FILES && loose) { // a file without a project: any image by its full path
        const abs = loose.image(rel);
        return serveFile(req, res, abs, path.parse(abs).root.replace(/[\\/]+$/, ''));
      }
      const root = projectRoot(id);
      return serveFile(req, res, store.resolveIn(root, rel), root);
    }
    if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, indexHtml(), MIME['.html']);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    // editor libraries: only .js and only packages from the import map
    if (rel.startsWith('vendor/')) {
      const file = rel.slice('vendor/'.length);
      const known = Object.keys(VENDOR).some((name) => file.startsWith(name + '/'));
      if (!known || !file.endsWith('.js')) return send(res, 404, tr(req, 'Not found'), 'text/plain; charset=utf-8');
      return serveFile(req, res, path.join(NODE_MODULES, ...file.split('/')), NODE_MODULES);
    }
    return serveFile(req, res, path.join(PUBLIC, ...rel.split('/')), PUBLIC);
  } catch (e) {
    if (e instanceof HubError) return send(res, e.status, { error: tr(req, e.message, e.params), ...e.extra });
    console.error(new Date().toISOString(), req.method, req.url, e);
    send(res, 500, { error: tr(req, 'Internal error: {error}', { error: e.message }) });
  }
});

server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? trSrv('Port {port} is busy.', { port: PORT }) : e); process.exit(1); });
server.listen(PORT, settings.listen, () => {
  log([
    `mdhub: http://${settings.listen}:${PORT}/`,
    trSrv('mode {mode}', { mode: settings.mode }),
    settings.exists && trSrv('settings {file}', { file: settings.file }),
    sync.enabled && trSrv('sync with {url} every {n} s', { url: settings.syncUrl, n: settings.syncInterval }),
  ].filter(Boolean).join(' · '));
  sync.start();
});
