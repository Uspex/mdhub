// Проверки ядра: слаги, пути, ссылки, хранилище. Запуск: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { slugify, isSlug, uniqueSlug } from '../public/js/shared/slug.js';
import { relative, normalize } from '../public/js/shared/paths.js';
import { findLinks, rewriteLinks, folderToc } from '../public/js/shared/links.js';
import * as store from '../server/store.mjs';
import { searchDocs, locate, fold } from '../public/js/shared/search.js';

test('слаг: транслит, нижний регистр, подчёркивания', () => {
  assert.equal(slugify('Основной цикл'), 'osnovnoy_tsikl');
  assert.equal(slugify('  Щит и Ёж — 2-я часть!  '), 'schit_i_yozh_2_ya_chast');
  assert.equal(slugify('Core Loop v2'), 'core_loop_v2');
  assert.equal(slugify('Їжак і ґанок'), 'yizhak_i_ganok');
  assert.equal(slugify('!!!'), 'untitled');
  assert.ok(isSlug('osnovnoy_tsikl') && !isSlug('Osnovnoy') && !isSlug('a__b') && !isSlug('a-b'));
  assert.equal(uniqueSlug('a', (s) => ['a', 'a_2'].includes(s)), 'a_3');
});

test('пути: относительный путь между папками', () => {
  assert.equal(relative('a/b', 'a/c/d.md'), '../c/d.md');
  assert.equal(relative('', 'a/d.md'), 'a/d.md');
  assert.equal(relative('a', 'a/d.md'), 'd.md');
  assert.equal(normalize('a/./b/../c'), 'a/c');
});

test('ссылки: находит локальные, пропускает внешние и код', () => {
  const text = 'См. [цикл](core/loop.md#a) и [сайт](https://x.y) и ![к](img/a%20b.png)\n`[нет](no.md)`\n```\n[нет](no2.md)\n```\n[r]: ../ref.md\n';
  assert.deepEqual(findLinks(text).map((l) => l.path), ['core/loop.md', 'img/a b.png', '../ref.md']);
});

test('ссылки: переписываются при перемещении файла и папки', () => {
  // файл b.md уезжает из a/ в c/: ссылка на него из a/x.md меняется
  assert.equal(rewriteLinks('[b](b.md#h)', 'a/x.md', 'a/x.md', 'a/b.md', 'c/b.md'), '[b](../c/b.md#h)');
  // сам переехавший файл: его ссылки на соседей пересчитываются
  assert.equal(rewriteLinks('[x](x.md) ![i](img/p.png)', 'a/b.md', 'c/b.md', 'a/b.md', 'c/b.md'), '[x](../a/x.md) ![i](../a/img/p.png)');
  // папка переименована: ссылки внутрь неё меняются, ссылки внутри неё между собой — нет
  assert.equal(rewriteLinks('[d](old/d.md)', 'x.md', 'x.md', 'old', 'new'), '[d](new/d.md)');
  assert.equal(rewriteLinks('[e](e.md)', 'old/d.md', 'new/d.md', 'old', 'new'), null);
  assert.equal(rewriteLinks('[сайт](https://x.y)', 'a.md', 'a.md', 'b.md', 'c.md'), null);
});

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-test-'));
  fs.mkdirSync(path.join(root, 'design', 'img'), { recursive: true });
  fs.writeFileSync(path.join(root, 'design', 'old_doc.md'), 'Текст\r\n[вверх](../readme.md)\r\n');
  fs.writeFileSync(path.join(root, 'design', 'img', 'p.png'), 'x');
  fs.writeFileSync(path.join(root, 'readme.md'), '[док](design/old_doc.md)\n');
  return root;
}

test('хранилище: дерево, создание, названия вне md', () => {
  const root = sandbox();
  const made = store.create(root, 'design', { title: 'Основной цикл', kind: 'file' });
  assert.equal(made.path, 'design/osnovnoy_tsikl.md');
  assert.equal(fs.readFileSync(path.join(root, 'design', 'osnovnoy_tsikl.md'), 'utf8'), '', 'в md название не пишется');
  assert.equal(store.create(root, 'design', { title: 'Основной цикл', kind: 'file' }).name, 'osnovnoy_tsikl_2.md');
  const dir = store.create(root, '', { title: 'Мобы', kind: 'dir' });
  assert.equal(dir.path, 'moby');
  store.setTitle(root, 'design', 'Дизайн');
  const t = store.tree(root).tree;
  const design = t.children.find((c) => c.name === 'design');
  assert.equal(design.title, 'Дизайн');
  assert.ok(!design.children.some((c) => c.name === 'img'), 'папка с одними картинками скрыта');
  assert.equal(design.children.find((c) => c.name === 'osnovnoy_tsikl.md').title, 'Основной цикл');
  assert.equal(design.children.find((c) => c.name === 'old_doc.md').titled, false);
  assert.equal(t.children.find((c) => c.name === 'moby').title, 'Мобы');
  assert.throws(() => store.create(root, 'design', { title: 'Х', kind: 'file', slug: 'Bad Slug' }), /Слаг/);
  assert.throws(() => store.resolveIn(root, '../x.md'), /Недопустимый/);
  assert.throws(() => store.resolveIn(root, '.kb.json'), /Недопустимый/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('хранилище: запись хранит переводы строк и ловит чужие правки', () => {
  const root = sandbox();
  const doc = store.readDoc(root, 'design/old_doc.md');
  assert.equal(doc.eol, 'CRLF');
  assert.equal(doc.content, 'Текст\n[вверх](../readme.md)\n');
  assert.equal(store.writeDoc(root, 'design/old_doc.md', doc.content, doc.hash).changed, false, 'без правок файл не пишется');
  const saved = store.writeDoc(root, 'design/old_doc.md', 'Новый\n', doc.hash);
  assert.equal(fs.readFileSync(path.join(root, 'design', 'old_doc.md'), 'utf8'), 'Новый\r\n');
  assert.throws(() => store.writeDoc(root, 'design/old_doc.md', 'Ещё\n', doc.hash), /изменён на диске/);
  assert.equal(store.writeDoc(root, 'design/old_doc.md', 'Ещё\n', saved.hash).changed, true);
  fs.rmSync(root, { recursive: true, force: true });
});

test('хранилище: перемещение, смена слага, порядок, корзина', () => {
  const root = sandbox();
  store.setTitle(root, 'design/old_doc.md', 'Старый документ');
  store.create(root, '', { title: 'Архив', kind: 'dir' });
  const r = store.move(root, 'design/old_doc.md', 'arhiv', { slug: 'doc' });
  assert.equal(r.path, 'arhiv/doc.md');
  assert.equal(fs.readFileSync(path.join(root, 'readme.md'), 'utf8'), '[док](arhiv/doc.md)\n');
  assert.equal(fs.readFileSync(path.join(root, 'arhiv', 'doc.md'), 'utf8'), 'Текст\r\n[вверх](../readme.md)\r\n');
  let t = store.tree(root).tree;
  assert.equal(t.children.find((c) => c.name === 'arhiv').children[0].title, 'Старый документ', 'название переехало с файлом');
  store.move(root, 'arhiv', '', { slug: 'archive' });
  assert.equal(fs.readFileSync(path.join(root, 'readme.md'), 'utf8'), '[док](archive/doc.md)\n');
  assert.throws(() => store.move(root, 'archive', 'archive'), /внутрь/);
  store.setOrder(root, '', ['readme.md', 'archive']);
  t = store.tree(root).tree;
  assert.deepEqual(t.children.map((c) => c.name).slice(0, 2), ['readme.md', 'archive']);
  const del = store.remove(root, 'archive/doc.md');
  assert.ok(fs.existsSync(path.join(root, ...del.trashed.split('/'))), 'файл лежит в корзине проекта');
  assert.ok(!fs.existsSync(path.join(root, 'archive', 'doc.md')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('окно «Ссылка»: ссылка под курсором, разметка, адрес без https', async () => {
  const { linkAround, linkMarkup, webHref } = await import('../public/js/shared/links.js');
  const line = 'См. [сайт \\[новый\\]](https://x.y/a "подпись") и ![к](img/a.png) и [[wiki|текст]]';
  const l = linkAround(line, 8);
  assert.deepEqual(l, { from: 4, to: 45, text: 'сайт [новый]', href: 'https://x.y/a', tail: ' "подпись"' });
  assert.equal(line.slice(l.from, l.to), '[сайт \\[новый\\]](https://x.y/a "подпись")');
  assert.equal(linkMarkup(l.text, l.href, l.tail), line.slice(l.from, l.to), 'без правок ссылка собирается такой же');
  assert.equal(linkAround(line, 2), null, 'курсор вне ссылки');
  assert.equal(linkAround(line, 55), null, 'картинка — не ссылка');
  assert.equal(linkAround(line, 75), null, 'ссылка [[…]] окном не правится');
  assert.equal(linkAround(line, 4, 60), null, 'выделение шире ссылки');
  assert.equal(linkMarkup('a\nb', 'https://x.y/a (1)'), '[a b](<https://x.y/a (1)>)');
  assert.equal(webHref(' www.site.com/p '), 'https://www.site.com/p');
  assert.equal(webHref('site.com'), 'https://site.com');
  assert.equal(webHref('http://site.com'), 'http://site.com');
  for (const keep of ['design/loop.md', 'loop.md#a', '../img/a.png', '#раздел', 'mailto:a@b.c', 'просто текст']) assert.equal(webHref(keep), keep);
});

test('картинки: кладутся в img рядом с документом под слагом, повтор не плодит файлы', () => {
  const root = sandbox();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('первая')]);
  const png2 = Buffer.concat([png, Buffer.from('!')]);
  const a = store.saveImage(root, 'design/old_doc.md', 'Схема уровня.PNG', png);
  assert.deepEqual(a, { path: 'design/img/shema_urovnya.png', name: 'shema_urovnya.png', reused: false });
  assert.ok(fs.readFileSync(path.join(root, 'design', 'img', 'shema_urovnya.png')).equals(png));
  assert.equal(store.saveImage(root, 'design/old_doc.md', 'другое имя.png', png).path, a.path, 'та же картинка не записывается второй раз');
  assert.equal(store.saveImage(root, 'design/old_doc.md', 'Схема уровня.png', png2).name, 'shema_urovnya_2.png', 'занятое имя получает номер');
  // из буфера имя «image.png» — берётся имя документа; расширение — по содержимому, а не по имени
  assert.equal(store.saveImage(root, 'design/old_doc.md', 'image.png', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])).name, 'old_doc.jpg');
  assert.equal(store.saveImage(root, 'readme.md', '', Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>')).path, 'img/readme.svg');
  assert.throws(() => store.saveImage(root, 'design/old_doc.md', 'x.png', Buffer.from('<html><script>1</script></html>')), /не картинка/);
  assert.throws(() => store.saveImage(root, 'design/net.md', 'x.png', png), /Документа нет/);
  assert.throws(() => store.saveImage(root, '../x.md', 'x.png', png), /Недопустимый/);
  assert.ok(!store.tree(root).tree.children.some((c) => c.name === 'img'), 'папка img в дереве не показывается');
  fs.rmSync(root, { recursive: true, force: true });
});

test('дерево: режим «все файлы» показывает папки без md и прочие файлы, обычный — нет', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-all-'));
  fs.mkdirSync(path.join(root, 'shots', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(root, 'shots', 'a.png'), 'x');
  fs.writeFileSync(path.join(root, 'shots', 'deep', 'b.txt'), 'x');
  fs.writeFileSync(path.join(root, 'z.md'), '# z');
  fs.writeFileSync(path.join(root, 'data.csv'), '1');
  store.writeManifest(root, { order: ['z.md', 'shots'], titles: {} });
  assert.deepEqual(store.tree(root).tree.children.map((c) => c.name), ['z.md'], 'обычно — только md и папки с ними');
  const all = store.tree(root, { all: true }).tree;
  assert.deepEqual(all.children.map((c) => [c.name, c.type, !!c.extra]), [['z.md', 'file', false], ['shots', 'dir', true], ['data.csv', 'asset', false]]);
  const shots = all.children[1];
  assert.deepEqual(shots.children.map((c) => [c.name, c.type, !!c.extra]), [['deep', 'dir', true], ['a.png', 'asset', false]]);
  assert.equal(folderToc(all, ''), '- [z](z.md)\n', 'в оглавление прочее не попадает');
  assert.notEqual(store.tree(root).rev, store.tree(root, { all: true }).rev);
  fs.rmSync(root, { recursive: true, force: true });
});

test('картинка: замена содержимого — только картинкой того же вида, путь не меняется', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-repl-'));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('один')]);
  const png2 = Buffer.concat([png, Buffer.from('два')]);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  fs.mkdirSync(path.join(root, 'img'));
  fs.writeFileSync(path.join(root, 'img', 'a.png'), png);
  fs.writeFileSync(path.join(root, 'img', 'b.jpeg'), jpg);
  fs.writeFileSync(path.join(root, 'notes.txt'), 'x');
  assert.equal(store.replaceImage(root, 'img/a.png', png2).path, 'img/a.png');
  assert.ok(fs.readFileSync(path.join(root, 'img', 'a.png')).equals(png2));
  assert.throws(() => store.replaceImage(root, 'img/a.png', jpg), /того же вида/);
  assert.ok(store.replaceImage(root, 'img/b.jpeg', Buffer.concat([jpg, Buffer.from('!')])), 'jpg и jpeg — один вид');
  assert.throws(() => store.replaceImage(root, 'img/a.png', Buffer.from('<html>')), /не картинка/);
  assert.throws(() => store.replaceImage(root, 'notes.txt', png), /только картинки/);
  assert.throws(() => store.replaceImage(root, 'img/net.png', png), /Файла нет/);
  assert.throws(() => store.replaceImage(root, '../x.png', png), /Недопустимый/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('поиск по тексту: регистр, ё/е, строки и позиции, лимиты, поиск совпадения после правки', () => {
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
  assert.ok(long.before.startsWith('…') && long.after.endsWith('…') && long.match === 'Ёлк', 'длинная строка обрезана вокруг совпадения');
  assert.equal(searchDocs(docs, 'е').files.length, 0, 'меньше 2 знаков не ищем');
  const many = searchDocs([{ path: 'm.md', text: 'аб '.repeat(100) }], 'аб', { limit: 300, perFile: 30 });
  assert.equal(many.total, 100); assert.equal(many.files[0].hits.length, 30); assert.ok(many.truncated);
  assert.equal(fold('ЁЖ'), 'еж');
  const text = 'один\nдва Ёлка\nтри';
  assert.deepEqual(locate(text, 'ёлка', 2, 5), { from: 9, to: 13 }, 'там же, где нашли');
  assert.deepEqual(locate('вставка\n' + text, 'ёлка', 2, 5), { from: 17, to: 21 }, 'строку сдвинули правкой — ближайшее');
  assert.equal(locate(text, 'нет', 1, 1), null);
  const root = sandbox();
  const found = store.search(root, 'link');
  assert.ok(Array.isArray(found.files));
  fs.rmSync(root, { recursive: true, force: true });
});

test('оглавление папки: вложенный список ссылок', () => {
  const node = { children: [{ type: 'file', path: 'a/x.md', title: 'Икс' }, { type: 'dir', title: 'Под', children: [{ type: 'file', path: 'a/sub/y.md', title: 'Игрек' }] }] };
  assert.equal(folderToc(node, 'a/index.md'), '- [Икс](x.md)\n- Под\n  - [Игрек](sub/y.md)\n');
});

test('таблица: разбор и правки меняют только нужные строки', async () => {
  const { parseTable, splitRow, setCell, addRow, delRow, addCol, delCol, setAlign, cellAt, inlineParts } = await import('../public/js/mdtable.js');
  // оформление ячейки: части собираются обратно в тот же текст — показ ячейки файл не меняет
  const partSrc = (p) => (typeof p === 'string' ? p : p.src ?? p.open + p.text + p.close);
  for (const cell of ['просто текст', '**ж** и *к*, `код` ~~з~~', 'до [текст](a/b.md "подпись") после', '[[lobby]] [[lobby|Лобби]] [[x|]]', 'а<br>б<br/>в ![к](img/a.png "t")', '2 * 3 * 4 и **незакрытый']) {
    assert.equal(inlineParts(cell).map(partSrc).join(''), cell);
  }
  assert.deepEqual(inlineParts('a **b**'), ['a ', { tag: 'b', text: 'b', open: '**', close: '**' }]);
  assert.deepEqual(inlineParts('[[lobby]]')[0], { tag: 'a', text: 'lobby', open: '[[', close: ']]', open2: '[[lobby|', href: 'wiki:lobby' });
  // ячейка по смещению в тексте таблицы: по ней поиск отмечает найденное
  const small = '| A | B |\n| --- | --- |\n| 1 | a \\| b |\n| 3 | 4 |';
  assert.deepEqual(cellAt(small, 0), { row: -1, col: 0 });
  assert.deepEqual(cellAt(small, small.indexOf('B')), { row: -1, col: 1 });
  assert.deepEqual(cellAt(small, small.indexOf('---')), { row: -1, col: 0 }, 'строка-разделитель относится к шапке');
  assert.deepEqual(cellAt(small, small.indexOf('b |')), { row: 0, col: 1 }, 'экранированная черта столбцы не делит');
  assert.deepEqual(cellAt(small, small.indexOf('4')), { row: 1, col: 1 });
  assert.deepEqual(cellAt(small, small.length), { row: 1, col: 1 }, 'конец таблицы — последняя ячейка');
  const src = '| Моб   | Здоровье | Урон |\n| ---   | :---: | ---: |\n| Дрон  | 40 | 6 |\n| Страж | 120 |';
  const t = parseTable(src);
  assert.deepEqual(t.head, ['Моб', 'Здоровье', 'Урон']);
  assert.deepEqual(t.align, ['', 'center', 'right']);
  assert.deepEqual(t.rows, [['Дрон', '40', '6'], ['Страж', '120']]);
  assert.equal(parseTable('| a | b |\n| --- |'), null);
  assert.equal(parseTable('просто текст\nвторая строка'), null);
  assert.deepEqual(splitRow('a \\| b | `c` |'), ['a | b', '`c`']);
  // правка ячейки: остальные строки не тронуты, недостающие ячейки дописываются, черта экранируется
  const lines = src.split('\n');
  assert.equal(setCell(src, 0, 1, '45'), [lines[0], lines[1], '| Дрон | 45 | 6 |', lines[3]].join('\n'));
  assert.equal(setCell(src, 1, 2, 'a|b'), [lines[0], lines[1], lines[2], '| Страж | 120 | a\\|b |'].join('\n'));
  assert.equal(setCell(src, -1, 0, 'Враг').split('\n')[0], '| Враг | Здоровье | Урон |');
  assert.equal(addRow(src, 0).split('\n')[3], '|  |  |  |');
  assert.equal(addRow(src, -1).split('\n')[2], '|  |  |  |');
  assert.equal(delRow(src, 0), [lines[0], lines[1], lines[3]].join('\n'));
  assert.equal(delRow(src, -1), src);
  assert.equal(setAlign(src, 0, 'left'), [lines[0], '| :--- | :---: | ---: |', lines[2], lines[3]].join('\n'));
  assert.equal(addCol(src, 0), '| Моб | Столбец 4 | Здоровье | Урон |\n| --- | --- | :---: | ---: |\n| Дрон |  | 40 | 6 |\n| Страж |  | 120 |');
  assert.equal(delCol(src, 1), '| Моб | Урон |\n| --- | ---: |\n| Дрон | 6 |\n| Страж |');
  assert.equal(delCol('| a |\n| --- |', 0), '| a |\n| --- |');
});

test('оформление под курсором: подсветка кнопок панели и снятие оформления', async () => {
  const { inlineSpans } = await import('../public/js/mdtable.js');
  const { marksAt, unwrapActive, listKinds } = await import('../public/js/mdcommands.js');
  assert.deepEqual(inlineSpans('a **b** `c` [d](e.md)'), [
    { tag: 'b', from: 2, to: 7, open: 2, close: 2 }, { tag: 'code', from: 8, to: 11, open: 1, close: 1 }, { tag: 'a', from: 12, to: 21, open: 1, close: 7 },
  ]);
  assert.deepEqual(inlineSpans('![к](a.png) <br> *и*'), [{ tag: 'i', from: 17, to: 20, open: 1, close: 1 }], 'картинка и перенос сдвигают позиции, но не оформление');
  const f = (value, s, e = s) => ({ value, selectionStart: s, selectionEnd: e });
  const marks = (...a) => [...marksAt(f(...a))].sort();
  const line = 'x **жир** y';
  assert.deepEqual(marks(line, 5), ['b'], 'курсор внутри жирного');
  assert.deepEqual(marks(line, 4), ['b'], 'сразу за открывающими значками — набранное будет жирным');
  assert.deepEqual(marks(line, 2), [], 'перед значками — нет');
  assert.deepEqual(marks(line, 9), [], 'за закрывающими значками — нет');
  assert.deepEqual(marks(line, 2, 9), ['b'], 'выделено целиком со значками');
  assert.deepEqual(marks(line, 0, 5), [], 'выделение выходит за оформление');
  assert.deepEqual(marks('первая\n- [ ] `SM_01` и [ссылка](a.md)', 15), ['code', 'task']);
  assert.deepEqual(marks('> [т](a.md)', 4), ['link', 'quote']);
  assert.deepEqual(marks('**a**\nb', 3, 7), [], 'выделение на несколько строк — строчного оформления нет');
  assert.deepEqual(listKinds(f('- a\n\n- b', 0, 8)), ['bullet'], 'пустые строки выделения не мешают');
  assert.deepEqual(listKinds(f('- a\nb', 0, 5)), [], 'не все строки — список');
  // кнопка над оформлением, в котором курсор, снимает его; иначе команда работает как раньше (false)
  const edit = (value, s, e = s) => {
    const fld = { ...f(value, s, e), replace(a, b, text, x, y) { this.out = [value.slice(0, a) + text + value.slice(b), a + x, a + (y ?? x)]; } };
    return fld;
  };
  let g = edit(line, 5);
  assert.equal(unwrapActive(g, 'wrap', ['**']), true);
  assert.deepEqual(g.out, ['x жир y', 3, 3], 'курсор остаётся в том же месте текста');
  g = edit('`код`', 1, 4);
  assert.equal(unwrapActive(g, 'code', []), true);
  assert.deepEqual(g.out, ['код', 0, 3], 'выделение — на том же тексте');
  assert.equal(unwrapActive(edit(line, 5), 'wrap', ['*']), false, 'курсива нет — команда ставит его');
  assert.equal(unwrapActive(edit(line, 5), 'list', ['bullet']), false, 'списки снимает их собственная команда');
});

test('окно Windows: корень и название проекта для файла из Проводника', async () => {
  const { folderTitle, projectRootFor } = await import('../server/desktop.mjs');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-desk-'));
  const mk = (rel, text = '') => { const p = path.join(base, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  mk('Game/docs/.kb.json', JSON.stringify({ title: 'Дизайн' }));
  mk('Game/docs/weapons/.kb.json', JSON.stringify({ title: 'Оружие' }));
  const deep = mk('Game/docs/weapons/rifles/hornet.md', '# x');
  assert.equal(projectRootFor(deep), path.join(base, 'Game', 'docs'), 'из глубины базы — самая верхняя папка с .kb.json');
  assert.equal(folderTitle(path.join(base, 'Game', 'docs')), 'Дизайн', 'название — из .kb.json');
  const loose = mk('Other/notes/todo.md');
  assert.equal(projectRootFor(loose), path.join(base, 'Other', 'notes'), 'без .kb.json — папка файла');
  assert.equal(folderTitle(path.join(base, 'Other', 'notes')), 'Other', '«notes», «docs» — по имени папки выше');
  assert.equal(folderTitle(path.join(base, 'Game')), 'Game');
  fs.rmSync(base, { recursive: true, force: true });
});
