// Sample files of the Sandbox project (registry id `pesochnitsa`, folder .tmp/sandbox): node app/scripts/demo-sandbox.mjs
// (Re)writes the English sample documents, titles (.kb.json) and the diagram, so the editor's formatting can be checked
// (and screenshots taken) without touching working documents. Other files in the folder are left alone.
// If MDhub is running, also checks that the page gets the import map and the vendor files are served safely.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // code: mdhub\app
const HOME = path.dirname(ROOT); // instance: mdhub (.env, data, logs, .run, .tmp, dist)
const { port } = JSON.parse(fs.readFileSync(path.join(ROOT, 'mdhub.config.json'), 'utf8'));
const sandbox = path.join(HOME, '.tmp', 'sandbox');
const B = `http://127.0.0.1:${port}`;

const files = {
  'main_loop.md': `# Main loop

The player's minute-to-minute cycle. Every step should take seconds, not minutes.

1. **Explore** — leave the hub and scout a new area.
2. **Collect** — gather resources and blueprints.
3. **Build** — return to the hub and upgrade your gear.
4. **Repeat** — harder areas unlock as the hub grows.

> Keep the loop short: a full cycle should fit into five minutes.

- [x] Draft the loop
- [ ] Playtest with five players
- [ ] Tune the session length

See also: [Game loop](design/game_loop.md) · [Economy](design/economy.md)
`,
  'formatting_example.md': `# Formatting example

A regular paragraph with **bold**, *italic*, ~~strikethrough~~ and \`code\`. A link to the [game loop](design/game_loop.md) and to a [website](https://codemirror.net).

## Lists

- first item
- second item
  - nested item

1. step one
2. step two

- [ ] open task
- [x] done task

> A quote: the file on disk is never reformatted.

## Table

| Enemy | Health | Damage |
| --- | ---: | ---: |
| Drone | 40 | 6 |
| Guardian | 120 | 14 |

\`\`\`lua
local hp = 40
print(hp)
\`\`\`

## Image

![Diagram from the img folder](img/diagram.svg)

---

The end.
`,
  'frontmatter_example.md': `---
title: Frontmatter example
description: Service fields at the top of the file
sort_index: 20
---

# A document with frontmatter

The frontmatter is folded into one line; switch on «Разметка» (Markdown) to see and edit its fields.

| Parameter | Value | Note |
| :--- | :---: | ---: |
| **Speed** | 16 | [loop](design/game_loop.md) |
| \`HP\` | 100 | a \\| b |
`,
  'design/readme.md': `# Design overview

This folder holds the design documents. Start with the [game loop](game_loop.md), then read about the [economy](economy.md).
`,
  'design/game_loop.md': `# Game loop

The long-term cycle that spans many sessions.

- **Early game** — learn the basics in safe areas.
- **Mid game** — unlock new regions and crafting tiers.
- **Late game** — master difficult missions and rare loot.

Back to the [overview](readme.md).
`,
  'design/economy.md': `# Economy

Resources flow from missions into the hub and back out as upgrades.

| Resource | Source | Spent on |
| --- | --- | --- |
| Scrap | every mission | basic upgrades |
| Crystals | rare enemies | advanced gear |
| Blueprints | boss rewards | new buildings |

- [ ] Balance crystal drop rates
- [ ] Add a weekly resource cap
`,
};
const manifests = {
  '.kb.json': { order: ['main_loop.md', 'formatting_example.md', 'frontmatter_example.md', 'design'], titles: { 'main_loop.md': 'Main loop', 'formatting_example.md': 'Formatting example', 'frontmatter_example.md': 'Frontmatter example' } },
  'design/.kb.json': { title: 'Design', order: ['readme.md', 'game_loop.md', 'economy.md'], titles: { 'readme.md': 'Overview', 'game_loop.md': 'Game loop', 'economy.md': 'Economy' } },
};
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="120"><rect width="360" height="120" fill="#221e17"/><rect x="20" y="35" width="100" height="50" rx="5" fill="none" stroke="#59e3e2"/><rect x="240" y="35" width="100" height="50" rx="5" fill="none" stroke="#fdcf82"/><path d="M120 60h120" stroke="#9a917a"/><text x="70" y="65" fill="#e5dbba" font-family="Segoe UI" font-size="13" text-anchor="middle">Hub</text><text x="290" y="65" fill="#e5dbba" font-family="Segoe UI" font-size="13" text-anchor="middle">Mission</text></svg>';

const write = (rel, text) => { const p = path.join(sandbox, ...rel.split('/')); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
for (const [rel, text] of Object.entries(files)) write(rel, text);
for (const [rel, m] of Object.entries(manifests)) write(rel, JSON.stringify(m, null, 2) + '\n');
write('img/diagram.svg', svg);
console.log(`Sandbox samples written: ${sandbox} (${Object.keys(files).length} documents, diagram, titles)`);

try {
  const page = await fetch(`${B}/`);
  console.log('import map in the page:', (await page.text()).includes('type="importmap"'), '| CSP with hash:', /script-src 'self' 'sha256-/.test(page.headers.get('content-security-policy')));
  for (const u of ['/vendor/@codemirror/view/dist/index.js', '/vendor/style-mod/src/style-mod.js', '/vendor/@codemirror/view/package.json', '/vendor/../server/main.mjs']) console.log(u, (await fetch(B + u)).status);
} catch { console.log(`MDhub is not running on ${B} — page checks skipped.`); }
