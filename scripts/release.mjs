// Готовые сборки в репозиторий: node app/scripts/release.mjs
// Собирает APK (android/build.mjs --public — без адреса сервера по умолчанию) и MDhub.exe (windows/build.mjs) и кладёт их в
// releases/android/MDhub.apk и releases/windows/MDhub.exe, а версии, размеры и sha256 — в releases/README.md.
// Только на Windows (exe собирает csc.exe из .NET Framework, APK — Android SDK). После — закоммитить releases/.
// Версия сборки — из git на момент сборки, поэтому в коммите с releases/ номер на один меньше номера самого коммита.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { versionInfo } from '../server/version.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = path.dirname(APP);
const REL = path.join(APP, 'releases');
const fail = (msg) => { console.error(`✘ ${msg}`); process.exit(1); };
if (process.platform !== 'win32') fail('Сборки делаются на Windows.');

const v = versionInfo(APP, { fresh: true });
if (v.dirty && !process.argv.includes('--dirty')) {
  console.log(`! В app есть правки не в git — сборка будет помечена как ${v.version} · ${v.build}, хотя код новее.`);
  console.log('  Лучше закоммитить и собрать снова; собрать всё равно — --dirty.');
  process.exit(1);
}
const node = (script, args) => {
  const r = spawnSync(process.execPath, [path.join(APP, script), ...args], { stdio: 'inherit' });
  if (r.status !== 0) fail(`${script} не собрался.`);
};

console.log('== Android');
node('android/build.mjs', ['--public']);
const apkSrc = path.join(HOME, 'dist', `MDhub-${v.version}-public.apk`);
if (!fs.existsSync(apkSrc)) fail(`Нет ${apkSrc}`);
console.log('== Windows');
node('windows/build.mjs', []);
const exeSrc = path.join(HOME, 'dist', 'windows', 'MDhub.exe');

const out = [
  { name: 'android/MDhub.apk', src: apkSrc, what: 'Android 8+ (APK)' },
  { name: 'windows/MDhub.exe', src: exeSrc, what: 'Windows 10/11 (окно MDhub)' },
];
for (const f of out) {
  const dst = path.join(REL, ...f.name.split('/'));
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(f.src, dst);
  const data = fs.readFileSync(dst);
  f.size = `${Math.max(1, Math.round(data.length / 1024))} КБ`;
  f.sha = crypto.createHash('sha256').update(data).digest('hex');
}

const date = new Date().toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\./g, '-');
const readme = `# Готовые сборки MDhub

Собраны \`scripts/release.mjs\` ${date} из версии **${v.version}** (сборка \`${v.build}\`${v.dirty ? ', с правками не в git' : ''}).

| Файл | Для чего | Размер | sha256 |
|---|---|---|---|
${out.map((f) => `| [\`${f.name}\`](${f.name}) | ${f.what} | ${f.size} | \`${f.sha}\` |`).join('\n')}

## Android

Приложение — оболочка над MDhub на вашем сервере: само ничего не хранит, всё приходит с сервера (как его поставить —
[\`deploy/README.md\`](../deploy/README.md)). Скачайте \`MDhub.apk\` на телефон, откройте и разрешите установку из этого
источника. При первом запуске введите адрес сервера (\`https://…\`), затем — пароль входа MDhub.

Адрес меняется ярлыком «Сменить сервер» (долгое нажатие на значок приложения). Обновление — поставить новый APK поверх.

## Windows

\`MDhub.exe\` — окно MDhub (Edge в режиме приложения) над MDhub на этом компьютере. Нужен Node.js 20+ и клон репозитория
(\`git clone … mdhub/app\`, см. [README](../README.md)); exe ищет папку MDhub выше себя и работает прямо отсюда. Ярлыки,
MDhub в «Открыть с помощью» для \`.md\` и автозапуск:

\`\`\`powershell
node app\\windows\\build.mjs --install --prebuilt     # --no-autostart — без автозапуска, --uninstall — убрать
\`\`\`

\`--prebuilt\` копирует этот exe в \`mdhub\\dist\\windows\` и ставит оттуда; без него установщик соберёт exe сам
компилятором .NET Framework, который есть в Windows.

## Собрать самому

\`node android/build.mjs\` (Android SDK, JDK из Android Studio) и \`node windows/build.mjs\` — см. README. Эти файлы
обновляет \`node scripts/release.mjs\`.
`;
fs.writeFileSync(path.join(REL, 'README.md'), readme);
console.log(`\nГотово: ${REL}`);
for (const f of out) console.log(`  ${f.name}  ${f.size}  ${f.sha}`);
