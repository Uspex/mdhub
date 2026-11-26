# Development

*Русский: [ru/development.md](ru/development.md)*

## Layout

| Folder | What |
|---|---|
| `server/` | HTTP server and API (Node.js, no dependencies): files and manifests (`store.mjs`), settings (`env.mjs`), sign-in (`auth.mjs`), sync (`sync.mjs`), version (`version.mjs`), Windows integration (`desktop.mjs`) |
| `public/` | the client — plain ES modules, no build step; `public/js/shared/` is shared with the server |
| `scripts/` | `ctl.mjs` (start/stop), checks, `release.mjs`, `pin-deps.mjs` |
| `test/` | unit tests (`node:test`) |
| `deploy/` | server installer, updater, templates — see [server.md](server.md) |
| `android/`, `windows/` | apps — see [android.md](android.md), [windows.md](windows.md) |
| `releases/` | ready-made builds |

The code lives in `app/`; instance data (`.env`, `data/`, `logs/`, `.tmp/`, `dist/`) lives in the parent folder.

## Checks

```sh
npm test                            # core, sync, version (node:test)
node scripts/sync-check.mjs         # server and sync on two instances (ports 34902, 34903)
node scripts/update-check.mjs       # server update from git with rollbacks (local bare repo, no network)
```

## Interface languages

Source strings in the code are English and wrapped in `t()` / `tn(n, one, other)` (`public/js/i18n.js`); on the server —
`tr(req, …)` (`server/i18n.mjs`), `HubError(status, template, extra, params)`. Russian translations live in
`public/js/shared/locales/ru/<part>.js` — the key is the English string, counted strings map to an array of 3 forms.
Static markup uses `data-i18n*` attributes. The client sends `X-MDHub-Lang`, server messages come back in it.

```sh
node scripts/i18n-check.mjs leftovers   # Russian string literals left in the code
node scripts/i18n-check.mjs keys        # every key has a translation, plural forms, no conflicting duplicates
```

## Dependencies

The server has no dependencies and should stay that way. The client uses one set — CodeMirror 6 (packages by one
publisher, MIT, no install scripts), served from `node_modules` as is, without bundling: the server injects an import map
and its hash into the CSP. Versions are exact (`dependencies` + `overrides` in `package.json`).

To update: `node scripts/pin-deps.mjs --write` (picks versions older than 14 days), then
`npm install --ignore-scripts` and `npm audit`.

## Version

`X.Y.<commit count>` (`X.Y` from `mdhub.config.json`) plus the short commit hash; never bumped by hand. Changes not yet
committed are shown as "dirty".

## Releases

```sh
node scripts/release.mjs            # Windows only
```

Builds the APK (without a default server) and `MDhub.exe`, copies them to `releases/` and writes versions and sha256 to
`releases/README.md`. Refuses to run with uncommitted changes (`--dirty` to override). The build version is the one at
build time, so a commit with `releases/` is one number ahead of the builds in it.

## Commit messages

English: `v<version>: <short summary>` — the version this commit gets — then 2–5 short `- …` bullet points.
