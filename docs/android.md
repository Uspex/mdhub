# MDhub for Android

*Русский: [ru/android.md](ru/android.md)*

The app is a thin shell over MDhub on **your server** (see [server.md](server.md)): it stores nothing itself, and new
features arrive from the server — no reinstall needed.

## Install

1. Download [`releases/android/MDhub.apk`](../releases/android/MDhub.apk) to the phone (Android 8.0 or newer).
2. Open it and allow installing apps from this source.
3. On first launch enter your server address — `https://…` only (sign-in works over HTTPS only), then your MDhub password.

Sign-in is kept for 30 days. To change the server: long-press the app icon → **Сменить сервер** (Change server), or use the button on the
**Сервер недоступен** (Server unavailable) screen.

To update, install a newer APK over the old one. An APK signed with a different key cannot be installed over — remove the
app first.

## What works

- the app's own screens (server address, "server unavailable") are in English; the editor follows MDhub's interface
  language (Settings → Language);
- the full editor, tree and search, adapted for narrow screens;
- links to your server open inside the app, other links — in the phone's browser;
- images: pick a file or take a photo with the camera;
- **Back** closes menus and dialogs, then returns from a document to the tree, then exits on a second press.

## Build it yourself

Requirements: Android SDK (build-tools and a platform, e.g. from Android Studio's SDK Manager) and JDK 17+ (Android
Studio's `jbr` is picked up automatically). No Gradle, nothing is downloaded.

```sh
cd mdhub/app
node android/build.mjs              # → mdhub/dist/MDhub-<version>.apk
node android/build.mjs --install    # build and install on a phone connected over USB (USB debugging on)
node android/build.mjs --public     # without a default server address (as in releases/)
```

| Setting | Where | Meaning |
|---|---|---|
| `MDHUB_ANDROID_SERVER` | `mdhub/.env` or environment | server address pre-filled on first launch (`https://…`) |
| `MDHUB_ANDROID_LANG` | `mdhub/.env` or environment | language of the app's own screens: `en` (default), `ru`, `auto` (phone language) |
| `ANDROID_HOME` | environment | Android SDK folder (default `%LOCALAPPDATA%\Android\Sdk`) |
| `JAVA_HOME` | environment | JDK folder (default — Android Studio's `jbr`) |

The signing key is created on the first build in `~/.mdhub/android-release.jks` (password next to it in `.pass`). **Keep
it**: updates must be signed with the same key.
