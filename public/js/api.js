// Обращения к серверу mdhub.

async function call(method, url, body) {
  const headers = method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-MDHub': '1' };
  const res = await fetch(url, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const data = await res.json().catch(() => ({}));
  // сессия на сервере кончилась (режим server) — на страницу входа
  if (res.status === 401 && data.login) { location.replace('/login'); await new Promise(() => {}); }
  if (!res.ok) throw Object.assign(new Error(data.error || `Ошибка ${res.status}`), { status: res.status, data });
  return data;
}
const qs = (o) => new URLSearchParams(o).toString();

const real = {
  projects: () => call('GET', '/api/projects'),
  addProject: (b) => call('POST', '/api/projects', b),
  renameProject: (id, title) => call('POST', '/api/projects/rename', { id, title }),
  removeProject: (id) => call('POST', '/api/projects/remove', { id }),
  tree: (project, all = false) => call('GET', `/api/tree?${qs(all ? { project, all: 1 } : { project })}`),
  file: (project, path) => call('GET', `/api/file?${qs({ project, path })}`),
  search: (project, q) => call('GET', `/api/search?${qs({ project, q })}`),
  stat: (project, path) => call('GET', `/api/stat?${qs({ project, path })}`),
  save: (project, path, content, hash) => call('PUT', '/api/file', { project, path, content, hash }),
  create: (project, dir, title, kind, slug) => call('POST', '/api/create', { project, dir, title, kind, slug }),
  title: (project, path, title) => call('POST', '/api/title', { project, path, title }),
  move: (project, from, toDir, opts = {}) => call('POST', '/api/move', { project, from, toDir, ...opts }),
  remove: (project, path) => call('POST', '/api/delete', { project, path }),
  image: (project, doc, name, data) => call('POST', '/api/image', { project, doc, name, data }),
  replaceImage: (project, path, data) => call('POST', '/api/image/replace', { project, path, data }),
  config: () => call('GET', '/api/config'),
  // окно MDhub для Windows (локально): выбор папки системным окном, файлы, переданные окну из Проводника
  pickFolder: () => call('POST', '/api/pick-folder'),
  inbox: () => call('GET', '/api/inbox'),
  windowState: (maximized) => fetch('/api/window-state', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'X-MDHub': '1' }, body: JSON.stringify({ maximized }) }),
  windowSpell: () => call('GET', '/api/window-spell'),
  spell: (words) => call('POST', '/api/spell', { words }),
  setWindowSpell: (langs) => call('POST', '/api/window-spell', { langs }),
  update: () => call('GET', '/api/update'),
  updateCheck: () => call('POST', '/api/update/check'),
  logout: () => call('POST', '/api/logout'),
  syncStatus: () => call('GET', '/api/sync/status'),
  syncRemotes: () => call('GET', '/api/sync/remotes'),
  syncLink: (project, remote) => call('POST', '/api/sync/link', { project, remote }),
  syncNow: (project) => call('POST', '/api/sync/now', { project }),
  syncDismiss: (project, path) => call('POST', '/api/sync/dismiss', { project, path }),
};

export const api = real;
