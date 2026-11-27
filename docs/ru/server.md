# MDhub на сервере (VPS)

*English: [../server.md](../server.md)*

Установка на VPS одной командой: установщик задаёт вопросы по шагам (домен, HTTPS, порт…), сохраняет ответы в
env-файл и ставит всё сам. Повторный запуск безопасен — так же применяются изменения настроек.

## Что нужно

- VPS на **Debian 11+ / Ubuntu 22.04+**, доступ root (или sudo);
- домен, A/AAAA-запись которого указывает на сервер (для Let's Encrypt — обязательно; для Cloudflare — проксируемая
  запись, «оранжевое облако»);
- открытый порт 80 (и 443 при Let's Encrypt).

Остальное установщик поставит сам: git, curl, nginx, supervisor, Node.js 22 (если нет 20+), certbot — при Let's Encrypt.

## Установка

```sh
curl -fsSLO https://raw.githubusercontent.com/Uspex/mdhub/master/deploy/install.sh
sudo bash install.sh
```

Установщик спросит по шагам — по-английски (в скобках — значение по умолчанию, Enter — принять):

| Шаг | Вопрос | Пример |
|---|---|---|
| 1 | Домен MDhub — вход, проекты, синхронизация | `mdhub.example.com` |
| 2 | Кто делает HTTPS: `letsencrypt` / `cloudflare` / `proxy` (+ почта для Let's Encrypt) | `letsencrypt` |
| 3 | Внутренний порт MDhub | `34901` |
| 4 | Репозиторий и ветка | `https://github.com/Uspex/mdhub.git`, `master` |
| 5 | Папка сайта | `/var/www/mdhub.example.com` |
| 6 | Название первого проекта и пароль входа (Enter — сгенерировать) | `Notes` |
| 7 | Язык сервера для логов и статусов: `en` / `ru` | `en` |
| 8 | Ставить обновления автоматически, как часто смотреть ветку | да, 5 мин |
| 9 | Бэкап: папка и сколько архивов хранить | `/var/backups/mdhub`, 14 |

Дальше — сводка «Всё верно, ставить?» и установка. В конце установщик печатает адрес, пароль входа и строки для
синхронизации с ПК:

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

Пароль и токен показываются один раз — потом они только в `<папка сайта>/.env`.

### Без вопросов

Для повторяемой установки (Ansible, cloud-init, свой скрипт) — заполнить файл и передать его:

```sh
cp deploy.env.example deploy.env     # образец лежит рядом с install.sh (deploy/)
nano deploy.env                      # минимум: MDHUB_DOMAIN, MDHUB_HTTPS, MDHUB_LE_EMAIL
sudo bash install.sh --config deploy.env --yes
```

Без `--yes` установщик возьмёт значения из файла, спросит только недостающее и покажет сводку. `--reconfigure` — пройти
все вопросы заново, текущие ответы — по умолчанию.

## Настройки — два env-файла

| Файл | Что | Кто пишет |
|---|---|---|
| `/etc/mdhub/deploy.env` | **как ставить**: домен, HTTPS, порт, репозиторий, ветка, папка, обновления, бэкап. Секретов нет. Образец с пояснениями — [`deploy.env.example`](../../deploy/deploy.env.example) | установщик по ответам; правите вы |
| `<папка сайта>/.env` | **настройки MDhub**: пароль входа, токены устройств, режим, домен. Образец — [`mdhub.env.example`](../../deploy/mdhub.env.example) | установщик при первом запуске; пароль и токены — вы |

Поменять домен, порт, ветку, режим обновлений, бэкап — правка `/etc/mdhub/deploy.env` и повторный запуск:

```sh
sudo nano /etc/mdhub/deploy.env
sudo bash /var/www/<папка>/app/deploy/install.sh        # или: install.sh --reconfigure — пройти вопросы заново
```

Установщик приведёт к нему `.env` MDhub (строки с пометкой `installer:`, в том числе `MDHUB_LANG`), vhost nginx, службу и cron. Пароль и токены
он не трогает: сменить пароль — `MDHUB_PASSWORD` в `.env`, затем `supervisorctl restart mdhub` (все входы сбросятся).

## Режимы HTTPS

Вход в MDhub держится только по HTTPS (cookie сессии с флагом `Secure`), поэтому HTTPS нужен в любом случае.

- **`letsencrypt`** — nginx на сервере + сертификат certbot (продлевается таймером certbot сам). DNS доменов должен уже
  указывать на сервер. Не получилось (DNS ещё не обновился) — MDhub всё равно поставится; запустите установщик ещё раз.
- **`cloudflare`** — HTTPS делает Cloudflare, сервер работает только на порту 80, сертификатов на нём нет. В Cloudflare:
  запись проксируемая, **SSL/TLS → Flexible**, «Always Use HTTPS» включён. С `MDHUB_CLOUDFLARE_ONLY=1` на порт 80
  пускаются только адреса Cloudflare (список скачивается при установке; обновить — повторный запуск). Если
  синхронизацию с ПК режет защита от ботов — **Security → Bots → Bot Fight Mode** выключить или правило WAF «Skip» для
  пути `/sync/v1/`.
- **`proxy`** — свой прокси (Caddy, Traefik, панель хостинга…): nginx не ставится, MDhub слушает `127.0.0.1:<порт>`.
  Прокси должен передавать `Host` как есть и `X-Forwarded-For` с адресом клиента.

## Что и где лежит

| Путь | Что |
|---|---|
| `<папка сайта>/app/` | клон репозитория; владелец root, меняет только обновлялка |
| `<папка сайта>/.env` | настройки и секреты MDhub; права 600, владелец `mdhub` |
| `<папка сайта>/data/` | реестр проектов, ключ сессий, состояние обновлений `update.json` |
| `<папка сайта>/projects/` | проекты, у каждого своя папка |
| `<папка сайта>/logs/` | `mdhub.log`, `update.log`, `backup.log` |
| `/etc/mdhub/deploy.env` | настройки установки |
| `/etc/supervisor/conf.d/mdhub.conf` | служба (из [`supervisor-mdhub.conf`](../../deploy/supervisor-mdhub.conf)) |
| `/etc/nginx/sites-available/<домен>` | vhost (из [`nginx-mdhub.conf`](../../deploy/nginx-mdhub.conf)); пересобирается установщиком, пока в нём есть строка `managed-by: mdhub` |
| `/etc/cron.d/mdhub` | обновление из git и бэкап |
| `/var/backups/mdhub/` | бэкапы (`MDHUB_BACKUP_DIR`) |

MDhub работает от своего пользователя `mdhub` (не root).

## Обновление

**Выпуск — пуш в ветку** (`MDHUB_BRANCH`). Сервер смотрит её раз в `MDHUB_UPDATE_EVERY` минут или сразу по
**«Сервер» → «Проверить обновления»** в меню MDhub и ставит новые коммиты сам ([`update.mjs`](../../deploy/update.mjs)):

1. копия кода в `app.new` на коммит ветки; `npm ci`, если поменялся `package-lock.json`;
2. замена: `app` → `app.old`, новый — на место;
3. `deploy/after-update.mjs`, если он есть в коде, — свои шаги (миграции данных), от пользователя `mdhub`; упал — откат;
4. перезапуск службы; новая версия не ответила за 30 с — откат (неудачная — в `app.bad`), этот коммит сам не повторяется.

Итог и «Что нового» видно в меню «Сервер». Вручную:

```sh
cd /var/www/<папка>
node app/deploy/update.mjs --env .env --check     # что нового, без установки
node app/deploy/update.mjs --env .env --install   # поставить сейчас
node app/deploy/update.mjs --env .env --force     # переставить текущий коммит
```

Откат вручную: `supervisorctl stop mdhub && mv app app.bad && mv app.old app && supervisorctl start mdhub`.

**Версия** — `X.Y.<число коммитов>` и короткий хеш коммита; вручную не поднимается.

**Приватный форк.** Укажите `MDHUB_REPO=git@github.com:<владелец>/<репозиторий>.git` — установщик создаст ключ только для
чтения (`MDHUB_GIT_SSH_KEY`), покажет его и подождёт, пока его добавят в **Settings → Deploy keys** («Allow write
access» не ставить).

## Синхронизация с ПК

См. [sync.md](sync.md).

**Новый проект на сервере:** в MDhub (в браузере или на телефоне) — список проектов → «Новый проект…», ввести название.
Имя папки на диске (слаг) заполнится транслитом названия, его можно поменять; MDhub создаст
`<папка сайта>/projects/<слаг>` (папка проектов — `MDHUB_PROJECTS_DIR` в `.env`). Слаг существующей папки, которой ещё
нет в списке, подключает эту папку — так возвращается проект, убранный из списка.

## Бэкап

Раз в сутки по `MDHUB_BACKUP_CRON` ([`backup.sh`](../../deploy/backup.sh)): `projects`, `data`, `.env` → `MDHUB_BACKUP_DIR`, хранятся
последние `MDHUB_BACKUP_KEEP`. Код не входит — он в git.

```sh
sh /var/www/<папка>/app/deploy/backup.sh && ls -lh /var/backups/mdhub            # проверить сейчас
supervisorctl stop mdhub                                                        # восстановить
tar -xzf /var/backups/mdhub/<архив> -C /var/www/<папка>
chown -R mdhub:mdhub /var/www/<папка>/{data,projects,.env}
supervisorctl start mdhub
```

## Удаление

```sh
sudo bash /var/www/<папка>/app/deploy/uninstall.sh           # служба, nginx, cron; данные остаются
sudo bash /var/www/<папка>/app/deploy/uninstall.sh --purge   # + папка сайта, /etc/mdhub, пользователь, сертификат
```

## Неполадки

| Что видно | В чём дело |
|---|---|
| «Нет ветки … в …» на шаге 3 | неверный адрес репозитория или он закрыт: для приватного — адрес `git@…` |
| certbot не получил сертификат | DNS ещё не указывает на сервер или закрыт порт 80; проверить `dig +short <домен>`, затем установщик ещё раз |
| 502 Bad Gateway | MDhub не запущен: `supervisorctl status mdhub`, `tail -n 50 <папка>/logs/mdhub.log` |
| Открывается другой сайт сервера | vhost не включён или `server_name` не совпал: `ls -l /etc/nginx/sites-enabled/`, `nginx -T \| grep -n mdhub` |
| `{"error":"Недопустимый адрес."}` | домен не в `MDHUB_HOSTS` — проверьте `MDHUB_DOMAIN` в deploy.env и перезапустите установщик |
| После входа снова страница входа | сайт открыт по `http://` — cookie сессии ставится только по HTTPS |
| Бесконечная переадресация (Cloudflare) | в Cloudflare SSL/TLS не Flexible, а сервер — только порт 80 |
| 403 на всё (Cloudflare) | запросы идут мимо Cloudflare (запись не проксируется), а `MDHUB_CLOUDFLARE_ONLY=1` |
| 413 при вставке картинки | свой vhost без `client_max_body_size 30m` |
| «Ошибка обновления: git fetch …» | нет доступа к репозиторию; `tail <папка>/logs/update.log` |
| «Обновление … не встало, откат» | причина — в меню «Сервер» и `update.log`, код — в `app.bad` |
| Синхронизация «Нет связи» | токен ПК не совпал с `MDHUB_SYNC_TOKENS` (401) или Cloudflare режет бота (403) |
