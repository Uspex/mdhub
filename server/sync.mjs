// Синхронизация папок проекта ПК ↔ сервер (VPS). Без внешних пакетов.
//
// Сервер (режим server) отдаёт устройствам API /sync/v1/* по токену из .env (MDHUB_SYNC_TOKENS).
// ПК (MDHUB_SYNC_URL + MDHUB_SYNC_TOKEN) раз в N секунд и после правок сверяет каждый привязанный проект по трём
// состояниям: своё, серверное и последнее общее (base, хранится в data\sync\<проект>.json, не в папке проекта).
// Изменено с одной стороны — переносится на другую; с обеих — своя версия остаётся под своим именем, серверная
// кладётся рядом как «имя.konflikt-ДД-ММ-ГГГГ-ЧЧММ.md»; .kb.json при конфликте сливается. Удалённое уходит в корзину.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HubError } from './store.mjs';

export const TRASH = '.mdhub_trash';
export const FILE_MAX = 15 * 1024 * 1024;
const MANIFEST = '.kb.json';
const BAD_SEG = /[\\/:*?"<>|\x00-\x1f]/;

export const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ---------- что синхронизируется ----------
// Всё в папке проекта, кроме скрытого (с точки): исключение — манифесты .kb.json. Так не уходят .mdhub_trash, .git,
// .obsidian, временные файлы записи; node_modules пропускается отдельно.
const skipName = (name, isDir) => (name.startsWith('.') ? isDir || name !== MANIFEST : isDir && name === 'node_modules');

/** Абсолютный путь синхронизируемого файла; всё, что не прошло бы обход, отвергается. */
export function syncPath(root, rel) {
  if (typeof rel !== 'string' || !rel) throw new HubError(400, 'Путь не задан.');
  const segs = rel.split('/');
  segs.forEach((s, i) => {
    const last = i === segs.length - 1;
    if (!s || s === '.' || s === '..' || BAD_SEG.test(s) || s.endsWith(' ') || s.endsWith('.') || skipName(s, !last)) throw new HubError(400, `Недопустимый путь: ${rel}`);
  });
  const abs = path.join(root, ...segs);
  if (!abs.startsWith(root + path.sep)) throw new HubError(400, `Путь вне проекта: ${rel}`);
  return abs;
}

/** Список файлов проекта с хешами. cache: {rel: {size, mtimeMs, hash}} — чтобы не перечитывать неизменённое. */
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
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
function trashFile(root, rel, tag) {
  const abs = syncPath(root, rel);
  const dest = path.join(root, TRASH, `${stamp()}-${tag}`, ...rel.split('/'));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(abs, dest);
  // опустевшие папки за файлом не оставляем
  for (let d = path.dirname(abs); d.startsWith(root + path.sep); d = path.dirname(d)) {
    try { if (fs.readdirSync(d).length) break; fs.rmdirSync(d); } catch { break; }
  }
}

// ---------- сервер: API для устройств ----------
/** Обработчик /sync/v1/*. deps: { projects(): [{id,title,root}], projectRoot(id) }. */
export function createSyncServer(deps) {
  return {
    'GET /sync/v1/projects': () => ({ projects: deps.projects().map(({ id, title }) => ({ id, title })) }),
    'GET /sync/v1/info': () => ({ name: 'mdhub', ...(deps.self?.() ?? {}) }),
    'GET /sync/v1/index': (q) => { const r = scanFiles(deps.projectRoot(q.project)); return { files: r.files, skipped: r.skipped }; },
    'GET /sync/v1/file': (q) => {
      const abs = syncPath(deps.projectRoot(q.project), q.path);
      if (!fs.existsSync(abs)) throw new HubError(404, `Нет файла: ${q.path}`);
      const buf = fs.readFileSync(abs);
      return { hash: hashOf(buf), data: buf.toString('base64') };
    },
    // запись с проверкой версии: base — хеш, который устройство видело на сервере (null — файла не было)
    'PUT /sync/v1/file': (q, b) => {
      const root = deps.projectRoot(b.project), abs = syncPath(root, b.path);
      const cur = currentHash(abs);
      if (cur !== (b.base ?? null)) throw new HubError(409, 'Файл на сервере изменился.', { hash: cur });
      const buf = Buffer.from(String(b.data ?? ''), 'base64');
      if (buf.length > FILE_MAX) throw new HubError(413, 'Файл больше 15 МБ.');
      writeAtomic(abs, buf);
      deps.changed?.(b.project);
      return { hash: hashOf(buf) };
    },
    'POST /sync/v1/delete': (q, b) => {
      const root = deps.projectRoot(b.project), abs = syncPath(root, b.path);
      const cur = currentHash(abs);
      if (cur === null) return { deleted: false };
      if (cur !== b.base) throw new HubError(409, 'Файл на сервере изменился.', { hash: cur });
      trashFile(root, b.path, 'sync');
      deps.changed?.(b.project);
      return { deleted: true };
    },
  };
}

// ---------- сверка: чистая логика ----------
/**
 * Решение по одному файлу. local, remote, base — хеши или null (файла нет / не было при прошлой сверке).
 * → 'same' | 'pull' | 'push' | 'delete-local' | 'delete-remote' | 'conflict'
 */
export function decide(local, remote, base) {
  if (local === remote) return 'same';
  if (local === base) return remote === null ? 'delete-local' : 'pull';
  if (remote === base) return local === null ? 'delete-remote' : 'push';
  // изменено с обеих сторон
  if (local === null) return 'pull';   // у нас удалили, на сервере правили — правка возвращается
  if (remote === null) return 'push';  // и наоборот
  return 'conflict';
}

/**
 * Слияние манифестов .kb.json по трём версиям (base — последняя общая или null). Для названия папки, каждого названия
 * файла и порядка: менялось с одной стороны — берётся оттуда, с обеих — своё главнее. В порядке при правке с обеих
 * сторон — свой порядок без убранного на сервере, затем добавленное на сервере.
 */
export function mergeManifests(localBuf, remoteBuf, baseBuf = null) {
  const parse = (buf) => { try { const m = JSON.parse(buf.toString('utf8')); return m && typeof m === 'object' ? m : {}; } catch { return {}; } };
  const l = parse(localBuf), r = parse(remoteBuf), b = baseBuf ? parse(baseBuf) : {};
  const pick = (lv, rv, bv) => (lv === rv ? lv : lv === bv ? rv : rv === bv ? lv : lv ?? rv);
  const arr = (x) => (Array.isArray(x) ? x.filter((v) => typeof v === 'string') : []);
  const lo = arr(l.order), ro = arr(r.order), bo = arr(b.order);
  const eq = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
  let order;
  if (eq(lo, bo)) order = ro;
  else if (eq(ro, bo)) order = lo;
  else order = [...lo.filter((n) => !(bo.includes(n) && !ro.includes(n))), ...ro.filter((n) => !lo.includes(n) && !bo.includes(n))];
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
  return Buffer.from(JSON.stringify(out, null, 2) + '\n');
}

/** Имя копии при конфликте: «doc.md» → «doc.konflikt-22-11-2026-1830.md», не занятое ни у нас, ни на сервере. */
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

// ---------- ПК: клиент синхронизации ----------
/** deps: { projects(): [{id,title,root,sync}], setRemote(id, remote|null), log(msg), changed(id), self(): {version, build} } */
export function createSyncClient(settings, deps) {
  const enabled = Boolean(settings.syncUrl && settings.syncToken);
  const dir = path.join(settings.data, 'sync');
  const running = new Map(); // id → Promise
  const again = new Set();   // во время сверки пришли правки — после неё ещё круг
  const timers = new Map();
  const live = {};           // id → { state: 'idle'|'running'|'error', error }
  let server = null;         // версия mdhub на сервере: { version, build, at }
  let serverAt = 0;

  const stateFile = (id) => path.join(dir, `${id}.json`);
  function loadState(id) { try { return JSON.parse(fs.readFileSync(stateFile(id), 'utf8')); } catch { return null; } }
  function saveState(id, st) { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(stateFile(id), JSON.stringify(st, null, 1) + '\n'); }

  async function call(method, route, body) {
    const res = await fetch(settings.syncUrl + route, {
      method,
      headers: { Authorization: `Bearer ${settings.syncToken}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `Сервер ответил ${res.status}`), { status: res.status, data });
    return data;
  }
  const qs = (o) => new URLSearchParams(o).toString();

  /** Версия сервера — не чаще раза в минуту; старый сервер без /sync/v1/info — версия неизвестна. */
  async function serverInfo(force = false) {
    if (!force && Date.now() - serverAt < 60000) return;
    serverAt = Date.now();
    try { const r = await call('GET', '/sync/v1/info'); server = { version: r.version, build: r.build, at: new Date().toISOString() }; }
    catch (e) { if (e.status === 404) server = { version: null, build: null, at: new Date().toISOString() }; }
  }

  async function syncProject(p) {
    await serverInfo();
    const remote = p.sync;
    let st = loadState(p.id);
    if (!st || st.remote !== remote) st = { remote, base: {}, cache: {}, conflicts: [] };
    st.manifests ??= {};
    const scan = scanFiles(p.root, st.cache);
    const L = scan.files;
    const R = (await call('GET', `/sync/v1/index?${qs({ project: remote })}`)).files;
    const B = st.base;
    const done = { pulled: 0, pushed: 0, deletedLocal: 0, deletedRemote: 0, conflicts: 0 };
    const all = [...new Set([...Object.keys(L), ...Object.keys(R), ...Object.keys(B)])].sort();
    const setBase = (rel, h) => { if (h === null) delete B[rel]; else B[rel] = h; };

    for (const rel of all) {
      const l = L[rel] ?? null, r = R[rel] ?? null, b = B[rel] ?? null;
      const what = decide(l, r, b);
      let abs;
      try { abs = syncPath(p.root, rel); } catch { continue; }
      try {
        if (what === 'same') setBase(rel, l);
        else if (what === 'pull') {
          if (currentHash(abs) !== l) { again.add(p.id); continue; } // файл правят прямо сейчас — в следующий круг
          const f = await call('GET', `/sync/v1/file?${qs({ project: remote, path: rel })}`);
          writeAtomic(abs, Buffer.from(f.data, 'base64'));
          setBase(rel, f.hash); done.pulled++;
        } else if (what === 'push') {
          const buf = fs.readFileSync(abs), h = hashOf(buf);
          await call('PUT', '/sync/v1/file', { project: remote, path: rel, base: r, data: buf.toString('base64') });
          setBase(rel, h); done.pushed++;
        } else if (what === 'delete-local') {
          if (currentHash(abs) !== l) { again.add(p.id); continue; }
          trashFile(p.root, rel, 'sync');
          setBase(rel, null); done.deletedLocal++;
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
            // серверная версия — рядом копией, на сервер уходит наша; копия уйдёт следующим шагом
            const copy = conflictName(rel, (c) => c in L || c in R || fs.existsSync(path.join(p.root, ...c.split('/'))));
            writeAtomic(path.join(p.root, ...copy.split('/')), theirs);
            await call('PUT', '/sync/v1/file', { project: remote, path: rel, base: f.hash, data: mine.toString('base64') });
            setBase(rel, hashOf(mine));
            st.conflicts.push({ path: rel, copy, at: new Date().toISOString() });
            done.conflicts++; again.add(p.id);
          }
        }
      } catch (e) {
        if (e.status === 409 || e.status === 404) { again.add(p.id); continue; } // на сервере успели поменять — следующий круг
        throw e;
      }
    }
    st.cache = scanFiles(p.root, scan.cache).cache;
    // последние общие версии манифестов — для слияния при следующем конфликте (они маленькие)
    st.manifests = {};
    for (const [rel, h] of Object.entries(B)) {
      if (path.basename(rel) !== MANIFEST) continue;
      try { const buf = fs.readFileSync(syncPath(p.root, rel)); if (hashOf(buf) === h) st.manifests[rel] = buf.toString('utf8'); } catch { /* нет файла */ }
    }
    st.lastOk = new Date().toISOString();
    st.lastError = null;
    st.skipped = scan.skipped;
    saveState(p.id, st);
    const changedLocal = done.pulled + done.deletedLocal + done.conflicts;
    if (changedLocal) deps.changed?.(p.id);
    if (Object.values(done).some(Boolean)) deps.log?.(`sync ${p.id}: ${JSON.stringify(done)}`);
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
        live[id] = { state: 'error', error: e.message };
        const st = loadState(id);
        if (st) { st.lastError = e.message; saveState(id, st); }
        deps.log?.(`sync ${id}: ошибка — ${e.message}`);
        return null;
      },
    ).finally(() => {
      running.delete(id);
      if (again.delete(id)) soon(id, 1500);
    });
    running.set(id, job);
    return job;
  }
  /** Сверка вскоре после правки (правки пачкой — одна сверка). */
  function soon(id, ms = 1000) {
    if (!enabled) return;
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => { timers.delete(id); run(id); }, ms));
  }
  function start() {
    if (!enabled) return;
    const tick = () => { for (const p of deps.projects()) if (p.sync) run(p.id); };
    setTimeout(tick, 1000);
    setInterval(tick, settings.syncInterval * 1000).unref?.();
  }
  function status() {
    const projects = {};
    for (const p of deps.projects()) {
      if (!p.sync) continue;
      const st = loadState(p.id);
      projects[p.id] = {
        remote: p.sync, state: live[p.id]?.state ?? (st?.lastError ? 'error' : 'idle'),
        error: live[p.id]?.error ?? st?.lastError ?? null, lastOk: st?.lastOk ?? null,
        conflicts: st?.conflicts ?? [], skipped: st?.skipped ?? [],
      };
    }
    return { enabled, url: settings.syncUrl, interval: settings.syncInterval, projects, self: deps.self?.() ?? null, server };
  }
  async function remotes() {
    if (!enabled) throw new HubError(400, 'Синхронизация не настроена: задайте MDHUB_SYNC_URL и MDHUB_SYNC_TOKEN в .env.');
    try { return await call('GET', '/sync/v1/projects'); } catch (e) { throw new HubError(502, `Сервер синхронизации: ${e.message}`); }
  }
  function link(id, remote) {
    deps.setRemote(id, remote || null);
    try { fs.rmSync(stateFile(id), { force: true }); } catch { /* нет состояния */ }
    delete live[id];
    if (remote) soon(id, 200);
  }
  function dismiss(id, rel) {
    const st = loadState(id);
    if (!st) return;
    st.conflicts = rel ? st.conflicts.filter((c) => c.path !== rel && c.copy !== rel) : [];
    saveState(id, st);
  }
  return { enabled, start, run, soon, status, remotes, link, dismiss };
}
