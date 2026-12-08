// Core tests: slugs, paths, links, storage. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugify, isSlug, uniqueSlug } from '../public/js/shared/slug.js';
import { relative, normalize, freeName } from '../public/js/shared/paths.js';
import { findLinks, rewriteLinks, folderToc } from '../public/js/shared/links.js';
import * as store from '../server/store.mjs';
import { tr } from '../server/i18n.mjs';
import { searchDocs, locate, fold } from '../public/js/shared/search.js';
import { outline, plainHeading, sectionAt } from '../public/js/shared/outline.js';

test('slug: transliteration, lower case, underscores', () => {
  assert.equal(slugify('Основной цикл'), 'osnovnoy_tsikl');
  assert.equal(slugify('  Щит и Ёж — 2-я часть!  '), 'schit_i_yozh_2_ya_chast');
  assert.equal(slugify('Core Loop v2'), 'core_loop_v2');
  assert.equal(slugify('Їжак і ґанок'), 'yizhak_i_ganok');
  assert.equal(slugify('!!!'), 'untitled');
  assert.ok(isSlug('osnovnoy_tsikl') && !isSlug('Osnovnoy') && !isSlug('a__b') && !isSlug('a-b'));
  assert.equal(uniqueSlug('a', (s) => ['a', 'a_2'].includes(s)), 'a_3');
});

test('paths: relative path between folders', () => {
  assert.equal(relative('a/b', 'a/c/d.md'), '../c/d.md');
  assert.equal(relative('', 'a/d.md'), 'a/d.md');
  assert.equal(relative('a', 'a/d.md'), 'd.md');
  assert.equal(normalize('a/./b/../c'), 'a/c');
});

test('links: finds local ones, skips external links and code', () => {
  const text = 'See [loop](core/loop.md#a) and [site](https://x.y) and ![i](img/a%20b.png)\n`[no](no.md)`\n```\n[no](no2.md)\n```\n[r]: ../ref.md\n';
  assert.deepEqual(findLinks(text).map((l) => l.path), ['core/loop.md', 'img/a b.png', '../ref.md']);
});

test('links: rewritten when a file or folder moves', () => {
  // file b.md moves from a/ to c/: the link to it from a/x.md changes
  assert.equal(rewriteLinks('[b](b.md#h)', 'a/x.md', 'a/x.md', 'a/b.md', 'c/b.md'), '[b](../c/b.md#h)');
  // the moved file itself: its links to neighbours are recalculated
  assert.equal(rewriteLinks('[x](x.md) ![i](img/p.png)', 'a/b.md', 'c/b.md', 'a/b.md', 'c/b.md'), '[x](../a/x.md) ![i](../a/img/p.png)');
  // folder renamed: links into it change, links between files inside it do not
  assert.equal(rewriteLinks('[d](old/d.md)', 'x.md', 'x.md', 'old', 'new'), '[d](new/d.md)');
  assert.equal(rewriteLinks('[e](e.md)', 'old/d.md', 'new/d.md', 'old', 'new'), null);
  assert.equal(rewriteLinks('[site](https://x.y)', 'a.md', 'a.md', 'b.md', 'c.md'), null);
});

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-test-'));
  fs.mkdirSync(path.join(root, 'design', 'img'), { recursive: true });
  fs.writeFileSync(path.join(root, 'design', 'old_doc.md'), 'Text\r\n[up](../readme.md)\r\n');
  fs.writeFileSync(path.join(root, 'design', 'img', 'p.png'), 'x');
  fs.writeFileSync(path.join(root, 'readme.md'), '[doc](design/old_doc.md)\n');
  return root;
}

test('storage: tree, creation, titles outside md', () => {
  const root = sandbox();
  const made = store.create(root, 'design', { title: 'Основной цикл', kind: 'file' });
  assert.equal(made.path, 'design/osnovnoy_tsikl.md');
  assert.equal(fs.readFileSync(path.join(root, 'design', 'osnovnoy_tsikl.md'), 'utf8'), '', 'the title is not written into the md');
  assert.equal(store.create(root, 'design', { title: 'Основной цикл', kind: 'file' }).name, 'osnovnoy_tsikl_2.md');
  const dir = store.create(root, '', { title: 'Мобы', kind: 'dir' });
  assert.equal(dir.path, 'moby');
  store.setTitle(root, 'design', 'Дизайн');
  const t = store.tree(root).tree;
  const design = t.children.find((c) => c.name === 'design');
  assert.equal(design.title, 'Дизайн');
  assert.ok(!design.children.some((c) => c.name === 'img'), 'a folder with only images is hidden');
  assert.equal(design.children.find((c) => c.name === 'osnovnoy_tsikl.md').title, 'Основной цикл');
  assert.equal(design.children.find((c) => c.name === 'old_doc.md').titled, false);
  assert.equal(t.children.find((c) => c.name === 'moby').title, 'Мобы');
  assert.throws(() => store.create(root, 'design', { title: 'X', kind: 'file', slug: 'Bad Slug' }), /Slug/);
  assert.throws(() => store.resolveIn(root, '../x.md'), /Invalid path/);
  assert.throws(() => store.resolveIn(root, '.kb.json'), /Invalid path/);
  // a server message is an English template + params, translated by the request language (X-MDHub-Lang)
  assert.throws(() => store.resolveIn(root, '../x.md'), (e) => tr({ headers: {} }, e.message, e.params) === 'Invalid path: ../x.md'
    && tr({ headers: { 'x-mdhub-lang': 'ru' } }, e.message, e.params) === 'Недопустимый путь: ../x.md');
  fs.rmSync(root, { recursive: true, force: true });
});

test('storage: writing keeps line endings and catches external edits', () => {
  const root = sandbox();
  const doc = store.readDoc(root, 'design/old_doc.md');
  assert.equal(doc.eol, 'CRLF');
  assert.equal(doc.content, 'Text\n[up](../readme.md)\n');
  assert.equal(store.writeDoc(root, 'design/old_doc.md', doc.content, doc.hash).changed, false, 'an unchanged file is not written');
  const saved = store.writeDoc(root, 'design/old_doc.md', 'New\n', doc.hash);
  assert.equal(fs.readFileSync(path.join(root, 'design', 'old_doc.md'), 'utf8'), 'New\r\n');
  assert.throws(() => store.writeDoc(root, 'design/old_doc.md', 'More\n', doc.hash), /changed on disk/);
  assert.equal(store.writeDoc(root, 'design/old_doc.md', 'More\n', saved.hash).changed, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('storage: move, slug change, order, trash', () => {
  const root = sandbox();
  store.setTitle(root, 'design/old_doc.md', 'Старый документ');
  store.create(root, '', { title: 'Архив', kind: 'dir' });
  const r = store.move(root, 'design/old_doc.md', 'arhiv', { slug: 'doc' });
  assert.equal(r.path, 'arhiv/doc.md');
  assert.equal(fs.readFileSync(path.join(root, 'readme.md'), 'utf8'), '[doc](arhiv/doc.md)\n');
  assert.equal(fs.readFileSync(path.join(root, 'arhiv', 'doc.md'), 'utf8'), 'Text\r\n[up](../readme.md)\r\n');
  let t = store.tree(root).tree;
  assert.equal(t.children.find((c) => c.name === 'arhiv').children[0].title, 'Старый документ', 'the title moved with the file');
  store.move(root, 'arhiv', '', { slug: 'archive' });
  assert.equal(fs.readFileSync(path.join(root, 'readme.md'), 'utf8'), '[doc](archive/doc.md)\n');
  assert.throws(() => store.move(root, 'archive', 'archive'), /into itself/);
  store.setOrder(root, '', ['readme.md', 'archive']);
  t = store.tree(root).tree;
  assert.deepEqual(t.children.map((c) => c.name).slice(0, 2), ['readme.md', 'archive']);
  const del = store.remove(root, 'archive/doc.md');
  assert.ok(fs.existsSync(path.join(root, ...del.trashed.split('/'))), 'the file is in the project trash');
  assert.ok(!fs.existsSync(path.join(root, 'archive', 'doc.md')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('copy: file and folder, free name, titles, order, links of the copy', () => {
  const root = sandbox();
  const read = (p) => fs.readFileSync(path.join(root, ...p.split('/')), 'utf8');
  const man = (d) => JSON.parse(fs.readFileSync(path.join(root, ...d.split('/').filter(Boolean), '.kb.json'), 'utf8'));
  store.setTitle(root, 'design/old_doc.md', 'Документ');
  fs.writeFileSync(path.join(root, 'design', 'other.md'), '[doc](old_doc.md) ![p](img/p.png)\n');
  // next to the original: a free name, the given title, the place from order
  let r = store.copy(root, 'design/old_doc.md', 'design', { title: 'Документ (копия)', order: ['old_doc.md', null, 'other.md'] });
  assert.equal(r.path, 'design/old_doc_2.md');
  assert.equal(read('design/old_doc_2.md'), 'Text\r\n[up](../readme.md)\r\n', 'the same folder — links stay');
  assert.deepEqual(man('design').order, ['old_doc.md', 'old_doc_2.md', 'other.md']);
  assert.equal(man('design').titles['old_doc_2.md'], 'Документ (копия)');
  assert.equal(store.copy(root, 'design/old_doc_2.md', 'design').path, 'design/old_doc_3.md', '«_2» is not doubled');
  // into another folder: the title goes along, links are counted from the new place
  r = store.copy(root, 'design/other.md', '');
  assert.equal(read('other.md'), '[doc](design/old_doc.md) ![p](design/img/p.png)\n');
  assert.equal(read('design/other.md'), '[doc](old_doc.md) ![p](img/p.png)\n', 'the original is untouched');
  // a folder: everything inside, its .kb.json, links inside — to the copies
  r = store.copy(root, 'design', '', { title: 'Дизайн (копия)' });
  assert.equal(r.path, 'design_2');
  assert.ok(fs.existsSync(path.join(root, 'design_2', 'img', 'p.png')));
  assert.equal(read('design_2/other.md'), '[doc](old_doc.md) ![p](img/p.png)\n');
  assert.equal(read('design_2/old_doc.md'), 'Text\r\n[up](../readme.md)\r\n');
  assert.equal(man('design_2').title, 'Дизайн (копия)');
  assert.equal(man('design_2').titles['old_doc.md'], 'Документ');
  assert.equal(read('readme.md'), '[doc](design/old_doc.md)\n', 'links to the original stay');
  assert.throws(() => store.copy(root, 'design', 'design'), /into itself/);
  // any file: the number goes before the extension, no title and no place in the order
  const before = man('design').order;
  assert.equal(store.copy(root, 'design/img/p.png', 'design/img').path, 'design/img/p_2.png');
  assert.equal(store.copy(root, 'design/img/p.png', 'design').path, 'design/p.png');
  assert.deepEqual(man('design').order, before);
  assert.equal(man('design').titles['p.png'], undefined);
  fs.rmSync(root, { recursive: true, force: true });
});

test('freeName: documents by stem, other files and folders whole, the number before the extension', () => {
  assert.equal(freeName('a.md', false, ['a.md']), 'a_2.md');
  assert.equal(freeName('a.md', false, ['a.json', 'a_2.canvas']), 'a_3.md', 'documents clash by stem');
  assert.equal(freeName('a_2.md', false, ['a_2.md']), 'a_3.md', '«_2» is not doubled');
  assert.equal(freeName('map.png', false, ['map.png', 'map.md']), 'map_2.png', 'a document does not take an image name');
  assert.equal(freeName('map.png', false, ['map.png', 'map_2.png']), 'map_3.png');
  assert.equal(freeName('archive.tar.gz', false, ['archive.tar.gz']), 'archive.tar_2.gz');
  assert.equal(freeName('img', true, ['img', 'img_2']), 'img_3');
  assert.equal(freeName('README', false, ['README']), 'README_2');
});

test('move of an image and a folder without md: links and canvas cards follow, .kb.json is untouched', () => {
  const root = sandbox();
  const read = (p) => fs.readFileSync(path.join(root, ...p.split('/')), 'utf8');
  fs.writeFileSync(path.join(root, 'design', 'other.md'), '![p](img/p.png)\n');
  fs.writeFileSync(path.join(root, 'b.canvas'), '{"nodes":[\n\t{"id":"a","type":"file","file":"design/img/p.png","x":0,"y":0,"width":10,"height":10}\n],"edges":[]}\n');
  fs.mkdirSync(path.join(root, 'pics'));
  store.setOrder(root, 'design', ['old_doc.md', 'other.md']);
  const kb = (d) => fs.existsSync(path.join(root, d, '.kb.json')) ? fs.readFileSync(path.join(root, d, '.kb.json'), 'utf8') : '';
  const kbPics = kb('pics');
  let r = store.move(root, 'design/img/p.png', 'pics', { order: ['x.md', null] });
  assert.equal(r.path, 'pics/p.png');
  assert.equal(read('design/other.md'), '![p](../pics/p.png)\n');
  assert.ok(read('b.canvas').includes('"file":"pics/p.png"'));
  assert.equal(kb('pics'), kbPics, 'an image gets no title and no place in the order');
  // a taken name: 409, free — the number before the extension
  fs.writeFileSync(path.join(root, 'design', 'img', 'p.png'), 'x');
  assert.throws(() => store.move(root, 'pics/p.png', 'design/img'), (e) => e.status === 409);
  r = store.move(root, 'pics/p.png', 'design/img', { free: true });
  assert.equal(r.path, 'design/img/p_2.png');
  assert.equal(read('design/other.md'), '![p](img/p_2.png)\n');
  // a folder without md
  r = store.move(root, 'design/img', 'pics');
  assert.equal(r.path, 'pics/img');
  assert.equal(read('design/other.md'), '![p](../pics/img/p_2.png)\n');
  assert.ok(read('b.canvas').includes('"file":"pics/img/p_2.png"'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('move onto a taken name: 409 with the name, free — a number is added, null in order — the place of the moved item', () => {
  const root = sandbox();
  fs.mkdirSync(path.join(root, 'notes'));
  fs.writeFileSync(path.join(root, 'notes', 'old_doc.md'), 'x\n');
  fs.writeFileSync(path.join(root, 'notes', 'old_doc_2.md'), 'y\n');
  store.setTitle(root, 'design/old_doc.md', 'Документ');
  assert.throws(() => store.move(root, 'design/old_doc.md', 'notes'), (e) => e.status === 409 && e.extra?.taken === 'old_doc');
  const r = store.move(root, 'design/old_doc.md', 'notes', { free: true, order: ['old_doc.md', null, 'old_doc_2.md'] });
  assert.equal(r.path, 'notes/old_doc_3.md');
  const man = JSON.parse(fs.readFileSync(path.join(root, 'notes', '.kb.json'), 'utf8'));
  assert.deepEqual(man.order, ['old_doc.md', 'old_doc_3.md', 'old_doc_2.md'], 'null — exactly the place of the moved item');
  assert.equal(man.titles['old_doc_3.md'], 'Документ');
  assert.equal(fs.readFileSync(path.join(root, 'readme.md'), 'utf8'), '[doc](notes/old_doc_3.md)\n', 'links follow the new name');
  assert.equal(fs.readFileSync(path.join(root, 'notes', 'old_doc.md'), 'utf8'), 'x\n', 'the one already there is untouched');
  fs.rmSync(root, { recursive: true, force: true });
});

test('favorites: in the root .kb.json, follow moves and slug changes, dropped on deletion', () => {
  const root = sandbox();
  const man = () => JSON.parse(fs.readFileSync(path.join(root, '.kb.json'), 'utf8'));
  store.setTitle(root, 'readme.md', 'Читать');
  assert.deepEqual(store.setFavorites(root, ['design/old_doc.md', 'design', 'readme.md', 'design', 'nope.md', '../x.md', '.kb.json']).favorites,
    ['design/old_doc.md', 'design', 'readme.md'], 'repeats, missing, outside and hidden paths are dropped');
  assert.deepEqual(man(), { titles: { 'readme.md': 'Читать' }, favorites: ['design/old_doc.md', 'design', 'readme.md'] });
  assert.deepEqual(store.tree(root).tree.favorites, ['design/old_doc.md', 'design', 'readme.md']);
  store.setTitle(root, 'readme.md', 'Прочти');
  assert.deepEqual(man().favorites, ['design/old_doc.md', 'design', 'readme.md'], 'other root manifest writes keep them');
  store.move(root, 'design/old_doc.md', 'design', { slug: 'doc' });
  assert.deepEqual(man().favorites, ['design/doc.md', 'design', 'readme.md'], 'slug change');
  store.move(root, 'readme.md', 'design', { order: ['readme.md', 'doc.md'] });
  assert.deepEqual(man().favorites, ['design/doc.md', 'design', 'design/readme.md'], 'a move out of the root, whose manifest was read before it');
  store.move(root, 'design', '', { slug: 'docs' });
  assert.deepEqual(man().favorites, ['docs/doc.md', 'docs', 'docs/readme.md'], 'a folder takes its files along');
  store.remove(root, 'docs/doc.md');
  assert.deepEqual(man().favorites, ['docs', 'docs/readme.md']);
  store.setFavorites(root, []);
  assert.ok(!fs.existsSync(path.join(root, '.kb.json')), 'an empty manifest is not kept');
  assert.equal(store.tree(root).tree.favorites, undefined);
  fs.rmSync(root, { recursive: true, force: true });
});

test('trash: list, restore with title, folder as one item, busy name, delete forever, empty, older bins', () => {
  const root = sandbox();
  store.setTitle(root, 'design/old_doc.md', 'Старый документ');
  store.setOrder(root, '', ['readme.md', 'design']);
  store.setTitle(root, 'design', 'Дизайн');
  assert.deepEqual(store.trashList(root), { items: [], size: 0 }, 'no trash yet');

  store.remove(root, 'design/old_doc.md');
  store.remove(root, 'design'); // the folder with img/p.png — one item
  let l = store.trashList(root);
  assert.equal(l.items.length, 2);
  const doc = l.items.find((x) => x.path === 'design/old_doc.md'), dir = l.items.find((x) => x.path === 'design');
  assert.equal(doc.title, 'Старый документ');
  assert.equal(doc.type, 'file');
  assert.equal(doc.source, 'delete');
  assert.equal(dir.type, 'dir');
  assert.equal(dir.title, 'Дизайн', 'a folder title comes from its own .kb.json');
  assert.equal(dir.files, 1);
  assert.equal(l.size, doc.size + dir.size);
  assert.match(doc.at, /^\d{4}-\d\d-\d\dT/);
  // look inside: a file — its text without CR, a folder — its visible files, a file of the folder — an image with data
  assert.deepEqual(store.trashPreview(root, doc.id), { path: 'design/old_doc.md', kind: 'md', size: 26, content: 'Text\n[up](../readme.md)\n', truncated: false });
  const inDir = store.trashPreview(root, dir.id);
  assert.deepEqual(inDir.files.map((x) => x.path), ['img/p.png'], 'hidden .kb.json is not listed');
  const png = store.trashPreview(root, inDir.files[0].id);
  assert.equal(png.kind, 'image');
  assert.equal(png.src, 'data:image/png;base64,eA==');
  assert.throws(() => store.trashPreview(root, `${dir.id}/../../readme.md`), /Invalid path/);

  // the doc goes back first: its folder is gone — created again; the title returns to .kb.json
  let r = store.trashRestore(root, doc.id);
  assert.deepEqual(r, { path: 'design/old_doc.md', renamed: false });
  assert.equal(store.tree(root).tree.children.find((c) => c.name === 'design').children.find((c) => c.name === 'old_doc.md').title, 'Старый документ');
  // the folder: its place is taken now — restored next to it
  r = store.trashRestore(root, dir.id);
  assert.deepEqual(r, { path: 'design_2', renamed: true });
  assert.ok(fs.existsSync(path.join(root, 'design_2', 'img', 'p.png')));
  assert.equal(store.tree(root, { all: true }).tree.children.find((c) => c.name === 'design_2').title, 'Дизайн');
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '.kb.json'), 'utf8')).titles?.design_2, undefined, 'no folder title in the parent');
  assert.deepEqual(store.trashList(root).items, [], 'restored items leave the trash');
  assert.ok(!fs.existsSync(path.join(root, store.TRASH)), 'empty bins are removed');

  // delete forever, then empty
  store.remove(root, 'readme.md');
  store.remove(root, 'design_2');
  l = store.trashList(root);
  const rd = l.items.find((x) => x.path === 'readme.md');
  assert.deepEqual(store.trashDelete(root, [rd.id]), { removed: 1 });
  assert.deepEqual(store.trashList(root).items.map((x) => x.path), ['design_2']);
  assert.throws(() => store.trashRestore(root, rd.id), /No such item in the trash/);
  assert.throws(() => store.trashRestore(root, '../x/readme.md'), /Invalid path/);
  assert.throws(() => store.trashDelete(root, ['20261129-120000/../../readme.md']), /Invalid path/);
  assert.equal(store.trashEmpty(root).removed, 1);
  assert.ok(!fs.existsSync(path.join(root, store.TRASH)));

  // an older bin without a note: every file is an item, the title — from <file>.title.txt; sync bins are marked
  const old = path.join(root, store.TRASH, '20261120-101500', 'notes');
  fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'a.md'), 'A');
  fs.writeFileSync(path.join(old, 'a.md.title.txt'), 'Заметка А');
  fs.writeFileSync(path.join(old, 'b.md'), 'B');
  fs.mkdirSync(path.join(root, store.TRASH, '20261121-101500-sync'), { recursive: true });
  fs.writeFileSync(path.join(root, store.TRASH, '20261121-101500-sync', 'c.md'), 'C');
  l = store.trashList(root);
  assert.deepEqual(l.items.map((x) => [x.path, x.title, x.source]), [['c.md', undefined, 'sync'], ['notes/a.md', 'Заметка А', 'delete'], ['notes/b.md', undefined, 'delete']]);
  assert.equal(l.items[1].at, '2026-11-20T10:15:00Z');
  store.trashRestore(root, l.items[1].id);
  assert.equal(store.tree(root).tree.children.find((c) => c.name === 'notes').children.find((c) => c.name === 'a.md').title, 'Заметка А');
  assert.ok(!fs.existsSync(path.join(old, 'a.md.title.txt')), 'the title file goes with the restore');
  fs.rmSync(root, { recursive: true, force: true });
});

test('deleting a document takes its own images along: trash item, restore, delete forever', () => {
  const root = sandbox();
  const w = (p, c) => { fs.mkdirSync(path.dirname(path.join(root, ...p.split('/'))), { recursive: true }); fs.writeFileSync(path.join(root, ...p.split('/')), c); };
  const has = (p) => fs.existsSync(path.join(root, ...p.split('/')));
  // own: a.png (md link), b.png (HTML); shared: s.png (link from another md), j.png (named in json), k.png ([[k.png]]),
  // c.png (canvas card); not in img next to the doc: up.png; missing: z.png
  w('notes/doc.md', '![a](img/a.png)\n<img src="img/b.png">\n![s](img/s.png) ![j](img/j.png) ![k](img/k.png) ![c](img/c.png) ![u](../up.png) ![z](img/z.png)\n`![x](img/x.png)`\n');
  for (const n of ['a', 'b', 's', 'j', 'k', 'c', 'x']) w(`notes/img/${n}.png`, n);
  w('up.png', 'u');
  w('other.md', '![s](notes/img/s.png) [[k.png]]\n');
  w('data.json', '{ "icon": "j.png" }\n');
  w('board.canvas', '{"nodes":[{"id":"1","type":"file","file":"notes/img/c.png","x":0,"y":0,"width":10,"height":10}],"edges":[]}\n');
  store.setTitle(root, 'notes/doc.md', 'Документ');
  assert.deepEqual(store.ownImages(root, 'notes/doc.md'), ['notes/img/a.png', 'notes/img/b.png']);
  const r = store.remove(root, 'notes/doc.md');
  assert.deepEqual(r.images, ['notes/img/a.png', 'notes/img/b.png']);
  assert.ok(!has('notes/img/a.png') && !has('notes/img/b.png'), 'own images left the project');
  for (const n of ['s', 'j', 'k', 'c', 'x']) assert.ok(has(`notes/img/${n}.png`), `${n}.png stays`);
  assert.ok(has('up.png'));
  let l = store.trashList(root);
  assert.equal(l.items.length, 1, 'the images are not separate items');
  assert.equal(l.items[0].images, 2);
  assert.equal(l.items[0].size, fs.statSync(path.join(root, ...r.trashed.split('/'))).size + 2);
  // restore: the images come back; b.png's place is taken by another file — b_2.png, the link follows
  w('notes/img/b.png', 'other');
  const back = store.trashRestore(root, l.items[0].id);
  assert.deepEqual(back, { path: 'notes/doc.md', renamed: false });
  assert.equal(fs.readFileSync(path.join(root, 'notes', 'img', 'a.png'), 'utf8'), 'a');
  assert.equal(fs.readFileSync(path.join(root, 'notes', 'img', 'b_2.png'), 'utf8'), 'b');
  assert.match(fs.readFileSync(path.join(root, 'notes', 'doc.md'), 'utf8'), /<img src="img\/b.png">/, 'HTML is not rewritten');
  assert.ok(!has(store.TRASH), 'the bin is empty and gone');
  // a link the restore can rewrite: md link to a busy name
  w('notes/doc2.md', '![d](img/d.png)\r\n');
  w('notes/img/d.png', 'd');
  store.remove(root, 'notes/doc2.md');
  w('notes/img/d.png', 'busy');
  store.trashRestore(root, store.trashList(root).items[0].id);
  assert.equal(fs.readFileSync(path.join(root, 'notes', 'doc2.md'), 'utf8'), '![d](img/d_2.png)\r\n');
  // the same image already back in place — the trash copy is dropped
  w('notes/doc3.md', '![e](img/e.png)\n');
  w('notes/img/e.png', 'e');
  store.remove(root, 'notes/doc3.md');
  w('notes/img/e.png', 'e');
  store.trashRestore(root, store.trashList(root).items[0].id);
  assert.equal(fs.readFileSync(path.join(root, 'notes', 'doc3.md'), 'utf8'), '![e](img/e.png)\n');
  assert.ok(!has(store.TRASH));
  // delete forever: the images go too; an emptied img folder is removed with the deletion
  w('solo/s.md', '![p](img/p.png)\n');
  w('solo/img/p.png', 'p');
  store.remove(root, 'solo/s.md');
  assert.ok(!has('solo/img'), 'emptied img folder removed');
  l = store.trashList(root);
  assert.deepEqual(store.trashDelete(root, [l.items[0].id]), { removed: 1 });
  assert.ok(!has(store.TRASH));
  // a canvas takes its own images too
  w('cv/b.canvas', '{"nodes":[{"id":"1","type":"file","file":"cv/img/q.png","x":0,"y":0,"width":10,"height":10}],"edges":[]}\n');
  w('cv/img/q.png', 'q');
  assert.deepEqual(store.remove(root, 'cv/b.canvas').images, ['cv/img/q.png']);
  // a folder and a json: nothing extra
  w('j/x.json', '{"a":"img/y.png"}');
  w('j/img/y.png', 'y');
  assert.deepEqual(store.remove(root, 'j/x.json').images, []);
  assert.ok(has('j/img/y.png'));
  fs.rmSync(root, { recursive: true, force: true });
test('an image removed from a document goes to the trash when it lies in img and is used nowhere; a link back restores it', () => {
  const root = sandbox();
  const w = (p, c) => { fs.mkdirSync(path.dirname(path.join(root, ...p.split('/'))), { recursive: true }); fs.writeFileSync(path.join(root, ...p.split('/')), c); };
  const has = (p) => fs.existsSync(path.join(root, ...p.split('/')));
  const save = (p, text) => store.writeDoc(root, p, text, store.readDoc(root, p).hash);
  // a.png — only here; s.png — also in other.md; k.png — [[k.png]] in other.md; t.png — twice in this doc;
  // ext/e.png — not in an img folder; up — img of the parent folder (a moved document)
  w('notes/doc.md', '![a](img/a.png)\n![s](img/s.png)\n![k](img/k.png)\n![t](img/t.png) ![t2](img/t.png)\n![e](../ext/e.png)\n![u](../img/u.png)\n');
  for (const n of ['a', 's', 'k', 't']) w(`notes/img/${n}.png`, n);
  w('ext/e.png', 'e');
  w('img/u.png', 'u');
  w('other.md', '![s](notes/img/s.png) [[k.png]]\n');
  let r = save('notes/doc.md', '![t](img/t.png)\n');
  assert.deepEqual(r.dropped.sort(), ['img/u.png', 'notes/img/a.png']);
  assert.ok(!has('notes/img/a.png') && !has('img/u.png'), 'unused images in img folders left');
  for (const p of ['notes/img/s.png', 'notes/img/k.png', 'notes/img/t.png', 'ext/e.png']) assert.ok(has(p), `${p} stays`);
  assert.ok(!has('img'), 'emptied img folder removed');
  const l = store.trashList(root);
  assert.deepEqual(l.items.map((x) => x.path).sort(), ['img/u.png', 'notes/img/a.png']);
  // undo: the link comes back — the image comes back from the trash
  r = save('notes/doc.md', '![t](img/t.png)\n![a](img/a.png)\n');
  assert.deepEqual(r.restored, ['notes/img/a.png']);
  assert.equal(fs.readFileSync(path.join(root, 'notes', 'img', 'a.png'), 'utf8'), 'a');
  assert.deepEqual(store.trashList(root).items.map((x) => x.path), ['img/u.png']);
  // pasted into another document of the same folder — restored too
  w('notes/second.md', 'x\n');
  r = store.writeDoc(root, 'notes/second.md', '![u](../img/u.png)\n', store.readDoc(root, 'notes/second.md').hash);
  assert.deepEqual(r.restored, ['img/u.png']);
  assert.ok(has('img/u.png') && !has(store.TRASH));
  // the second link to t.png removed — the first one keeps it
  save('notes/doc.md', '![a](img/a.png)\n![t](img/t.png) ![t2](img/t.png)\n');
  assert.deepEqual(save('notes/doc.md', '![a](img/a.png)\n![t](img/t.png)\n').dropped, []);
  // a canvas: an image card removed
  w('cv/b.canvas', '{"nodes":[{"id":"1","type":"file","file":"cv/img/q.png","x":0,"y":0,"width":10,"height":10}],"edges":[]}\n');
  w('cv/img/q.png', 'q');
  assert.deepEqual(save('cv/b.canvas', '{"nodes":[],"edges":[]}\n').dropped, ['cv/img/q.png']);
  // a json is not watched
  w('j/x.json', '{"a":"img/y.png"}');
  w('j/img/y.png', 'y');
  assert.equal(save('j/x.json', '{}').dropped, undefined);
  assert.ok(has('j/img/y.png'));
  fs.rmSync(root, { recursive: true, force: true });
});
});

test('Link dialog: link under the cursor, markup, address without https', async () => {
  const { linkAround, linkMarkup, webHref } = await import('../public/js/shared/links.js');
  const line = 'See [site \\[fresh\\]](https://x.y/a "caption") & ![i](img/a.png) & [[wiki|label]]';
  const l = linkAround(line, 8);
  assert.deepEqual(l, { from: 4, to: 45, text: 'site [fresh]', href: 'https://x.y/a', tail: ' "caption"' });
  assert.equal(line.slice(l.from, l.to), '[site \\[fresh\\]](https://x.y/a "caption")');
  assert.equal(linkMarkup(l.text, l.href, l.tail), line.slice(l.from, l.to), 'an unchanged link is assembled back identically');
  assert.equal(linkAround(line, 2), null, 'cursor outside the link');
  assert.equal(linkAround(line, 55), null, 'an image is not a link');
  assert.equal(linkAround(line, 75), null, '[[…]] links are not edited by the dialog');
  assert.equal(linkAround(line, 4, 60), null, 'selection wider than the link');
  assert.equal(linkMarkup('a\nb', 'https://x.y/a (1)'), '[a b](<https://x.y/a (1)>)');
  assert.equal(webHref(' www.site.com/p '), 'https://www.site.com/p');
  assert.equal(webHref('site.com'), 'https://site.com');
  assert.equal(webHref('http://site.com'), 'http://site.com');
  for (const keep of ['design/loop.md', 'loop.md#a', '../img/a.png', '#section', 'mailto:a@b.c', 'plain text']) assert.equal(webHref(keep), keep);
});

test('images: stored in img next to the document under a slug, a repeat creates no files', () => {
  const root = sandbox();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('first')]);
  const png2 = Buffer.concat([png, Buffer.from('!')]);
  const a = store.saveImage(root, 'design/old_doc.md', 'Схема уровня.PNG', png);
  assert.deepEqual(a, { path: 'design/img/shema_urovnya.png', name: 'shema_urovnya.png', reused: false });
  assert.ok(fs.readFileSync(path.join(root, 'design', 'img', 'shema_urovnya.png')).equals(png));
  assert.equal(store.saveImage(root, 'design/old_doc.md', 'other name.png', png).path, a.path, 'the same image is not written twice');
  assert.equal(store.saveImage(root, 'design/old_doc.md', 'Схема уровня.png', png2).name, 'shema_urovnya_2.png', 'a taken name gets a number');
  // from the clipboard the name is «image.png» — the document name is used; the extension comes from the contents, not
// the name
  assert.equal(store.saveImage(root, 'design/old_doc.md', 'image.png', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])).name, 'old_doc.jpg');
  assert.equal(store.saveImage(root, 'readme.md', '', Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>')).path, 'img/readme.svg');
  assert.throws(() => store.saveImage(root, 'design/old_doc.md', 'x.png', Buffer.from('<html><script>1</script></html>')), /not an image/);
  assert.throws(() => store.saveImage(root, 'design/net.md', 'x.png', png), /Document not found/);
  assert.throws(() => store.saveImage(root, '../x.md', 'x.png', png), /Invalid path/);
  assert.ok(!store.tree(root).tree.children.some((c) => c.name === 'img'), 'the img folder is not shown in the tree');
  fs.rmSync(root, { recursive: true, force: true });
});

test('tree: "all files" mode shows folders without md and other files, normal mode does not', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-all-'));
  fs.mkdirSync(path.join(root, 'shots', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(root, 'shots', 'a.png'), 'x');
  fs.writeFileSync(path.join(root, 'shots', 'deep', 'b.txt'), 'x');
  fs.writeFileSync(path.join(root, 'z.md'), '# z');
  fs.writeFileSync(path.join(root, 'data.csv'), '1');
  store.writeManifest(root, { order: ['z.md', 'shots'], titles: {} });
  assert.deepEqual(store.tree(root).tree.children.map((c) => c.name), ['z.md'], 'normally only md and folders containing md');
  const all = store.tree(root, { all: true }).tree;
  assert.deepEqual(all.children.map((c) => [c.name, c.type, !!c.extra]), [['z.md', 'file', false], ['shots', 'dir', true], ['data.csv', 'asset', false]]);
  const shots = all.children[1];
  assert.deepEqual(shots.children.map((c) => [c.name, c.type, !!c.extra]), [['deep', 'dir', true], ['a.png', 'asset', false]]);
  assert.equal(folderToc(all, ''), '- [z](z.md)\n', 'other files are not included in the table of contents');
  assert.notEqual(store.tree(root).rev, store.tree(root, { all: true }).rev);
  fs.rmSync(root, { recursive: true, force: true });
});

test('image: content replaced only by an image of the same type, the path stays', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-repl-'));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('one')]);
  const png2 = Buffer.concat([png, Buffer.from('two')]);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  fs.mkdirSync(path.join(root, 'img'));
  fs.writeFileSync(path.join(root, 'img', 'a.png'), png);
  fs.writeFileSync(path.join(root, 'img', 'b.jpeg'), jpg);
  fs.writeFileSync(path.join(root, 'notes.txt'), 'x');
  assert.equal(store.replaceImage(root, 'img/a.png', png2).path, 'img/a.png');
  assert.ok(fs.readFileSync(path.join(root, 'img', 'a.png')).equals(png2));
  assert.throws(() => store.replaceImage(root, 'img/a.png', jpg), /same type/);
  assert.ok(store.replaceImage(root, 'img/b.jpeg', Buffer.concat([jpg, Buffer.from('!')])), 'jpg and jpeg are one type');
  assert.throws(() => store.replaceImage(root, 'img/a.png', Buffer.from('<html>')), /not an image/);
  assert.throws(() => store.replaceImage(root, 'notes.txt', png), /Only images/);
  assert.throws(() => store.replaceImage(root, 'img/net.png', png), /File not found/);
  assert.throws(() => store.replaceImage(root, '../x.png', png), /Invalid path/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('text search: case, Cyrillic yo/ye folding, lines and positions, limits, locating a match after edits', () => {
  const docs = [
    { path: 'b.md', text: '# Ёлка\r\nвторая строка про ЕЛКУ и ёлку\n' },
    { path: 'a.md', text: 'ничего' },
    { path: 'c/d.md', text: 'x'.repeat(80) + 'Ёлка' + 'y'.repeat(200) },
  ];
  const r = searchDocs(docs, 'ёлк');
  assert.deepEqual(r.files.map((f) => [f.path, f.count]), [['b.md', 3], ['c/d.md', 1]]);
  assert.equal(r.total, 4);
  assert.deepEqual(r.files[0].hits.map((x) => [x.line, x.col, x.match]), [[1, 3, 'Ёлк'], [2, 19, 'ЕЛК'], [2, 26, 'ёлк']]);
  const long = r.files[1].hits[0];
  assert.ok(long.before.startsWith('…') && long.after.endsWith('…') && long.match === 'Ёлк', 'a long line is trimmed around the match');
  assert.equal(searchDocs(docs, 'е').files.length, 0, 'fewer than 2 characters are not searched');
  const many = searchDocs([{ path: 'm.md', text: 'аб '.repeat(100) }], 'аб', { limit: 300, perFile: 30 });
  assert.equal(many.total, 100); assert.equal(many.files[0].hits.length, 30); assert.ok(many.truncated);
  assert.equal(fold('ЁЖ'), 'еж');
  const text = 'один\nдва Ёлка\nтри';
  assert.deepEqual(locate(text, 'ёлка', 2, 5), { from: 9, to: 13 }, 'same place where it was found');
  assert.deepEqual(locate('вставка\n' + text, 'ёлка', 2, 5), { from: 17, to: 21 }, 'line shifted by an edit: the nearest match');
  assert.equal(locate(text, 'нет', 1, 1), null);
  const root = sandbox();
  const found = store.search(root, 'link');
  assert.ok(Array.isArray(found.files));
  fs.rmSync(root, { recursive: true, force: true });
});

test('folder table of contents: nested list of links', () => {
  const node = { children: [{ type: 'file', path: 'a/x.md', title: 'Ex' }, { type: 'dir', title: 'Sub', children: [{ type: 'file', path: 'a/sub/y.md', title: 'Why' }] }] };
  assert.equal(folderToc(node, 'a/index.md'), '- [Ex](x.md)\n- Sub\n  - [Why](sub/y.md)\n');
});

test('table: parsing, and edits change only the needed lines', async () => {
  const { parseTable, splitRow, setCell, addRow, delRow, addCol, delCol, setAlign, cellAt, inlineParts } = await import('../public/js/mdtable.js');
  // cell formatting: the parts are assembled back into the same text — displaying a cell does not change the file
  const partSrc = (p) => (typeof p === 'string' ? p : p.src ?? p.open + p.text + p.close);
  for (const cell of ['plain text', '**b** and *i*, `code` ~~s~~', 'before [text](a/b.md "caption") after', '[[lobby]] [[lobby|Lobby]] [[x|]]', 'a<br>b<br/>c ![i](img/a.png "t")', '2 * 3 * 4 and **unclosed']) {
    assert.equal(inlineParts(cell).map(partSrc).join(''), cell);
  }
  assert.deepEqual(inlineParts('a **b**'), ['a ', { tag: 'b', text: 'b', open: '**', close: '**' }]);
  assert.deepEqual(inlineParts('[[lobby]]')[0], { tag: 'a', text: 'lobby', open: '[[', close: ']]', open2: '[[lobby|', href: 'wiki:lobby' });
  // cell by offset in the table text: search uses it to mark a match
  const small = '| A | B |\n| --- | --- |\n| 1 | a \\| b |\n| 3 | 4 |';
  assert.deepEqual(cellAt(small, 0), { row: -1, col: 0 });
  assert.deepEqual(cellAt(small, small.indexOf('B')), { row: -1, col: 1 });
  assert.deepEqual(cellAt(small, small.indexOf('---')), { row: -1, col: 0 }, 'the separator line belongs to the header');
  assert.deepEqual(cellAt(small, small.indexOf('b |')), { row: 0, col: 1 }, 'an escaped pipe does not split columns');
  assert.deepEqual(cellAt(small, small.indexOf('4')), { row: 1, col: 1 });
  assert.deepEqual(cellAt(small, small.length), { row: 1, col: 1 }, 'end of the table is the last cell');
  const src = '| Mob   | Health | Damage |\n| ---   | :---: | ---: |\n| Drone  | 40 | 6 |\n| Guard | 120 |';
  const t = parseTable(src);
  assert.deepEqual(t.head, ['Mob', 'Health', 'Damage']);
  assert.deepEqual(t.align, ['', 'center', 'right']);
  assert.deepEqual(t.rows, [['Drone', '40', '6'], ['Guard', '120']]);
  assert.equal(parseTable('| a | b |\n| --- |'), null);
  assert.equal(parseTable('plain text\nsecond line'), null);
  assert.deepEqual(splitRow('a \\| b | `c` |'), ['a | b', '`c`']);
  // cell edit: other lines untouched, missing cells are appended, the pipe is escaped
  const lines = src.split('\n');
  assert.equal(setCell(src, 0, 1, '45'), [lines[0], lines[1], '| Drone | 45 | 6 |', lines[3]].join('\n'));
  assert.equal(setCell(src, 1, 2, 'a|b'), [lines[0], lines[1], lines[2], '| Guard | 120 | a\\|b |'].join('\n'));
  assert.equal(setCell(src, -1, 0, 'Enemy').split('\n')[0], '| Enemy | Health | Damage |');
  assert.equal(addRow(src, 0).split('\n')[3], '|  |  |  |');
  assert.equal(addRow(src, -1).split('\n')[2], '|  |  |  |');
  assert.equal(delRow(src, 0), [lines[0], lines[1], lines[3]].join('\n'));
  assert.equal(delRow(src, -1), src);
  assert.equal(setAlign(src, 0, 'left'), [lines[0], '| :--- | :---: | ---: |', lines[2], lines[3]].join('\n'));
  assert.equal(addCol(src, 0), '| Mob | Column 4 | Health | Damage |\n| --- | --- | :---: | ---: |\n| Drone |  | 40 | 6 |\n| Guard |  | 120 |');
  assert.equal(delCol(src, 1), '| Mob | Damage |\n| --- | ---: |\n| Drone | 6 |\n| Guard |');
  assert.equal(delCol('| a |\n| --- |', 0), '| a |\n| --- |');
});

test('formatting under the cursor: toolbar button highlighting and removing formatting', async () => {
  const { inlineSpans } = await import('../public/js/mdtable.js');
  const { marksAt, unwrapActive, listKinds } = await import('../public/js/mdcommands.js');
  assert.deepEqual(inlineSpans('a **b** `c` [d](e.md)'), [
    { tag: 'b', from: 2, to: 7, open: 2, close: 2 }, { tag: 'code', from: 8, to: 11, open: 1, close: 1 }, { tag: 'a', from: 12, to: 21, open: 1, close: 7 },
  ]);
  assert.deepEqual(inlineSpans('![i](a.png) <br> *x*'), [{ tag: 'i', from: 17, to: 20, open: 1, close: 1 }], 'an image and a line break shift positions but are not formatting');
  const f = (value, s, e = s) => ({ value, selectionStart: s, selectionEnd: e });
  const marks = (...a) => [...marksAt(f(...a))].sort();
  const line = 'x **big** y';
  assert.deepEqual(marks(line, 5), ['b'], 'cursor inside bold');
  assert.deepEqual(marks(line, 4), ['b'], 'right after the opening marks: typed text will be bold');
  assert.deepEqual(marks(line, 2), [], 'before the marks: no');
  assert.deepEqual(marks(line, 9), [], 'after the closing marks: no');
  assert.deepEqual(marks(line, 2, 9), ['b'], 'selected entirely with the marks');
  assert.deepEqual(marks(line, 0, 5), [], 'selection extends beyond the formatting');
  assert.deepEqual(marks('line 1\n- [ ] `SM_01` and [link](a.md)', 15), ['code', 'task']);
  assert.deepEqual(marks('> [t](a.md)', 4), ['link', 'quote']);
  assert.deepEqual(marks('**a**\nb', 3, 7), [], 'multi-line selection: no inline formatting');
  assert.deepEqual(listKinds(f('- a\n\n- b', 0, 8)), ['bullet'], 'empty lines in the selection do not matter');
  assert.deepEqual(listKinds(f('- a\nb', 0, 5)), [], 'not all lines are a list');
  // a button over the formatting the cursor is in removes it; otherwise the command works as before (false)
  const edit = (value, s, e = s) => {
    const fld = { ...f(value, s, e), replace(a, b, text, x, y) { this.out = [value.slice(0, a) + text + value.slice(b), a + x, a + (y ?? x)]; } };
    return fld;
  };
  let g = edit(line, 5);
  assert.equal(unwrapActive(g, 'wrap', ['**']), true);
  assert.deepEqual(g.out, ['x big y', 3, 3], 'the cursor stays at the same place in the text');
  g = edit('`foo`', 1, 4);
  assert.equal(unwrapActive(g, 'code', []), true);
  assert.deepEqual(g.out, ['foo', 0, 3], 'the selection stays on the same text');
  g = edit(line, 7);
  assert.equal(unwrapActive(g, 'wrap', ['**']), true);
  assert.deepEqual(g.out, [line, 9, 9], 'an empty caret at the end of bold: the text stays, the caret goes past the closing marks');
  assert.equal(unwrapActive(edit(line, 5), 'wrap', ['*']), false, 'no italics: the command adds them');
  assert.equal(unwrapActive(edit(line, 5), 'list', ['bullet']), false, 'lists are removed by their own command');
});

test('list indent: nest under the sibling text, back to the parent, sub-items move along, caret stays on the text', async () => {
  const { commands, indentInfo } = await import('../public/js/mdcommands.js');
  const run = (value, s, more, e = s) => {
    const fld = { value, selectionStart: s, selectionEnd: e, out: null, replace(a, b, text, x, y) { this.out = [value.slice(0, a) + text + value.slice(b), a + x, a + (y ?? x)]; } };
    const handled = commands.indent(fld, more);
    return { handled, out: fld.out, info: indentInfo({ value, selectionStart: s, selectionEnd: e }) };
  };
  let r = run('- a\n- b\n- c', 5, true);
  assert.deepEqual(r.out, ['- a\n  - b\n- c', 7, 7], 'nested under the text of «- a» (2 spaces), the caret moves with the text');
  assert.deepEqual(r.info, { more: true, less: false });
  r = run('1. a\n2. b', 7, true);
  assert.equal(r.out[0], '1. a\n   1. b', 'a numbered item — 3 spaces, under the text of «1. a»; a new nested list starts from 1');
  assert.deepEqual([r.out[1], r.out[2]], [10, 10], 'the caret stays at the same place in the text');
  r = run('- a\n  - b\n    - c\n- d', 9, false);
  assert.deepEqual(r.out, ['- a\n- b\n  - c\n- d', 7, 7], 'out to the parent level, the sub-item goes along; the caret stays after «b»');
  r = run('- a\n- b\n  - c\n- d', 4, true);
  assert.equal(r.out[0], '- a\n  - b\n    - c\n- d', 'nesting moves sub-items too, the next sibling stays');
  r = run('- a\n- b\n- c', 2, true);
  assert.equal(r.handled, true); assert.equal(r.out, null, 'the first item has nowhere to nest — nothing changes');
  assert.deepEqual(r.info, { more: false, less: false });
  r = run('- a\n  - b', 8, true);
  assert.equal(r.out, null, 'the first sub-item has nowhere to nest either');
  assert.deepEqual(r.info, { more: false, less: true });
  r = run('- a\n- [ ] b\n- c', 4, true, 15);
  assert.equal(r.out[0], '- a\n  - [ ] b\n  - c', 'several selected items move together');
  assert.deepEqual([r.out[1], r.out[2]], [6, 19]);
  r = run('text\nmore', 2, true);
  assert.equal(r.handled, false); assert.deepEqual(r.info, { more: false, less: false }, 'not a list — nothing');
  r = run('- a\n  - b', 4, false, 4);
  assert.deepEqual(r.out, ['- a\n- b', 4, 4], 'a caret inside the removed indent stays at the start of the line');
});

test('bold, italic and strikethrough together: buttons add up, each one removes only itself', async () => {
  const { commands } = await import('../public/js/mdcommands.js');
  // applies the marks one after another to the selection the previous one left
  const run = (value, s, e, ...marks) => {
    const fld = { value, selectionStart: s, selectionEnd: e,
      replace(a, b, text, selA = text.length, selB = selA) { this.value = this.value.slice(0, a) + text + this.value.slice(b); this.selectionStart = a + selA; this.selectionEnd = a + selB; } };
    for (const m of marks) commands.wrap(fld, m);
    return [fld.value, fld.value.slice(fld.selectionStart, fld.selectionEnd)];
  };
  assert.deepEqual(run('a word b', 2, 6, '**', '*'), ['a ***word*** b', 'word'], 'bold, then italic — both');
  assert.deepEqual(run('a word b', 2, 6, '*', '**'), ['a ***word*** b', 'word'], 'italic, then bold — both');
  assert.deepEqual(run('a word b', 2, 6, '**', '*', '~~'), ['a ***~~word~~*** b', 'word'], 'all three');
  assert.deepEqual(run('a word b', 2, 6, '~~', '**', '*'), ['a ~~***word***~~ b', 'word'], 'strikethrough first');
  assert.deepEqual(run('a ***word*** b', 5, 9, '*'), ['a **word** b', 'word'], 'italic off — bold stays');
  assert.deepEqual(run('a ***word*** b', 5, 9, '**'), ['a *word* b', 'word'], 'bold off — italic stays');
  assert.deepEqual(run('a **word** b', 4, 8, '**'), ['a word b', 'word'], 'bold off');
  assert.deepEqual(run('a *word* b', 3, 7, '*'), ['a word b', 'word'], 'italic off');
  assert.deepEqual(run('a **word** b', 2, 10, '*'), ['a ***word*** b', '**word**'], 'the selection with the bold marks — italic around');
  assert.deepEqual(run('a ***word*** b', 2, 12, '*'), ['a **word** b', '**word**'], 'the selection with «***» — italic off');
});

test('ordered list shift: numbers of the new nested list, the rest of the old one, back out', async () => {
  const { commands } = await import('../public/js/mdcommands.js');
  const run = (value, line, more, lineEnd = line) => {
    const pos = (n) => value.split('\n').slice(0, n).reduce((s, l) => s + l.length + 1, 0) + 3;
    const fld = { value, selectionStart: pos(line), selectionEnd: pos(lineEnd), out: null, replace(a, b, text) { this.out = value.slice(0, a) + text + value.slice(b); } };
    commands.indent(fld, more);
    return fld.out;
  };
  assert.equal(run('1. a\n2. b\n3. c\n4. d', 2, true), '1. a\n2. b\n   1. c\n3. d', 'nested from 1, the rest of the old list goes on');
  assert.equal(run('1. a\n2. b\n   1. c\n3. d', 3, true), '1. a\n2. b\n   1. c\n   2. d', 'joins the nested list — its next number');
  assert.equal(run('1. a\n2. b\n   1. c\n   2. d\n3. e', 2, false), '1. a\n2. b\n3. c\n   1. d\n4. e', 'out: the number in the outer list, the following items too; the rest of the nested list starts from 1');
  assert.equal(run('1. a\n   1. b\n   2. c\n2. d', 1, false, 2), '1. a\n2. b\n3. c\n4. d', 'several items out together');
  assert.equal(run('5) a\n6) b\n7) c', 1, true), '5) a\n   1) b\n6) c', 'the «)» delimiter and a list not from 1');
  assert.equal(run('1. a\n2. b\n\n3. c', 1, true), '1. a\n   1. b\n\n2. c', 'a loose list (blank lines between items)');
  assert.equal(run('1. a\n2. b\n   - x\n3. c', 1, true), '1. a\n   1. b\n      - x\n2. c', 'a sub-list goes along and keeps its markers');
  assert.equal(run('- a\n- b\n1. c', 1, true), '- a\n  - b\n1. c', 'a bulleted list — no numbers');
  assert.equal(run('1. a\n2. b\n- c', 1, true), '1. a\n   1. b\n- c', 'another list after it is not touched');
  assert.equal(run('9. a\n10. b\n11. c', 1, true), '9. a\n   1. b\n10. c', 'two-digit numbers: under the text of «9. a», the next item 10');
  // the text of an item on its own line (continuation) does not end the list
  assert.equal(run('- a\n  - b\n    more of b\n    - c', 3, false), '- a\n  - b\n    more of b\n  - c', 'level 3 out — level 2, not the top');
  assert.equal(run('1. a\n   1. b\n      more of b\n      1. c', 3, false), '1. a\n   1. b\n      more of b\n   2. c', 'numbered: level 2, its next number');
  assert.equal(run('- a\n  - b\n    more of b\n  - c', 3, true), '- a\n  - b\n    more of b\n    - c', 'Tab after a continuation nests under the item above');
  assert.equal(run('1. a\n   1. b\n   2. c\n      more of c\n   3. d', 4, false), '1. a\n   1. b\n   2. c\n      more of c\n2. d', 'out of a nested list after a continuation — the outer number');
  assert.equal(run('- a\ntext\n- b', 2, true), null, 'a paragraph without indent still ends the list');
});

test('JSON: parsing with positions, errors with a place, edits change only their own text, formatting', async () => {
  const J = await import('../public/js/shared/jsondoc.js');
  const src = '{\n    "name": "Дрон",\n    "hp": 40,\n    "tags": ["a", "b"],\n    "big": 12345678901234567890,\n    "esc": "q\\"x\\u0041",\n    "o": {}\n}\n';
  const root = J.parseJson(src);
  assert.equal(root.type, 'object');
  assert.deepEqual(root.props.map((p) => p.key), ['name', 'hp', 'tags', 'big', 'esc', 'o']);
  assert.equal(J.nodeAt(root, ['tags', 1]).value, 'b');
  assert.equal(J.nodeAt(root, ['esc']).value, 'q"xA');
  assert.equal(J.pathText(['items', 3, 'name']), 'items[3].name');
  assert.equal(J.pathText(['a b', 0]), '["a b"][0]');
  const edit = (text, ch) => J.applyChange(text, ch);
  // value and key: only their text changes; Cyrillic, indents and the big number stay as they are
  let out = edit(src, J.setValue(J.nodeAt(root, ['hp']), '45'));
  assert.equal(out, src.replace('"hp": 40', '"hp": 45'));
  out = edit(src, J.renameKey(root.props[0], 'title'));
  assert.equal(out, src.replace('"name"', '"title"'));
  // insert at the end — with the neighbours' indent; into an empty object — with the file's indent unit
  out = edit(src, J.insertAt(src, root, '"new"', { key: 'k' }));
  assert.equal(out, src.replace('"o": {}\n}', '"o": {},\n    "k": "new"\n}'));
  out = edit(src, J.insertAt(src, J.nodeAt(root, ['o']), '1', { key: 'x' }));
  assert.equal(out, src.replace('"o": {}', '"o": {\n        "x": 1\n    }'));
  out = edit(src, J.insertAt(src, J.nodeAt(root, ['tags']), '"c"'));
  assert.equal(out, src.replace('["a", "b"]', '["a", "b", "c"]'));
  out = edit(src, J.insertAt(src, J.nodeAt(root, ['tags']), '"z"', { at: 0 }));
  assert.equal(out, src.replace('["a", "b"]', '["z", "a", "b"]'));
  // removal takes its comma along: middle, last, the only one
  assert.equal(edit(src, J.removeAt(root, 1)), src.replace('"hp": 40,\n    ', ''));
  assert.equal(edit(src, J.removeAt(root, 5)), src.replace(',\n    "o": {}', ''));
  assert.equal(edit('[1]', J.removeAt(J.parseJson('[1]'), 0)), '[]');
  // CRLF file: the neighbours' separator carries \r\n
  const crlf = '{\r\n  "a": 1,\r\n  "b": 2\r\n}';
  assert.equal(edit(crlf, J.insertAt(crlf, J.parseJson(crlf), 'true', { key: 'c' })), '{\r\n  "a": 1,\r\n  "b": 2,\r\n  "c": true\r\n}');
  // errors — with a place
  const err = (text) => { try { J.parseJson(text); return null; } catch (e) { return [e.message, J.lineCol(text, e.pos)]; } };
  assert.deepEqual(err('{\n  "a": 1,\n}'), ['Extra comma before "}"', { line: 3, col: 1 }]);
  assert.deepEqual(err('{"a" 1}'), ['Expected ":" after the property name', { line: 1, col: 6 }]);
  assert.deepEqual(err('[1, 2'), ['Unexpected end of the file', { line: 1, col: 6 }]);
  assert.deepEqual(err('{"a": "x\n"}'), ['Unterminated string', { line: 1, col: 9 }]);
  assert.deepEqual(err(''), ['The file is empty', { line: 1, col: 1 }]);
  assert.deepEqual(err('{} x'), ['Unexpected text after the end of the data', { line: 1, col: 4 }]);
  assert.equal(err('\ufeff{"a": [1, -2.5e3, null, false]}'), null, 'BOM and all kinds of literals');
  // typed text → literal: the type is kept, for null — guessed
  assert.equal(J.literalOf('42', 'string'), '"42"');
  assert.equal(J.literalOf('42', 'number'), '42');
  assert.throws(() => J.literalOf('4x', 'number'), /Not a number/);
  assert.equal(J.literalOf('42', 'null'), '42');
  assert.equal(J.literalOf('true', 'null'), 'true');
  assert.equal(J.literalOf('Дрон', 'null'), '"Дрон"');
  assert.equal(J.emptyLike('', J.parseJson('{"a": "x", "n": 1, "o": {"z": 1}}')), '{"a": "", "n": 0, "o": {}}');
  // formatting: literals as in the text (the big number is not rounded), the file's indent, the trailing newline kept
  assert.equal(J.formatJson('{"a":[1,{"b":12345678901234567890}],"e":[],"s":"\\u0041"}\n'), '{\n  "a": [\n    1,\n    {\n      "b": 12345678901234567890\n    }\n  ],\n  "e": [],\n  "s": "\\u0041"\n}\n');
  assert.equal(J.indentUnit(src), '    ');
  assert.equal(J.indentUnit('{\n\t"a": 1\n}'), '\t');
  assert.equal(J.isArrayOfObjects(J.parseJson('[{"a":1},{"b":2}]')), true);
  assert.equal(J.freeKey(root, 'name'), 'name_2');
  // moving: two neighbours swap, the separator between them stays (multi-line entries included)
  assert.equal(edit(src, J.moveEntry(src, root, 1, -1)), src.replace('"name": "Дрон",\n    "hp": 40,', '"hp": 40,\n    "name": "Дрон",'));
  assert.equal(edit(src, J.moveEntry(src, J.nodeAt(root, ['tags']), 0, 1)), src.replace('["a", "b"]', '["b", "a"]'));
  assert.equal(J.moveEntry(src, root, 0, -1), null, 'the first has nowhere to go up');
  const ml = '[\n  {\n    "a": 1\n  },\n  2\n]';
  assert.equal(edit(ml, J.moveEntry(ml, J.parseJson(ml), 1, -1)), '[\n  2,\n  {\n    "a": 1\n  }\n]');
  // insert in the middle of an object, with a key
  assert.equal(edit(src, J.insertAt(src, root, '1', { key: 'x', at: 1 })), src.replace('"hp": 40', '"x": 1,\n    "hp": 40'));
  // a whole object or array typed into a value becomes one, whatever the old type; broken JSON stays text
  assert.equal(J.literalOf('{"a": 1}', 'string'), '{"a": 1}');
  assert.equal(J.literalOf(' [] ', null), '[]');
  assert.equal(J.literalOf('{oops', 'string'), '"{oops"');
});

test('storage: .json files — in the tree, read and written, created with {}, the slug change keeps .json', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-json-'));
  try {
    const made = store.create(root, '', { title: 'Настройки врагов', kind: 'file', format: 'json' }); // i18n-ok — Cyrillic test data
    assert.equal(made.path, 'nastroyki_vragov.json');
    assert.equal(fs.readFileSync(path.join(root, made.path), 'utf8'), '{}\n');
    assert.equal(store.create(root, '', { title: 'Nastroyki vragov', kind: 'file' }).path, 'nastroyki_vragov_2.md', 'the slug is taken by the .json — the .md gets a number');
    const node = store.tree(root).tree.children.find((c) => c.name === 'nastroyki_vragov.json');
    assert.equal(node.type, 'file'); assert.equal(node.title, 'Настройки врагов'); // i18n-ok — test data
    const doc = store.readDoc(root, made.path);
    assert.equal(store.writeDoc(root, made.path, '{\n  "a": 1\n}\n', doc.hash).changed, true);
    assert.equal(store.move(root, made.path, '', { slug: 'enemies' }).path, 'enemies.json');
    assert.throws(() => store.readDoc(root, 'x.txt'), /Only \.md, \.json and \.canvas/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('transfer into the project: names as they are, folders created, no overwrite, only allowed types and sizes', async () => {
  const { uploadProblem, UPLOAD_MAX } = await import('../public/js/shared/upload.js');
  assert.equal(uploadProblem('Отчёт за май.pdf'), null, 'Cyrillic and spaces are fine'); // i18n-ok — Cyrillic test data
  assert.equal(uploadProblem('run.exe').msg, 'Type .{ext} is not supported');
  assert.equal(uploadProblem('README').msg, 'A file without an extension');
  assert.equal(uploadProblem('.env').msg, 'Hidden file');
  assert.equal(uploadProblem('node_modules', { dir: true }).msg, 'Libraries folder');
  assert.equal(uploadProblem('big.png', { size: UPLOAD_MAX + 1 }).msg, 'Larger than 15 MB');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-up-'));
  try {
    assert.deepEqual(store.upload(root, 'Мои документы', null), { path: 'Мои документы', dir: true }); // i18n-ok — test data
    store.upload(root, 'Мои документы/Глава 1/План игры.md', Buffer.from('# План\n')); // i18n-ok — test data
    assert.equal(fs.readFileSync(path.join(root, 'Мои документы', 'Глава 1', 'План игры.md'), 'utf8'), '# План\n', 'the name and the folders exactly as given'); // i18n-ok — test data
    assert.throws(() => store.upload(root, 'Мои документы/Глава 1/План игры.md', Buffer.from('x')), (e) => e.status === 409); // i18n-ok — test data
    assert.equal(fs.readFileSync(path.join(root, 'Мои документы', 'Глава 1', 'План игры.md'), 'utf8'), '# План\n', 'not overwritten'); // i18n-ok — test data
    assert.throws(() => store.upload(root, 'tools/run.exe', Buffer.from('x')), (e) => e.status === 400);
    assert.throws(() => store.upload(root, '.git/config.txt', Buffer.from('x')), (e) => e.status === 400);
    assert.throws(() => store.upload(root, '../out.md', Buffer.from('x')), (e) => e.status === 400);
    assert.throws(() => store.upload(root, 'node_modules/a.md', Buffer.from('x')), (e) => e.status === 400);
    assert.ok(!fs.existsSync(path.join(root, 'tools')), 'a refused file creates no folders');
    assert.deepEqual(store.existing(root, ['Мои документы/Глава 1/План игры.md', 'Мои документы/нет.md', '../x']), ['Мои документы/Глава 1/План игры.md']); // i18n-ok — test data
    const node = store.tree(root).tree.children[0];
    assert.equal(node.title, 'Мои документы', 'the tree shows the folder under its own name'); // i18n-ok — test data
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Windows window: project root and title for a file from Explorer', async () => {
  const { folderTitle, projectRootFor } = await import('../server/desktop.mjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-desk-'));
  const mk = (rel, text = '') => { const p = path.join(base, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  mk('Game/docs/.kb.json', JSON.stringify({ title: 'Дизайн' }));
  mk('Game/docs/weapons/.kb.json', JSON.stringify({ title: 'Оружие' }));
  const deep = mk('Game/docs/weapons/rifles/hornet.md', '# x');
  assert.equal(projectRootFor(deep), path.join(base, 'Game', 'docs'), 'from deep inside: the topmost folder with .kb.json');
  assert.equal(folderTitle(path.join(base, 'Game', 'docs')), 'Дизайн', 'title from .kb.json');
  const loose = mk('Other/notes/todo.md');
  assert.equal(projectRootFor(loose), path.join(base, 'Other', 'notes'), 'without .kb.json: the file folder');
  assert.equal(folderTitle(path.join(base, 'Other', 'notes')), 'Other', '"notes", "docs": named after the parent folder');
  assert.equal(folderTitle(path.join(base, 'Game')), 'Game');
  fs.rmSync(base, { recursive: true, force: true });
});

test('canvas: JSON Canvas read and written line by line, unknown fields kept, ids, geometry, copies, .canvas in storage', async () => {
  const C = await import('../public/js/shared/canvasdoc.js');
  const { toggleTask } = await import('../public/js/mdcommands.js');
  assert.deepEqual(C.parseCanvas(''), { nodes: [], edges: [], rest: {} });
  assert.throws(() => C.parseCanvas('[1]'), C.CanvasError);
  assert.throws(() => C.parseCanvas('{"nodes": {}}'), C.CanvasError);
  assert.throws(() => C.parseCanvas('{"nodes": ['), SyntaxError);
  const src = '{"nodes":[{"id":"a","type":"text","text":"Hi","x":0,"y":0,"width":200,"height":80,"custom":{"k":1}},' +
    '{"id":"b","type":"file","file":"docs/x.md","x":400,"y":0,"width":200,"height":80,"color":"4"}],' +
    '"edges":[{"id":"e","fromNode":"a","toNode":"b","label":"go","extra":true}],"meta":{"v":2}}';
  const doc = C.parseCanvas(src);
  const out = C.serializeCanvas(doc);
  assert.equal(out, '{\n\t"nodes":[\n' +
    '\t\t{"id":"a","type":"text","text":"Hi","x":0,"y":0,"width":200,"height":80,"custom":{"k":1}},\n' +
    '\t\t{"id":"b","type":"file","file":"docs/x.md","x":400,"y":0,"width":200,"height":80,"color":"4"}\n' +
    '\t],\n\t"edges":[\n\t\t{"id":"e","fromNode":"a","toNode":"b","label":"go","extra":true}\n\t],\n\t"meta":{"v":2}\n}\n');
  assert.deepEqual(JSON.parse(out), JSON.parse(src), 'nothing lost');
  assert.equal(C.serializeCanvas(C.parseCanvas(out)), out, 'stable');
  assert.equal(C.serializeCanvas({ nodes: [], edges: [] }), '{\n\t"nodes":[],\n\t"edges":[]\n}\n');
  assert.match(C.newId(doc), /^[0-9a-f]{16}$/);
  assert.deepEqual(C.rect({ x: '5', y: null, width: 'x' }), { x: 5, y: 0, w: 250, h: 60 });
  assert.deepEqual(C.bounds(doc.nodes), { x: 0, y: 0, w: 600, h: 80 });
  assert.equal(C.sideToward(doc.nodes[0], { x: 500, y: 40 }), 'right');
  assert.equal(C.sideToward(doc.nodes[0], { x: 100, y: -300 }), 'top');
  const g = C.edgeCurve(doc.nodes[0], undefined, doc.nodes[1], undefined);
  assert.deepEqual([g.fromSide, g.toSide, g.a, g.b], ['right', 'left', { x: 200, y: 40 }, { x: 400, y: 40 }]);
  assert.deepEqual(C.edgeCurve(doc.nodes[0], 'bottom', { x: 50, y: 300, free: true }).a, { x: 100, y: 80 });
  assert.equal(C.colorOf('4'), C.PRESETS[4]);
  assert.equal(C.colorOf('#abc'), '#abc');
  assert.equal(C.colorOf('blue'), null);
  const copy = C.cloneInto(doc, doc.nodes, doc.edges, 10, 20);
  assert.equal(copy.nodes.length, 2); assert.equal(copy.edges.length, 1);
  assert.notEqual(copy.nodes[0].id, 'a');
  assert.deepEqual([copy.nodes[0].x, copy.nodes[0].y, copy.nodes[0].custom], [10, 20, { k: 1 }]);
  assert.deepEqual([copy.edges[0].fromNode, copy.edges[0].toNode], [copy.nodes[0].id, copy.nodes[1].id]);
  assert.equal(doc.nodes[0].x, 0, 'the original is untouched');
  assert.equal(C.cloneInto(doc, [doc.nodes[0]], doc.edges, 0, 0).edges.length, 0, 'an edge to a node outside the copy is not copied');
  assert.equal(toggleTask('a\n- [ ] one\n  1. [x] two', 1), 'a\n- [x] one\n  1. [x] two');
  assert.equal(toggleTask('a\n- [ ] one\n  1. [x] two', 2), 'a\n- [ ] one\n  1. [ ] two');
  assert.equal(toggleTask('- plain', 0), '- plain');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-canvas-'));
  try {
    const made = store.create(root, '', { title: 'Карта мира', kind: 'file', format: 'canvas' }); // i18n-ok — Cyrillic test data
    assert.equal(made.path, 'karta_mira.canvas');
    assert.equal(fs.readFileSync(path.join(root, made.path), 'utf8'), C.serializeCanvas({ nodes: [], edges: [] }), 'an empty canvas — the layout the tab writes');
    const node = store.tree(root).tree.children.find((c) => c.name === 'karta_mira.canvas');
    assert.equal(node.type, 'file'); assert.equal(node.title, 'Карта мира'); // i18n-ok — test data
    const d = store.readDoc(root, made.path);
    assert.equal(store.writeDoc(root, made.path, out, d.hash).changed, true);
    assert.equal(store.move(root, made.path, '', { slug: 'world' }).path, 'world.canvas');
    // file cards follow moves and slug changes; other nodes and canvases without such cards are not rewritten
    fs.mkdirSync(path.join(root, 'docs'));
    fs.writeFileSync(path.join(root, 'docs', 'loop.md'), '# Loop\n');
    fs.writeFileSync(path.join(root, 'docs', 'world.canvas'), '{"nodes":[{"id":"f","type":"file","file":"docs/loop.md","x":0,"y":0,"width":10,"height":10},{"id":"t","type":"text","text":"docs/loop.md","x":0,"y":0,"width":10,"height":10}],"edges":[]}');
    const other = '{"nodes":[],"edges":[]}';
    fs.writeFileSync(path.join(root, 'other.canvas'), other);
    const mv = store.move(root, 'docs/loop.md', '', { slug: 'cycle' });
    assert.equal(mv.path, 'cycle.md');
    const after = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'world.canvas'), 'utf8'));
    assert.deepEqual([after.nodes[0].file, after.nodes[1].text], ['cycle.md', 'docs/loop.md']);
    assert.equal(fs.readFileSync(path.join(root, 'other.canvas'), 'utf8'), other, 'a canvas without the file is not touched');
    store.move(root, 'docs', '', { slug: 'notes' }); // the canvas itself moves with its folder
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'notes', 'world.canvas'), 'utf8')).nodes[0].file, 'cycle.md');
    assert.equal(C.rewriteFilePaths('{"nodes":[{"id":"a","type":"file","file":"a/b.md"}],"edges":[]}', 'a', 'z'), '{\n\t"nodes":[\n\t\t{"id":"a","type":"file","file":"z/b.md"}\n\t],\n\t"edges":[]\n}\n');
    assert.equal(C.rewriteFilePaths('{"nodes":[{"id":"a","type":"file","file":"ab/b.md"}],"edges":[]}', 'a', 'z'), null, 'only whole path parts');
    assert.equal(C.rewriteFilePaths('not json', 'a', 'z'), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('canvas shapes: every shape has a path inside its box, the outline inset, groups list every kind once', async () => {
  const S = await import('../public/js/shared/shapes.js');
  assert.equal(new Set(S.SHAPE_KINDS).size, S.SHAPE_KINDS.length);
  for (const k of S.SHAPE_KINDS) assert.ok(S.SHAPE_NAMES[k], `name of ${k}`);
  const pairs = (d) => [...d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  for (const k of S.SHAPE_KINDS) for (const [w, h, inset] of [[200, 120, 0], [120, 200, 4], [24, 24, 3]]) {
    const d = S.shapePath(k, w, h, inset);
    assert.match(d, /^M/, k);
    assert.match(d, /Z$/, k);
    assert.doesNotMatch(d, /NaN|Infinity|undefined/, k);
    for (const [x, y] of pairs(d)) assert.ok(x >= -0.05 && x <= w + 0.05 && y >= -0.05 && y <= h + 0.05, `${k} ${w}×${h}: ${x},${y}`);
  }
  // outline inset: the rectangle stands half a line inside the box
  assert.equal(S.shapePath('rect', 100, 50, 2), 'M2,2L98,2L98,48L2,48Z');
  assert.equal(S.shapePath('nope', 100, 50), S.shapePath('rect', 100, 50), 'unknown kind — a rectangle');
  assert.deepEqual(S.defaultSize('ellipse'), { w: 140, h: 140 });
});

test('outline: headings with positions, frontmatter and code skipped', () => {
  const text = [
    '---', 'title: x', '# not a heading', '---', // 0-3
    '# Main **title**', '', // 4-5
    'Text', '', '## Section [link](a.md)', // 6-8
    '```', '# in code', '```', // 9-11
    'Setext one', '===', '', // 12-14
    'List:', '- item', '---', '', // 15-18
    'Para line', 'second', '---', // 19-21
    '***', '#', '###### Deep ##', // 22-24
  ].join('\n');
  const items = outline(text);
  assert.deepEqual(items.map((x) => [x.level, x.text, x.line]), [
    [1, 'Main title', 5], [2, 'Section link', 9], [1, 'Setext one', 13], [2, 'Para line second', 20], [6, 'Deep', 25],
  ]);
  for (const x of items) assert.equal(text.slice(x.from).split('\n')[0].length > 0, true);
  assert.equal(text.slice(items[1].from, items[1].from + 2), '##');
  assert.equal(outline('a\r\n# B\r\n').at(0).from, 3, 'CRLF');
  assert.equal(plainHeading('`code` and [[file|Name]] \#'), 'code and Name #');
  assert.equal(sectionAt(items, 1), -1);
  assert.equal(sectionAt(items, 10), 1);
  assert.equal(sectionAt(items, 99), 4);
});

test('files without a project: paths across disks, the list, reading, saving, images next to the file', async () => {
  const { splitRoot, resolveFrom, relativeFrom, osPath, LOOSE_EXT } = await import('../public/js/shared/loose.js');
  const { createLoose, keyOf, absOf } = await import('../server/loose.mjs');
  assert.deepEqual(splitRoot('C:/Docs/a.md'), ['C:', 'Docs/a.md']);
  assert.deepEqual(splitRoot('//srv/share/x/a.md'), ['//srv/share', 'x/a.md']);
  assert.deepEqual(splitRoot('/home/u/a.md'), ['', 'home/u/a.md']);
  assert.equal(resolveFrom('C:/Docs/notes', '../img/a.png'), 'C:/Docs/img/a.png');
  assert.equal(resolveFrom('C:', 'a.md'), 'C:/a.md');
  assert.equal(resolveFrom('//srv/share/x', 'b.md'), '//srv/share/x/b.md');
  assert.equal(resolveFrom('C:/Docs', '../../a.md'), null, 'above the disk root');
  assert.equal(relativeFrom('C:/Docs/notes', 'C:/Docs/img/a.png'), '../img/a.png');
  assert.equal(relativeFrom('C:/Docs', 'D:/a.md'), null, 'another disk');
  assert.equal(relativeFrom('c:/Docs', 'C:/Docs/a.md'), 'a.md');
  assert.equal(osPath('C:/Docs/a.md'), 'C:\\Docs\\a.md');
  assert.ok(LOOSE_EXT.test('a.canvas') && LOOSE_EXT.test('b.JPG') && !LOOSE_EXT.test('c.pdf'));

  const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-loose-'));
  const data = path.join(tmp, 'data'), docs = path.join(tmp, 'Мои документы');
  fs.mkdirSync(docs, { recursive: true });
  const a = path.join(docs, 'note.md'), b = path.join(docs, 'data.json');
  fs.writeFileSync(a, '\uFEFF# Заметка\r\n\r\nтекст\r\n');
  fs.writeFileSync(b, '{}\n');
  fs.writeFileSync(path.join(docs, 'other.pdf'), 'x');
  fs.writeFileSync(path.join(docs, '.kb.json'), JSON.stringify({ titles: { 'data.json': 'Данные' } }));
  const loose = createLoose({ data });
  // the list: a new file goes first, a known one keeps its place, case on Windows doesn't make a second entry
  const ka = loose.add(a), kb = loose.add(b);
  assert.equal(ka, keyOf(a));
  assert.deepEqual(loose.load(), [kb, ka]);
  if (process.platform === 'win32') assert.equal(loose.add(a.toUpperCase()), ka);
  assert.equal(loose.load().length, 2);
  assert.throws(() => loose.add(path.join(docs, 'other.pdf')), /MDhub opens/);
  assert.throws(() => loose.add(path.join(docs, 'nope.md')), (e) => e.status === 404);
  assert.throws(() => absOf('note.md'), /Invalid path/);
  const t = loose.tree();
  assert.equal(t.tree.flat, true);
  assert.deepEqual(t.tree.children.map((n) => [n.path, n.title, n.folder]), [[kb, 'Данные', 'Мои документы'], [ka, 'note', 'Мои документы']]);
  // reading and saving: line endings and BOM stay; a version check
  const r = loose.routes;
  const doc = r['GET /api/file']({ path: ka });
  assert.equal(doc.content, '# Заметка\n\nтекст\n');
  assert.equal(doc.path, ka);
  const w = r['PUT /api/file']({}, { path: ka, content: '# Заметка\n\nновый текст\n', hash: doc.hash });
  assert.equal(w.changed, true);
  assert.equal(w.before, undefined);
  assert.equal(fs.readFileSync(a, 'utf8'), '\uFEFF# Заметка\r\n\r\nновый текст\r\n');
  assert.throws(() => r['PUT /api/file']({}, { path: ka, content: 'x', hash: doc.hash }), (e) => e.status === 409);
  assert.equal(r['GET /api/stat']({ path: ka }).hash, w.hash);
  // an image goes into img next to the file; a link removed from the text does not send it anywhere (no trash)
  const img = r['POST /api/image']({}, { doc: ka, name: 'Схема.png', data: PNG_1PX.toString('base64') });
  assert.equal(img.path, `${keyOf(docs)}/img/shema.png`);
  assert.ok(fs.existsSync(path.join(docs, 'img', 'shema.png')));
  const h2 = r['GET /api/file']({ path: ka }).hash;
  r['PUT /api/file']({}, { path: ka, content: '# Заметка\n\n![](img/shema.png)\n', hash: h2 });
  r['PUT /api/file']({}, { path: ka, content: '# Заметка\n', hash: r['GET /api/file']({ path: ka }).hash });
  assert.ok(fs.existsSync(path.join(docs, 'img', 'shema.png')), 'the image stays');
  assert.ok(!fs.existsSync(path.join(docs, store.TRASH)), 'no trash next to the file');
  assert.equal(loose.image(img.path), path.join(docs, 'img', 'shema.png'));
  assert.equal(loose.image(ka), null);
  // search over the md files of the list
  assert.deepEqual(r['GET /api/search']({ q: 'заметка' }).files.map((f) => f.path), [ka]);
  // a missing file is not shown, but stays in the list; removal from the list
  fs.renameSync(b, b + '.bak');
  assert.deepEqual(loose.tree().tree.children.map((n) => n.path), [ka]);
  assert.equal(loose.load().length, 2);
  loose.remove(kb); loose.remove(ka.toUpperCase());
  assert.deepEqual(loose.load(), process.platform === 'win32' ? [] : [ka]);
});
