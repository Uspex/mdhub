// Builds the "MDhub for Android" APK without Gradle and without downloads, using the Android SDK tools already installed:
// aapt2 (resources and manifest) → javac from the Android Studio JDK → d8 (dex) → aapt add → zipalign → apksigner.
// Usage: node app\android\build.mjs [--install] [--public]   (--install — install on the phone over USB via adb;
// --public — no default server address, for releases/ — built by scripts/release.mjs)
// Output: mdhub\dist\MDhub-<version>.apk. The version comes from git (as for the server): versionCode = commit count.
// Signing key — %USERPROFILE%\.mdhub\android-release.jks (created on the first build, password next to it in .pass);
// outside the project and outside git. Every update needs the same key: Android won't install over with a different one.
// Paths: ANDROID_HOME (default %LOCALAPPDATA%\Android\Sdk), JAVA_HOME (default: the JDK bundled with Android Studio).
// Default server address — MDHUB_ANDROID_SERVER from the instance .env (or --env <file>, or an environment variable).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { versionInfo } from '../server/version.mjs';
import { envFile, parseEnv } from '../server/env.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));   // mdhub\app\android
const APP = path.dirname(HERE), HOME = path.dirname(APP);
const BUILD = path.join(HOME, '.tmp', 'android-build'), DIST = path.join(HOME, 'dist');
const MIN_SDK = 26, TARGET_SDK = 36;
const fail = (msg) => { console.error(`✘ ${msg}`); process.exit(1); };

// ---------- tools ----------
const SDK = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
const latest = (dir, re) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((d) => re.test(d)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).pop() : null);
const btVer = latest(path.join(SDK, 'build-tools'), /^\d/);
if (!btVer) fail(`No Android SDK build-tools in ${SDK}. Install them with Android Studio (SDK Manager) or set ANDROID_HOME.`);
const BT = path.join(SDK, 'build-tools', btVer);
const platform = fs.existsSync(path.join(SDK, 'platforms', `android-${TARGET_SDK}`)) ? `android-${TARGET_SDK}` : latest(path.join(SDK, 'platforms'), /^android-\d+$/);
if (!platform) fail(`No Android platform in ${SDK}\\platforms.`);
const ANDROID_JAR = path.join(SDK, 'platforms', platform, 'android.jar');
const JDK = process.env.JAVA_HOME || 'C:\\Program Files\\Android\\Android Studio\\jbr';
const exe = (p) => (process.platform === 'win32' ? `${p}.exe` : p);
const bat = (p) => (process.platform === 'win32' ? `${p}.bat` : p);
const JAVAC = path.join(JDK, 'bin', exe('javac')), KEYTOOL = path.join(JDK, 'bin', exe('keytool'));
if (!fs.existsSync(JAVAC)) fail(`No javac in ${JDK}. Set JAVA_HOME (JDK 17+).`);

// .bat (d8, apksigner) — explicitly through cmd, quoting arguments that contain spaces
const qa = (a) => (/[\s"]/.test(a) ? `"${a}"` : a);
function run(bin, args, opts = {}) {
  const o = { encoding: 'utf8', cwd: opts.cwd, env: { ...process.env, JAVA_HOME: JDK } };
  const r = bin.endsWith('.bat')
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[bin, ...args].map(qa).join(' ')}"`], { ...o, windowsVerbatimArguments: true })
    : spawnSync(bin, args, o);
  if (r.status !== 0) fail(`${path.basename(bin)} ${args.slice(0, 3).join(' ')}…\n${(r.stderr || r.stdout || r.error?.message || '').trim()}`);
  return r.stdout;
}

// ---------- version ----------
const v = versionInfo(APP, { fresh: true });
const code = Number(String(v.version).split('.').pop()) || 1;
console.log(`MDhub for Android ${v.version} (versionCode ${code}) · build ${v.build}${v.dirty ? ' · uncommitted changes' : ''}`);
console.log(`SDK: build-tools ${btVer}, ${platform}; JDK: ${JDK}`);

// ---------- build ----------
fs.rmSync(BUILD, { recursive: true, force: true });
for (const d of ['gen', 'classes', 'dex']) fs.mkdirSync(path.join(BUILD, d), { recursive: true });
const AAPT2 = path.join(BT, exe('aapt2')), AAPT = path.join(BT, exe('aapt'));
// language of the app's own screens — MDHUB_ANDROID_LANG (environment or .env): en (default), ru, auto (phone language)
let uiLang = process.env.MDHUB_ANDROID_LANG;
if (uiLang === undefined) { try { uiLang = parseEnv(fs.readFileSync(envFile(), 'utf8')).MDHUB_ANDROID_LANG; } catch { /* no .env */ } }
uiLang = String(uiLang || 'en').trim().toLowerCase();
if (!['en', 'ru', 'auto'].includes(uiLang)) fail(`MDHUB_ANDROID_LANG: en, ru or auto expected, not "${uiLang}".`);
const RES = path.join(BUILD, 'res');
fs.cpSync(path.join(HERE, 'res'), RES, { recursive: true });
if (uiLang === 'ru') fs.copyFileSync(path.join(RES, 'values-ru', 'strings.xml'), path.join(RES, 'values', 'strings.xml'));
if (uiLang !== 'auto') fs.rmSync(path.join(RES, 'values-ru'), { recursive: true, force: true });
console.log(`App screens language: ${uiLang}`);
run(AAPT2, ['compile', '--dir', RES, '-o', path.join(BUILD, 'res.zip')]);
const base = path.join(BUILD, 'base.apk');
run(AAPT2, ['link', '-I', ANDROID_JAR, '--manifest', path.join(HERE, 'AndroidManifest.xml'), '-o', base,
  '--java', path.join(BUILD, 'gen'), '--version-code', String(code), '--version-name', v.version,
  '--min-sdk-version', String(MIN_SDK), '--target-sdk-version', String(TARGET_SDK), path.join(BUILD, 'res.zip')]);

const sources = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.java')) sources.push(p); } };
// default server address: from the environment or .env, https:// only
// --public — a build for everyone (releases/): no default address, whatever .env says
let server = process.argv.includes('--public') ? '' : process.env.MDHUB_ANDROID_SERVER;
if (server === undefined) { try { server = parseEnv(fs.readFileSync(envFile(), 'utf8')).MDHUB_ANDROID_SERVER; } catch { /* no .env */ } }
server = String(server ?? '').trim().replace(/\/+$/, '');
if (server && !/^https:\/\/[^\s/"\\]+$/i.test(server)) fail(`MDHUB_ANDROID_SERVER: an address like https://mdhub.example.com expected, not "${server}".`);
console.log(`Default server: ${server || 'none (the user enters it)'}`);
const genPkg = path.join(BUILD, 'gen', 'app', 'mdhub', 'android');
fs.mkdirSync(genPkg, { recursive: true });
fs.writeFileSync(path.join(genPkg, 'Defaults.java'), `package app.mdhub.android;\n\n/** Generated by android/build.mjs from MDHUB_ANDROID_SERVER. */\nfinal class Defaults {\n    static final String SERVER = "${server}";\n}\n`);
walk(path.join(HERE, 'src')); walk(path.join(BUILD, 'gen'));
run(JAVAC, ['--release', '11', '-encoding', 'UTF-8', '-Xlint:-options', '-classpath', ANDROID_JAR, '-d', path.join(BUILD, 'classes'), ...sources]);

const classes = [];
const walkC = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walkC(p); else if (p.endsWith('.class')) classes.push(p); } };
walkC(path.join(BUILD, 'classes'));
run(path.join(BT, bat('d8')), ['--release', '--min-api', String(MIN_SDK), '--lib', ANDROID_JAR, '--output', path.join(BUILD, 'dex'), ...classes]);
run(AAPT, ['add', base, 'classes.dex'], { cwd: path.join(BUILD, 'dex') });

const aligned = path.join(BUILD, 'aligned.apk');
run(path.join(BT, exe('zipalign')), ['-p', '-f', '4', base, aligned]);

// ---------- signing ----------
const KEYDIR = path.join(os.homedir(), '.mdhub'), KS = path.join(KEYDIR, 'android-release.jks'), PASSF = path.join(KEYDIR, 'android-release.pass');
if (!fs.existsSync(KS)) {
  fs.mkdirSync(KEYDIR, { recursive: true });
  const pass = crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync(PASSF, pass + '\n', { mode: 0o600 });
  run(KEYTOOL, ['-genkeypair', '-keystore', KS, '-storetype', 'PKCS12', '-alias', 'mdhub', '-keyalg', 'RSA', '-keysize', '3072',
    '-validity', '36500', '-storepass', pass, '-keypass', pass, '-dname', 'CN=MDhub']);
  console.log(`Signing key created: ${KS} (password in ${PASSF}). Keep it: without it the app cannot be updated in place.`);
}
const pass = fs.readFileSync(PASSF, 'utf8').trim();
fs.mkdirSync(DIST, { recursive: true });
const apk = path.join(DIST, `MDhub-${v.version}${process.argv.includes('--public') ? '-public' : ''}.apk`);
run(path.join(BT, bat('apksigner')), ['sign', '--ks', KS, '--ks-key-alias', 'mdhub', '--ks-pass', `pass:${pass}`, '--key-pass', `pass:${pass}`, '--out', apk, aligned]);
run(path.join(BT, bat('apksigner')), ['verify', apk]);
fs.rmSync(`${apk}.idsig`, { force: true });
const mb = (fs.statSync(apk).size / 1024).toFixed(0);
console.log(`Done: ${apk} (${mb} KB)`);

if (process.argv.includes('--install')) {
  const adb = path.join(SDK, 'platform-tools', exe('adb'));
  const r = spawnSync(adb, ['install', '-r', apk], { encoding: 'utf8' });
  console.log(r.status === 0 ? 'Installed on the phone.' : `adb install failed: ${(r.stderr || r.stdout).trim()}\nIs the phone connected over USB with USB debugging enabled? (adb devices)`);
}
