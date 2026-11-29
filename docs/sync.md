# PC ↔ server sync

*Русский: [ru/sync.md](ru/sync.md)*

MDhub has its own sync — no third-party tools. The PC keeps working with local files; MDhub on the PC compares them with
the server and carries changes both ways.

## Set up

1. Install MDhub on a server ([server.md](server.md)). The installer prints `MDHUB_SYNC_URL` and `MDHUB_SYNC_TOKEN`.
2. On the PC, in `mdhub/.env` (the folder above `app`):
   ```
   MDHUB_MODE=local
   MDHUB_SYNC_URL=https://mdhub.example.com
   MDHUB_SYNC_TOKEN=<token from the installer>
   ```
3. Restart MDhub on the PC, open the project → sync icon in the header → **Привязать к проекту на сервере…** (Link to a
   server project) → choose the project. A project that is not on the server yet: **Publish to the server…** — a title and
   a name on disk (slug, by default a transliteration of the title; a taken one gets a number); the server creates
   `projects/<slug>` (`MDHUB_PROJECTS_DIR`), the project is linked to it and the first sync uploads the files. If the
   server has no projects at all, **Link to a project on the server…** opens the same form. The server must run MDhub
   with this feature — an older one answers «The server cannot create projects yet».

A project created on the server (on the phone or in the browser) that no project on the PC is linked to shows up on the PC
by itself within a minute: the **New projects on the server** window pops up once, and after that the project waits in
the project list under **On the server**. **Add…** (or a click in the list) asks for a title and a folder (default —
`projects\<id>` next to `.env`, `MDHUB_PROJECTS_DIR`), connects it and links it; the first sync brings the files. **Don't
offer** (in the list — **Edit projects** → «×») hides that project for good (`data/sync-remotes.json`).

The first sync uploads the files; after that MDhub syncs every 10 s (`MDHUB_SYNC_INTERVAL`) and one second after an edit.

`MDHUB_SYNC_TOKEN` is the token only: in `MDHUB_SYNC_TOKENS=pc:abc…` on the server, `pc` is the device name and `abc…` the
token.

## How changes are merged

For each file MDhub compares the PC version, the server version and the version from the last sync:

- changed on one side — copied to the other;
- deleted on the PC and unchanged on the server — deleted on the server too (into its `.mdhub_trash`);
- deleted on the server and unchanged on the PC — **MDhub asks first**: a dialog lists the files (title and path; a click
  shows the file below the list) with «Delete on the PC»
  (into `.mdhub_trash`), «Keep and restore on the server» and «Later» (the sync icon and its menu keep the reminder).
  A file moved or renamed on the server is moved on the PC without asking;
- deleted on one side and edited on the other — the edit is restored;
- changed on both sides — the PC version keeps the name (and goes to the server), the server version is saved next to it
  as `name.konflikt-DD-MM-YYYY-HHMM.md` on both sides. The «Conflicts with the server» dialog opens by itself: the
  differences line by line or either version, and per file «Take PC» (the copy goes to `.mdhub_trash`), «Take server»
  (the PC version goes to `.mdhub_trash`), «Keep both» or «Merge by hand»: the PC version on the left, the server version
  on the right and the result in the middle — take (→ / ←) or reject (×) each differing line, or edit the result freely,
  then «Save the result». Until you decide, «Conflicts N» stays in the
  header, the file and its server copy are marked in the tree, and an open file shows a bar with the same buttons;
- `.kb.json` (titles and order) is merged automatically.

On the first sync identical files are linked, files present on one side only are copied, different ones become
conflicts. A move is a delete plus a create. Edits made by other programs on disk are detected by content hash; a file
saved on the PC while the server version is downloading is never overwritten. If the server project becomes empty
(for example, the server was reinstalled), sync stops with an error and changes nothing on the PC — unlink the project
and link it again.

## What is synced

Everything in the project folder except hidden files (but `.kb.json` is synced) and `node_modules`: Markdown, images,
manifests. Not synced: `.mdhub_trash`, `.git`, `.obsidian`, temporary files, files over 15 MB (shown in the menu).

## Devices

- Another device — add `name:token` to `MDHUB_SYNC_TOKENS` on the server (comma-separated, token at least 24 characters),
  then `supervisorctl restart mdhub`. Generate a token:
  `node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"`.
- Revoke a device — remove its `name:token` and restart.

## Sync icon

**Синхр.** (synced) / **Сверка…** (syncing) / **Нет связи** (no connection) / **Конфликты: N** (conflicts) / **Не синхр.**
(not linked). The menu shows the server, the last sync time, **Сверить сейчас** (sync now), conflicts (a click opens the
server copy), link and unlink, and the MDhub versions on the PC and on the server.

"No connection" with 401 in the PC log — the token does not match `MDHUB_SYNC_TOKENS`; with 403 or an HTML page — Cloudflare
blocks the requests (see [server.md](server.md), HTTPS modes).
