// Login page (server mode): password from the server's .env; on success the server sets the session cookie.
import { t, lang, setLang, applyDom, LANGS } from './i18n.js';

const form = document.getElementById('login'), pw = document.getElementById('pw');
const err = document.getElementById('err'), ok = document.getElementById('ok');
applyDom();

// EN / RU switch under the button
const box = document.getElementById('lang');
for (const l of LANGS) {
  const a = document.createElement('a');
  a.textContent = l.toUpperCase();
  a.className = l === lang ? 'on' : '';
  a.onclick = () => setLang(l);
  box.append(a);
}

form.onsubmit = async (e) => {
  e.preventDefault();
  ok.disabled = true; err.textContent = '';
  try {
    const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MDHub': '1', 'X-MDHub-Lang': lang }, body: JSON.stringify({ password: pw.value }) });
    if (res.ok) { location.replace('/'); return; }
    const data = await res.json().catch(() => ({}));
    err.textContent = data.error || t('Error {status}', { status: res.status });
    if (data.wait) setTimeout(() => { ok.disabled = false; err.textContent = ''; }, data.wait * 1000);
    else ok.disabled = false;
    pw.select();
  } catch {
    err.textContent = t('The server is unavailable.');
    ok.disabled = false;
  }
};
