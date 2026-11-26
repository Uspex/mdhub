// Interface translation checks (EN source strings, Russian dictionary in public/js/shared/locales/ru/):
//   node scripts/i18n-check.mjs leftovers [file ...]   string/template literals with Cyrillic outside comments
//                                                       (default: all client and server code)
//   node scripts/i18n-check.mjs keys [--unused]        every t()/tn()/tr()/trN()/translate*()/HubError()/bad() key and
//                                                       data-i18n* value has a Russian translation; plural keys map to
//                                                       arrays; duplicate keys across locale parts with different values
// Lines marked `// i18n-ok` are skipped by leftovers (deliberate Russian: keyboard layouts, language names, folder names…).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { parser } = await import(pathToFileURL(path.join(APP, 'node_modules/@lezer/javascript/dist/index.js')).href);
const CYR = /[Ѐ-ӿ]/;
const walk = (d) => fs.readdirSync(path.join(APP, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
const ALL = [...walk('public/js'), ...walk('server'), 'scripts/ctl.mjs', 'deploy/update.mjs'].filter((f) => /\.(m?js)$/.test(f) && !f.includes('/locales/'));

function literals(file) {
  const text = fs.readFileSync(path.join(APP, file), 'utf8');
  const out = [];
  parser.parse(text).iterate({ enter: (n) => {
    if (n.type.name === 'String' || n.type.name === 'TemplateString') {
      const v = text.slice(n.from, n.to);
      const line = text.slice(0, n.from).split('\n').length;
      const lineText = text.split('\n')[line - 1];
      out.push({ v, line, ok: lineText.includes('i18n-ok') });
      return false;
    }
  } });
  return out;
}

/** Comments blanked out (same length, newlines kept) — so examples in comments are not taken for keys. */
function noComments(text) {
  let out = text;
  parser.parse(text).iterate({ enter: (n) => { if (n.type.name === 'LineComment' || n.type.name === 'BlockComment') { out = out.slice(0, n.from) + text.slice(n.from, n.to).replace(/[^\n]/g, ' ') + out.slice(n.to); return false; } } });
  return out;
}

const mode = process.argv[2];
if (mode === 'leftovers') {
  const files = process.argv.length > 3 ? process.argv.slice(3) : ALL;
  let n = 0;
  for (const f of files) for (const l of literals(f)) if (CYR.test(l.v) && !l.ok) { n++; console.log(`${f}:${l.line}  ${l.v.slice(0, 110)}`); }
  console.log(`\nCyrillic literals left: ${n}`);
  process.exitCode = n ? 1 : 0;
} else if (mode === 'keys') {
  const dir = path.join(APP, 'public/js/shared/locales/ru');
  const dict = {}, seen = {};
  let dup = 0;
  for (const f of fs.readdirSync(dir).filter((x) => x !== 'index.js')) {
    const part = (await import(pathToFileURL(path.join(dir, f)).href + `?t=${Date.now()}`)).default;
    for (const [k, v] of Object.entries(part)) {
      if (k in dict && JSON.stringify(dict[k]) !== JSON.stringify(v)) { dup++; console.log(`≠ duplicate key with another value: "${k}" — ${seen[k]} vs ${f}`); }
      dict[k] = v; seen[k] = f;
    }
  }
  const used = new Map();
  const add = (k, where, plural) => { if (!used.has(k)) used.set(k, { where, plural }); };
  for (const f of ALL) {
    const text = noComments(fs.readFileSync(path.join(APP, f), 'utf8'));
    const lit = String.raw`'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|\x60((?:[^\x60\\]|\\.)*)\x60`;
    for (const m of text.matchAll(new RegExp(String.raw`\b(?:t|tr|trSrv|translate)\(\s*(?:[\w.]+\s*,\s*)?(?:${lit})`, 'g'))) {
      // translate(lang, …) / tr(req, …) have a first non-literal argument — the regex skips one identifier argument
      add((m[1] ?? m[2] ?? m[3]).replace(/\\'/g, "'").replace(/\\"/g, '"'), `${f}:${text.slice(0, m.index).split('\n').length}`, false);
    }
    // server templates (new HubError(status, '…'), bad('…')) and texts returned for translation elsewhere (text: '…')
    for (const m of text.matchAll(new RegExp(String.raw`(?:\bHubError\(\s*\d+\s*,\s*|\bbad\(\s*|\btext:\s*)(?:${lit})`, 'g'))) {
      const k = m[1] ?? m[2] ?? m[3];
      if (m[0].startsWith('text') && f !== 'public/js/shared/version.js') continue; // text: '…' is a key only there
      if (!CYR.test(k)) add(k.replace(/\\'/g, "'").replace(/\\\\/g, '\\'), `${f}:${text.slice(0, m.index).split('\n').length}`, false);
    }
    for (const m of text.matchAll(new RegExp(String.raw`\b(?:tn|trN|translateN)\(\s*(?:[\w.]+\s*,\s*)?[^,]+,\s*(?:${lit})\s*,\s*(?:${lit})`, 'g'))) {
      add((m[4] ?? m[5] ?? m[6]).replace(/\\'/g, "'"), `${f}:${text.slice(0, m.index).split('\n').length}`, true);
    }
  }
  for (const f of ['public/index.html', 'public/login.html']) {
    const text = fs.readFileSync(path.join(APP, f), 'utf8');
    for (const m of text.matchAll(/data-i18n(?:-tip|-label|-ph|-title|-doc)?="([^"]+)"/g)) add(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&'), f, false);
  }
  let missing = 0, badPlural = 0;
  for (const [k, { where, plural }] of used) {
    if (k.includes('${')) continue; // template with code inside — can't be checked statically
    if (!(k in dict)) { missing++; console.log(`✘ no Russian for "${k}"  (${where})`); continue; }
    if (plural && !Array.isArray(dict[k])) { badPlural++; console.log(`✘ plural key needs an array of 3 forms: "${k}"  (${where})`); }
  }
  const unused = Object.keys(dict).filter((k) => !used.has(k));
  console.log(`\nkeys used: ${used.size} · missing: ${missing} · bad plural: ${badPlural} · duplicates: ${dup} · unused dictionary keys: ${unused.length}`);
  if (process.argv.includes('--unused')) for (const k of unused) console.log(`  unused: "${k}"`);
  process.exitCode = missing || badPlural || dup ? 1 : 0;
} else console.log('usage: node scripts/i18n-check.mjs leftovers [files] | keys [--unused]');
