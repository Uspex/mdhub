// Номера версий mdhub «X.Y.Z» — общий код сервера, сборки и клиента.

/** Сравнение номеров: -1, 0, 1. */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0), pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Следующий номер: последняя часть +1. */
export function bumpPatch(v) {
  const p = String(v).split('.');
  p[p.length - 1] = String((parseInt(p.at(-1), 10) || 0) + 1);
  return p.join('.');
}

/** Как версия сервера соотносится со своей: { level: 'same'|'old'|'new'|'diff'|'unknown', text }. */
export function compareBuilds(self, server) {
  if (!server) return null;
  if (!server.version || !server.build) return { level: 'unknown', text: 'на сервере MDhub без номера версии — обновите его' };
  if (server.build === self.build) return { level: 'same', text: 'та же версия' };
  const c = compareVersions(server.version, self.version);
  if (c < 0) return { level: 'old', text: 'сервер устарел' };
  if (c > 0) return { level: 'new', text: 'на сервере новее — обновите MDhub на ПК' };
  return { level: 'diff', text: 'номер тот же, код другой — соберите новую версию' };
}
