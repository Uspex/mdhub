// Мелкие помощники DOM: создание элементов, меню, уведомления, подсказки.
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
export const $ = (sel) => document.querySelector(sel);

export function toast(text, isError = false) {
  const el = h('div', { class: `toast${isError ? ' err' : ''}`, text });
  $('#toasts').append(el);
  setTimeout(() => el.remove(), isError ? 7000 : 3500);
}

let menuEl = null;
export function closeMenu() { menuEl?.remove(); menuEl = null; }
/** items: [{label, run, danger}] или '-' для разделителя. */
export function showMenu(x, y, items) {
  closeMenu();
  menuEl = h('div', { class: 'menu' }, items.map((it) => (it === '-' ? h('div', { class: 'sep' })
    : !it.run ? h('div', { class: `info${it.warn ? ' warn' : ''}`, text: it.label }) // строка-сведения, не кнопка
      : h('div', { class: `item${it.danger ? ' danger' : ''}`, text: it.label, onclick: () => { closeMenu(); it.run(); } }))));
  document.body.append(menuEl);
  const r = menuEl.getBoundingClientRect();
  menuEl.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  menuEl.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
}
addEventListener('pointerdown', (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
addEventListener('blur', closeMenu);

// подсказки по наведению: атрибут data-tip
// после касания пальцем браузер шлёт mouseover — подсказка повисла бы над нажатой кнопкой; на касание её не показываем
let tipEl = null, tipTimer = 0, touchAt = 0;
addEventListener('touchstart', () => { touchAt = Date.now(); }, { capture: true, passive: true });
addEventListener('mouseover', (e) => {
  const t = e.target.closest?.('[data-tip]');
  clearTimeout(tipTimer); tipEl?.remove(); tipEl = null;
  if (!t || Date.now() - touchAt < 1500) return;
  tipTimer = setTimeout(() => {
    tipEl = h('div', { class: 'tip', text: t.dataset.tip });
    document.body.append(tipEl);
    const r = t.getBoundingClientRect(), tr = tipEl.getBoundingClientRect();
    tipEl.style.left = `${Math.max(4, Math.min(r.left, innerWidth - tr.width - 4))}px`;
    tipEl.style.top = `${r.bottom + 6 + tr.height > innerHeight ? r.top - tr.height - 6 : r.bottom + 6}px`;
  }, 500);
});
addEventListener('pointerdown', () => { clearTimeout(tipTimer); tipEl?.remove(); tipEl = null; }, true);
