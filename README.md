# MDhub

База знаний в обычных `.md`-файлах: проекты, дерево с человеческими названиями поверх имён файлов, вкладки, редактор с
оформлением по мере набора, поиск, синхронизация ПК ↔ сервер. Файлы на диске остаются главными — их можно править
любым редактором, скриптами и агентами, MDhub подхватит правки.

*A self-hosted knowledge base on plain Markdown files: projects, a tree with human-readable titles over file slugs, tabs,
a live-formatting editor (CodeMirror 6), search, PC ↔ server sync. UI is in Russian.*

## Возможности

- **Файлы — истина.** Названия и порядок хранятся рядом, в `.kb.json` каждой папки; в сами `.md` ничего не пишется.
  Имена на диске — транслит (`Основной цикл` → `osnovnoy_tsikl.md`), переименование не ломает ссылки.
- **Редактор** на CodeMirror 6: значки разметки скрыты, таблицы правятся по ячейкам, флажки задач щелчком, картинки
  вставкой из буфера и перетаскиванием, блоки кода, шапка файла (frontmatter), режим «Разметка» с исходным текстом.
- **Ссылки между файлами** — обычные относительные markdown-ссылки; при перемещении файла переписываются во всём проекте.
- **Поиск** по тексту всего проекта, корзина вместо удаления, подхват правок с диска, вкладки.
- **Сервер** с входом по паролю и синхронизацией с ПК (своя, без сторонних программ; конфликты — копией рядом).
- **Окно для Windows** (Edge в режиме приложения, открытие `.md` из Проводника) и **приложение для Android** (оболочка
  над сервером).
- Сервер — Node.js без зависимостей; у клиента одна библиотека — CodeMirror 6.

## Быстрый старт на своём компьютере

Нужен [Node.js](https://nodejs.org) 20+.

```sh
git clone https://github.com/Uspex/mdhub.git mdhub/app
cd mdhub/app
npm ci --ignore-scripts          # библиотеки редактора; без них будет простое текстовое поле
node scripts/ctl.mjs start       # → http://127.0.0.1:34901
```

Код клонируется в `mdhub/app`, а данные экземпляра (`.env`, `data/`, `logs/`) MDhub держит папкой выше — в `mdhub/`.
Так обновление кода (`git pull`) не трогает ваши проекты и настройки.

Управление: `node scripts/ctl.mjs start | stop | restart | status | logs`. Проект — любая папка с `.md`: в списке
проектов → «Открыть…».

**Окно для Windows:** `node windows/build.mjs --install` — `MDhub.exe`, ярлыки, MDhub в «Открыть с помощью» для `.md`,
автозапуск (`--no-autostart` — без него, `--uninstall` — убрать, `--prebuilt` — взять готовый exe из `releases/`).

## Готовые сборки

В [`releases/`](releases/README.md) — **`MDhub.apk`** для Android (вводите адрес своего сервера при первом запуске) и
**`MDhub.exe`** — окно для Windows. Там же версии, sha256 и как ставить. Обновляет их `node scripts/release.mjs`.

## Настройки

Всё — через `.env` в папке экземпляра (`mdhub/.env`, образец с пояснениями — [`.env.example`](.env.example)). Без
`.env` MDhub работает локально: `127.0.0.1:34901`, без входа. Другой файл: `node scripts/ctl.mjs start --env <файл>`.

## Сервер

Установка на VPS (Debian / Ubuntu) — одна команда с вопросами по шагам: домен, HTTPS (Let's Encrypt, Cloudflare или свой
прокси), порт, обновления из git, бэкап.

```sh
curl -fsSLO https://raw.githubusercontent.com/Uspex/mdhub/master/deploy/install.sh
sudo bash install.sh
```

Подробно — [`deploy/README.md`](deploy/README.md).

## Android

Готовый APK — [`releases/android/MDhub.apk`](releases/android/MDhub.apk). Собрать самому:
`node android/build.mjs [--install]` — APK без Gradle, инструментами Android SDK (build-tools, платформа, JDK из Android
Studio). Адрес сервера по умолчанию — `MDHUB_ANDROID_SERVER` в `.env`. Ключ подписи создаётся при первой сборке в
`~/.mdhub/` — храните его: с другим ключом обновление поверх не встанет.

## Проверки

```sh
npm test                            # ядро, синхронизация, версии (node:test)
node scripts/sync-check.mjs         # сервер и синхронизация на двух экземплярах
node scripts/update-check.mjs       # обновление сервера из git, с откатами (без сети)
```

## Лицензия

[MIT](LICENSE).
