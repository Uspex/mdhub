// Окно MDhub для Windows: сборка MDhub.exe и установка для текущего пользователя (без прав администратора).
//   node app\windows\build.mjs                 — собрать dist\windows\MDhub.exe (компилятор .NET Framework из Windows)
//   node app\windows\build.mjs --install       — собрать и установить: ярлыки в «Пуске» и на рабочем столе, MDhub в
//                                               «Открыть с помощью» для .md, автозапуск сервера при входе в Windows
//   node app\windows\build.mjs --install --no-autostart — то же без автозапуска
//   node app\windows\build.mjs --install --prebuilt     — не собирать, а взять готовый app\releases\windows\MDhub.exe
//                                               (так же, если компилятора csc.exe нет)
//   node app\windows\build.mjs --uninstall     — убрать ярлыки, сопоставление и автозапуск (exe и данные остаются)
// Всё пишется в HKCU и папки пользователя. Окно — Edge в режиме приложения (app\scripts\ctl.mjs window).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url)); // mdhub\app\windows
const HOME = path.resolve(DIR, '..', '..'); // экземпляр mdhub
const OUT = path.join(HOME, 'dist', 'windows');
const EXE = path.join(OUT, 'MDhub.exe');
const args = process.argv.slice(2);
const has = (a) => args.includes(a);
const run = (file, argv) => execFileSync(file, argv, { encoding: 'utf8', windowsHide: true });

function csc() {
  const root = process.env.WINDIR || 'C:\\Windows';
  for (const fw of ['Framework64', 'Framework']) {
    const p = path.join(root, 'Microsoft.NET', fw, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Не найден компилятор .NET Framework 4 (csc.exe) в %WINDIR%\\Microsoft.NET.');
}

// готовая сборка из репозитория (releases/windows/MDhub.exe, её обновляет scripts/release.mjs)
const PREBUILT = path.join(DIR, '..', 'releases', 'windows', 'MDhub.exe');
function hasCsc() { try { csc(); return true; } catch { return false; } }

function build() {
  fs.mkdirSync(OUT, { recursive: true });
  if (has('--prebuilt') || !hasCsc()) {
    if (!fs.existsSync(PREBUILT)) throw new Error(`Нет готовой сборки ${PREBUILT}${hasCsc() ? '' : ' и компилятора .NET Framework 4 (csc.exe)'}.`);
    try { fs.copyFileSync(PREBUILT, EXE); } catch (e) { throw new Error(e.code === 'EBUSY' || e.code === 'EPERM' ? 'MDhub.exe занят — закройте его и повторите.' : e.message); }
    console.log(`Готовая сборка: ${PREBUILT} → ${EXE}`);
    return;
  }
  try {
    run(csc(), ['/nologo', '/target:winexe', '/optimize+', `/out:${EXE}`, `/win32icon:${path.join(DIR, 'mdhub.ico')}`,
      `/win32manifest:${path.join(DIR, 'MDhub.manifest')}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', path.join(DIR, 'MDhub.cs'), path.join(DIR, 'Spell.cs')]);
  } catch (e) {
    if (e.code === 'EBUSY' || /being used|используется/i.test(String(e.stdout) + e.message)) throw new Error('MDhub.exe занят — закройте его и соберите снова.');
    throw new Error(`Сборка не удалась:\n${e.stdout || e.message}`);
  }
  console.log(`Собрано: ${EXE} (${Math.round(fs.statSync(EXE).size / 1024)} КБ)`);
}

// ---------- установка ----------
const KEY = 'HKCU\\Software\\Classes';
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const reg = (...a) => run('reg', [...a, '/f']);
const regDel = (...a) => { try { reg('delete', ...a); } catch { /* уже нет */ } };
const ps = (script) => run('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]);
const psq = (s) => `'${s.replace(/'/g, "''")}'`;
const folders = () => JSON.parse(ps("[Console]::OutputEncoding=[Text.Encoding]::UTF8; @{ programs=[Environment]::GetFolderPath('Programs'); desktop=[Environment]::GetFolderPath('Desktop') } | ConvertTo-Json"));
const links = () => { const f = folders(); return [path.join(f.programs, 'MDhub.lnk'), path.join(f.desktop, 'MDhub.lnk')]; };

function install() {
  const q = `"${EXE}"`;
  // ярлыки: «Пуск» и рабочий стол
  for (const lnk of links()) {
    ps(`$s = (New-Object -ComObject WScript.Shell).CreateShortcut(${psq(lnk)}); $s.TargetPath = ${psq(EXE)}; $s.WorkingDirectory = ${psq(HOME)}; $s.IconLocation = ${psq(EXE + ',0')}; $s.Description = 'MDhub — база знаний в md-файлах'; $s.Save()`);
    console.log(`Ярлык: ${lnk}`);
  }
  // «Открыть с помощью → MDhub» для .md: свой тип файла и программа; выбрать MDhub по умолчанию Windows даёт только самому
  // пользователю (Открыть с помощью → Выбрать другое приложение → MDhub → Всегда)
  reg('add', `${KEY}\\MDhub.md`, '/ve', '/d', 'Документ Markdown');
  reg('add', `${KEY}\\MDhub.md`, '/v', 'FriendlyTypeName', '/d', 'Документ Markdown');
  reg('add', `${KEY}\\MDhub.md\\DefaultIcon`, '/ve', '/d', `${EXE},0`);
  reg('add', `${KEY}\\MDhub.md\\shell\\open`, '/v', 'FriendlyAppName', '/d', 'MDhub');
  reg('add', `${KEY}\\MDhub.md\\shell\\open\\command`, '/ve', '/d', `${q} "%1"`);
  reg('add', `${KEY}\\.md\\OpenWithProgids`, '/v', 'MDhub.md', '/d', '');
  reg('add', `${KEY}\\Applications\\MDhub.exe`, '/v', 'FriendlyAppName', '/d', 'MDhub');
  reg('add', `${KEY}\\Applications\\MDhub.exe\\shell\\open\\command`, '/ve', '/d', `${q} "%1"`);
  reg('add', `${KEY}\\Applications\\MDhub.exe\\SupportedTypes`, '/v', '.md', '/d', '');
  console.log('«Открыть с помощью → MDhub» для .md: есть');
  if (has('--no-autostart')) { regDel(RUN, '/v', 'MDhub'); console.log('Автозапуск: выключен'); } else {
    reg('add', RUN, '/v', 'MDhub', '/d', `${q} --server`);
    console.log('Автозапуск сервера при входе в Windows: есть');
  }
  run(EXE, ['--assoc-changed']);
}

function uninstall() {
  for (const lnk of links()) if (fs.existsSync(lnk)) { fs.rmSync(lnk); console.log(`Убран ярлык: ${lnk}`); }
  regDel(`${KEY}\\.md\\OpenWithProgids`, '/v', 'MDhub.md');
  regDel(`${KEY}\\MDhub.md`);
  regDel(`${KEY}\\Applications\\MDhub.exe`);
  regDel(RUN, '/v', 'MDhub');
  if (fs.existsSync(EXE)) run(EXE, ['--assoc-changed']);
  console.log('Сопоставление .md и автозапуск убраны. MDhub.exe и данные остались.');
}

try {
  if (process.platform !== 'win32') throw new Error('Окно MDhub — только для Windows.');
  if (has('--uninstall')) uninstall();
  else { build(); if (has('--install')) install(); }
} catch (e) { console.log(e.message); process.exitCode = 1; }
