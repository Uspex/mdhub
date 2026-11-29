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
«Empty trash» removes everything.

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
