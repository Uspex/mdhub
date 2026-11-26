# deploy/

Server installation and updates: **[docs/server.md](../docs/server.md)** · по-русски: **[docs/ru/server.md](../docs/ru/server.md)**.

| File | What |
|---|---|
| `install.sh` | interactive installer (root); answers go to `/etc/mdhub/deploy.env` |
| `deploy.env.example` | installation settings template (for `install.sh --config`) |
| `mdhub.env.example` | MDhub server settings template (`<site folder>/.env`) |
| `update.mjs` | update from git with rollback (cron, root) |
| `backup.sh` | daily backup of projects, data and `.env` |
| `uninstall.sh` | remove MDhub from the server (`--purge` — with data) |
| `nginx-mdhub.conf`, `supervisor-mdhub.conf` | templates filled in by the installer |
