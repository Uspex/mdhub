// MDhub window for Windows: builds MDhub.exe and installs it for the current user (no administrator rights).
//   node app\windows\build.mjs                 — build dist\windows\MDhub.exe (with the .NET Framework compiler shipped in Windows)
//   node app\windows\build.mjs --install       — build and install: Start menu and desktop shortcuts, MDhub in
//                                               "Open with" for .md, .json, .canvas and images, server autostart at
//                                               Windows sign-in
//   node app\windows\build.mjs --install --no-autostart — the same without autostart
//   node app\windows\build.mjs --install --prebuilt     — don't build, take the ready app\releases\windows\MDhub.exe
//                                               (also when the csc.exe compiler is missing)
//   node app\windows\build.mjs --uninstall     — remove shortcuts, file association and autostart (exe and data stay)
// Everything goes to HKCU and the user's folders. The window is Edge in app mode (app\scripts\ctl.mjs window).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url)); // mdhub\app\windows
const HOME = path.resolve(DIR, '..', '..'); // mdhub instance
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
  throw new Error('.NET Framework 4 compiler (csc.exe) not found in %WINDIR%\\Microsoft.NET.');
}

// prebuilt exe from the repository (releases/windows/MDhub.exe, updated by scripts/release.mjs)
const PREBUILT = path.join(DIR, '..', 'releases', 'windows', 'MDhub.exe');
function hasCsc() { try { csc(); return true; } catch { return false; } }

function build() {
  fs.mkdirSync(OUT, { recursive: true });
  if (has('--prebuilt') || !hasCsc()) {
    if (!fs.existsSync(PREBUILT)) throw new Error(`No prebuilt ${PREBUILT}${hasCsc() ? '' : ' and no .NET Framework 4 compiler (csc.exe)'}.`);
    try { fs.copyFileSync(PREBUILT, EXE); } catch (e) { throw new Error(e.code === 'EBUSY' || e.code === 'EPERM' ? 'MDhub.exe is in use: close it and try again.' : e.message); }
    console.log(`Prebuilt: ${PREBUILT} → ${EXE}`);
    return;
  }
  try {
    run(csc(), ['/nologo', '/target:winexe', '/optimize+', `/out:${EXE}`, `/win32icon:${path.join(DIR, 'mdhub.ico')}`,
      `/win32manifest:${path.join(DIR, 'MDhub.manifest')}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Core.dll', '/r:Microsoft.CSharp.dll', path.join(DIR, 'MDhub.cs'), path.join(DIR, 'Spell.cs')]);
  } catch (e) {
    if (e.code === 'EBUSY' || /being used|используется/i.test(String(e.stdout) + e.message)) throw new Error('MDhub.exe is in use: close it and build again.');
    throw new Error(`Build failed:\n${e.stdout || e.message}`);
  }
  console.log(`Built: ${EXE} (${Math.round(fs.statSync(EXE).size / 1024)} KB)`);
}

// ---------- install ----------
const KEY = 'HKCU\\Software\\Classes';
const OPEN_WITH = ['.md', '.json', '.canvas', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'];
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const reg = (...a) => run('reg', [...a, '/f']);
const regDel = (...a) => { try { reg('delete', ...a); } catch { /* already gone */ } };
const ps = (script) => run('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]);
const psq = (s) => `'${s.replace(/'/g, "''")}'`;
const folders = () => JSON.parse(ps("[Console]::OutputEncoding=[Text.Encoding]::UTF8; @{ programs=[Environment]::GetFolderPath('Programs'); desktop=[Environment]::GetFolderPath('Desktop') } | ConvertTo-Json"));
const links = () => { const f = folders(); return [path.join(f.programs, 'MDhub.lnk'), path.join(f.desktop, 'MDhub.lnk')]; };

function install() {
  const q = `"${EXE}"`;
  // shortcuts: Start menu and desktop
  for (const lnk of links()) {
    ps(`$s = (New-Object -ComObject WScript.Shell).CreateShortcut(${psq(lnk)}); $s.TargetPath = ${psq(EXE)}; $s.WorkingDirectory = ${psq(HOME)}; $s.IconLocation = ${psq(EXE + ',0')}; $s.Description = 'MDhub: a knowledge base in md files'; $s.Save()`);
    console.log(`Shortcut: ${lnk}`);
  }
  // "Open with → MDhub" for .md: our own file type and application; Windows lets only the user make MDhub the default
  // (Open with → Choose another app → MDhub → Always)
  reg('add', `${KEY}\\MDhub.md`, '/ve', '/d', 'Markdown document');
  reg('add', `${KEY}\\MDhub.md`, '/v', 'FriendlyTypeName', '/d', 'Markdown document');
  reg('add', `${KEY}\\MDhub.md\\DefaultIcon`, '/ve', '/d', `${EXE},0`);
  reg('add', `${KEY}\\MDhub.md\\shell\\open`, '/v', 'FriendlyAppName', '/d', 'MDhub');
  reg('add', `${KEY}\\MDhub.md\\shell\\open\\command`, '/ve', '/d', `${q} "%1"`);
  reg('add', `${KEY}\\.md\\OpenWithProgids`, '/v', 'MDhub.md', '/d', '');
  reg('add', `${KEY}\\Applications\\MDhub.exe`, '/v', 'FriendlyAppName', '/d', 'MDhub');
  reg('add', `${KEY}\\Applications\\MDhub.exe\\shell\\open\\command`, '/ve', '/d', `${q} "%1"`);
  // the other files MDhub opens (outside the projects — the «Файлы» list): MDhub in their "Open with" list too
  for (const ext of OPEN_WITH) reg('add', `${KEY}\\Applications\\MDhub.exe\\SupportedTypes`, '/v', ext, '/d', '');
  console.log(`"Open with → MDhub" for ${OPEN_WITH.join(', ')}: on`);
  if (has('--no-autostart')) { regDel(RUN, '/v', 'MDhub'); console.log('Autostart: off'); } else {
    reg('add', RUN, '/v', 'MDhub', '/d', `${q} --server`);
    console.log('Server autostart at Windows sign-in: on');
  }
  run(EXE, ['--assoc-changed']);
}

function uninstall() {
  for (const lnk of links()) if (fs.existsSync(lnk)) { fs.rmSync(lnk); console.log(`Shortcut removed: ${lnk}`); }
  regDel(`${KEY}\\.md\\OpenWithProgids`, '/v', 'MDhub.md');
  regDel(`${KEY}\\MDhub.md`);
  regDel(`${KEY}\\Applications\\MDhub.exe`);
  regDel(RUN, '/v', 'MDhub');
  if (fs.existsSync(EXE)) run(EXE, ['--assoc-changed']);
  console.log('.md association and autostart removed. MDhub.exe and data are kept.');
}

try {
  if (process.platform !== 'win32') throw new Error('The MDhub window is for Windows only.');
  if (has('--uninstall')) uninstall();
  else { build(); if (has('--install')) install(); }
} catch (e) { console.log(e.message); process.exitCode = 1; }
