# Running MDhub on your computer

*Русский: [ru/local.md](ru/local.md)*

## Requirements

- [Node.js](https://nodejs.org) 20 or newer;
- git;
- Windows, macOS or Linux. The Windows app is described in [windows.md](windows.md).

## Install

```sh
git clone https://github.com/Uspex/mdhub.git mdhub/app
cd mdhub/app
npm ci --ignore-scripts          # editor libraries; without them MDhub falls back to a plain text area
node scripts/ctl.mjs start       # → http://127.0.0.1:34901
```

The code goes to `mdhub/app`, while instance data (`.env`, `data/`, `logs/`) lives one level up, in `mdhub/`. Updating
the code never touches your projects or settings.

## Commands

```sh
node scripts/ctl.mjs start      # start in the background and open the browser (--no-open — don't open)
node scripts/ctl.mjs stop
node scripts/ctl.mjs restart
node scripts/ctl.mjs status
node scripts/ctl.mjs logs       # last lines of logs/mdhub.log
```

## Projects

A project is any folder with `.md` files: project list → **Открыть…** (Open…) → path and title. MDhub stores titles and order in
`.kb.json` files inside the folder; the Markdown files are left as they are. Deleted files go to `.mdhub_trash` inside the
project: the trash button above the tree (or «Trash…» in the tree menu) restores them or deletes them forever,
«Empty trash» removes everything. A deleted document (`.md`, `.canvas`) takes along its images lying in an `img` folder
that no other document uses; they are restored and deleted forever together with it. An image removed from a document
(its link or canvas card) goes to the trash on save if it lies in an `img` folder and no document uses it any more; undo
brings it back. Images in other folders are never removed.

**Copying** — «Duplicate» (a copy right under the original, «(copy)» in the title) or «Copy to folder…» in the menu of a
file or folder, or drag a tree row with **Ctrl** held. «Cut», «Copy» and «Paste» are in the menu too, and **Ctrl+X / Ctrl+C / Ctrl+V**
work in the tree: pasted onto a folder — inside it, onto a file — right after it; a cut item moves. If the folder already has an item with that name, MDhub says so
and offers to add a number (`name_2.md`). A free name is chosen (`name_2.md`); links in the copy are
counted from its new place, links to files inside a copied folder lead to their copies.

With «Show all files» on, the same works for any file and folder — images, other files, folders without Markdown: drag
them (onto a folder — into it, onto a file — into its folder), cut and paste, «Move to folder…», copy. The number goes
before the extension (`map_2.png`); links to a moved image in documents and its cards on canvases get the new path.

**Favorites** — a block above the tree: «Add to favorites» in the menu of a file or folder, or drag a tree row onto the
block. A file opens with a click, a folder is expanded in the tree; drag rows to reorder, click the block title to
collapse it. The list is kept in the project's root `.kb.json` (`favorites`) and syncs with the project; moves and slug
changes update it.

## Files without a project

A single file can be opened without connecting its folder: project list → **Открыть файл…** (Open file…), a file from Explorer (with `MDhub.exe`, see [windows.md](windows.md)) or a file dropped into the window. `.md`, `.json`, `.canvas` and images are supported. A file inside a connected folder opens in its project; any other file goes to **Файлы** (Files) — a section of the project list with these files by their full path, newest first (the list is `data\files.json`).

In **Files** the files are edited and saved as in a project; images pasted into a document go into `img` next to it, links and canvas cards point to files next to it, a linked file joins the list. There is no trash, sync, titles or new files here: an image removed from a document stays on disk. The file menu: «Copy path», «Connect the folder as a project» (the file opens in its project and leaves the list), «Remove from the list» (the file stays on disk).

The browser does not give the path of a dropped file, so MDhub for Windows looks it up by name, size and time in open Explorer windows, on the desktop, in Downloads and Documents; a file not found there — use «Open file…».

## Settings

Everything is configured in `mdhub/.env` (the folder above `app`); a commented template is
[`.env.example`](../.env.example). Without `.env` MDhub runs locally on `127.0.0.1:34901` without sign-in. Another file:
`node scripts/ctl.mjs start --env <file>`.

| Variable | Meaning | Default |
|---|---|---|
| `MDHUB_MODE` | `local` — your computer, no sign-in; `server` — see [server.md](server.md) | `local` |
| `MDHUB_PORT` | port | `34901` |
| `MDHUB_LISTEN` | listen address | `127.0.0.1` |
| `MDHUB_HOSTS` | allowed `Host` headers, comma-separated | `127.0.0.1:<port>,localhost:<port>` |
| `MDHUB_DATA` | data folder (project registry, sync state), relative to `.env` | `data` |
| `MDHUB_SYNC_URL`, `MDHUB_SYNC_TOKEN` | sync with a server — see [sync.md](sync.md) | — |
| `MDHUB_LANG` | language of logs, update status, command-line and `MDhub.exe` messages: `en` or `ru` | `en` |

Restart MDhub after changing `.env`.

## Interface language

English (default) or Russian. On the first start MDhub asks which one to use — no config editing needed. To switch later: **Settings** (gear icon, Ctrl+,) → **Language**: *English* / *Русский* /
*Auto* (browser language). The choice is stored on the device; the login page has its own EN / RU switch. Server
messages come in the same language.

Texts that don't come from the editor — server logs, the update status, `ctl.mjs` and `MDhub.exe` messages, startup
errors — use `MDHUB_LANG` from `.env`: `en` (default) or `ru`. On a PC MDhub writes it there itself when you pick a language
(first start or Settings); on a server the installer sets it.

## Update

```sh
cd mdhub/app
git pull
npm ci --ignore-scripts          # only if package-lock.json changed
node scripts/ctl.mjs restart
```
