# MDhub

MDhub is a Markdown editor for your computer and your phone. Work on a project locally on your computer and pick it up
online — in the mobile app or in a browser.

[Try the demo](https://mdhub.chernoshtan.com/demo) · [Project website](https://mdhub.chernoshtan.com/)

![The MDhub editor: project tree, tabs, toolbar and a document with lists, tasks, a quote, a table and code](docs/img/editor.png)

## Why I built MDhub

I tried several Markdown editors, but none of them fit the way I work. I needed to edit documents on my computer and
carry on from my phone.

I already had my own server for storage and sync. I wanted to use it instead of paying for a separate cloud storage
subscription. So I built MDhub.

## What the editor can do

- **Text formatting.** The toolbar has headings, emphasis, lists, task checkboxes and links. The «Разметка» (Markdown)
  button shows the raw Markdown.
- **Document outline.** A panel on the right lists the document headings; click one to jump to it.
- **Tables.** Edit the contents of a Markdown table right in its cells.
- **Images.** Paste an image from the clipboard or drag it into the document. The image file is saved in the project
  folder.
- **Folder and file tree.** Reorder sections and give them titles in any language: on disk it is `links_and_images.md`,
  in the tree — «Ссылки и изображения». For new files MDhub suggests a transliterated, lowercase name with underscores.
  Pin files and folders to **Favorites** above the tree.
- **JSON files.** `.json` files sit in the tree next to documents and open as a tree, a table (for an array of objects)
  or text with highlighting and error marks. Edits change only the value you edit — indents and key order stay.
- **Canvases.** `.canvas` files (the open JSON Canvas format) are boards: Markdown cards, project files and images
  dragged from the tree, images pasted from the clipboard, links, groups, connections with arrows and labels, colors, freehand drawing and simple shapes (outline or fill); pan and zoom
  with the mouse or fingers. The file stays plain JSON — one card or connection per line.
- **Bringing files in.** Drag files and whole folders from Explorer onto the tree (or use «Upload files…»). Before
  anything is copied you see a tree of what will and won't be transferred, and why; names are kept as they are.
- **Navigation.** Open documents in tabs, follow links between pages and search the whole project at once.
- **Working alongside AI.** When an agent changes an open document on disk, MDhub picks up the edit. If the editor has
  unsaved changes, MDhub pauses autosave and reports a conflict.
- **Computer and Android.** On a PC the project is available offline in a browser or the Windows app. On Android the app
  opens the project on your server. Sync carries edits both ways.

The interface is in English (default) and Russian — switch it in Settings.

## Documentation

- [How MDhub works](docs/how-it-works.md) — where documents are stored and how the editor handles external edits.

### Installation and setup

- [Running on your computer](docs/local.md) — install the local editor, open it in a browser and connect a project
  folder.
- [Windows app](docs/windows.md) — set up a separate editor window and opening Markdown files from Explorer.
- [Server (VPS) installation](docs/server.md) — deploy MDhub on your own server and set up HTTPS access.
- [Sync with a PC](docs/sync.md) — link a local folder to a project on the server.
- [Android app](docs/android.md) — install the APK and connect to your server from your phone.

### Builds and development

- [Ready-made builds](releases/README.md) — download the Windows or Android app.
- [Development and builds](docs/development.md) — run the tests and build your own version of MDhub.

## Документация на русском

- [Как устроен MDhub](docs/ru/how-it-works.md) — где хранятся документы и как редактор обрабатывает внешние правки.

### Установка и настройка

- [Запуск на компьютере](docs/ru/local.md) — установите локальный редактор, откройте его в браузере и подключите папку
  проекта.
- [Приложение для Windows](docs/ru/windows.md) — настройте отдельное окно редактора и открытие Markdown-файлов из
  Проводника.
- [Установка на VPS](docs/ru/server.md) — разверните MDhub на своём сервере и настройте доступ по HTTPS.
- [Синхронизация с ПК](docs/ru/sync.md) — свяжите локальную папку с проектом на сервере.
- [Приложение для Android](docs/ru/android.md) — установите APK и подключитесь к своему серверу с телефона.

### Сборки и разработка

- [Готовые сборки](releases/README.md) — скачайте приложение для Windows или Android.
- [Разработка и сборка](docs/ru/development.md) — запустите тесты и соберите свою версию MDhub.

[MIT License](LICENSE)
