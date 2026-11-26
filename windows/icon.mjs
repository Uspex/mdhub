// Icon for MDhub.exe and shortcuts: public/favicon.svg → windows/mdhub.ico (PNGs inside the ICO: 16–256 px).
// Rendered by headless Chrome; run it when favicon.svg changes: node app/windows/icon.mjs
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const svg = fs.readFileSync(path.join(DIR, '..', 'public', 'favicon.svg'), 'utf8');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-icon-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=9339', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let list; for (let i = 0; i < 40; i++) { try { list = await (await fetch('http://127.0.0.1:9339/json')).json(); if (list.length) break; } catch { /* still starting */ } await sleep(250); }
const ws = new WebSocket(list.find((x) => x.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0; const wait = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); wait.get(m.id)?.(m.result); wait.delete(m.id); });
const cdp = (method, params = {}) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
await cdp('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
const pngs = [];
for (const size of [16, 24, 32, 48, 64, 256]) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: size, height: size, deviceScaleFactor: 1, mobile: false });
  await cdp('Page.navigate', { url: `data:text/html,${encodeURIComponent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`)}` });
  await sleep(300);
  pngs.push({ size, data: Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64') });
}
ws.close(); chrome.kill();
// ICO: 6-byte header, 16 bytes per image, then the PNGs themselves
const head = Buffer.alloc(6 + 16 * pngs.length);
head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(pngs.length, 4);
let offset = head.length;
pngs.forEach(({ size, data }, i) => {
  const o = 6 + 16 * i;
  head.writeUInt8(size >= 256 ? 0 : size, o); head.writeUInt8(size >= 256 ? 0 : size, o + 1);
  head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6);
  head.writeUInt32LE(data.length, o + 8); head.writeUInt32LE(offset, o + 12);
  offset += data.length;
});
fs.writeFileSync(path.join(DIR, 'mdhub.ico'), Buffer.concat([head, ...pngs.map((p) => p.data)]));
await sleep(300);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome still holds the files */ }
console.log(`windows/mdhub.ico: ${pngs.map((p) => p.size).join(', ')} px`);
