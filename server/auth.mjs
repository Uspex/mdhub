// mdhub login in mode server: the owner's password from .env (MDHUB_PASSWORD), session — a signed cookie.
// The signature depends on the password: change the password in .env and all previous sessions become invalid.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const COOKIE = 'mdhub_session';
const MAX_FAILS = 5;

export function createAuth(settings) {
  // signing key: the instance's random secret (data\session.key) + password
  const keyFile = path.join(settings.data, 'session.key');
  let secret;
  try { secret = fs.readFileSync(keyFile); } catch {
    secret = crypto.randomBytes(32);
    fs.mkdirSync(settings.data, { recursive: true });
    fs.writeFileSync(keyFile, secret, { mode: 0o600 });
  }
  const pwSalt = crypto.randomBytes(16);
  const pwHash = crypto.scryptSync(settings.password, pwSalt, 32);
  const signKey = crypto.createHmac('sha256', secret).update(settings.password).digest();
  const sign = (s) => crypto.createHmac('sha256', signKey).update(s).digest('base64url');
  const fails = new Map(); // ip → { n, until }

  const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);

  function issue() {
    const exp = Date.now() + settings.sessionDays * 86400e3;
    const body = `${exp}.${crypto.randomBytes(9).toString('base64url')}`;
    const attrs = [`${COOKIE}=${body}.${sign(body)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${settings.sessionDays * 86400}`];
    if (settings.cookieSecure) attrs.push('Secure');
    return attrs.join('; ');
  }
  function clear() {
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${settings.cookieSecure ? '; Secure' : ''}`;
  }
  function valid(req) {
    const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='));
    if (!raw) return false;
    const v = raw.slice(COOKIE.length + 1);
    const i = v.lastIndexOf('.');
    if (i < 0) return false;
    const body = v.slice(0, i), sig = Buffer.from(v.slice(i + 1));
    if (!eq(sig, Buffer.from(sign(body)))) return false;
    return Number(body.split('.')[0]) > Date.now();
  }
  function ip(req) {
    if (settings.trustProxy) {
      const f = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
      if (f) return f;
    }
    return req.socket.remoteAddress || '?';
  }
  /** Password check with attempt limiting: 5 failures — a pause, twice as long with each next one. */
  function login(req, password) {
    const who = ip(req), now = Date.now();
    const f = fails.get(who);
    if (f && f.until > now) return { ok: false, wait: Math.ceil((f.until - now) / 1000) };
    const ok = eq(crypto.scryptSync(String(password ?? ''), pwSalt, 32), pwHash);
    if (ok) { fails.delete(who); return { ok: true, cookie: issue() }; }
    const n = (f?.n ?? 0) + 1;
    const until = n >= MAX_FAILS ? now + Math.min(3600, 30 * 2 ** (n - MAX_FAILS)) * 1000 : 0;
    fails.set(who, { n, until });
    return { ok: false, wait: until ? Math.ceil((until - now) / 1000) : 0 };
  }
  /** Device token for sync (header Authorization: Bearer …) → device name or null. */
  function device(req) {
    const m = /^Bearer\s+(\S+)$/.exec(req.headers.authorization || '');
    if (!m) return null;
    const got = Buffer.from(m[1]);
    for (const [token, name] of Object.entries(settings.deviceTokens)) if (eq(got, Buffer.from(token))) return name;
    return null;
  }
  return { valid, login, clear, device };
}
