# Готовые сборки MDhub

Собраны `scripts/release.mjs` 26-11-2026 из версии **0.1.12** (сборка `28315d3e7871`, с правками не в git).

| Файл | Для чего | Размер | sha256 |
|---|---|---|---|
| [`android/MDhub.apk`](android/MDhub.apk) | Android 8+ (APK) | 25 КБ | `9d69bc3451a4e396bd47cc50f76a653135fc2ffc048a1f24706cbd14317772af` |
| [`windows/MDhub.exe`](windows/MDhub.exe) | Windows 10/11 (окно MDhub) | 24 КБ | `840ea1155d017da87999d0481523a4e27935a3f51b5e944edb5b9e524aea0f1a` |

## Android

Приложение — оболочка над MDhub на вашем сервере: само ничего не хранит, всё приходит с сервера (как его поставить —
[`deploy/README.md`](../deploy/README.md)). Скачайте `MDhub.apk` на телефон, откройте и разрешите установку из этого
источника. При первом запуске введите адрес сервера (`https://…`), затем — пароль входа MDhub.

Адрес меняется ярлыком «Сменить сервер» (долгое нажатие на значок приложения). Обновление — поставить новый APK поверх.

## Windows

`MDhub.exe` — окно MDhub (Edge в режиме приложения) над MDhub на этом компьютере. Нужен Node.js 20+ и клон репозитория
(`git clone … mdhub/app`, см. [README](../README.md)); exe ищет папку MDhub выше себя и работает прямо отсюда. Ярлыки,
MDhub в «Открыть с помощью» для `.md` и автозапуск:

```powershell
node app\windows\build.mjs --install --prebuilt     # --no-autostart — без автозапуска, --uninstall — убрать
```

`--prebuilt` копирует этот exe в `mdhub\dist\windows` и ставит оттуда; без него установщик соберёт exe сам
компилятором .NET Framework, который есть в Windows.

## Собрать самому

`node android/build.mjs` (Android SDK, JDK из Android Studio) и `node windows/build.mjs` — см. README. Эти файлы
обновляет `node scripts/release.mjs`.
