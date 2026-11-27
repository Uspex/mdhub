// Core tests: slugs, paths, links, storage. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugify, isSlug, uniqueSlug } from '../public/js/shared/slug.js';
import { relative, normalize } from '../public/js/shared/paths.js';
import { findLinks, rewriteLinks, folderToc } from '../public/js/shared/links.js';
import * as store from '../server/store.mjs';
import { tr } from '../server/i18n.mjs';
import { searchDocs, locate, fold } from '../public/js/shared/search.js';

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
  assert.equal(r.out[0], '1. a\n   2. b', 'a numbered item — 3 spaces, under the text of «1. a»');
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
