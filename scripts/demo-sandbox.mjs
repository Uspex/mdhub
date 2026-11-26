// Образец документа в проекте «Песочница»: node app/scripts/demo-sandbox.mjs (сервер должен работать).
// Нужен, чтобы смотреть оформление редактора не на рабочих документах.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // код: mdhub\app
const HOME = path.dirname(ROOT); // экземпляр: mdhub (.env, data, logs, .run, .tmp, dist)
const { port } = JSON.parse(fs.readFileSync(path.join(ROOT, 'mdhub.config.json'), 'utf8'));
const sandbox = path.join(HOME, '.tmp', 'sandbox');
const B = `http://127.0.0.1:${port}`;

const md = `# Пример документа

Обычный абзац с **жирным**, *курсивом*, ~~зачёркнутым~~ и \`кодом\`. Ссылка на [игровой цикл](design/igrovoy_tsikl.md) и на [сайт](https://codemirror.net).

## Списки

- первый пункт
- второй пункт
  - вложенный

1. шаг один
2. шаг два

- [ ] задача открыта
- [x] задача закрыта

> Цитата: текст файла на диске не меняется.

### Таблица

| Моб | Здоровье | Урон |
| --- | --- | --- |
| Дрон | 40 | 6 |
| Страж | 120 | 14 |

\`\`\`lua
local hp = 40
print(hp)
\`\`\`

### Картинка

![Схема из папки img](img/shema.svg)

---

Конец.
`;
const front = `---
title: Пример с шапкой
description: Служебные поля в начале файла
sort_index: 20
---

# Документ с шапкой

Шапка файла свёрнута в одну строку; щелчок по ней показывает поля.

| Параметр | Значение | Примечание |
| :--- | :---: | ---: |
| **Скорость** | 16 | [цикл](design/igrovoy_tsikl.md) |
| \`HP\` | 100 | a \\| b |
`;
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120"><rect width="360" height="120" fill="#221e17"/><rect x="20" y="35" width="100" height="50" rx="5" fill="none" stroke="#59e3e2"/><rect x="240" y="35" width="100" height="50" rx="5" fill="none" stroke="#fdcf82"/><path d="M120 60h120" stroke="#9a917a"/><text x="70" y="65" fill="#e5dbba" font-family="Segoe UI" font-size="13" text-anchor="middle">Хаб</text><text x="290" y="65" fill="#e5dbba" font-family="Segoe UI" font-size="13" text-anchor="middle">Вылазка</text></svg>';
fs.mkdirSync(path.join(sandbox, 'img'), { recursive: true });
fs.writeFileSync(path.join(sandbox, 'primer.md'), md);
fs.writeFileSync(path.join(sandbox, 'shapka.md'), front);
fs.writeFileSync(path.join(sandbox, 'img', 'shema.svg'), svg);
const title = (file, name) => fetch(`${B}/api/title`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MDHub': '1' }, body: JSON.stringify({ project: 'pesochnitsa', path: file, title: name }) });
console.log('названия образцов:', (await title('primer.md', 'Пример оформления')).status, (await title('shapka.md', 'Пример с шапкой')).status);

const page = await fetch(`${B}/`);
console.log('карта импортов в странице:', (await page.text()).includes('type="importmap"'), '| CSP с хешем:', /script-src 'self' 'sha256-/.test(page.headers.get('content-security-policy')));
for (const u of ['/vendor/@codemirror/view/dist/index.js', '/vendor/style-mod/src/style-mod.js', '/vendor/@codemirror/view/package.json', '/vendor/../server/main.mjs']) console.log(u, (await fetch(B + u)).status);
