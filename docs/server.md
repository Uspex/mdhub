# MDhub on a server (VPS)

*Русский: [ru/server.md](ru/server.md)*

One command installs MDhub on a VPS: the installer asks step-by-step questions (domain, HTTPS, port…), saves the answers
to an env file and sets everything up. Running it again is safe — that is also how settings changes are applied.

## Requirements

- a VPS with **Debian 11+ / Ubuntu 22.04+**, root (or sudo) access;
- a domain with an A/AAAA record pointing to the server (required for Let's Encrypt; for Cloudflare — a proxied record);
- port 80 open (and 443 for Let's Encrypt).

The installer adds the rest itself: git, curl, nginx, supervisor, Node.js 22 (if there is no 20+), certbot for Let's
Encrypt.

## Install

```sh
curl -fsSLO https://raw.githubusercontent.com/Uspex/mdhub/master/deploy/install.sh
sudo bash install.sh
```

The questions (default in brackets, Enter accepts it):

| Step | Question | Example |
|---|---|---|
| 1 | MDhub domain — sign-in, projects, sync | `mdhub.example.com` |
| 2 | Who provides HTTPS: `letsencrypt` / `cloudflare` / `proxy` (+ e-mail for Let's Encrypt) | `letsencrypt` |
| 3 | Internal MDhub port | `34901` |
| 4 | Repository and branch | `https://github.com/Uspex/mdhub.git`, `master` |
| 5 | Site folder | `/var/www/mdhub.example.com` |
| 6 | First project title and sign-in password (Enter — generate) | `Notes` |
| 7 | Server language for logs and status messages: `en` / `ru` | `en` |
| 8 | Install updates automatically, how often to check the branch | yes, 5 min |
| 9 | Backup: folder and how many archives to keep | `/var/backups/mdhub`, 14 |

Then a summary, a confirmation and the installation. At the end the installer prints the address, the sign-in password
and the lines for PC sync:

```
MDhub 0.1.42 · 4f1c2a9e0b7d — supervisor service "mdhub", 127.0.0.1:34901.
Login:                  https://mdhub.example.com/login
Site folder:            /var/www/mdhub.example.com (code — app, settings — .env)
Installation settings:  /etc/mdhub/deploy.env — to change, edit and run again: sudo bash …/deploy/install.sh

Login password:  …   (change it in …/.env, then supervisorctl restart mdhub)
Sync with a PC — add to the MDhub .env on the PC:
  MDHUB_SYNC_URL=https://mdhub.example.com
  MDHUB_SYNC_TOKEN=…
```

The password and token are shown once — afterwards they are only in `<site folder>/.env`.

### Without questions

For repeatable installs (Ansible, cloud-init, your own script) fill in a file and pass it:

```sh
cp deploy.env.example deploy.env     # the template sits next to install.sh
nano deploy.env                      # at least MDHUB_DOMAIN, MDHUB_HTTPS, MDHUB_LE_EMAIL
sudo bash install.sh --config deploy.env --yes
```

Without `--yes` the installer takes values from the file, asks only for what is missing and shows the summary.
`--reconfigure` walks through all questions again with the current answers as defaults.

## Settings — two env files

| File | What | Written by |
|---|---|---|
| `/etc/mdhub/deploy.env` | **how to install**: domain, HTTPS, port, repository, branch, folder, updates, backup. No secrets. Template with comments — [`deploy/deploy.env.example`](../deploy/deploy.env.example) | the installer from your answers; edited by you |
| `<site folder>/.env` | **MDhub settings**: sign-in password, device tokens, mode, domain. Template — [`deploy/mdhub.env.example`](../deploy/mdhub.env.example) | the installer on first run; password and tokens — by you |

To change the domain, port, branch, update mode or backup, edit `/etc/mdhub/deploy.env` and run the installer again:

```sh
sudo nano /etc/mdhub/deploy.env
sudo bash /var/www/<folder>/app/deploy/install.sh
```

The installer brings MDhub's `.env` (lines marked `installer:`, including `MDHUB_LANG`), the nginx vhost, the service and cron in line with it.
It never touches the password and tokens: to change the password, edit `MDHUB_PASSWORD` in `.env` and run
`supervisorctl restart mdhub` (all sessions are signed out).

## HTTPS modes

Sign-in only works over HTTPS (the session cookie is `Secure`), so HTTPS is needed in every mode.

- **`letsencrypt`** — nginx on the server plus a certbot certificate (renewed by certbot's timer). The domain's DNS must
  already point to the server. If it does not yet, MDhub is still installed — run the installer again later.
- **`cloudflare`** — Cloudflare provides HTTPS; the server listens on port 80 only and has no certificates. In
  Cloudflare: proxied record, **SSL/TLS → Flexible**, "Always Use HTTPS" on. With `MDHUB_CLOUDFLARE_ONLY=1` only
  Cloudflare addresses may reach port 80 (the list is downloaded during installation; re-run to refresh). If bot
  protection blocks PC sync — turn off **Security → Bots → Bot Fight Mode** or add a WAF "Skip" rule for `/sync/v1/`.
- **`proxy`** — your own proxy (Caddy, Traefik, a hosting panel…): nginx is not installed, MDhub listens on
  `127.0.0.1:<port>`. The proxy must pass `Host` unchanged and `X-Forwarded-For` with the client address.

## Where things are

| Path | What |
|---|---|
| `<site folder>/app/` | repository clone; owned by root, changed only by the updater |
| `<site folder>/.env` | MDhub settings and secrets; mode 600, owner `mdhub` |
| `<site folder>/data/` | project registry, session key, update state `update.json` |
| `<site folder>/projects/` | projects, one folder each |
| `<site folder>/logs/` | `mdhub.log`, `update.log`, `backup.log` |
| `/etc/mdhub/deploy.env` | installation settings |
| `/etc/supervisor/conf.d/mdhub.conf` | the service (from [`deploy/supervisor-mdhub.conf`](../deploy/supervisor-mdhub.conf)) |
| `/etc/nginx/sites-available/<domain>` | the vhost (from [`deploy/nginx-mdhub.conf`](../deploy/nginx-mdhub.conf)); rebuilt by the installer while it contains the `managed-by: mdhub` line |
| `/etc/cron.d/mdhub` | updates from git and backup |
| `/var/backups/mdhub/` | backups (`MDHUB_BACKUP_DIR`) |

MDhub runs as its own `mdhub` user, not root.

## Updates

**A release is a push to the branch** (`MDHUB_BRANCH`). The server checks it every `MDHUB_UPDATE_EVERY` minutes, or right
away via **Сервер → Проверить обновления** (Server → Check for updates) in MDhub's menu, and installs new commits itself
([`deploy/update.mjs`](../deploy/update.mjs)):

1. copies the code to `app.new` at the branch commit; runs `npm ci` if `package-lock.json` changed;
2. swaps folders: `app` → `app.old`, the new one takes its place;
3. runs `deploy/after-update.mjs` if the code has one (data migrations), as the `mdhub` user; if it fails — rollback;
4. restarts the service; if the new version does not answer within 30 s — rollback (the failed one is kept in `app.bad`);
   that commit is not retried automatically.

The result and "what's new" are shown in the Server menu. Manually:

```sh
cd /var/www/<folder>
node app/deploy/update.mjs --env .env --check     # what's new, without installing
node app/deploy/update.mjs --env .env --install   # install now
node app/deploy/update.mjs --env .env --force     # reinstall the current commit
```

Manual rollback: `supervisorctl stop mdhub && mv app app.bad && mv app.old app && supervisorctl start mdhub`.

**Version** — `X.Y.<commit count>` plus the short commit hash; never bumped by hand.

**Private fork.** Set `MDHUB_REPO=git@github.com:<owner>/<repo>.git` — the installer creates a read-only key
(`MDHUB_GIT_SSH_KEY`), shows it and waits until it is added under **Settings → Deploy keys** (do not allow write access).

## Sync with a PC

See [sync.md](sync.md).

**New project on the server:** in MDhub (browser or phone) — project list → **New project…**, enter a title. The folder
name on disk (slug) is filled in with a transliteration of the title and can be changed; MDhub creates
`<site folder>/projects/<slug>` (the projects folder is `MDHUB_PROJECTS_DIR` in `.env`). A slug of an existing folder
that is not in the list yet connects that folder — this is how a project removed from the list comes back.

## Backup

Daily by `MDHUB_BACKUP_CRON` ([`deploy/backup.sh`](../deploy/backup.sh)): `projects`, `data`, `.env` → `MDHUB_BACKUP_DIR`,
the last `MDHUB_BACKUP_KEEP` archives are kept. Code is not included — it is in git.

```sh
sh /var/www/<folder>/app/deploy/backup.sh && ls -lh /var/backups/mdhub           # back up now
supervisorctl stop mdhub                                                        # restore
tar -xzf /var/backups/mdhub/<archive> -C /var/www/<folder>
chown -R mdhub:mdhub /var/www/<folder>/{data,projects,.env}
supervisorctl start mdhub
```

## Uninstall

```sh
sudo bash /var/www/<folder>/app/deploy/uninstall.sh           # service, nginx, cron; data stays
sudo bash /var/www/<folder>/app/deploy/uninstall.sh --purge   # + site folder, /etc/mdhub, user, certificate
```

## Troubleshooting

| Symptom | Cause |
|---|---|
| «Нет ветки … в …» at step 3 | wrong repository address, or it is private — use a `git@…` address |
| certbot did not get a certificate | DNS does not point to the server yet, or port 80 is closed; check `dig +short <domain>`, then re-run the installer |
| 502 Bad Gateway | MDhub is not running: `supervisorctl status mdhub`, `tail -n 50 <folder>/logs/mdhub.log` |
| Another site of the server opens | the vhost is not enabled or `server_name` does not match: `ls -l /etc/nginx/sites-enabled/`, `nginx -T \| grep -n mdhub` |
| `{"error":"Недопустимый адрес."}` | the domain is not in `MDHUB_HOSTS` — check `MDHUB_DOMAIN` in deploy.env and re-run the installer |
| Sign-in page again after signing in | the site is opened over `http://` — the session cookie is HTTPS-only |
| Redirect loop (Cloudflare) | Cloudflare SSL/TLS is not Flexible while the server has port 80 only |
| 403 for everything (Cloudflare) | requests bypass Cloudflare (record not proxied) while `MDHUB_CLOUDFLARE_ONLY=1` |
| 413 when pasting an image | a custom vhost without `client_max_body_size 30m` |
| «Ошибка обновления: git fetch …» | no access to the repository; `tail <folder>/logs/update.log` |
| «Обновление … не встало, откат» | the reason is in the Server menu and `update.log`, the code — in `app.bad` |
