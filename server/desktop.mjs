// Окно MDhub для Windows (локальный режим): открыть .md из Проводника, выбрать папку системным окном, передать файл
// уже открытому окну. На VPS (режим server) ничего из этого нет.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { HubError } from './store.mjs';

/** Языки словаря, которые можно выбрать для окна MDhub (коды Edge; тот же список — `SPELL_LANGS` в public\js\settings.js). */
export const SPELL_LANGS = ['ru', 'en-US', 'uk', 'de'];

// папки, имя которых плохо подходит для названия проекта: берётся имя папки выше (MyProject\docs → MyProject)
const GENERIC = new Set(['docs', 'doc', 'documentation', 'wiki', 'notes', 'kb', 'md', 'документы', 'заметки']);
const kbTitle = (dir) => { try { return String(JSON.parse(fs.readFileSync(path.join(dir, '.kb.json'), 'utf8')).title ?? '').trim(); } catch { return ''; } };
const inside = (root, p) => { const rel = path.relative(root, p); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };

/** Название проекта для папки: из её .kb.json, иначе имя папки (у «docs» и подобных — имя папки выше). */
export function folderTitle(dir) {
  const own = kbTitle(dir);
  if (own) return own;
  const name = path.basename(dir) || dir;
  return GENERIC.has(name.toLowerCase()) && path.basename(path.dirname(dir)) ? path.basename(path.dirname(dir)) : name;
}

/**
 * Корень проекта для файла вне подключённых папок: папка файла, а если над ней тоже папки mdhub (с .kb.json) — самая
 * верхняя из них (файл из глубины базы знаний подключает её целиком, а не одну подпапку).
 */
export function projectRootFor(file) {
  let root = path.dirname(file);
  while (path.dirname(root) !== root && fs.existsSync(path.join(path.dirname(root), '.kb.json'))) root = path.dirname(root);
  return root;
}

/**
 * deps: { settings, loadProjects, addProject, home } — из main.mjs.
 * Возвращает маршруты API и признак pickFolder для /api/config.
 */
export function createDesktop({ settings, loadProjects, addProject, home }) {
  const enabled = settings.mode !== 'server' && process.platform === 'win32';
  const exe = path.join(home, 'dist', 'windows', 'MDhub.exe');
  const inbox = []; // файлы для уже открытого окна: { project, file, added, at }
  let picking = null;

  /** Файл или папка с диска → проект (подключается, если ещё нет) и путь файла в нём. */
  function openPath(p) {
    if (!enabled) throw new HubError(404, 'Нет такого метода.');
    p = path.resolve(String(p ?? ''));
    if (!fs.existsSync(p)) throw new HubError(404, `Нет такого файла: ${p}`);
    const dir = fs.statSync(p).isDirectory();
    if (!dir && path.extname(p).toLowerCase() !== '.md') throw new HubError(400, `MDhub открывает файлы .md и папки, а это ${path.basename(p)}.`);
    let proj = loadProjects().filter((x) => inside(x.root, p)).sort((a, b) => b.root.length - a.root.length)[0];
    let added = false;
    if (!proj) {
      const root = dir ? p : projectRootFor(p);
      proj = addProject({ title: folderTitle(root), root });
      added = true;
    }
    return { project: proj.id, title: proj.title, file: dir ? null : path.relative(proj.root, p).split(path.sep).join('/'), added };
  }

  /** Системное окно выбора папки (MDhub.exe --pick-folder): путь или null — отмена. */
  function pick(start) {
    return new Promise((resolve, reject) => {
      // windowsHide не ставим: со скрытым запуском Windows прячет и само окно выбора
      execFile(exe, ['--pick-folder', start ?? ''], { encoding: 'utf8' }, (err, out) => {
        if (!err) return resolve(out.trim() || null);
        if (err.code === 1) return resolve(null);
        reject(new HubError(500, `Окно выбора папки не открылось: ${err.message}`));
      });
    });
  }

  // развёрнуто ли окно MDhub: окно сообщает само, ctl.mjs при запуске добавляет --start-maximized. Edge помнит место и
  // размер окна сам, но «развёрнуто» у окна --app теряет (открывалось на пол-экрана), поэтому это храним мы
  const stateFile = path.join(settings.data, 'window.json');
  const readState = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } };
  const writeState = (part) => {
    const st = { ...readState(), ...part };
    fs.mkdirSync(settings.data, { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(st) + '\n');
    return st;
  };
  const spellLangs = () => readState().spellLangs ?? ['ru', 'en-US'];
  /** Неверные слова и варианты — от MDhub.exe --spell (словари Windows). */
  function checkSpelling(words) {
    return new Promise((resolve, reject) => {
      if (!words.length) return resolve({ langs: spellLangs(), bad: {} });
      const p = spawn(exe, ['--spell', spellLangs().join(',')], { windowsHide: true });
      let out = '', err = '';
      const timer = setTimeout(() => p.kill(), 30_000);
      p.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
      p.stderr.setEncoding('utf8').on('data', (d) => { err += d; });
      p.on('error', (e) => { clearTimeout(timer); reject(new HubError(500, `Проверка орфографии не запустилась: ${e.message}`)); });
      p.on('close', (code) => {
        clearTimeout(timer);
        const lines = out.split(/\r?\n/), langs = (lines[0]?.split('\t')[1] ?? '').split(',').filter(Boolean);
        if (code === 3) return reject(new HubError(400, `В Windows нет словарей для языков: ${spellLangs().join(', ')}. Добавьте язык в параметрах Windows («Время и язык → Язык»).`));
        if (code !== 0) return reject(new HubError(500, `Проверка орфографии не удалась (код ${code}). ${err.trim()}`));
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
    // языки словаря орфографии (окно «Настройки»): ими проверяет кнопка «Орфография» (POST /api/spell), а ctl.mjs пишет
    // их в профиль Edge окна при его запуске
    'GET /api/window-spell': () => ({ langs: spellLangs() }),
    // проверка орфографии словарями Windows (MDhub.exe --spell): { words } → { langs, bad: { слово: [варианты] } }
    'POST /api/spell': async (q, b) => {
      if (!fs.existsSync(exe)) throw new HubError(404, 'Проверка орфографии — в MDhub для Windows: соберите MDhub.exe (node app\\windows\\build.mjs).');
      const words = [...new Set((Array.isArray(b.words) ? b.words : []).map(String).filter((w) => w.length > 1 && w.length <= 60 && !/[\s|]/.test(w)))];
      if (words.length > 20000) throw new HubError(400, 'Слишком много слов за раз.');
      return checkSpelling(words);
    },
    'POST /api/window-spell': (q, b) => {
      const langs = Array.isArray(b.langs) ? SPELL_LANGS.filter((c) => b.langs.includes(c)) : [];
      if (!langs.length) throw new HubError(400, 'Нужен хотя бы один язык словаря');
      return { langs: writeState({ spellLangs: langs }).spellLangs };
    },
    'POST /api/open-path': (q, b) => {
      const r = openPath(b.path);
      if (b.deliver) { inbox.push({ ...r, at: Date.now() }); inbox.splice(0, inbox.length - 20); }
      return r;
    },
    // открытое окно забирает переданные ему файлы (при получении фокуса и раз в несколько секунд)
    'GET /api/inbox': () => {
      const fresh = inbox.filter((x) => Date.now() - x.at < 120_000);
      inbox.length = 0;
      return { items: fresh.map(({ project, file, added, title }) => ({ project, file, added, title })) };
    },
    'POST /api/pick-folder': async () => {
      if (!enabled || !fs.existsSync(exe)) throw new HubError(404, 'Выбор папки окном — только в окне MDhub для Windows.');
      if (picking) throw new HubError(409, 'Окно выбора папки уже открыто.');
      const known = loadProjects();
      const start = known.length ? path.dirname(known[known.length - 1].root) : process.env.USERPROFILE;
      let root;
      picking = true;
      try { root = await pick(start); } finally { picking = null; }
      if (!root) return { path: null };
      const proj = known.find((x) => x.root.toLowerCase() === path.resolve(root).toLowerCase());
      return { path: root, title: folderTitle(root), project: proj?.id ?? null };
    },
  };
  return { routes: enabled ? routes : {}, pickFolder: () => enabled && fs.existsSync(exe), spell: () => enabled && fs.existsSync(exe) };
}
