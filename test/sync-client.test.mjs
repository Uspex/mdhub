// Sync client against a real sync API in this process: no lost local saves while downloading, deletions from the
// server wait for confirmation, a move on the server is applied, an emptied server project touches nothing on the PC.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createSyncServer, createSyncClient } from '../server/sync.mjs';

/** Two folders (PC and server), the sync API on a free port and a client linked to project "p". hooks — wrap handlers. */
async function setup(hooks = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdhub-sync-client-'));
  const pc = path.join(dir, 'pc'), srv = path.join(dir, 'srv'), data = path.join(dir, 'data');
  for (const d of [pc, srv, data]) fs.mkdirSync(d);
  const api = createSyncServer({ projects: () => [{ id: 'p', title: 'P', root: srv }], projectRoot: () => srv });
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const key = `${req.method} ${url.pathname}`;
    let body = '';
    for await (const c of req) body += c;
    try {
      const q = Object.fromEntries(url.searchParams), b = body ? JSON.parse(body) : {};
      const out = await (hooks[key] ? hooks[key](q, b, api[key]) : api[key](q, b));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(out ?? {}));
    } catch (e) {
      res.writeHead(e.status ?? 500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: e.message }));
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const project = { id: 'p', title: 'P', root: pc, sync: 'p' };
  const client = createSyncClient(
    { syncUrl: `http://127.0.0.1:${server.address().port}`, syncToken: 't', data, syncInterval: 3600 },
    { projects: () => [project], setRemote: () => {}, changed: () => {}, log: () => {} },
  );
  const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
  const read = (root, rel) => (fs.existsSync(path.join(root, rel)) ? fs.readFileSync(path.join(root, rel), 'utf8') : null);
  const sync = async () => { await client.run('p'); return client.status().projects.p; };
  const done = () => new Promise((r) => server.close(r));
  return { pc, srv, client, put, read, sync, done };
}

test('sync client: a save made while the server version is downloading is not overwritten', async () => {
  let during = null;
  const s = await setup({ 'GET /sync/v1/file': (q, b, h) => { during?.(); return h(q, b); } });
  try {
    s.put(s.pc, 'a.md', 'one\n');
    await s.sync();
    assert.equal(s.read(s.srv, 'a.md'), 'one\n');
    s.put(s.srv, 'a.md', 'server edit\n');
    during = () => { s.put(s.pc, 'a.md', 'saved on the PC meanwhile\n'); during = null; }; // the editor saves mid-download
    await s.sync();
    await s.sync(); // the next round sees an edit on both sides — a conflict with a copy, nothing lost
    assert.equal(s.read(s.pc, 'a.md'), 'saved on the PC meanwhile\n');
    const st = await s.sync();
    assert.equal(st.conflicts.length, 1);
    assert.equal(s.read(s.pc, st.conflicts[0].copy), 'server edit\n');
  } finally { await s.done(); }
});

test('sync client: a deletion on the server waits for confirmation; delete — to the bin, keep — back to the server', async () => {
  const s = await setup();
  try {
    s.put(s.pc, 'a.md', 'a\n'); s.put(s.pc, 'b.md', 'b\n'); s.put(s.pc, 'c.md', 'c\n');
    await s.sync();
    fs.rmSync(path.join(s.srv, 'a.md')); fs.rmSync(path.join(s.srv, 'b.md'));
    let st = await s.sync();
    assert.deepEqual(st.pending.map((x) => x.path).sort(), ['a.md', 'b.md']);
    assert.equal(s.read(s.pc, 'a.md'), 'a\n'); // nothing deleted on the PC yet
    st = await s.sync(); // repeated rounds do not duplicate the list
    assert.equal(st.pending.length, 2);

    await s.client.resolveDeletions('p', 'delete', ['a.md']);
    assert.equal(s.read(s.pc, 'a.md'), null);
    const bin = path.join(s.pc, '.mdhub_trash');
    assert.ok(fs.readdirSync(bin).some((d) => fs.existsSync(path.join(bin, d, 'a.md'))));

    await s.client.resolveDeletions('p', 'keep');
    st = await s.sync();
    assert.equal(st.pending.length, 0);
    assert.equal(s.read(s.srv, 'b.md'), 'b\n'); // kept — sent back to the server
    assert.equal(s.read(s.pc, 'b.md'), 'b\n');
  } finally { await s.done(); }
});

test('sync client: a copy edited on the PC is never deleted by a confirmation', async () => {
  const s = await setup();
  try {
    s.put(s.pc, 'a.md', 'a\n'); s.put(s.pc, 'keep.md', 'k\n');
    await s.sync();
    fs.rmSync(path.join(s.srv, 'a.md'));
    await s.sync();
    s.put(s.pc, 'a.md', 'edited after the deletion\n');
    await s.client.resolveDeletions('p', 'delete');
    assert.equal(s.read(s.pc, 'a.md'), 'edited after the deletion\n');
    await s.sync();
    assert.equal(s.read(s.srv, 'a.md'), 'edited after the deletion\n');
  } finally { await s.done(); }
});

test('sync client: a move on the server is applied on the PC without asking', async () => {
  const s = await setup();
  try {
    s.put(s.pc, 'a.md', 'moved text\n'); s.put(s.pc, 'b.md', 'b\n');
    await s.sync();
    fs.mkdirSync(path.join(s.srv, 'sub'));
    fs.renameSync(path.join(s.srv, 'a.md'), path.join(s.srv, 'sub', 'a.md'));
    const st = await s.sync();
    assert.equal(st.pending.length, 0);
    assert.equal(s.read(s.pc, 'a.md'), null);
    assert.equal(s.read(s.pc, 'sub/a.md'), 'moved text\n');
  } finally { await s.done(); }
});

test('sync client: an emptied server project changes nothing on the PC', async () => {
  const s = await setup();
  try {
    s.put(s.pc, 'a.md', 'a\n'); s.put(s.pc, 'b.md', 'b\n');
    await s.sync();
    for (const f of fs.readdirSync(s.srv)) fs.rmSync(path.join(s.srv, f), { recursive: true });
    const st = await s.sync();
    assert.equal(st.state, 'error');
    assert.match(st.error, /empty/);
    assert.equal(st.pending.length, 0);
    assert.equal(s.read(s.pc, 'a.md'), 'a\n');
    assert.equal(s.read(s.pc, 'b.md'), 'b\n');
  } finally { await s.done(); }
});
