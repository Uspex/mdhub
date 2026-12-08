# MDhub for Windows

*Русский: [ru/windows.md](ru/windows.md)*

`MDhub.exe` opens MDhub in its own window (Microsoft Edge in app mode, or Chrome) on top of MDhub running on your
computer. It works offline and needs no server.

What you get:

- **Start menu and desktop shortcuts**;
- **MDhub in "Open with" for `.md`, `.json`, `.canvas` and images** — a file inside a connected folder opens in its project; a file elsewhere opens in **Файлы** (Files), its folder is not connected (see [local.md](local.md#files-without-a-project)); a folder is connected as a project;
- **one window** — opening another file brings the existing window to the front;
- **Открыть…** (Open…) in the project list uses the standard Windows folder picker, **Открыть файл…** (Open file…) — the file picker;
- **a file dropped into the window** opens: MDhub finds its path in open Explorer windows, on the desktop, in Downloads and Documents;
- **Орфография** (Spelling) button: checks the document with Windows dictionaries (languages — in **Настройки**, Settings);
- **autostart** of the MDhub server when you sign in to Windows (optional).

## Requirements

- Windows 10 or 11;
- MDhub installed as described in [local.md](local.md) (Node.js 20+, `mdhub/app`);
- Microsoft Edge (installed with Windows) or Google Chrome.

## Install

From the ready-made build in the repository:

```powershell
cd mdhub\app
node windows\build.mjs --install --prebuilt
```

Or build the exe yourself (uses the .NET Framework 4 compiler that ships with Windows):

```powershell
node windows\build.mjs --install
```

Options: `--no-autostart` — skip autostart; `--uninstall` — remove shortcuts, the file association and autostart (the exe
and your data stay). Without `--install` the command only builds `mdhub\dist\windows\MDhub.exe`.

Windows lets only the user choose the default app: **right-click a `.md` file → Open with → Choose another app → MDhub →
Always**.

Everything is written to your user profile (HKCU) — no administrator rights needed.

## Notes

- Language: the window follows MDhub's interface language (Settings → Language); the exe's own messages and the
  folder picker — `MDHUB_LANG` from `mdhub.env` (`en` by default).
- Closing the window does not stop the server; `node scripts\ctl.mjs stop` does.
- The window keeps its own browser profile in `%LOCALAPPDATA%\MDhub\window` (size, position, spelling dictionary).
- `MDhub.exe` looks for the MDhub folder above its own location, so it also runs directly from `app\releases\windows`.
