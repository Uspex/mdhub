// Syncing project folders PC ↔ server (VPS). No external packages.
//
// The server (mode server) serves the /sync/v1/* API to devices using a token from .env (MDHUB_SYNC_TOKENS).
// The PC (MDHUB_SYNC_URL + MDHUB_SYNC_TOKEN) every N seconds and after edits reconciles each linked project by three
// states: its own, the server's and the last common one (base, stored in data\sync\<project>.json, not in the project
// folder). Changed on one side — carried over to the other; on both — the own version stays under its name, the
// server's is put next to it as «name.konflikt-DD-MM-YYYY-HHMM.md»; .kb.json is
// merged on conflict. Deleted files go to the trash.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HubError, trashDest, readManifest } from './store.mjs';
import { tr, trSrv } from './i18n.mjs';

export const TRASH = '.mdhub_trash';
export const FILE_MAX = 15 * 1024 * 1024;
const MANIFEST = '.kb.json';
const PREVIEW_TEXT = new Set(['.md', '.json', '.canvas', '.txt', '.csv', '.yaml', '.yml']);
const PREVIEW_IMAGES = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
const BAD_SEG = /[\\/:*?"<>|\x00-\x1f]/;

export const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ---------- what is synced ----------
// Everything in the project folder except hidden files (starting with a dot), with the exception of .kb.json manifests.
// So .mdhub_trash, .git, .obsidian and temporary write files are not sent; node_modules is skipped separately.
const skipName = (name, isDir) => (name.startsWith('.') ? isDir || name !== MANIFEST : isDir && name === 'node_modules');

/** Absolute path of a synced file; anything the walk would not pass is rejected. */
export function syncPath(root, rel) {
  if (typeof rel !== 'string' || !rel) throw new HubError(400, 'No path given.');
  const segs = rel.split('/');
  segs.forEach((s, i) => {
    const last = i === segs.length - 1;
    if (!s || s === '.' || s === '..' || BAD_SEG.test(s) || s.endsWith(' ') || s.endsWith('.') || skipName(s, !last)) throw new HubError(400, 'Invalid path: {path}', undefined, { path: rel });
  });
  const abs = path.join(root, ...segs);
  if (!abs.startsWith(root + path.sep)) throw new HubError(400, 'Path outside the project: {path}', undefined, { path: rel });
  return abs;
}

/** List of project files with hashes. cache: {rel: {size, mtimeMs, hash}} — to avoid re-reading unchanged files. */
export function scanFiles(root, cache = {}) {
  const files = {}, nextCache = {}, skipped = [];
  (function walk(dirAbs, rel) {
    let entries;
    try { entries = fs.readdirSync(dirAbs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (skipName(e.name, e.isDirectory())) continue;
      const r = rel ? `${rel}/${e.name}` : e.name, abs = path.join(dirAbs, e.name);
      if (e.isDirectory()) { walk(abs, r); continue; }
      if (!e.isFile()) continue;
      let st;
      try { st = fs.statSync(abs); } catch { continue; }
      if (st.size > FILE_MAX) { skipped.push(r); continue; }
      const c = cache[r];
      const hash = c && c.size === st.size && c.mtimeMs === st.mtimeMs ? c.hash : hashFile(abs);
      if (!hash) continue;
      files[r] = hash;
      nextCache[r] = { size: st.size, mtimeMs: st.mtimeMs, hash };
    }
  })(root, '');
  return { files, cache: nextCache, skipped };
}
function hashFile(abs) { try { return hashOf(fs.readFileSync(abs)); } catch { return null; } }
const currentHash = (abs) => (fs.existsSync(abs) ? hashFile(abs) : null);

function writeAtomic(abs, buf) {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.mdhub-tmp`);
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, abs);
}
// title — for the trash window; by default the one in the folder's .kb.json at the moment
function trashFile(root, rel, tag, title) {
  const abs = syncPath(root, rel);
  title ??= readManifest(path.dirname(abs)).titles[path.basename(abs)];
  fs.renameSync(abs, trashDest(root, rel, tag, { path: rel, type: 'file', title }));
  // do not leave emptied folders behind the file
  for (let d = path.dirname(abs); d.startsWith(root + path.sep); d = path.dirname(d)) {
    try { if (fs.readdirSync(d).length) break; fs.rmdirSync(d); } catch { break; }
  }
}

// ---------- server: API for devices ----------
/** Handler for /sync/v1/*. deps: { projects(): [{id,title,root}], projectRoot(id), create({title, slug}): {id,title} }. */
export function createSyncServer(deps) {
  return {
    'GET /sync/v1/projects': () => ({ projects: deps.projects().map(({ id, title }) => ({ id, title })) }),
    // a project published from a PC: a new folder in the projects folder (title, optional slug — never a path)
    'POST /sync/v1/projects': (q, b) => {
      if (!deps.create) throw new HubError(404, 'No such method.');
      const { id, title } = deps.create({ title: b.title, slug: b.slug });
      return { id, title };
    },
    'GET /sync/v1/info': () => ({ name: 'mdhub', ...(deps.self?.() ?? {}) }),
    'GET /sync/v1/index': (q) => { const r = scanFiles(deps.projectRoot(q.project)); return { files: r.files, skipped: r.skipped }; },
    'GET /sync/v1/file': (q) => {
      const abs = syncPath(deps.projectRoot(q.project), q.path);
      if (!fs.existsSync(abs)) throw new HubError(404, 'File not found: {path}', undefined, { path: q.path });
      const buf = fs.readFileSync(abs);
      return { hash: hashOf(buf), data: buf.toString('base64') };
    },
    // write with a version check: base — the hash the device saw on the server (null — there was no file)
    'PUT /sync/v1/file': (q, b) => {
      const root = deps.projectRoot(b.project), abs = syncPath(root, b.path);
      const cur = currentHash(abs);
      if (cur !== (b.base ?? null)) throw new HubError(409, 'The file has changed on the server.', { hash: cur });
      const buf = Buffer.from(String(b.data ?? ''), 'base64');
      if (buf.length > FILE_MAX) throw new HubError(413, 'The file is larger than 15 MB.');
      writeAtomic(abs, buf);
      deps.changed?.(b.project);
      return { hash: hashOf(buf) };
    },
    'POST /sync/v1/delete': (q, b) => {
      const root = deps.projectRoot(b.project), abs = syncPath(root, b.path);
      const cur = currentHash(abs);
      if (cur === null) return { deleted: false };
      if (cur !== b.base) throw new HubError(409, 'The file has changed on the server.', { hash: cur });
      trashFile(root, b.path, 'sync');
      deps.changed?.(b.project);
      return { deleted: true };
    },
  };
}

// ---------- reconciliation: pure logic ----------
/**
 * Decision for a single file. local, remote, base — hashes or null (no file / it did not exist at the last sync).
 * → 'same' | 'pull' | 'push' | 'delete-local' | 'delete-remote' | 'conflict'
 */
export function decide(local, remote, base) {
  if (local === remote) return 'same';
  if (local === base) return remote === null ? 'delete-local' : 'pull';
  if (remote === base) return local === null ? 'delete-remote' : 'push';
  // changed on both sides
  if (local === null) return 'pull';   // deleted here, edited on the server — the edit comes back
  if (remote === null) return 'push';  // and vice versa
  return 'conflict';
}

/**
 * Three-way merge of .kb.json manifests (base — the last common one or null). For the folder title, each file title
 * and the order: changed on one side — taken from there; on both — own wins. For the order edited on both sides — own
 * order minus what was removed on the server, then what was added on the server.
 */
export function mergeManifests(localBuf, remoteBuf, baseBuf = null) {
  const parse = (buf) => { try { const m = JSON.parse(buf.toString('utf8')); return m && typeof m === 'object' ? m : {}; } catch { return {}; } };
  const l = parse(localBuf), r = parse(remoteBuf), b = baseBuf ? parse(baseBuf) : {};
  const pick = (lv, rv, bv) => (lv === rv ? lv : lv === bv ? rv : rv === bv ? lv : lv ?? rv);
  const arr = (x) => (Array.isArray(x) ? x.filter((v) => typeof v === 'string') : []);
  const eq = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  const list = (key) => {
    const lo = arr(l[key]), ro = arr(r[key]), bo = arr(b[key]);
    if (eq(lo, bo)) return ro;
    if (eq(ro, bo)) return lo;
    return [...lo.filter((n) => !(bo.includes(n) && !ro.includes(n))), ...ro.filter((n) => !lo.includes(n) && !bo.includes(n))];
  };
  const order = list('order'), favorites = list('favorites'); // favorites — root .kb.json only, merged like the order
  const obj = (x) => (x && typeof x === 'object' ? x : {});
  const lt = obj(l.titles), rt = obj(r.titles), bt = obj(b.titles);
  const titles = {};
  for (const k of new Set([...Object.keys(lt), ...Object.keys(rt)])) {
    const v = pick(lt[k], rt[k], bt[k]);
    if (typeof v === 'string' && v) titles[k] = v;
  }
  const out = {};
  const title = pick(l.title, r.title, b.title);
  if (title) out.title = title;
  if (order.length) out.order = [...new Set(order)];
  if (Object.keys(titles).length) out.titles = titles;
  if (favorites.length) out.favorites = [...new Set(favorites)];
  return Buffer.from(JSON.stringify(out, null, 2) + '\n');
}

/** Name of the conflict copy: «doc.md» → «doc.konflikt-22-11-2026-1830.md», not taken either here or on the server. */
/**
 * The title mdhub shows for a synced file: from the .kb.json of its folder (for a .kb.json itself — the folder title).
 * manifests — { 'dir/.kb.json': text }. null — no title.
 */
export function manifestTitle(manifests, rel) {
  const slash = rel.lastIndexOf('/'), dir = rel.slice(0, slash + 1), name = rel.slice(slash + 1);
  const text = manifests?.[dir + MANIFEST];
  if (text == null) return null;
  let m;
  try { m = JSON.parse(String(text).replace(/^﻿/, '')); } catch { return null; }
  const title = name === MANIFEST ? m?.title : m?.titles?.[name];
  return typeof title === 'string' && title.trim() ? title.trim() : null;
}

export function conflictName(rel, taken, now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  const tag = `konflikt-${p(now.getDate())}-${p(now.getMonth() + 1)}-${now.getFullYear()}-${p(now.getHours())}${p(now.getMinutes())}`;
  const slash = rel.lastIndexOf('/'), dir = rel.slice(0, slash + 1), name = rel.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  const stemName = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 1; ; i++) {
    const cand = `${dir}${stemName}.${tag}${i > 1 ? `-${i}` : ''}${ext}`;
    if (!taken(cand)) return cand;
  }
}

// ---------- PC: sync client ----------
/** deps: { projects(): [{id,title,root,sync}], setRemote(id, remote|null), log(msg), changed(id), self(): {version, build} } */
export function createSyncClient(settings, deps) {
  const enabled = Boolean(settings.syncUrl && settings.syncToken);
  const dir = path.join(settings.data, 'sync');
  const running = new Map(); // id → Promise
  const again = new Set();   // edits arrived during a sync — one more round after it
  const timers = new Map();
  const live = {};           // id → { state: 'idle'|'running'|'error', error }
  let server = null;         // mdhub version on the server: { version, build, at }
  let serverAt = 0;
  let remoteList = null;     // projects on the server: [{ id, title }] (null — not fetched yet)
  let remoteAt = 0;
  const remotesFile = path.join(settings.data, 'sync-remotes.json'); // server projects: hidden and already offered

  const stateFile = (id) => path.join(dir, `${id}.json`);
  function loadState(id) { try { return JSON.parse(fs.readFileSync(stateFile(id), 'utf8')); } catch { return null; } }
  function saveState(id, st) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(stateFile(id), JSON.stringify(st, null, 1) + '\n'); }

  async function call(method, route, body, extra = {}) {
    const res = await fetch(settings.syncUrl + route, {
      method,
      headers: { Authorization: `Bearer ${settings.syncToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw Object.assign(new Error(data.error || 'The server responded with {status}'), { status: res.status, data, params: data.error ? undefined : { status: res.status } });
    }
    return data;
  }
  const qs = (o) => new URLSearchParams(o).toString();

  /** Server version — at most once a minute; an old server without /sync/v1/info — version unknown. */
  async function serverInfo(force = false) {
    if (!force && Date.now() - serverAt < 60000) return;
    serverAt = Date.now();
    try { const r = await call('GET', '/sync/v1/info'); server = { version: r.version, build: r.build, at: new Date().toISOString() }; }
    catch (e) { if (e.status === 404) server = { version: null, build: null, at: new Date().toISOString() }; }
  }

  /** Server projects — at most once a minute: the PC offers to add the ones no local project is linked to. */
  async function remoteInfo(force = false) {
    if (!force && Date.now() - remoteAt < 60000) return;
    remoteAt = Date.now();
    try { remoteList = (await call('GET', '/sync/v1/projects')).projects ?? []; } catch { /* offline — keep the last list */ }
  }
  // data/sync-remotes.json: { ignored: [...] } — server projects the owner chose not to add,
  // { offered: [...] } — the ones the window has already offered (it pops up once per project)
  function loadRemotes() {
    try { const r = JSON.parse(fs.readFileSync(remotesFile, 'utf8')); return { ignored: r.ignored ?? [], offered: r.offered ?? [] }; }
    catch { return { ignored: [], offered: [] }; }
  }
  function saveRemotes(r) {
    fs.mkdirSync(path.dirname(remotesFile), { recursive: true });
    fs.writeFileSync(remotesFile, JSON.stringify(r, null, 1) + '\n');
  }
  /** Server projects not linked to any local project and not hidden by the owner; offered — the window has shown it. */
  function freshRemotes() {
    if (!remoteList) return [];
    const linked = new Set(deps.projects().map((p) => p.sync).filter(Boolean)), r = loadRemotes();
    const ignored = new Set(r.ignored), offered = new Set(r.offered);
    return remoteList.filter((x) => !linked.has(x.id) && !ignored.has(x.id)).map(({ id, title }) => ({ id, title, offered: offered.has(id) }));
  }
  /** kind 'ignored' — do not offer these server projects again; 'offered' — the window has shown them. */
  function markRemotes(kind, ids) {
    ids = (Array.isArray(ids) ? ids : [ids]).map((x) => String(x ?? '')).filter(Boolean);
    if (!ids.length) throw new HubError(400, 'No project.');
    const r = loadRemotes();
    r[kind] = [...new Set([...r[kind], ...ids])];
    saveRemotes(r);
  }

  async function syncProject(p) {
    await serverInfo();
    const remote = p.sync;
    let st = loadState(p.id);
    if (!st || st.remote !== remote) st = { remote, base: {}, cache: {}, conflicts: [] };
    st.manifests ??= {};
    st.pending ??= []; // files deleted on the server, waiting for the owner's confirmation: [{ path, at }]
    const scan = scanFiles(p.root, st.cache);
    const L = scan.files;
    const R = (await call('GET', `/sync/v1/index?${qs({ project: remote })}`)).files;
    const B = st.base;
    // a server project that became empty (reinstalled server, wrong project) — touch nothing on the PC
    if (!Object.keys(R).length && Object.keys(B).length) {
      throw new Error('The project on the server is empty, but it had files at the last sync. Nothing was changed on the PC. If the server was reinstalled, unlink the project and link it again.');
    }
    // contents that appeared on the server under a new name: a file deleted with the same contents was moved, not deleted
    const arrived = new Set(Object.entries(R).filter(([rel]) => !(rel in B)).map(([, h]) => h));
    const isPending = (rel) => st.pending.some((x) => x.path === rel);
    // titles from the PC manifests as they were before this round: a manifest pulled from the server below
    // no longer has the title of a file deleted there
    const before = {};
    for (const rel of Object.keys(L)) {
      if (path.basename(rel) !== MANIFEST) continue;
      try { before[rel] = fs.readFileSync(syncPath(p.root, rel), 'utf8'); } catch { /* gone */ }
    }
    const titleOf = (rel) => manifestTitle(before, rel) ?? manifestTitle(st.manifests, rel);
    const done = { pulled: 0, pushed: 0, deletedLocal: 0, deletedRemote: 0, conflicts: 0, pending: 0 };
    const all = [...new Set([...Object.keys(L), ...Object.keys(R), ...Object.keys(B)])].sort();
    const setBase = (rel, h) => { if (h === null) delete B[rel]; else B[rel] = h; };

    for (const rel of all) {
      const l = L[rel] ?? null, r = R[rel] ?? null, b = B[rel] ?? null;
      const what = decide(l, r, b);
      // the server got the file back or it was edited on the PC — no longer a deletion to confirm
      if (what !== 'delete-local' && isPending(rel)) st.pending = st.pending.filter((x) => x.path !== rel);
      let abs;
      try { abs = syncPath(p.root, rel); } catch { continue; }
      try {
        if (what === 'same') setBase(rel, l);
        else if (what === 'pull') {
          const f = await call('GET', `/sync/v1/file?${qs({ project: remote, path: rel })}`);
          // checked after the download, right before writing, with no await in between: a save made while the file
          // was downloading (the editor, an agent) is not overwritten — it is handled in the next round
          if (currentHash(abs) !== l) { again.add(p.id); continue; }
          writeAtomic(abs, Buffer.from(f.data, 'base64'));
          setBase(rel, f.hash); done.pulled++;
        } else if (what === 'push') {
          const buf = fs.readFileSync(abs), h = hashOf(buf);
          await call('PUT', '/sync/v1/file', { project: remote, path: rel, base: r, data: buf.toString('base64') });
          setBase(rel, h); done.pushed++;
        } else if (what === 'delete-local') {
          if (currentHash(abs) !== l) { again.add(p.id); continue; }
          if (arrived.has(l)) { // moved or renamed on the server: the same contents arrived under another name
            trashFile(p.root, rel, 'sync');
            setBase(rel, null); done.deletedLocal++;
          } else { // deleted on the server — the PC copy stays until the owner confirms (resolveDeletions)
            const known = st.pending.find((x) => x.path === rel);
            if (!known) st.pending.push({ path: rel, title: titleOf(rel), at: new Date().toISOString() });
            else known.title ??= titleOf(rel);
            done.pending++;
          }
        } else if (what === 'delete-remote') {
          await call('POST', '/sync/v1/delete', { project: remote, path: rel, base: r });
          setBase(rel, null); done.deletedRemote++;
        } else if (what === 'conflict') {
          const f = await call('GET', `/sync/v1/file?${qs({ project: remote, path: rel })}`);
          const theirs = Buffer.from(f.data, 'base64'), mine = fs.readFileSync(abs);
          if (path.basename(rel) === MANIFEST) {
            const baseText = st.manifests[rel];
            const merged = mergeManifests(mine, theirs, baseText != null ? Buffer.from(baseText) : null), h = hashOf(merged);
            writeAtomic(abs, merged);
            await call('PUT', '/sync/v1/file', { project: remote, path: rel, base: f.hash, data: merged.toString('base64') });
            setBase(rel, h); done.pulled++;
          } else {
            // the server version goes next to it as a copy, ours goes to the server; the copy is sent in the next step
            const copy = conflictName(rel, (c) => c in L || c in R || fs.existsSync(path.join(p.root, ...c.split('/'))));
            writeAtomic(path.join(p.root, ...copy.split('/')), theirs);
            await call('PUT', '/sync/v1/file', { project: remote, path: rel, base: f.hash, data: mine.toString('base64') });
            setBase(rel, hashOf(mine));
            st.conflicts.push({ path: rel, copy, title: titleOf(rel), at: new Date().toISOString() });
            done.conflicts++; again.add(p.id);
          }
        }
      } catch (e) {
        if (e.status === 409 || e.status === 404) { again.add(p.id); continue; } // changed on the server in the meantime — next round
        throw e;
      }
    }
    st.cache = scanFiles(p.root, scan.cache).cache;
    // last common versions of the manifests — for merging on the next conflict (they are small)
    st.manifests = {};
    for (const [rel, h] of Object.entries(B)) {
      if (path.basename(rel) !== MANIFEST) continue;
      try { const buf = fs.readFileSync(syncPath(p.root, rel)); if (hashOf(buf) === h) st.manifests[rel] = buf.toString('utf8'); } catch { /* no file */ }
    }
    st.lastOk = new Date().toISOString();
    st.lastError = null;
    st.skipped = scan.skipped;
    saveState(p.id, st);
    const changedLocal = done.pulled + done.deletedLocal + done.conflicts;
    if (changedLocal) deps.changed?.(p.id);
    if (Object.entries(done).some(([k, v]) => v && k !== 'pending')) deps.log?.(`sync ${p.id}: ${JSON.stringify(done)}`);
    return done;
  }

  function run(id) {
    if (!enabled) return Promise.resolve(null);
    if (running.has(id)) { again.add(id); return running.get(id); }
    const p = deps.projects().find((x) => x.id === id && x.sync);
    if (!p || !fs.existsSync(p.root)) return Promise.resolve(null);
    live[id] = { state: 'running' };
    const job = syncProject(p).then(
      (done) => { live[id] = { state: 'idle' }; return done; },
      (e) => {
        // the error is kept as an English template + params and translated per request in status()
        live[id] = { state: 'error', error: e.message, params: e.params };
        const st = loadState(id);
        if (st) { st.lastError = e.message; st.lastErrorParams = e.params ?? null; saveState(id, st); }
        deps.log?.(`sync ${id}: ${trSrv('error — {error}', { error: trSrv(e.message, e.params) })}`);
        return null;
      },
    ).finally(() => {
      running.delete(id);
      if (again.delete(id)) soon(id, 1500);
    });
    running.set(id, job);
    return job;
  }
  /** Sync shortly after an edit (a batch of edits — one sync). */
  function soon(id, ms = 1000) {
    if (!enabled) return;
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => { timers.delete(id); run(id); }, ms));
  }
  function start() {
    if (!enabled) return;
    const tick = () => { remoteInfo(); for (const p of deps.projects()) if (p.sync) run(p.id); };
    setTimeout(tick, 1000);
    setInterval(tick, settings.syncInterval * 1000).unref?.();
  }
  /** Sync state for the client; req — for the language of error texts. */
  function status(req) {
    const projects = {};
    for (const p of deps.projects()) {
      if (!p.sync) continue;
      const st = loadState(p.id);
      projects[p.id] = {
        remote: p.sync, state: live[p.id]?.state ?? (st?.lastError ? 'error' : 'idle'),
        error: errorText(req, live[p.id] ?? null, st), lastOk: st?.lastOk ?? null,
        conflicts: st?.conflicts ?? [], skipped: st?.skipped ?? [], pending: st?.pending ?? [],
      };
    }
    return { enabled, url: settings.syncUrl, interval: settings.syncInterval, projects, self: deps.self?.() ?? null, server,
      fresh: enabled ? freshRemotes() : [], projectsDir: settings.projectsDir };
  }
  function errorText(req, l, st) {
    if (l?.error) return tr(req, l.error, l.params);
    return st?.lastError ? tr(req, st.lastError, st.lastErrorParams ?? undefined) : null;
  }
  async function remotes(req) {
    if (!enabled) throw new HubError(400, 'Sync is not configured: set MDHUB_SYNC_URL and MDHUB_SYNC_TOKEN in .env.');
    try { const r = await call('GET', '/sync/v1/projects'); remoteList = r.projects ?? []; remoteAt = Date.now(); return r; }
    catch (e) { throw new HubError(502, 'Sync server: {error}', undefined, { error: tr(req, e.message, e.params) }); }
  }
  /**
   * A local project that is not on the server yet: the server creates a project (title, slug — optional) and the local
   * one is linked to it; the first sync uploads the files (they exist on the PC only).
   */
  async function publish(id, title, slug, req) {
    if (!enabled) throw new HubError(400, 'Sync is not configured: set MDHUB_SYNC_URL and MDHUB_SYNC_TOKEN in .env.');
    let r;
    // the server answers in the editor language: its error goes to the dialog as is
    const lang = req?.headers?.['x-mdhub-lang'];
    try { r = await call('POST', '/sync/v1/projects', { title, slug: slug || undefined }, lang ? { 'X-MDHub-Lang': String(lang) } : {}); }
    catch (e) {
      if (e.status === 404) throw new HubError(502, 'The server cannot create projects yet: update MDhub on the server.');
      if (e.status === 409 || e.status === 400) throw new HubError(e.status, e.message, undefined, e.params);
      throw new HubError(502, 'Sync server: {error}', undefined, { error: tr(req, e.message, e.params) });
    }
    remoteList = [...(remoteList ?? []).filter((x) => x.id !== r.id), { id: r.id, title: r.title }];
    link(id, r.id);
    return r;
  }
  function link(id, remote) {
    deps.setRemote(id, remote || null);
    try { fs.rmSync(stateFile(id), { force: true }); } catch { /* no state */ }
    delete live[id];
    if (remote) soon(id, 200);
  }
  /**
   * Files deleted on the server (st.pending): action 'delete' — move the PC copies to the .mdhub_trash bin too;
   * 'keep' — keep them, the next sync sends them back to the server. paths — only these (default — all).
   * A copy edited on the PC since the last sync is never deleted: it goes back to the server.
   */
  async function resolveDeletions(id, action, paths) {
    if (action !== 'delete' && action !== 'keep') throw new HubError(400, 'Unknown action: {action}', undefined, { action: String(action) });
    while (running.has(id)) await running.get(id).catch(() => {}); // the state is written by a sync — wait for it
    const p = deps.projects().find((x) => x.id === id && x.sync);
    const st = loadState(id);
    if (!p || !st?.pending?.length) return { deleted: 0, kept: 0 };
    const pick = new Set(Array.isArray(paths) && paths.length ? paths : st.pending.map((x) => x.path));
    let deleted = 0, kept = 0;
    const titleOf = new Map(st.pending.map((x) => [x.path, x.title]));
    for (const { path: rel } of st.pending.filter((x) => pick.has(x.path))) {
      let abs;
      try { abs = syncPath(p.root, rel); } catch { continue; }
      const cur = currentHash(abs), base = st.base[rel] ?? null;
      if (action === 'delete' && cur !== null && cur === base) { trashFile(p.root, rel, 'sync', titleOf.get(rel)); deleted++; }
      else kept++;
      delete st.base[rel]; // kept or edited: local only now → the next sync sends it to the server
    }
    st.pending = st.pending.filter((x) => !pick.has(x.path));
    saveState(id, st);
    if (deleted) deps.changed?.(id);
    deps.log?.(`sync ${id}: ${JSON.stringify({ confirmedDelete: deleted, keptRestore: kept })}`);
    soon(id, 200);
    return { deleted, kept };
  }
  /**
   * A look at a file waiting for a decision — deleted on the server or in a conflict, both versions (only such files): text files — the text (up to 256 KB),
   * images — kind 'image' (the client takes it from /files), others — kind 'binary'.
   */
  function preview(id, rel) {
    const p = deps.projects().find((x) => x.id === id && x.sync);
    const st = loadState(id);
    const known = st?.pending?.some((x) => x.path === rel) || st?.conflicts?.some((c) => c.path === rel || c.copy === rel);
    if (!p || !known) throw new HubError(404, 'File not found: {path}', undefined, { path: String(rel) });
    let buf;
    try { buf = fs.readFileSync(syncPath(p.root, rel)); } catch { throw new HubError(404, 'File not found: {path}', undefined, { path: rel }); }
    const ext = path.extname(rel).toLowerCase(), size = buf.length;
    if (PREVIEW_IMAGES.has(ext)) return { path: rel, kind: 'image', size };
    if (!PREVIEW_TEXT.has(ext)) return { path: rel, kind: 'binary', size };
    const max = 256 * 1024;
    const content = buf.subarray(0, max).toString('utf8').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    return { path: rel, kind: ext === '.md' ? 'md' : 'text', size, content, truncated: size > max };
  }
  /**
   * A conflict decision (st.conflicts: the PC version under its name, the server version in the copy):
   * 'mine' — the copy goes to the .mdhub_trash bin; 'theirs' — the PC version goes to the bin, the copy takes its name;
   * 'both' — both files stay, the conflict leaves the list; 'merge' — content (merged by hand) is written under the name,
   * the PC version and the copy go to the bin. The next sync carries it to the server.
   */
  async function resolveConflict(id, rel, action, content) {
    if (!['mine', 'theirs', 'both', 'merge'].includes(action)) throw new HubError(400, 'Unknown action: {action}', undefined, { action: String(action) });
    while (running.has(id)) await running.get(id).catch(() => {}); // the state is written by a sync — wait for it
    const p = deps.projects().find((x) => x.id === id && x.sync);
    const st = loadState(id);
    const c = st?.conflicts?.find((x) => x.path === rel);
    if (!p || !c) throw new HubError(404, 'File not found: {path}', undefined, { path: String(rel) });
    const abs = syncPath(p.root, c.path), copyAbs = syncPath(p.root, c.copy);
    const hasCopy = fs.existsSync(copyAbs);
    if (action === 'merge') {
      if (typeof content !== 'string') throw new HubError(400, 'No content.');
      // line breaks and BOM — as in the PC file
      const mine = fs.existsSync(abs) ? fs.readFileSync(abs) : Buffer.alloc(0), text = mine.toString('utf8');
      let out = content.replace(/\r\n?/g, '\n');
      if (/\r\n/.test(text)) out = out.replace(/\n/g, '\r\n');
      if (text.startsWith('\uFEFF')) out = '\uFEFF' + out;
      if (mine.length) trashFile(p.root, c.path, 'conflict', c.title);
      writeAtomic(abs, Buffer.from(out, 'utf8'));
      if (hasCopy) trashFile(p.root, c.copy, 'conflict');
    } else if (action === 'theirs') {
      if (!hasCopy) throw new HubError(409, 'The server version is no longer on disk: {path}', undefined, { path: c.copy });
      if (fs.existsSync(abs)) trashFile(p.root, c.path, 'conflict', c.title);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.renameSync(copyAbs, abs);
    } else if (action === 'mine' && hasCopy) trashFile(p.root, c.copy, 'conflict');
    st.conflicts = st.conflicts.filter((x) => x !== c);
    saveState(id, st);
    if (action !== 'both') deps.changed?.(id);
    deps.log?.(`sync ${id}: ${JSON.stringify({ conflict: c.path, decision: action })}`);
    soon(id, 200);
  }
  function dismiss(id, rel) {
    const st = loadState(id);
    if (!st) return;
    st.conflicts = rel ? st.conflicts.filter((c) => c.path !== rel && c.copy !== rel) : [];
    saveState(id, st);
  }
  return { enabled, start, run, soon, status, remotes, link, publish,ignoreRemote: (id) => markRemotes('ignored', id), offeredRemotes: (ids) => markRemotes('offered', ids), dismiss, resolveDeletions, resolveConflict, preview };
}
