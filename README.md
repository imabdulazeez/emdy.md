<div align="center">

<a href="https://emdy.md"><img src="public/logo.svg" alt="emdy logo" width="96" height="96"></a>

# emdy

**A beautiful, local-first Markdown editor for your browser and your desktop.**

No account, no server, no tracking. Your documents are plain `.md` files stored on your device.

[![CI](https://github.com/imabdulazeez/emdy.md/actions/workflows/ci.yml/badge.svg)](https://github.com/imabdulazeez/emdy.md/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Solid 2](https://img.shields.io/badge/Solid-2-2c4f7c?logo=solid&logoColor=white)](https://www.solidjs.com)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Local-first](https://img.shields.io/badge/local--first-100%25-2d4bd1)](#-privacy)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#-contributing)

[**Try it at emdy.md**](https://emdy.md) · [Features](#-features) · [Desktop app](#%EF%B8%8F-desktop-app) · [Privacy](#-privacy) · [Development](#%EF%B8%8F-development) · [Deploying](#-building-and-deploying)

<br>

<img src="docs/screenshots/editor-light.png" alt="The editor in light mode, with the document list on the left and an outline beside the page">

</div>

## ✨ Features

- ✍️ **Two ways to write.** Raw Markdown, or an editable preview that formats as you type.
- 🧩 **Rich Markdown.** Tables, task lists, footnotes, and syntax-highlighted code blocks.
- 🧭 **Outline.** Every document's headings, shown beside the page.
- ⚡ **Composer menus.** Type `/` for blocks and `@` for dates, headings, and links to other documents.
- 🔗 **Linked documents.** Links between documents stay correct when you rename one.
- 🪟 **Split view.** Cmd-click a document (Ctrl-click on Windows and Linux), or choose **Open in split view** from its context menu, to open it beside the one you're editing.
- 📌 **Pinning.** Pin the documents you use most to the top of the sidebar.
- 🏷️ **Document icons.** Give a document a Lucide icon, an emoji, or your own letters, in the colour you choose. Without one, it gets a monogram from its title.
- 🎯 **Focus mode.** Hides everything except the page.
- 🎨 **Themes.** Light and dark modes, six colour themes, and a choice of document font.
- 📤 **Export.** Save a document as Markdown, Word, or PDF.
- 📦 **Portable library.** Export every document to one file and import it in another browser.
- 🖥️ **Desktop app.** The same editor for macOS, Windows, and Linux, working on a real folder of `.md` files.
- ⌨️ **Keyboard first.** Every action has a shortcut. Press `Ctrl+/` (`Cmd+/` on macOS) to see them.

## 📸 Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/editor-dark.png" alt="The same document in dark mode"></td>
    <td width="50%"><img src="docs/screenshots/slash-menu.png" alt="The block menu opened by typing a slash"></td>
  </tr>
  <tr>
    <td align="center">Dark mode</td>
    <td align="center">Block menu</td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/focus-mode.png" alt="Focus mode, showing only the document"></td>
  </tr>
  <tr>
    <td colspan="2" align="center">Focus mode</td>
  </tr>
</table>

## 🖥️ Desktop app

The desktop app is the same editor in an Electron window. Instead of browser storage, your documents are plain `.md` files in a real folder, `~/Documents/emdy` by default, so you can open, sync, or back them up with any other tool. Edits made in other apps show up in emdy, and you can pick a different folder under **Change folder…** in settings.

You can also open Markdown files (`.md` and `.markdown`) that live somewhere else: with **File › Open…**, by dropping them on the window, or through your system's "Open with". They are edited in place, never copied into your documents folder, and appear in the sidebar under **Other folders**, where **Close** removes them from the list without touching the file.

macOS releases are signed and notarized by Apple. The Windows installer is unsigned, so Windows may warn you the first time you open it.

### Installing on Linux

On Ubuntu 23.10 and later, install the `.deb`. Those releases restrict the unprivileged user namespaces Chromium's sandbox needs, and the `.deb` installs an AppArmor profile that allows them. The AppImage and tar.gz can't install that profile, so they may abort at launch with a `chrome-sandbox` error unless you add the profile yourself or lift the restriction. Never run emdy with the sandbox disabled to get around it.

## 🔒 Privacy

Everything happens on your device. In the browser, documents live in the [Origin Private File System](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) and settings live in local storage; in the desktop app, documents live in your documents folder. After it loads, the app makes no network requests except to show an image a document embeds by URL, and document routes use the URL fragment, so the host only ever sees a request for `/`. The desktop app blocks every other request outright.

> [!NOTE]
> Browser storage belongs to one browser on one site. To move your documents, use **Export as emdy archive (.json)** or **Export as Markdown (.zip)** and **Import documents** in settings. Either export also moves them between the browser and the desktop app. Import also accepts plain `.md` and `.markdown` files and zips of them.

## 🛠️ Development

**Prerequisites:** the [Vite+](https://viteplus.dev) global CLI, which manages Node 24 and pnpm for you:

```bash
curl -fsSL https://vite.plus | bash
```

On Windows, run `irm https://vite.plus/ps1 | iex` in PowerShell instead.

```bash
git clone https://github.com/imabdulazeez/emdy.md.git
cd emdy.md
vp install
vp dev
```

### Checks and tests

Run the checks and unit tests before sending a change:

```bash
vp check   # format, lint, and type check
vp test    # unit and component tests
```

The browser tests use Playwright:

```bash
vp exec playwright install chromium
vp run test:browser
```

### Desktop app

```bash
vp run dev:desktop     # Electron on the dev server, with ~/Documents/emdy-dev as the documents folder
vp run build:desktop   # build the renderer, main process, and preload into out/desktop/app
vp run start:desktop   # build, then run the built app
```

The desktop tests drive the real app with Playwright:

```bash
vp run test:desktop
```

### Tech stack

| Area      | Choice                                                                            |
| --------- | --------------------------------------------------------------------------------- |
| UI        | [Solid 2](https://www.solidjs.com) with [Solidcn](https://solidcn.dev) primitives |
| Editor    | [CodeMirror 6](https://codemirror.net)                                            |
| Styling   | [Tailwind CSS v4](https://tailwindcss.com) with theme tokens                      |
| Toolchain | [Vite+](https://viteplus.dev)                                                     |
| Desktop   | [Electron](https://www.electronjs.org) and electron-builder                       |
| Testing   | Vitest, Solid Testing Library, and [Playwright](https://playwright.dev)           |
| Hosting   | Static files on [Cloudflare Workers](https://workers.cloudflare.com)              |

## 🚀 Building and deploying

```bash
vp build
vp preview
```

The output in `dist` is a static site and can be served from any static host.

The live site runs on Cloudflare Workers, which serve only the files in `dist`. To deploy your own copy:

1. Add your domain as a zone in Cloudflare and update the routes in `wrangler.jsonc` to match.
2. Sign in with `vp exec wrangler login`.
3. Run `vp run deploy`.

### Desktop installers

```bash
vp run package:mac     # DMG and zip
vp run package:win     # NSIS installer
vp run package:linux   # AppImage, tar.gz, and deb
```

`vp run package:desktop` builds for the current platform. Installers land in `out/desktop/release`. These local builds are not signed for distribution: the mac build is signed ad hoc, with hardened runtime and notarization off, because both need an Apple Developer ID.

To cut a release, open **Actions › Desktop builds › Run workflow** on GitHub and choose `patch`, `minor`, or `major`. The workflow bumps the latest released version, builds each platform on its own runner, and attaches the installers to a draft release. Review the draft and publish it; GitHub creates the version's tag then. Choosing `test build` only uploads the installers to the run, for three days. The `version` in `package.json` is a placeholder for local and test builds, so never edit it for a release.

#### Signing macOS releases

A release signs and notarizes the mac apps with `electron-builder.signed.yml`, and stops before building if one of these repository secrets is missing. Test builds need none of them.

| Secret                     | Value                                                        |
| -------------------------- | ------------------------------------------------------------ |
| `MAC_CERTIFICATE`          | The Developer ID Application certificate, a base64 `.p12`    |
| `MAC_CERTIFICATE_PASSWORD` | The password the `.p12` was exported with                    |
| `APPLE_API_KEY_P8`         | The contents of an App Store Connect team API key (`.p8`)    |
| `APPLE_API_KEY_ID`         | That key's ID                                                |
| `APPLE_API_ISSUER`         | The issuer ID shown above the team keys in App Store Connect |

## 🤝 Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## 📄 License

Released under the [MIT License](LICENSE).
