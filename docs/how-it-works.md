# How MDhub works

*Русский: [ru/how-it-works.md](ru/how-it-works.md)*

## A project on disk

A project is the folder you opened in MDhub. Subfolders become sections of the tree, and every document stays a plain
`.md` file. For each folder MDhub keeps the titles and order of its items in a separate `.kb.json` file.

When you create a document, MDhub suggests a lowercase file name, transliterates Cyrillic and separates words with
underscores. For example, in the demo project the page "Links and images" is stored as `links_and_images.md`. If you
rename it in the tree to «Ссылки и изображения», the file path and links to it stay the same. If you move the file
through MDhub, the editor updates relative Markdown links across the project. Documents deleted in the editor go to the
project's `.mdhub_trash` folder; the trash button above the tree lists them — restore to the same place
(with the title) or delete forever, one by one or all at once.

## What happens when you edit

A local Node.js server runs on your computer. It reads and writes the files, while a browser window or the Windows app
shows the editor. CodeMirror renders formatting on top of the source text. The «Разметка» (Markdown) button switches the
view of the same document.

Opening a page writes nothing to disk. After an edit, the editor saves the text automatically, keeping the file's own
line endings (LF or CRLF).

Another editor, a script or an AI can work with the same files. If an open document changes on disk, MDhub reloads it.
If the tab still has unsaved edits of its own, MDhub shows a conflict and pauses autosave. Before writing, the server
checks the hash of the version it read.

## Continuing on your phone

1. **On your computer** you edit the local copy of the project. The files are available even without a network.
2. **When connected to the VPS**, the local MDhub compares the linked project with the server copy and carries changes
   both ways.
3. **On Android** the app opens your server over HTTPS. You pick the same document and edit it on the server. The edits
   appear on the PC at the next sync. The phone needs a connection to the server.

If the same document was changed independently on the PC and on the VPS since the last sync, the PC version keeps the
original name and the server version is saved next to it as a separate file. Both versions are available on both
devices. [More about sync](sync.md)

## What the public demo shows

The public website shows the editor with a sample project. You can change the text, try a table or open another
document. Edits stay in the visitor's browser. Your working projects open in your own MDhub instance.
[Open the demo](https://mdhub.chernoshtan.com/demo)

[Back to the overview and guides](../README.md)
