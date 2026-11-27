// mdhub instance settings from the .env file (secrets and everything that distinguishes the PC from the VPS). No
// external packages. File: the path from --env <file> or MDHUB_ENV, otherwise mdhub\.env (instance root, not app\).
// Process environment variables take precedence over the file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { translate, pickLang, LANGS } from '../public/js/shared/i18n.js';

// APP — code (mdhub\app: server, public, node_modules, mdhub.config.json); HOME — instance (mdhub: .env, data, logs,
// .run, .tmp). Same on the VPS: /var/www/<domain>/app — code, next to it .env, data, projects, logs.
export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = path.dirname(APP);

/** Parsing .env: KEY=VALUE, # — comment, the value may be wrapped in "" or ''. */
export function parseEnv(text) {
  const out = {};
  for (const raw of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"') && v.length > 1) || (v.startsWith("'") && v.endsWith("'") && v.length > 1)) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

/**
 * Set KEY=value in an env file without touching the rest: the first uncommented KEY line is replaced (later duplicates
 * removed), otherwise the line is appended; a missing file is created. Line endings stay as in the file.
 */
export function setEnvValue(file, key, value) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const re = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`);
  const lines = text ? text.split(/\r?\n/) : [];
  let done = false;
  const out = lines.filter((line) => { if (!re.test(line)) return true; if (done) return false; done = true; return true; })
    .map((line) => (re.test(line) ? `${key}=${value}` : line));
  if (!done) { if (out.length && out[out.length - 1] === '') out.pop(); out.push(`${key}=${value}`, ''); }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out.join(eol));
}

export function envFile(argv = process.argv) {
  const i = argv.indexOf('--env');
  const p = i !== -1 ? argv[i + 1] : process.env.MDHUB_ENV;
  return p ? path.resolve(p) : path.join(HOME, '.env');
}

/** All instance settings. */
export function loadSettings(argv = process.argv) {
  const file = envFile(argv);
  let fromFile = {};
  try { fromFile = parseEnv(fs.readFileSync(file, 'utf8')); } catch (e) {
    // the file with the language is not read yet — the language only from the process environment, otherwise English
    if (e.code !== 'ENOENT' || argv.includes('--env') || process.env.MDHUB_ENV) {
      const envLang = pickLang(process.env.MDHUB_LANG);
      throw new Error(translate(envLang, 'Could not read the settings file {file}: {error}', { file, error: e.message }));
    }
  }
  const env = { ...fromFile, ...pick(process.env) };
  // MDHUB_LANG — language of texts that can't take it from the editor: logs, console, update state, MDhub.exe windows
  const lang = String(env.MDHUB_LANG || 'en').trim().toLowerCase();
  if (!LANGS.includes(lang)) throw new Error(`MDHUB_LANG: expected ${LANGS.join(' or ')}, not "${env.MDHUB_LANG}".`); // the language is unknown — English
  const t = (text, params) => translate(lang, text, params);
  const config = JSON.parse(fs.readFileSync(path.join(APP, 'mdhub.config.json'), 'utf8'));
  const base = path.dirname(file);
  const abs = (p) => (path.isAbsolute(p) ? p : path.resolve(base, p));
  const mode = (env.MDHUB_MODE || 'local').toLowerCase();
  if (mode !== 'local' && mode !== 'server') throw new Error(t('MDHUB_MODE: expected local or server, not "{value}".', { value: env.MDHUB_MODE }));
  const port = Number(env.MDHUB_PORT || config.port);
  const data = env.MDHUB_DATA ? abs(env.MDHUB_DATA) : path.join(HOME, 'data');
  const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
  const s = {
    file, exists: Object.keys(fromFile).length > 0, version: config.version, mode, port, lang, langSet: Boolean(env.MDHUB_LANG),
    listen: env.MDHUB_LISTEN || '127.0.0.1',
    hosts: list(env.MDHUB_HOSTS).length ? list(env.MDHUB_HOSTS) : [`127.0.0.1:${port}`, `localhost:${port}`],
    data,
    registry: env.MDHUB_REGISTRY ? abs(env.MDHUB_REGISTRY) : path.join(data, 'projects.json'),
    // server: new projects from the browser are created here, one folder per project (the browser sends only its slug);
    // by default — projects next to .env (on the VPS: <site>/projects)
    projectsDir: abs(env.MDHUB_PROJECTS_DIR || 'projects'),
    password: env.MDHUB_PASSWORD || '',
    cookieSecure: env.MDHUB_COOKIE_SECURE ? env.MDHUB_COOKIE_SECURE !== '0' : mode === 'server',
    trustProxy: env.MDHUB_TRUST_PROXY === '1',
    sessionDays: Number(env.MDHUB_SESSION_DAYS || 30),
    // server: device tokens «name:token,name:token»
    deviceTokens: Object.fromEntries(list(env.MDHUB_SYNC_TOKENS).map((x) => {
      const i = x.indexOf(':');
      return i > 0 ? [x.slice(i + 1).trim(), x.slice(0, i).trim()] : [x, 'device'];
    })),
    // PC: where to sync to
    syncUrl: (env.MDHUB_SYNC_URL || '').replace(/\/+$/, ''),
    syncToken: env.MDHUB_SYNC_TOKEN || '',
    syncInterval: Math.max(5, Number(env.MDHUB_SYNC_INTERVAL) || 10), // empty or not a number — 10 s
  };
  if (s.mode === 'server') {
    if (s.password.length < 8) throw new Error(t('Server mode: set MDHUB_PASSWORD of at least 8 characters in {file}.', { file }));
    for (const token of Object.keys(s.deviceTokens)) if (token.length < 24) throw new Error(t('MDHUB_SYNC_TOKENS: a device token is shorter than 24 characters.'));
  }
  return s;
}

const pick = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => k.startsWith('MDHUB_') && k !== 'MDHUB_ENV'));
