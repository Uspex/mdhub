// MDhub window for Windows (local mode): open .md from Explorer, pick a folder via the system dialog, pass a file to an
// already open window. None of this exists on the VPS (mode server).
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { HubError } from './store.mjs';
import { reqLang } from './i18n.mjs';

/** Dictionary languages selectable for the MDhub window (Edge codes; the same list — `SPELL_LANGS` in
 * public\js\settings.js). */
export const SPELL_LANGS = ['ru', 'en-US', 'uk', 'de'];

// folders whose name is a poor project title: the parent folder name is used instead (MyProject\docs → MyProject)
const GENERIC = new Set(['docs', 'doc', 'documentation', 'wiki', 'notes', 'kb', 'md', 'документы', 'заметки']); // i18n-ok — folder names on disk
const kbTitle = (dir) => { try { return String(JSON.parse(fs.readFileSync(path.join(dir, '.kb.json'), 'utf8')).title ?? '').trim(); } catch { return ''; } };
const inside = (root, p) => { const rel = path.relative(root, p); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

/** Project title for a folder: from its .kb.json, otherwise the folder name (for «docs» and the like — the parent
 * folder name). */
export function folderTitle(dir) {
  const own = kbTitle(dir);
  if (own) return own;
  const name = path.basename(dir) || dir;
  return GENERIC.has(name.toLowerCase()) && path.basename(path.dirname(dir)) ? path.basename(path.dirname(dir)) : name;
}

/**
 * Project root for a file outside connected folders: the file's folder, or, if there are mdhub folders (with .kb.json)
 * above it, the topmost of them (a file deep in a knowledge base connects the whole base, not a single subfolder).
 */
export function projectRootFor(file) {
  let root = path.dirname(file);
  while (path.dirname(root) !== root && fs.existsSync(path.join(path.dirname(root), '.kb.json'))) root = path.dirname(root);
  return root;
}

/**
 * deps: { settings, loadProjects, addProject, home } — from main.mjs.
 * Returns the API routes and the pickFolder flag for /api/config.
 */
export function createDesktop({ settings, loadProjects, addProject, home }) {
  const enabled = settings.mode !== 'server' && process.platform === 'win32';
  const exe = path.join(home, 'dist', 'windows', 'MDhub.exe');
  const inbox = []; // files for the already open window: { project, file, added, at }
  let picking = null;

  /** File or folder from disk → project (connected if not yet) and the file's path within it. */
  function openPath(p) {
    if (!enabled) throw new HubError(404, 'No such method.');
    p = path.resolve(String(p ?? ''));
    if (!fs.existsSync(p)) throw new HubError(404, 'No such file: {path}', undefined, { path: p });
    const dir = fs.statSync(p).isDirectory();
    if (!dir && path.extname(p).toLowerCase() !== '.md') throw new HubError(400, 'MDhub opens .md files and folders, and this is {name}.', undefined, { name: path.basename(p) });
    let proj = loadProjects().filter((x) => inside(x.root, p)).sort((a, b) => b.root.length - a.root.length)[0];
    let added = false;
    if (!proj) {
      const root = dir ? p : projectRootFor(p);
      proj = addProject({ title: folderTitle(root), root });
      added = true;
    }
    return { project: proj.id, title: proj.title, file: dir ? null : path.relative(proj.root, p).split(path.sep).join('/'), added };
  }

  /** System folder picker (MDhub.exe --pick-folder): a path, or null — cancelled. lang — the editor's language for the
   * picker title and button (MDhub.exe takes MDHUB_LANG from the environment before the instance .env). */
  function pick(start, lang) {
    return new Promise((resolve, reject) => {
      // windowsHide is not set: with a hidden launch Windows hides the picker dialog itself too
      execFile(exe, ['--pick-folder', start ?? ''], { encoding: 'utf8', env: { ...process.env, MDHUB_LANG: lang } }, (err, out) => {
        if (!err) return resolve(out.trim() || null);
        if (err.code === 1) return resolve(null);
        reject(new HubError(500, 'The folder picker did not open: {error}', undefined, { error: err.message }));
      });
    });
  }

  // whether the MDhub window is maximized: the window reports it itself, ctl.mjs adds --start-maximized on launch. Edge
  // remembers the window position and size on its own, but loses "maximized" for an --app window (it opened at half
  // screen), so we store it
  const stateFile = path.join(settings.data, 'window.json');
  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  const writeState = (part) => {
    const st = { ...readState(), ...part };
    fs.mkdirSync(settings.data, { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(st) + '\n');
    return st;
  };
  const spellLangs = () => readState().spellLangs ?? ['ru', 'en-US'];
  /** Misspelled words and suggestions — from MDhub.exe --spell (Windows dictionaries). */
  function checkSpelling(words) {
    return new Promise((resolve, reject) => {
      if (!words.length) return resolve({ langs: spellLangs(), bad: {} });
      const p = spawn(exe, ['--spell', spellLangs().join(',')], { windowsHide: true });
      let out = '', err = '';
      const timer = setTimeout(() => p.kill(), 30_000);
      p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
      p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
      p.on('error', (e) => { clearTimeout(timer); reject(new HubError(500, 'The spell check did not start: {error}', undefined, { error: e.message })); });
      p.on('close', (code) => {
        clearTimeout(timer);
        const lines = out.split(/\r?\n/), langs = (lines[0]?.split('\t')[1] ?? '').split(',').filter(Boolean);
        if (code === 3) return reject(new HubError(400, 'Windows has no dictionaries for the languages: {langs}. Add the language in Windows settings ("Time & language → Language").', undefined, { langs: spellLangs().join(', ') }));
        if (code !== 0) return reject(new HubError(500, 'The spell check failed (code {code}). {details}', undefined, { code, details: err.trim() }));
        const bad = {};
        for (const l of lines.slice(1)) { const [w, s] = l.split('\t'); if (w) bad[w] = s ? s.split('|').filter(Boolean) : []; }
        resolve({ langs, bad });
      });
      p.stdin.end(words.join('\n'), 'utf8');
    });
  }
  const routes = {
    'GET /api/window-state': () => ({ maximized: false, ...readState() }),
    'POST /api/window-state': (q, b) => writeState({ maximized: b.maximized === true }),
    // spell-check dictionary languages («Настройки» / "Settings" dialog): the «Орфография» ("Spelling") button checks with
    // them (POST /api/spell), and ctl.mjs writes them into the window's Edge profile when launching it
    'GET /api/window-spell': () => ({ langs: spellLangs() }),
    // spell check with Windows dictionaries (MDhub.exe --spell): { words } → { langs, bad: { word: [suggestions] } }
    'POST /api/spell': async (q, b) => {
      if (!fs.existsSync(exe)) throw new HubError(404, 'Spell check is available in MDhub for Windows: build MDhub.exe (node app\\windows\\build.mjs).');
      const words = [...new Set((Array.isArray(b.words) ? b.words : []).map(String).filter((w) => w.length > 1 && w.length <= 60 && !/[\s|]/.test(w)))];
      if (words.length > 20000) throw new HubError(400, 'Too many words at once.');
      return checkSpelling(words);
    },
    'POST /api/window-spell': (q, b) => {
      const langs = Array.isArray(b.langs) ? SPELL_LANGS.filter((c) => b.langs.includes(c)) : [];
      if (!langs.length) throw new HubError(400, 'At least one dictionary language is required');
      return { langs: writeState({ spellLangs: langs }).spellLangs };
    },
    'POST /api/open-path': (q, b) => {
      const r = openPath(b.path);
      if (b.deliver) { inbox.push({ ...r, at: Date.now() }); inbox.splice(0, inbox.length - 20); }
      return r;
    },
    // the open window picks up files passed to it (on focus and every few seconds)
    'GET /api/inbox': () => {
      const fresh = inbox.filter((x) => Date.now() - x.at < 120_000);
      inbox.length = 0;
      return { items: fresh.map(({ project, file, added, title }) => ({ project, file, added, title })) };
    },
    'POST /api/pick-folder': async (q, b, req) => {
      if (!enabled || !fs.existsSync(exe)) throw new HubError(404, 'The folder picker is only available in the MDhub window for Windows.');
      if (picking) throw new HubError(409, 'The folder picker is already open.');
      const known = loadProjects();
      const start = known.length ? path.dirname(known[known.length - 1].root) : process.env.USERPROFILE;
      let root;
      picking = true;
      try { root = await pick(start, reqLang(req)); } finally { picking = null; }
      if (!root) return { path: null };
      const proj = known.find((x) => x.root.toLowerCase() === path.resolve(root).toLowerCase());
      return { path: root, title: folderTitle(root), project: proj?.id ?? null };
    },
  };
  return { routes: enabled ? routes : {}, pickFolder: () => enabled && fs.existsSync(exe), spell: () => enabled && fs.existsSync(exe) };
}
