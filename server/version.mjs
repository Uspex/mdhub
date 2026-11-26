// mdhub version. Shared code of the server and the VPS updater (deploy/update.mjs). Node only, no external packages.
//
// Source — git (mdhub repository = the app folder, branch master): number «X.Y.<commit count>» (X.Y — from
// mdhub.config.json), build — the first 12 characters of the commit hash. On the VPS the updater writes this to
// app/version.json on install (the server there runs as user mdhub and does not call git itself); on the PC the version
// is taken from git on the fly, with a flag for changes not in git.
// Without git (a copy without .git) — the number from mdhub.config.json and a fingerprint of the code files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { trSrv } from './i18n.mjs';

export const STAMP = 'version.json';
const BUILD_PARTS = ['server', 'public', 'deploy', 'package-lock.json'];

function listFiles(base, rel, out) {
  let st;
  try { st = fs.statSync(path.join(base, rel)); } catch { return; }
  if (st.isFile()) { out.push(rel); return; }
  if (!st.isDirectory()) return;
  for (const name of fs.readdirSync(path.join(base, rel))) listFiles(base, rel ? `${rel}/${name}` : name, out);
}
/** Fingerprint of the code files (when there is no git): 12 characters of sha256, line endings normalized to LF. */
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

/** git in the repository folder; null if there is no git or it is not a repository. safe.directory — the repository
 * may belong to another user (root). */
export function git(repo, args, opts = {}) {
  const r = spawnSync('git', ['-c', 'safe.directory=*', '-C', repo, ...args], { encoding: 'utf8', windowsHide: true, timeout: opts.timeout ?? 15000, env: opts.env });
  if (r.error || r.status !== 0) {
    if (opts.throw) throw new Error(`git ${args.join(' ')}: ${(r.stderr || r.error?.message || '').trim() || trSrv('code {code}', { code: r.status })}`);
    return null;
  }
  return r.stdout.trim();
}

const series = (appDir) => {
  const v = String(JSON.parse(fs.readFileSync(path.join(appDir, 'mdhub.config.json'), 'utf8')).version || '0.1.0').split('.');
  return `${v[0] ?? 0}.${v[1] ?? 1}`;
};

/** Version of commit rev (HEAD by default) in the repository with code at appDir: { version, build, commit, date,
 * subject } or null. */
export function gitVersion(appDir, rev = 'HEAD') {
  const repo = appDir; // git finds the repository root itself, searching up from the code folder
  const commit = git(repo, ['rev-parse', '--verify', `${rev}^{commit}`]);
  if (!commit) return null;
  const count = git(repo, ['rev-list', '--count', commit]);
  const [date, ...subject] = (git(repo, ['log', '-1', '--format=%cI%n%s', commit]) ?? '').split('\n');
  return { version: `${series(appDir)}.${count}`, build: commit.slice(0, 12), commit, date: date || null, subject: subject.join(' ') || null };
}

/** Write app/version.json for the current commit (the updater and installer on the VPS). */
export function stamp(appDir) {
  const v = gitVersion(appDir);
  if (!v) throw new Error(trSrv('Could not get the version from git in {path}.', { path: appDir }));
  fs.writeFileSync(path.join(appDir, STAMP), JSON.stringify(v, null, 2) + '\n');
  return v;
}

const cache = new Map(); // appDir → { at, value }
/** Version of the code in appDir: { version, build, date, subject, dirty, source: 'stamp'|'git'|'files' }. Cached for 5 s. */
export function versionInfo(appDir, { fresh = false } = {}) {
  const c = cache.get(appDir);
  if (!fresh && c && Date.now() - c.at < 5000) return c.value;
  let value;
  try {
    const s = JSON.parse(fs.readFileSync(path.join(appDir, STAMP), 'utf8'));
    value = { version: s.version, build: s.build, date: s.date ?? null, subject: s.subject ?? null, dirty: false, source: 'stamp' };
  } catch { /* no stamp — the PC */ }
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
