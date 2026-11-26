# MDhub на своём компьютере

*English: [../local.md](../local.md)*

## Что нужно

- [Node.js](https://nodejs.org) 20 или новее;
- git;
- Windows, macOS или Linux. Окно для Windows — в [windows.md](windows.md).

## Установка

```sh
git clone https://github.com/Uspex/mdhub.git mdhub/app
cd mdhub/app
npm ci --ignore-scripts          # библиотеки редактора; без них будет простое текстовое поле
node scripts/ctl.mjs start       # → http://127.0.0.1:34901
```

Код клонируется в `mdhub/app`, а данные экземпляра (`.env`, `data/`, `logs/`) MDhub держит папкой выше — в `mdhub/`.
Обновление кода не трогает ваши проекты и настройки.

## Команды

```sh
node scripts/ctl.mjs start      # запустить фоном и открыть браузер (--no-open — не открывать)
node scripts/ctl.mjs stop
node scripts/ctl.mjs restart
node scripts/ctl.mjs status
node scripts/ctl.mjs logs       # последние строки logs/mdhub.log
```

## Проекты

Проект — любая папка с `.md`: список проектов → **Открыть…** → путь и название. Названия и порядок MDhub хранит в
файлах `.kb.json` внутри папки, сами md-файлы не меняет. Удалённое уходит в `.mdhub_trash` внутри проекта.

## Настройки

Всё — в `mdhub/.env` (папка над `app`); образец с пояснениями — [`.env.example`](../../.env.example). Без `.env` MDhub
работает локально на `127.0.0.1:34901` без входа. Другой файл: `node scripts/ctl.mjs start --env <файл>`.

| Переменная | Что | По умолчанию |
|---|---|---|
| `MDHUB_MODE` | `local` — свой компьютер, без входа; `server` — см. [server.md](server.md) | `local` |
| `MDHUB_PORT` | порт | `34901` |
| `MDHUB_LISTEN` | адрес, который слушает сервер | `127.0.0.1` |
| `MDHUB_HOSTS` | допустимые заголовки `Host` через запятую | `127.0.0.1:<порт>,localhost:<порт>` |
| `MDHUB_DATA` | папка данных (реестр проектов, состояние синхронизации), от папки `.env` | `data` |
| `MDHUB_SYNC_URL`, `MDHUB_SYNC_TOKEN` | синхронизация с сервером — см. [sync.md](sync.md) | — |
| `MDHUB_LANG` | язык логов, статуса обновлений, сообщений командной строки и `MDhub.exe`: `en` или `ru` | `en` |

После правки `.env` — перезапуск MDhub.

## Язык интерфейса

Английский (по умолчанию) или русский. При первом запуске MDhub спрашивает, какой нужен, — в конфиг лезть не надо. Сменить потом: **«Настройки»** (шестерёнка, Ctrl+,) → **«Язык»**: English /
«Русский» / «Авто» (язык браузера). Выбор хранится на устройстве; на странице входа — свой переключатель EN / RU.
Сообщения сервера приходят на том же языке.

Тексты, которые не идут от редактора, — логи сервера, статус обновлений, сообщения `ctl.mjs` и `MDhub.exe`, ошибки
запуска — на языке `MDHUB_LANG` из `.env`: `en` (по умолчанию) или `ru`. На ПК MDhub записывает его туда сам, когда вы
выбираете язык (первый запуск или «Настройки»); на сервере его задаёт установщик.

## Обновление

```sh
cd mdhub/app
git pull
npm ci --ignore-scripts          # только если поменялся package-lock.json
node scripts/ctl.mjs restart
```
