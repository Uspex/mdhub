// Проверки синхронизации и настроек: решение по файлу, слияние манифестов, имя копии, обход папки, разбор .env.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decide, mergeManifests, conflictName, scanFiles, syncPath, hashOf } from '../server/sync.mjs';
import { parseEnv } from '../server/env.mjs';

test('сверка: решение по трём состояниям', () => {
  assert.equal(decide('a', 'a', null), 'same');
  assert.equal(decide(null, null, 'a'), 'same');
  assert.equal(decide('a', 'b', 'a'), 'pull');          // правили на сервере
  assert.equal(decide('b', 'a', 'a'), 'push');          // правили на ПК
  assert.equal(decide(null, 'a', null), 'pull');        // новый на сервере
  assert.equal(decide('a', null, null), 'push');        // новый на ПК
  assert.equal(decide('a', null, 'a'), 'delete-local'); // удалили на сервере
  assert.equal(decide(null, 'a', 'a'), 'delete-remote');
  assert.equal(decide(null, 'b', 'a'), 'pull');         // удалили на ПК, правили на сервере — правка возвращается
  assert.equal(decide('b', null, 'a'), 'push');
  assert.equal(decide('b', 'c', 'a'), 'conflict');
  assert.equal(decide('b', 'c', null), 'conflict');     // первая сверка, файлы разные
});

test('сверка: слияние .kb.json по трём версиям', () => {
  const j = (o) => Buffer.from(JSON.stringify(o));
  const base = j({ title: 'Папка', order: ['a.md', 'b.md', 'c.md'], titles: { 'a.md': 'А', 'b.md': 'Б' } });
  // ПК переименовал a, сервер — b и добавил d: оба названия сохраняются
  const l = j({ title: 'Папка', order: ['a.md', 'b.md', 'c.md'], titles: { 'a.md': 'А (ПК)', 'b.md': 'Б' } });
  const r = j({ title: 'Папка (сервер)', order: ['a.md', 'b.md', 'c.md', 'd.md'], titles: { 'a.md': 'А', 'b.md': 'Б (сервер)', 'd.md': 'Д' } });
  assert.deepEqual(JSON.parse(mergeManifests(l, r, base)), { title: 'Папка (сервер)', order: ['a.md', 'b.md', 'c.md', 'd.md'], titles: { 'a.md': 'А (ПК)', 'b.md': 'Б (сервер)', 'd.md': 'Д' } });
  // порядок правили обе стороны: свой порядок без убранного на сервере, затем новое с сервера
  const l2 = j({ order: ['c.md', 'a.md', 'b.md', 'e.md'] }), r2 = j({ order: ['a.md', 'c.md', 'f.md'] });
  assert.deepEqual(JSON.parse(mergeManifests(l2, r2, base)).order, ['c.md', 'a.md', 'e.md', 'f.md']);
  // название правили обе стороны — своё главнее; без общей версии — объединение
  assert.equal(JSON.parse(mergeManifests(j({ titles: { 'a.md': 'X' } }), j({ titles: { 'a.md': 'Y' } }), base)).titles['a.md'], 'X');
  assert.deepEqual(JSON.parse(mergeManifests(j({ order: ['a.md'] }), j({ order: ['b.md', 'a.md'] }))).order, ['a.md', 'b.md']);
  assert.deepEqual(JSON.parse(mergeManifests(Buffer.from('битый'), j({ order: ['c.md'] }))).order, ['c.md']);
});

test('сверка: имя копии при конфликте', () => {
  const now = new Date(2026, 10, 22, 9, 5);
  assert.equal(conflictName('dir/doc.md', () => false, now), 'dir/doc.konflikt-22-11-2026-0905.md');
  assert.equal(conflictName('doc.md', (c) => c === 'doc.konflikt-22-11-2026-0905.md', now), 'doc.konflikt-22-11-2026-0905-2.md');
  assert.equal(conflictName('img/a.png', () => false, now), 'img/a.konflikt-22-11-2026-0905.png');
});

test('сверка: обход папки — md, картинки и .kb.json; без корзины, .git и временных', () => {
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

test('настройки: разбор .env', () => {
  const env = parseEnv('﻿# комментарий\nMDHUB_MODE=server\nexport MDHUB_PORT = 34902\nMDHUB_PASSWORD="пароль с # и пробелом"\nMDHUB_X=abc # хвост\nMDHUB_Y=\'q\'\nмусор\n');
  assert.deepEqual(env, { MDHUB_MODE: 'server', MDHUB_PORT: '34902', MDHUB_PASSWORD: 'пароль с # и пробелом', MDHUB_X: 'abc', MDHUB_Y: 'q' });
});
