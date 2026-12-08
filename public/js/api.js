// Requests to the mdhub server. Every request carries the interface language (X-MDHub-Lang) — server messages come back in it.
import { t, lang } from './i18n.js';

async function call(method, url, body) {
  const headers = method === 'GET' ? { 'X-MDHub-Lang': lang } : { 'Content-Type': 'application/json', 'X-MDHub': '1', 'X-MDHub-Lang': lang };
  const res = await fetch(url, { method, headers, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const data = await res.json().catch(() => ({}));
  // the server session expired (server mode) — go to the login page
  if (res.status === 401 && data.login) { location.replace('/login'); await new Promise(() => {}); }
  if (!res.ok) throw Object.assign(new Error(data.error || t('Error {status}', { status: res.status })), { status: res.status, data });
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
  create: (project, dir, title, kind, slug, format) => call('POST', '/api/create', { project, dir, title, kind, slug, format }),
  title: (project, path, title) => call('POST', '/api/title', { project, path, title }),
  move: (project, from, toDir, opts = {}) => call('POST', '/api/move', { project, from, toDir, ...opts }),
  copy: (project, from, toDir, opts = {}) => call('POST', '/api/copy', { project, from, toDir, ...opts }),
  remove: (project, path) => call('POST', '/api/delete', { project, path }),
  ownImages: (project, path) => call('GET', `/api/delete/images?${qs({ project, path })}`),
  favorites: (project, paths) => call('POST', '/api/favorites', { project, paths }),
  trash: (project) => call('GET', `/api/trash?${qs({ project })}`),
  trashPreview: (project, id) => call('GET', `/api/trash/preview?${qs({ project, id })}`),
  trashRestore: (project, id) => call('POST', '/api/trash/restore', { project, id }),
  trashDelete: (project, ids) => call('POST', '/api/trash/delete', { project, ids }),
  trashEmpty: (project) => call('POST', '/api/trash/empty', { project }),
  image: (project, doc, name, data) => call('POST', '/api/image', { project, doc, name, data }),
  upload: (project, path, data, dir = false) => call('POST', '/api/upload', { project, path, data, dir }),
  uploadExisting: (project, paths) => call('POST', '/api/upload/existing', { project, paths }),
  replaceImage: (project, path, data) => call('POST', '/api/image/replace', { project, path, data }),
  config: () => call('GET', '/api/config'),
  setServerLang: (lang) => call('POST', '/api/lang', { lang }),
  // MDhub window for Windows (local): folder picker via the system dialog, files passed to the window from Explorer
  pickFolder: () => call('POST', '/api/pick-folder'),
  // files without a project (task 60, the «Файлы» list): open by the full path, the list, the picker, dropped files
  openFile: (path) => call('POST', '/api/open-file', { path }),
  pickFile: () => call('POST', '/api/pick-file'),
  locate: (files) => call('POST', '/api/locate', { files }),
  looseAdd: (path) => call('POST', '/api/loose/add', { path }),
  looseRemove: (path) => call('POST', '/api/loose/remove', { path }),
  looseProject: (path) => call('POST', '/api/loose/project', { path }),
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
  syncPublish: (project, title, slug) => call('POST', '/api/sync/publish', { project, title, slug }),
  syncAdopt: (remote, title, root) => call('POST', '/api/sync/adopt', { remote, title, root }),
  syncIgnore: (remote) => call('POST', '/api/sync/ignore', { remote }),
  syncOffered: (remotes) => call('POST', '/api/sync/offered', { remotes }),
  syncDeletions: (project, action, paths) => call('POST', '/api/sync/deletions', { project, action, paths }),
  syncConflict: (project, path, action, content) => call('POST', '/api/sync/conflict', { project, path, action, content }),
  syncPreview: (project, path) => call('GET', `/api/sync/preview?${qs({ project, path })}`),
  syncNow: (project) => call('POST', '/api/sync/now', { project }),
  syncDismiss: (project, path) => call('POST', '/api/sync/dismiss', { project, path }),
};

export const api = real;
