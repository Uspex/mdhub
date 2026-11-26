# MDhub builds

Built by `scripts/release.mjs` on 26-11-2026 from version **0.1.1** (build `dd0dcfeba5f9`).

| File | For | Size | sha256 | How to install |
|---|---|---|---|---|
| [`android/MDhub.apk`](android/MDhub.apk) | Android 8.0+ | 25 KB | `86dcfc75acf1a63e6a2b8c1dbc6ab8b6e8c7aefb6be9b78cf91722cb4a2f5e35` | [EN](../docs/android.md) · [RU](../docs/ru/android.md) |
| [`windows/MDhub.exe`](windows/MDhub.exe) | Windows 10/11 app window | 24 KB | `11bc32314ac832a187aeaa427fdb97f5533384fe6568aa1aa4703e434da29dc6` | [EN](../docs/windows.md) · [RU](../docs/ru/windows.md) |

- **Android** — a shell over MDhub on your server: install the APK, enter your server address (`https://…`) on first
  launch. Server setup: [docs/server.md](../docs/server.md) · [Russian](../docs/ru/server.md).
- **Windows** — the MDhub window over MDhub on your computer; needs Node.js 20+ and the cloned repository. Install with
  `node windows\build.mjs --install --prebuilt`.

To build them yourself — [docs/development.md](../docs/development.md) · [Russian](../docs/ru/development.md).
