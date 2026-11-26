# MDhub builds

Built by `scripts/release.mjs` on 26-11-2026 from version **0.1.5** (build `8150d0c7c9c3`).

| File | For | Size | sha256 | How to install |
|---|---|---|---|---|
| [`android/MDhub.apk`](android/MDhub.apk) | Android 8.0+ | 29 KB | `4f75b87b6b0ac1338c0f2ab5282ac44dd81511d92a938efdac3ba85417d7c697` | [EN](../docs/android.md) · [RU](../docs/ru/android.md) |
| [`windows/MDhub.exe`](windows/MDhub.exe) | Windows 10/11 app window | 25 KB | `3deb226c6a87736a9fae2efe86d15921b93b239c29acb5d2ac1989b9dfc3349b` | [EN](../docs/windows.md) · [RU](../docs/ru/windows.md) |

- **Android** — a shell over MDhub on your server: install the APK, enter your server address (`https://…`) on first
  launch. Server setup: [docs/server.md](../docs/server.md) · [Russian](../docs/ru/server.md).
- **Windows** — the MDhub window over MDhub on your computer; needs Node.js 20+ and the cloned repository. Install with
  `node windows\build.mjs --install --prebuilt`.

To build them yourself — [docs/development.md](../docs/development.md) · [Russian](../docs/ru/development.md).
