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

test('sync client: a file deleted on the server keeps its title from .kb.json and can be previewed', async () => {
  const s = await setup();
  try {
    s.put(s.pc, 'd/a.md', '# A\n'); s.put(s.pc, 'd/b.md', 'b\n');
    s.put(s.pc, 'd/.kb.json', JSON.stringify({ title: 'Папка', order: ['a.md', 'b.md'], titles: { 'a.md': 'Файл А', 'b.md': 'Файл Б' } }));
    await s.sync();
    // deleted on the server together with its title: the manifest pulled to the PC no longer has it
    fs.rmSync(path.join(s.srv, 'd/a.md'));
    s.put(s.srv, 'd/.kb.json', JSON.stringify({ title: 'Папка', order: ['b.md'], titles: { 'b.md': 'Файл Б' } }));
    const st = await s.sync();
    assert.ok(!s.read(s.pc, 'd/.kb.json').includes('Файл А'));
    assert.deepEqual(st.pending.map((x) => [x.path, x.title]), [['d/a.md', 'Файл А']]);
    const f = s.client.preview('p', 'd/a.md');
    assert.equal(f.kind, 'md');
    assert.equal(f.content, '# A\n');
    assert.throws(() => s.client.preview('p', 'd/b.md'), /not found/); // only files waiting for the decision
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

test('sync client: a conflict keeps its title; mine — the copy to the bin, theirs — the copy takes the name, both — both stay', async () => {
  const s = await setup();
  const conflictOn = async (name) => {
    s.put(s.pc, name, 'base\n');
    await s.sync();
    s.put(s.pc, name, 'pc\n'); s.put(s.srv, name, 'server\n');
    const st = await s.sync();
    return st.conflicts.find((c) => c.path === name);
  };
  try {
    s.put(s.pc, '.kb.json', JSON.stringify({ titles: { 'a.md': 'Файл А' } }));
    const a = await conflictOn('a.md');
    assert.equal(a.title, 'Файл А');
    assert.equal(s.client.preview('p', a.copy).content, 'server\n'); // both versions can be previewed
    assert.equal(s.client.preview('p', 'a.md').content, 'pc\n');
    await s.client.resolveConflict('p', 'a.md', 'mine');
    assert.equal(s.read(s.pc, 'a.md'), 'pc\n');
    assert.equal(s.read(s.pc, a.copy), null);
    await s.sync();
    assert.equal(s.read(s.srv, a.copy), null); // the copy is gone on the server too
    assert.equal(s.read(s.srv, 'a.md'), 'pc\n');

    const b = await conflictOn('b.md');
    await s.client.resolveConflict('p', 'b.md', 'theirs');
    assert.equal(s.read(s.pc, 'b.md'), 'server\n');
    assert.equal(s.read(s.pc, b.copy), null);
    const bin = path.join(s.pc, '.mdhub_trash');
    const binned = fs.readdirSync(bin).map((d) => path.join(bin, d, 'b.md')).filter((f) => fs.existsSync(f));
    assert.deepEqual(binned.map((f) => fs.readFileSync(f, 'utf8')), ['pc\n']); // the PC version is in the bin
    let st = await s.sync();
    assert.equal(s.read(s.srv, 'b.md'), 'server\n');
    assert.equal(s.read(s.srv, b.copy), null);

    const c = await conflictOn('c.md');
    await s.client.resolveConflict('p', 'c.md', 'both');
    st = await s.sync();
    assert.equal(st.conflicts.length, 0);
    assert.equal(s.read(s.pc, c.copy), 'server\n');
    assert.equal(s.read(s.srv, c.copy), 'server\n');
    await assert.rejects(s.client.resolveConflict('p', 'c.md', 'mine'), /not found/);

    // merged by hand: the text is written under the name with the PC line breaks, both versions go to the bin
    s.put(s.pc, 'd.md', 'base\r\n');
    await s.sync();
    s.put(s.pc, 'd.md', 'pc\r\n'); s.put(s.srv, 'd.md', 'server\n');
    const d = (await s.sync()).conflicts.find((x) => x.path === 'd.md');
    await s.client.resolveConflict('p', 'd.md', 'merge', 'pc\nserver\n');
    assert.equal(s.read(s.pc, 'd.md'), 'pc\r\nserver\r\n');
    assert.equal(s.read(s.pc, d.copy), null);
    await s.sync();
    assert.equal(s.read(s.srv, 'd.md'), 'pc\r\nserver\r\n');
    assert.equal(s.read(s.srv, d.copy), null);
  } finally { await s.done(); }
});

