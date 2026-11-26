// Настройки экземпляра mdhub из файла .env (секреты и всё, что отличает ПК от VPS). Без внешних пакетов.
// Файл: путь из --env <файл> или MDHUB_ENV, иначе mdhub\.env (корень экземпляра, не app\). Переменные окружения процесса главнее файла.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// APP — код (mdhub\app: server, public, node_modules, mdhub.config.json); HOME — экземпляр (mdhub: .env, data, logs,
// .run, .tmp). На VPS так же: /var/www/<домен>/app — код, рядом .env, data, projects, logs.
export const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const HOME = path.dirname(APP);

/** Разбор .env: KEY=VALUE, # — комментарий, значение можно взять в "" или ''. */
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

export function envFile(argv = process.argv) {
  const i = argv.indexOf('--env');
  const p = i !== -1 ? argv[i + 1] : process.env.MDHUB_ENV;
  return p ? path.resolve(p) : path.join(HOME, '.env');
}

/** Все настройки экземпляра. */
export function loadSettings(argv = process.argv) {
  const file = envFile(argv);
  let fromFile = {};
  try { fromFile = parseEnv(fs.readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT' || argv.includes('--env') || process.env.MDHUB_ENV) throw new Error(`Не прочитать файл настроек ${file}: ${e.message}`);
  }
  const env = { ...fromFile, ...pick(process.env) };
  const config = JSON.parse(fs.readFileSync(path.join(APP, 'mdhub.config.json'), 'utf8'));
  const base = path.dirname(file);
  const abs = (p) => (path.isAbsolute(p) ? p : path.resolve(base, p));
  const mode = (env.MDHUB_MODE || 'local').toLowerCase();
  if (mode !== 'local' && mode !== 'server') throw new Error(`MDHUB_MODE: ожидается local или server, а не «${env.MDHUB_MODE}».`);
  const port = Number(env.MDHUB_PORT || config.port);
  const data = env.MDHUB_DATA ? abs(env.MDHUB_DATA) : path.join(HOME, 'data');
  const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
  const s = {
    file, exists: Object.keys(fromFile).length > 0, version: config.version, mode, port,
    listen: env.MDHUB_LISTEN || '127.0.0.1',
    hosts: list(env.MDHUB_HOSTS).length ? list(env.MDHUB_HOSTS) : [`127.0.0.1:${port}`, `localhost:${port}`],
    data,
    registry: env.MDHUB_REGISTRY ? abs(env.MDHUB_REGISTRY) : path.join(data, 'projects.json'),
    password: env.MDHUB_PASSWORD || '',
    cookieSecure: env.MDHUB_COOKIE_SECURE ? env.MDHUB_COOKIE_SECURE !== '0' : mode === 'server',
    trustProxy: env.MDHUB_TRUST_PROXY === '1',
    sessionDays: Number(env.MDHUB_SESSION_DAYS || 30),
    // сервер: токены устройств «имя:токен,имя:токен»
    deviceTokens: Object.fromEntries(list(env.MDHUB_SYNC_TOKENS).map((x) => {
      const i = x.indexOf(':');
      return i > 0 ? [x.slice(i + 1).trim(), x.slice(0, i).trim()] : [x, 'device'];
    })),
    // ПК: куда синхронизироваться
    syncUrl: (env.MDHUB_SYNC_URL || '').replace(/\/+$/, ''),
    syncToken: env.MDHUB_SYNC_TOKEN || '',
    syncInterval: Math.max(5, Number(env.MDHUB_SYNC_INTERVAL || 15)),
  };
  if (s.mode === 'server') {
    if (s.password.length < 8) throw new Error(`Режим server: задайте MDHUB_PASSWORD не короче 8 символов в ${file}.`);
    for (const t of Object.keys(s.deviceTokens)) if (t.length < 24) throw new Error('MDHUB_SYNC_TOKENS: токен устройства короче 24 символов.');
  }
  return s;
}

const pick = (e) => Object.fromEntries(Object.entries(e).filter(([k]) => k.startsWith('MDHUB_') && k !== 'MDHUB_ENV'));
