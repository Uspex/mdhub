// Страница входа (режим server): пароль из .env сервера, при успехе сервер ставит cookie сессии.
const form = document.getElementById('login'), pw = document.getElementById('pw');
const err = document.getElementById('err'), ok = document.getElementById('ok');

form.onsubmit = async (e) => {
  e.preventDefault();
  ok.disabled = true; err.textContent = '';
  try {
    const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MDHub': '1' }, body: JSON.stringify({ password: pw.value }) });
    if (res.ok) { location.replace('/'); return; }
    const data = await res.json().catch(() => ({}));
    err.textContent = data.error || `Ошибка ${res.status}`;
    if (data.wait) setTimeout(() => { ok.disabled = false; err.textContent = ''; }, data.wait * 1000);
    else ok.disabled = false;
    pw.select();
  } catch {
    err.textContent = 'Сервер недоступен.';
    ok.disabled = false;
  }
};
