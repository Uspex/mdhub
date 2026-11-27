// Pinning third-party library versions: node app/scripts/pin-deps.mjs [--days 14] [--write]
// For direct dependencies and their whole graph picks the latest version OLDER than N days (fresh releases are skipped —
// a safeguard against a just-hijacked package), checks that packages have no install scripts, and prints a table.
// With --write records exact versions in package.json: dependencies (direct) and overrides (the whole graph).
// The install itself is separate and only after the owner's "yes": npm install --ignore-scripts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRECT = ['@codemirror/state', '@codemirror/view', '@codemirror/commands', '@codemirror/language', '@codemirror/lang-markdown', '@codemirror/lang-json', '@codemirror/search', '@lezer/highlight'];
const days = Number(process.argv[process.argv.indexOf('--days') + 1]) || 14;
const cutoff = new Date(Date.now() - days * 864e5);

const parse = (v) => v.split('.').map(Number);
const cmp = (a, b) => { const x = parse(a), y = parse(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
/** Whether a version satisfies a range like ^1.2.3, ~1.2.3, >=1.2.3 or an exact one. */
function satisfies(v, range) {
  const m = range.trim().match(/^(\^|~|>=)?(\d+\.\d+\.\d+)$/);
  if (!m) return null;
  const [op, base] = [m[1] || '', m[2]], a = parse(v), b = parse(base);
  if (cmp(v, base) < 0) return false;
  if (op === '^') return b[0] > 0 ? a[0] === b[0] : a[0] === 0 && a[1] === b[1];
  if (op === '~') return a[0] === b[0] && a[1] === b[1];
  return op === '>=' ? true : cmp(v, base) === 0;
}

const meta = new Map();
async function info(name) {
  if (!meta.has(name)) {
    const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`);
    if (!res.ok) throw new Error(`${name}: registry responded ${res.status}`);
    meta.set(name, await res.json());
  }
  return meta.get(name);
}

const chosen = new Map(), wanted = new Map(), problems = [];
async function resolve(name, range, by) {
  if (range) (wanted.get(name) ?? wanted.set(name, []).get(name)).push({ range, by });
  if (chosen.has(name)) return;
  const j = await info(name);
  const versions = Object.keys(j.versions).filter((v) => /^\d+\.\d+\.\d+$/.test(v) && new Date(j.time[v]) <= cutoff && !j.versions[v].deprecated).sort(cmp);
  const version = versions.at(-1);
  if (!version) { problems.push(`${name}: no version older than ${days} days`); return; }
  const m = j.versions[version], s = m.scripts || {};
  chosen.set(name, {
    version, date: j.time[version].slice(0, 10), latest: j['dist-tags'].latest, license: m.license,
    maintainers: (m.maintainers || []).map((x) => x.name).join('+'), script: !!(s.preinstall || s.install || s.postinstall), integrity: m.dist.integrity,
  });
  for (const [dep, r] of Object.entries(m.dependencies || {})) await resolve(dep, r, name);
}
for (const d of DIRECT) await resolve(d);

for (const [name, reqs] of wanted) {
  const c = chosen.get(name);
  for (const { range, by } of reqs) {
    const ok = c && satisfies(c.version, range);
    if (ok === false) problems.push(`${name}@${c.version} does not satisfy "${range}" required by ${by}`);
    if (ok === null) problems.push(`${name}: could not parse range "${range}" from ${by}`);
  }
}

const dmy = (iso) => iso.split('-').reverse().join('-');
console.log(`Versions older than ${days} days (before ${dmy(cutoff.toISOString().slice(0, 10))}). Packages: ${chosen.size}`);
console.log('package | version | released | latest | license | maintainers | install script');
for (const [n, c] of [...chosen].sort()) console.log(`${n} | ${c.version} | ${dmy(c.date)} | ${c.latest === c.version ? '=' : c.latest} | ${c.license} | ${c.maintainers} | ${c.script ? 'YES' : 'no'}`);
for (const [n, c] of chosen) if (c.script) problems.push(`${n}: has an install script`);
if (problems.length) { console.log('\nPROBLEMS:\n' + problems.map((p) => '  ' + p).join('\n')); process.exitCode = 1; }

if (process.argv.includes('--write') && !problems.length) {
  const file = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  const sorted = [...chosen].sort();
  pkg.dependencies = Object.fromEntries(sorted.filter(([n]) => DIRECT.includes(n)).map(([n, c]) => [n, c.version]));
  pkg.overrides = Object.fromEntries(sorted.filter(([n]) => !DIRECT.includes(n)).map(([n, c]) => [n, c.version]));
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  console.log('\nWritten to package.json: dependencies and overrides.');
}
