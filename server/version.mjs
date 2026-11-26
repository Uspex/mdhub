// Версия mdhub. Общий код сервера и обновлялки на VPS (deploy/update.mjs). Только Node, без внешних пакетов.
//
// Источник — git (репозиторий mdhub = папка app, ветка master): номер «X.Y.<число коммитов>» (X.Y — из mdhub.config.json), сборка —
// первые 12 знаков хеша коммита. На VPS обновлялка пишет это в app/version.json при установке (сервер там работает от
// пользователя mdhub и git сам не вызывает); на ПК версия берётся из git на лету, с пометкой о правках не в git.
// Без git (копия без .git) — номер из mdhub.config.json и отпечаток файлов кода.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const STAMP = 'version.json';
const BUILD_PARTS = ['server', 'public', 'deploy', 'package-lock.json'];

function listFiles(base, rel, out) {
  let st;
  try { st = fs.statSync(path.join(base, rel)); } catch { return; }
  if (st.isFile()) { out.push(rel); return; }
  if (!st.isDirectory()) return;
  for (const name of fs.readdirSync(path.join(base, rel))) listFiles(base, rel ? `${rel}/${name}` : name, out);
}
/** Отпечаток файлов кода (когда git нет): 12 знаков sha256, переводы строк приводятся к LF. */
export function buildId(appDir) {
  const files = [];
  for (const part of BUILD_PARTS) listFiles(appDir, part, files);
  files.sort();
  const h = crypto.createHash('sha256');
  for (const rel of files) {
    const buf = fs.readFileSync(path.join(appDir, ...rel.split('/')));
    const norm = buf.includes(13) ? Buffer.from(buf.toString('latin1').replace(/\r\n/g, '\n'), 'latin1') : buf;
    h.update(`${rel}\0${crypto.createHash('sha256').update(norm).digest('hex')}\n`);
  }
  return h.digest('hex').slice(0, 12);
}

/** git в папке репозитория; null, если git нет или это не репозиторий. safe.directory — репозиторий может быть чужим (root). */
export function git(repo, args, opts = {}) {
  const r = spawnSync('git', ['-c', 'safe.directory=*', '-C', repo, ...args], { encoding: 'utf8', windowsHide: true, timeout: opts.timeout ?? 15000, env: opts.env });
  if (r.error || r.status !== 0) {
    if (opts.throw) throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.error?.message || '').trim() || `код ${r.status}`}`);
    return null;
  }
  return r.stdout.trim();
}

const series = (appDir) => {
  const v = String(JSON.parse(fs.readFileSync(path.join(appDir, 'mdhub.config.json'), 'utf8')).version || '0.1.0').split('.');
  return `${v[0] ?? 0}.${v[1] ?? 1}`;
};

/** Версия коммита rev (по умолчанию HEAD) в репозитории с кодом appDir: { version, build, commit, date, subject } или null. */
export function gitVersion(appDir, rev = 'HEAD') {
  const repo = appDir; // git сам найдёт корень репозитория вверх от папки кода
  const commit = git(repo, ['rev-parse', '--verify', `${rev}^{commit}`]);
  if (!commit) return null;
  const count = git(repo, ['rev-list', '--count', commit]);
  const [date, ...subject] = (git(repo, ['log', '-1', '--format=%cI%n%s', commit]) ?? '').split('\n');
  return { version: `${series(appDir)}.${count}`, build: commit.slice(0, 12), commit, date: date || null, subject: subject.join(' ') || null };
}

/** Записать app/version.json по текущему коммиту (обновлялка и установщик на VPS). */
export function stamp(appDir) {
  const v = gitVersion(appDir);
  if (!v) throw new Error(`Не получить версию из git в ${appDir}.`);
  fs.writeFileSync(path.join(appDir, STAMP), JSON.stringify(v, null, 2) + '\n');
  return v;
}

const cache = new Map(); // appDir → { at, value }
/** Версия кода в appDir: { version, build, date, subject, dirty, source: 'stamp'|'git'|'files' }. Кеш 5 с. */
export function versionInfo(appDir, { fresh = false } = {}) {
  const c = cache.get(appDir);
  if (!fresh && c && Date.now() - c.at < 5000) return c.value;
  let value;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(appDir, STAMP), 'utf8'));
    value = { version: s.version, build: s.build, date: s.date ?? null, subject: s.subject ?? null, dirty: false, source: 'stamp' };
  } catch { /* штампа нет — ПК */ }
  if (!value) {
    const g = gitVersion(appDir);
    if (g) {
      const changed = git(appDir, ['status', '--porcelain', '--', '.']);
      value = { version: g.version, build: g.build, date: g.date, subject: g.subject, dirty: Boolean(changed), source: 'git' };
    }
  }
  if (!value) {
    const v = JSON.parse(fs.readFileSync(path.join(appDir, 'mdhub.config.json'), 'utf8')).version;
    value = { version: v, build: buildId(appDir), date: null, subject: null, dirty: false, source: 'files' };
  }
  cache.set(appDir, { at: Date.now(), value });
  return value;
}
