// Prebuilt binaries into the repository: node app/scripts/release.mjs [--dirty] [--readme-only]
// Builds the APK (android/build.mjs --public — without a default server address) and MDhub.exe (windows/build.mjs), puts
// them into releases/android/MDhub.apk and releases/windows/MDhub.exe, build details into releases/release.json, and from
// those writes releases/README.md (in English, with links to the docs/ guides). --readme-only — just rewrite the README
// from release.json without building. Builds run on Windows only (csc.exe from .NET Framework builds the exe, the Android
// SDK builds the APK). The build version comes from git at build time, so in the commit with releases/ the number is one
// less than the commit's own number.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { versionInfo } from '../server/version.mjs';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOME = path.dirname(APP);
const REL = path.join(APP, 'releases');
const INFO = path.join(REL, 'release.json');
const fail = (msg) => { console.error(`✘ ${msg}`); process.exit(1); };

const FILES = [
  { name: 'android/MDhub.apk', what: 'Android 8.0+', guide: 'android' },
  { name: 'windows/MDhub.exe', what: 'Windows 10/11 app window', guide: 'windows' },
];

function readme(info) {
  const row = (f) => {
    const g = FILES.find((x) => x.name === f.name);
    return `| [\`${f.name}\`](${f.name}) | ${g.what} | ${f.size} | \`${f.sha}\` | [EN](../docs/${g.guide}.md) · [RU](../docs/ru/${g.guide}.md) |`;
  };
  return `# MDhub builds

Built by \`scripts/release.mjs\` on ${info.date} from version **${info.version}** (build \`${info.build}\`${info.dirty ? ', with uncommitted changes' : ''}).

| File | For | Size | sha256 | How to install |
|---|---|---|---|---|
${info.files.map(row).join('\n')}

- **Android** — a shell over MDhub on your server: install the APK, enter your server address (\`https://…\`) on first
  launch. Server setup: [docs/server.md](../docs/server.md) · [Russian](../docs/ru/server.md).
- **Windows** — the MDhub window over MDhub on your computer; needs Node.js 20+ and the cloned repository. Install with
  \`node windows\\build.mjs --install --prebuilt\`.

To build them yourself — [docs/development.md](../docs/development.md) · [Russian](../docs/ru/development.md).
`;
}

if (!process.argv.includes('--readme-only')) {
  if (process.platform !== 'win32') fail('Builds run on Windows only.');
  const v = versionInfo(APP, { fresh: true });
  if (v.dirty && !process.argv.includes('--dirty')) {
    console.log(`! app has uncommitted changes: the build would be labelled ${v.version} · ${v.build}, though the code is newer.`);
    console.log('  Commit and build again; to build anyway, pass --dirty.');
    process.exit(1);
  }
  const node = (script, args) => {
    const r = spawnSync(process.execPath, [path.join(APP, script), ...args], { stdio: 'inherit' });
    if (r.status !== 0) fail(`${script} failed.`);
  };
  console.log('== Android');
  // the public APK speaks the phone language (its own screens exist in English and Russian); MDHUB_ANDROID_LANG overrides
  process.env.MDHUB_ANDROID_LANG ??= 'auto';
  node('android/build.mjs', ['--public']);
  console.log('== Windows');
  node('windows/build.mjs', []);
  const src = { 'android/MDhub.apk': path.join(HOME, 'dist', `MDhub-${v.version}-public.apk`), 'windows/MDhub.exe': path.join(HOME, 'dist', 'windows', 'MDhub.exe') };
  const files = FILES.map((f) => {
    if (!fs.existsSync(src[f.name])) fail(`Missing ${src[f.name]}`);
    const dst = path.join(REL, ...f.name.split('/'));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src[f.name], dst);
    const data = fs.readFileSync(dst);
    return { name: f.name, size: `${Math.max(1, Math.round(data.length / 1024))} KB`, sha: crypto.createHash('sha256').update(data).digest('hex') };
  });
  const now = new Date();
  const date = [now.getDate(), now.getMonth() + 1].map((n) => String(n).padStart(2, '0')).join('-') + `-${now.getFullYear()}`;
  fs.writeFileSync(INFO, JSON.stringify({ version: v.version, build: v.build, dirty: !!v.dirty, date, files }, null, 2) + '\n');
}

if (!fs.existsSync(INFO)) fail(`Missing ${INFO}: build first with node scripts/release.mjs`);
const info = JSON.parse(fs.readFileSync(INFO, 'utf8'));
fs.writeFileSync(path.join(REL, 'README.md'), readme(info));
console.log(`\nDone: ${REL} — ${info.version} · ${info.build}`);
for (const f of info.files) console.log(`  ${f.name}  ${f.size}  ${f.sha}`);
