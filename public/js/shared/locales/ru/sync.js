// Russian translations: sync icon and versions (sync.js, shared/version.js).
export default {
  // sync icon in the header
  'Server': 'Сервер',
  'MDhub on a server. Click to log out': 'MDhub на сервере. Щелчок — выход',
  'Not synced': 'Не синхр.',
  'The project is not linked to a server. Click to link': 'Проект не привязан к серверу. Щелчок — привязать',
  'Syncing…': 'Сверка…',
  'Syncing with the server': 'Идёт сверка с сервером',
  'Offline': 'Нет связи',
  'Sync error: {error}': 'Ошибка синхронизации: {error}',
  'Conflicts: {n}': 'Конфликты: {n}',
  'Some files were changed on both sides. Click for the list': 'Есть файлы, изменённые с обеих сторон. Щелчок — список',
  'Synced': 'Синхр.',
  'Synced with {url} at {time}': 'Синхронизировано с {url} в {time}',
  'Server version {version}: {status}': 'Версия сервера {version}: {status}',

  // menu: linking and sync
  'There are no projects on the server. Connect a project folder in MDhub on the server.': 'На сервере нет проектов. Подключите папку проекта в MDhub на сервере.',
  'The project is linked to "{title}" on the server. First sync: matching files are linked, different ones become conflict copies.':
    'Проект привязан к «{title}» на сервере. Первая сверка: совпадающие файлы связываются, разные — копией-конфликтом.',
  'Server: {url} · project "{project}"': 'Сервер: {url} · проект «{project}»',
  'Error: {error}': 'Ошибка: {error}',
  'Last sync: {time}': 'Последняя сверка: {time}',
  'Not synced (larger than 15 MB): {n}': 'Не синхронизируются (больше 15 МБ): {n}',
  'Sync now': 'Сверить сейчас',
  'Conflict: {path} — the server version is in {copy}': 'Конфликт: {path} — серверная версия в {copy}',
  'Remove the conflicts from the list': 'Убрать конфликты из списка',
  'Link to another project…': 'Привязать к другому проекту…',
  'Unlink from the server': 'Отвязать от сервера',
  'The project is unlinked. The files on the PC and on the server stay as they are.': 'Проект отвязан. Файлы на ПК и на сервере остались как есть.',
  'Link to a project on the server…': 'Привязать к проекту на сервере…',
  'Updates: {error}': 'Обновления: {error}',
  'Log out': 'Выйти',

  // versions (shared/version.js compareBuilds → text)
  'MDhub on the PC: {version}': 'MDhub на ПК: {version}',
  'has changes not in git': 'есть правки не в git',
  'On the server: {version} — {status}': 'На сервере: {version} — {status}',
  'the server has MDhub without a version number — update it': 'на сервере MDhub без номера версии — обновите его',
  'same version': 'та же версия',
  'the server is outdated': 'сервер устарел',
  'the server is newer — update MDhub on the PC': 'на сервере новее — обновите MDhub на ПК',
  'same number, different code — build a new version': 'номер тот же, код другой — соберите новую версию',

  // server: updating from git
  '… and {n} more': '… и ещё {n}',
  'Updating from git is not set up: MDhub was not installed with deploy/install.sh': 'Обновление из git не настроено: MDhub поставлен не через deploy/install.sh',
  'Update check requested — within a minute': 'Проверка обновлений запрошена — в течение минуты',
  'Updates have not been checked yet': 'Обновления ещё не проверялись',
  'Updated from {from} to {to} {when} · checked {checked}': 'Обновлено с {from} до {to} {when} · проверено {checked}',
  "What's new:": 'Что нового:',
  'Steps: {steps}': 'Шаги: {steps}',
  'No updates (branch {branch}) · checked {checked}': 'Обновлений нет (ветка {branch}) · проверено {checked}',
  'Available: {version} — will be installed at the next check': 'Доступна {version} — поставится при следующей проверке',
  'Available: {version} — auto-install is off (update.mjs --install)': 'Доступна {version} — автоустановка выключена (update.mjs --install)',
  'Installing {version}…': 'Ставится {version}…',
  'The update to {version} failed, rolled back: {error}': 'Обновление до {version} не встало, откат: {error}',
  'Failed to install:': 'Не встало:',
  'Update error: {error} · {when}': 'Ошибка обновления: {error} · {when}',
  'Check for updates': 'Проверить обновления',
  'Check requested: the VPS will look at the git branch within a minute and install new commits, if there are any.':
    'Проверка запрошена: VPS посмотрит ветку в git в течение минуты и поставит новые коммиты, если они есть.',
};
