// mdhub version: numbers and comparison (public/js/shared/version.js), version from git, stamp and fallback fingerprint
// (server/version.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { versionInfo, gitVersion, stamp, buildId } from '../server/version.mjs';
import { compareVersions, compareBuilds } from '../public/js/shared/version.js';

test('version numbers and build comparison', () => {
  assert.equal(compareVersions('0.1.9', '0.1.10'), -1);
  assert.equal(compareVersions('0.2.0', '0.1.99'), 1);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
  assert.equal(compareBuilds({ version: '0.1.2', build: 'a' }, { version: '0.1.2', build: 'a' }).level, 'same');
  assert.equal(compareBuilds({ version: '0.1.3', build: 'a' }, { version: '0.1.2', build: 'b' }).level, 'old');
  assert.equal(compareBuilds({ version: '0.1.2', build: 'a' }, { version: '0.1.3', build: 'b' }).level, 'new');
  assert.equal(compareBuilds({ version: '0.1.2', build: 'a' }, { version: '0.1.2', build: 'b' }).level, 'diff');
  assert.equal(compareBuilds({ version: '0.1.2', build: 'a' }, { version: null, build: null }).level, 'unknown');
  assert.equal(compareBuilds({ version: '0.1.2', build: 'a' }, null), null);
});

function fakeRepo() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-ver-'));
  const app = path.join(repo, 'app');
  fs.mkdirSync(path.join(app, 'server'), { recursive: true });
  fs.mkdirSync(path.join(app, 'public'));
  fs.writeFileSync(path.join(app, 'server', 'main.mjs'), 'console.log(1);\r\n');
  fs.writeFileSync(path.join(app, 'public', 'a.js'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(app, 'package-lock.json'), '{}');
  fs.writeFileSync(path.join(app, 'mdhub.config.json'), '{"port":1,"version":"0.3.0"}');
  return { repo, app };
}
const hasGit = !spawnSync('git', ['--version']).error;
const g = (repo, ...args) => {
  const r = spawnSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

test('without git: number from mdhub.config.json and a file fingerprint (CRLF-independent)', () => {
  const { repo, app } = fakeRepo();
  try {
    const v = versionInfo(app, { fresh: true });
    assert.equal(v.source, 'files');
    assert.equal(v.version, '0.3.0');
    assert.match(v.build, /^[0-9a-f]{12}$/);
    fs.writeFileSync(path.join(app, 'server', 'main.mjs'), 'console.log(1);\n');
    assert.equal(buildId(app), v.build);
    fs.writeFileSync(path.join(app, 'public', 'b.js'), '');
    assert.notEqual(buildId(app), v.build);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('from git: X.Y.<commit count>, build is the commit hash, uncommitted changes, stamp', { skip: !hasGit && 'no git' }, () => {
  const { repo, app } = fakeRepo();
  try {
    g(repo, 'init', '-q', '-b', 'master');
    g(repo, 'add', '.'); g(repo, 'commit', '-qm', 'first');
    fs.appendFileSync(path.join(app, 'public', 'a.js'), '// 2\n');
    g(repo, 'commit', '-qam', 'второй коммит');
    const head = g(repo, 'rev-parse', 'HEAD');
    let v = versionInfo(app, { fresh: true });
    assert.deepEqual([v.source, v.version, v.build, v.subject, v.dirty], ['git', '0.3.2', head.slice(0, 12), 'второй коммит', false]);
    assert.equal(gitVersion(app, 'HEAD~1').version, '0.3.1');
    fs.appendFileSync(path.join(app, 'server', 'main.mjs'), '// edit\n');
    assert.equal(versionInfo(app, { fresh: true }).dirty, true);
    // stamp (VPS): the version is taken from it, git is not needed
    const s = stamp(app);
    assert.equal(s.build, head.slice(0, 12));
    fs.rmSync(path.join(repo, '.git'), { recursive: true, force: true });
    v = versionInfo(app, { fresh: true });
    assert.deepEqual([v.source, v.version, v.build], ['stamp', '0.3.2', head.slice(0, 12)]);
  } finally { fs.rmSync(repo, { recursive: true, force: true }); }
});
