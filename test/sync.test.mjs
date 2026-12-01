// Sync and settings tests: per-file decision, manifest merge, copy name, folder walk, .env parsing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decide, mergeManifests, conflictName, scanFiles, syncPath, hashOf } from '../server/sync.mjs';
import { parseEnv } from '../server/env.mjs';
import { diffLines, hunks, toLines } from '../public/js/shared/linediff.js';
import { mergeStart, regions, placed, takeLine, dropLine, takeBlock } from '../public/js/shared/merge.js';

test('sync: decision from three states', () => {
  assert.equal(decide('a', 'a', null), 'same');
  assert.equal(decide(null, null, 'a'), 'same');
  assert.equal(decide('a', 'b', 'a'), 'pull');          // edited on the server
  assert.equal(decide('b', 'a', 'a'), 'push');          // edited on the PC
  assert.equal(decide(null, 'a', null), 'pull');        // new on the server
  assert.equal(decide('a', null, null), 'push');        // new on the PC
  assert.equal(decide('a', null, 'a'), 'delete-local'); // deleted on the server
  assert.equal(decide(null, 'a', 'a'), 'delete-remote');
  assert.equal(decide(null, 'b', 'a'), 'pull');         // deleted on the PC, edited on the server — the edit comes back
  assert.equal(decide('b', null, 'a'), 'push');
  assert.equal(decide('b', 'c', 'a'), 'conflict');
  assert.equal(decide('b', 'c', null), 'conflict');     // first sync, files differ
});

test('sync: three-way merge of .kb.json', () => {
  const j = (o) => Buffer.from(JSON.stringify(o));
  const base = j({ title: 'Папка', order: ['a.md', 'b.md', 'c.md'], titles: { 'a.md': 'А', 'b.md': 'Б' } });
  // the PC renamed a, the server renamed b and added d: both titles are kept
  const l = j({ title: 'Папка', order: ['a.md', 'b.md', 'c.md'], titles: { 'a.md': 'А (ПК)', 'b.md': 'Б' } });
  const r = j({ title: 'Папка (сервер)', order: ['a.md', 'b.md', 'c.md', 'd.md'], titles: { 'a.md': 'А', 'b.md': 'Б (сервер)', 'd.md': 'Д' } });
  assert.deepEqual(JSON.parse(mergeManifests(l, r, base)), { title: 'Папка (сервер)', order: ['a.md', 'b.md', 'c.md', 'd.md'], titles: { 'a.md': 'А (ПК)', 'b.md': 'Б (сервер)', 'd.md': 'Д' } });
  // order edited by both sides: own order minus what was removed on the server, then new items from the server
  const l2 = j({ order: ['c.md', 'a.md', 'b.md', 'e.md'] }), r2 = j({ order: ['a.md', 'c.md', 'f.md'] });
  assert.deepEqual(JSON.parse(mergeManifests(l2, r2, base)).order, ['c.md', 'a.md', 'e.md', 'f.md']);
  // title edited by both sides — own wins; without a common version — union
  assert.equal(JSON.parse(mergeManifests(j({ titles: { 'a.md': 'X' } }), j({ titles: { 'a.md': 'Y' } }), base)).titles['a.md'], 'X');
  assert.deepEqual(JSON.parse(mergeManifests(j({ order: ['a.md'] }), j({ order: ['b.md', 'a.md'] }))).order, ['a.md', 'b.md']);
  assert.deepEqual(JSON.parse(mergeManifests(Buffer.from('broken'), j({ order: ['c.md'] }))).order, ['c.md']);
  // favorites (root .kb.json) merge like the order: added on the PC, removed on the server — both kept
  const fb = j({ favorites: ['a.md', 'b.md'] });
  assert.deepEqual(JSON.parse(mergeManifests(j({ favorites: ['a.md', 'b.md', 'c.md'] }), j({ favorites: ['b.md'] }), fb)).favorites, ['b.md', 'c.md']);
  assert.equal(JSON.parse(mergeManifests(j({ favorites: ['a.md'] }), j({}), j({ favorites: ['a.md'] }))).favorites, undefined);
});

test('sync: copy name on conflict', () => {
  const now = new Date(2026, 10, 22, 9, 5);
  assert.equal(conflictName('dir/doc.md', () => false, now), 'dir/doc.konflikt-22-11-2026-0905.md');
  assert.equal(conflictName('doc.md', (c) => c === 'doc.konflikt-22-11-2026-0905.md', now), 'doc.konflikt-22-11-2026-0905-2.md');
  assert.equal(conflictName('img/a.png', () => false, now), 'img/a.konflikt-22-11-2026-0905.png');
});

test('sync: folder walk includes md, images and .kb.json; skips trash, .git and temp files', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-sync-'));
  try {
    const put = (rel, text) => { const abs = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); };
    put('a.md', 'A'); put('.kb.json', '{}'); put('sub/img/p.png', 'P'); put('sub/.kb.json', '{}');
    put('.mdhub_trash/x/a.md', 'old'); put('.git/HEAD', 'x'); put('.obsidian/app.json', '{}'); put('sub/.a.md.1.mdhub-tmp', 't'); put('node_modules/x.js', 'x');
    const { files } = scanFiles(root);
    assert.deepEqual(Object.keys(files).sort(), ['.kb.json', 'a.md', 'sub/.kb.json', 'sub/img/p.png']);
    assert.equal(files['a.md'], hashOf(Buffer.from('A')));
    assert.throws(() => syncPath(root, '../x.md'));
    assert.throws(() => syncPath(root, '.git/HEAD'));
    assert.throws(() => syncPath(root, '.mdhub_trash/x/a.md'));
    assert.throws(() => syncPath(root, 'a/.hidden.md'));
    assert.ok(syncPath(root, 'sub/.kb.json').endsWith('.kb.json'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('settings: .env parsing', () => {
  const env = parseEnv('﻿# comment\nMDHUB_MODE=server\nexport MDHUB_PORT = 34902\nMDHUB_PASSWORD="пароль с # и пробелом"\nMDHUB_X=abc # tail\nMDHUB_Y=\'q\'\njunk\n');
  assert.deepEqual(env, { MDHUB_MODE: 'server', MDHUB_PORT: '34902', MDHUB_PASSWORD: 'пароль с # и пробелом', MDHUB_X: 'abc', MDHUB_Y: 'q' });
});

test('sync: line diff of two versions for the conflict window', () => {
  const ops = (d) => d.map((x) => x.op + x.text).join('|');
  assert.equal(ops(diffLines('a\nb\nc\n', 'a\nb\nc\n')), '=a|=b|=c');
  assert.equal(ops(diffLines('a\nb\nc', 'a\nX\nc')), '=a|-b|+X|=c');
  assert.equal(ops(diffLines('a\nc', 'a\nb\nc')), '=a|+b|=c');
  assert.equal(ops(diffLines('a\r\nb\r\n', 'a\nb\nz\n')), '=a|=b|+z'); // line endings do not count
  const big = Array.from({ length: 2100 }, (_, i) => 'line ' + i);
  assert.equal(diffLines(big.join('\n'), big.map((x) => x + '!').join('\n')), null); // too different — not compared
  const long = Array.from({ length: 20 }, (_, i) => 'l' + i), changed = [...long];
  changed[10] = 'X';
  const shown = hunks(diffLines(long.join('\n'), changed.join('\n')), 2).map((x) => (x.op === 'skip' ? `skip${x.count}` : x.op + x.text));
  assert.equal(shown.join('|'), 'skip8|=l8|=l9|-l10|+X|=l11|=l12|skip7');
});


test('sync: manual merge — blocks, their place in the result, taking and dropping lines', () => {
  const A = ['# Бой', '', 'Удар — 12', 'Конец'], B = ['# Бой', '', 'Удар — 8', 'Блок — 4', 'Конец'];
  const { hunks: H, start } = mergeStart(A, B);
  assert.deepEqual(start, ['# Бой', '', 'Конец']); // only the common lines
  assert.equal(H.length, 1);
  assert.deepEqual([H[0].a.map((x) => x.text), H[0].b.map((x) => x.text)], [['Удар — 12'], ['Удар — 8', 'Блок — 4']]);
  let C = start;
  const r = () => regions(A, B, C, H)[0];
  assert.deepEqual(r(), { from: 2, to: 2 });
  C = takeLine(C, r(), H[0], 'b', 1);
  C = takeLine(C, r(), H[0], 'a', 0);  // the PC line goes before the server lines
  C = takeLine(C, r(), H[0], 'b', 0);  // after the PC lines, before the later server line
  assert.deepEqual(C, ['# Бой', '', 'Удар — 12', 'Удар — 8', 'Блок — 4', 'Конец']);
  assert.deepEqual(placed(C, r(), H[0]), { a: [2], b: [3, 4] });
  C = dropLine(C, r(), H[0], 'a', 0);
  assert.deepEqual(C, ['# Бой', '', 'Удар — 8', 'Блок — 4', 'Конец']);
  // edited by hand: the changed line no longer counts as taken, the edited common line still bounds the block
  C = ['# Бой!', '', 'Удар — 9', 'Блок — 4', 'Конец'];
  assert.deepEqual(placed(C, r(), H[0]), { a: [-1], b: [-1, 3] });
  // two blocks; a whole side of the second one
  const A2 = toLines('a\nx1\nm\ny1\nz\n'), B2 = toLines('a\nx2\nm\ny2\ny3\nz\n');
  const m2 = mergeStart(A2, B2);
  assert.equal(m2.hunks.length, 2);
  let C2 = takeBlock(A2, B2, m2.start, m2.hunks, 1, 'b');
  C2 = takeBlock(A2, B2, C2, m2.hunks, 0, 'a');
  assert.deepEqual(C2, ['a', 'x1', 'm', 'y2', 'y3', 'z']);
});
