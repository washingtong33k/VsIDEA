<p align="center">
  <img src="images/logo.png" alt="VsIDEA logo" width="160">
</p>

# VsIDEA — IntelliJ habits for VS Code

[![CI](https://github.com/washingtong33k/VsIDEA/actions/workflows/ci.yml/badge.svg)](https://github.com/washingtong33k/VsIDEA/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

VsIDEA brings the IntelliJ IDEA features people miss most to VS Code: **Shift-Shift**,
**Run Anything**, **Local History**, **Shelve & Changelists**, **File Structure**,
**bookmarks with mnemonics**, **scratch files**, IDEA-style **auto save** and the
IntelliJ **New UI file icons**.

It was inspired by [OpenIDEA](https://github.com/l0ng-ai/openidea), an IntelliJ-style IDE
rebuilt in Rust.

## Contents

- [Install](#install)
- [Features](#features)
- [Shortcuts](#shortcuts)
- [Settings](#settings)
- [Development](#development)
- [License](#license)

## Install

**From a release:** download `vsidea-<version>.vsix` from the
[Releases page](https://github.com/washingtong33k/VsIDEA/releases), then in VS Code run
**Extensions: Install from VSIX…** (or `code --install-extension vsidea-<version>.vsix`).

**From source:**

```bash
git clone https://github.com/washingtong33k/VsIDEA.git
cd VsIDEA
npm install
npm run package
code --install-extension vsidea-*.vsix
```

Requires VS Code 1.90 or newer. To get the icons, pick **Preferences: File Icon Theme ›
VsIDEA (IntelliJ New UI)**.

## Features

### Search Everywhere (Shift Shift)

One popup for everything, with tabs **All / Classes / Files / Symbols / Actions / Text**.
<kbd>Tab</kbd> and <kbd>Shift+Tab</kbd> switch tabs.

- An empty query lists recent files and recent actions.
- `Foo.ts:42` (or `Foo.ts:42:7`) opens the file at that line.
- Files match IDEA-style (`uCo` finds `UserController.ts`), and recently opened files rank higher.
- Classes and symbols come from your language servers. Text search uses the ripgrep that ships
  with VS Code, and falls back to a built-in scanner when it can't be found.
- Actions cover every command that has a title.
- Text selected in the editor fills in the query.

**Find Action** (<kbd>⌘⇧A</kbd> / <kbd>Ctrl+Shift+A</kbd>) opens straight on the Actions tab.
**Recent Files** (<kbd>⌘E</kbd> / <kbd>Ctrl+E</kbd>) preselects the previous file, so
<kbd>⌘E</kbd> <kbd>Enter</kbd> flips between two files; press <kbd>⌘E</kbd> again to see only
edited files.

### Run Anything (Ctrl Ctrl)

Type a shell command and press Enter to run it in a "Run Anything" terminal in the project
folder. You can also pick a task (npm scripts included) or a launch configuration, to run or
debug. Recent commands come first.

### File Structure

The outline of the current file as a filterable list. The symbol at the caret is preselected,
the editor follows your selection, Enter jumps there and Escape takes you back.

### Bookmarks with mnemonics

- **Toggle Bookmark** marks the caret line.
- **Toggle Bookmark with Mnemonic** gives it a digit or letter, shown in the gutter.
- **Go to Bookmark** (<kbd>Ctrl+digit</kbd>) jumps to a numbered bookmark.
- **Show Bookmarks** lists them all, with optional descriptions.

Bookmarks move with their lines as you edit and are kept per workspace.

### Scratch files

**New Scratch File** asks for a language and opens `scratch_N.<ext>`. Scratches live outside
your projects, are shared by all of them, and are listed in the **Scratches** view of the
Explorer.

### Local History

VsIDEA records a version of a file every time you save it, when it changes outside the editor
(a `git checkout`, a code generator) and just before it is deleted. Versions are kept for 5 days
by default.

- **Show History** (editor, tab or Explorer context menu) lists the versions. Enter compares a
  version with the current file; the button reverts to it.
- **Put Label** marks a point in time ("before refactoring"), shown between the versions.
- **Recent Changes** lists every file with history, deleted files included, so they can be restored.

### Changelists and Shelf

Two views in the Source Control side bar.

- **Changelists** groups your changes into named lists. New changes go to the active list. Move
  files by drag and drop or with **Move to Another Changelist…** (also in the Explorer and
  Source Control menus), and commit one list on its own with its ✓ button.
- **Shelf**: **Shelve Changes…** saves changes as a patch, plus copies of new files, inside
  `.git`, then reverts them. **Unshelve** applies them again into a changelist named after the
  shelf, merging through Git if the files changed in the meantime.

### Resolve Conflicts

When a merge, pull or rebase leaves conflicts, VsIDEA offers to resolve them. **Git: Resolve
Conflicts…** lists the conflicted files. Each file has **Accept Yours** / **Accept Theirs**
buttons for the whole file; Enter opens it in VS Code's own merge editor. Files deleted on one
side, or binary, offer to take one version.

### Auto save

IntelliJ combines several triggers, while VS Code's `files.autoSave` allows only one. VsIDEA
saves all files:

- when the VS Code window loses focus;
- after 15 seconds without typing or moving the caret;
- when a run or debug session starts;
- optionally, when you switch editor tabs.

Untitled files, excluded globs and files with unresolved Git conflicts are never saved
automatically.

### Terminal button

A **Terminal** button (icon and label) at the far left of the status bar, under the activity bar, shows or hides
the terminal, like IntelliJ's Terminal tool window button. VS Code doesn't let extensions add
buttons to the bottom of the activity bar (next to Accounts and Manage), so this is the closest
spot. Hide it with `vsidea.statusBar.terminalButton`, or right-click the status bar.

### IntelliJ New UI file icons

72 IntelliJ "New UI" file and folder icons, each in a light and a dark variant. Special folders
(`src`, `test`, `resources`, `node_modules`, `dist`, `.github`…) get IntelliJ's source root,
test root, library and excluded-folder icons.

Only Apache-2.0 icons are included: platform icons come from
[intellij-community](https://github.com/JetBrains/intellij-community), and plugin icons are kept
only when their SVG header names the Apache 2.0 license. Icons from JetBrains' closed-source
plugins (C/C++, Go, Rust, Dart, Sass, CMake) are left out. `npm run icons` regenerates the set.

## Shortcuts

| Action | macOS | Windows / Linux |
| --- | --- | --- |
| Search Everywhere | <kbd>Shift</kbd> <kbd>Shift</kbd> | <kbd>Shift</kbd> <kbd>Shift</kbd> |
| Switch Search Everywhere tab | <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> | <kbd>Tab</kbd> / <kbd>Shift+Tab</kbd> |
| Find Action | <kbd>⌘⇧A</kbd> | <kbd>Ctrl+Shift+A</kbd> |
| Recent Files (again: edited only) | <kbd>⌘E</kbd> | <kbd>Ctrl+E</kbd> |
| Run Anything | <kbd>Ctrl</kbd> <kbd>Ctrl</kbd> | <kbd>Ctrl</kbd> <kbd>Ctrl</kbd> |
| Go to Class ¹ | <kbd>⌘O</kbd> | <kbd>Ctrl+N</kbd> |
| Go to File ¹ | <kbd>⌘⇧O</kbd> | <kbd>Ctrl+Shift+N</kbd> |
| Go to Symbol ¹ | <kbd>⌘⌥O</kbd> | <kbd>Ctrl+Alt+Shift+N</kbd> |
| File Structure ¹ | <kbd>⌘F12</kbd> | <kbd>Ctrl+F12</kbd> |
| Toggle Bookmark ¹ | <kbd>F3</kbd> | <kbd>F11</kbd> |
| Bookmark with Mnemonic ¹ | <kbd>⌥F3</kbd> | <kbd>Ctrl+F11</kbd> |
| Show Bookmarks ¹ | <kbd>⌘F3</kbd> | <kbd>Shift+F11</kbd> |
| Go to Bookmark 0–9 ¹ | <kbd>Ctrl+0…9</kbd> | <kbd>Ctrl+0…9</kbd> |
| New Scratch File ¹ | <kbd>⌘⇧N</kbd> | <kbd>Ctrl+Alt+Shift+Insert</kbd> |

¹ These shortcuts replace VS Code defaults (for example <kbd>F3</kbd> is Find Next and
<kbd>⌘O</kbd> is Open File), so they are off until you turn on `vsidea.keymap.ideaShortcuts`.
The commands are always available from the Command Palette and from Find Action.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `vsidea.keymap.ideaShortcuts` | `false` | Use the IntelliJ shortcuts marked ¹ above. |
| `vsidea.autoSave.enabled` | `true` | Turn IDEA-style auto save on or off (also: **Toggle Auto Save**). |
| `vsidea.autoSave.onFrameDeactivation` | `true` | Save when the window loses focus. |
| `vsidea.autoSave.idleSeconds` | `15` | Save after this many idle seconds; `0` turns it off. |
| `vsidea.autoSave.beforeRun` | `true` | Save when a run or debug session starts. |
| `vsidea.autoSave.onEditorSwitch` | `false` | Save when switching editor tabs. |
| `vsidea.autoSave.exclude` | `[]` | Globs never saved automatically. |
| `vsidea.autoSave.showStatus` | `true` | Briefly show "Saved N files" in the status bar. |
| `vsidea.localHistory.enabled` | `true` | Record Local History. |
| `vsidea.localHistory.keepDays` | `5` | Days to keep versions (the newest version of a file is always kept). |
| `vsidea.localHistory.exclude` | `[]` | Extra globs never recorded (`node_modules`, `.git`, `out`, `dist` and `build` never are). |
| `vsidea.shelf.removeAppliedShelves` | `true` | Delete a shelf once it is unshelved without conflicts. |
| `vsidea.merge.offerOnConflict` | `true` | Offer to resolve conflicts when a merge, pull or rebase leaves them. |
| `vsidea.statusBar.terminalButton` | `true` | Show the terminal button at the far left of the status bar. |

## Development

```bash
npm install
npm test                  # compile + unit tests
npm run test:integration  # end-to-end checks in a real VS Code window
npm run package           # builds vsidea-<version>.vsix
npm run icons             # re-downloads the icon set
```

Open the folder in VS Code and press <kbd>F5</kbd> to start an Extension Development Host
with the extension loaded.

| Path | Contents |
| --- | --- |
| `src/searchEverywhere.ts`, `src/fuzzy.ts`, `src/recentFiles.ts` | Search Everywhere, Find Action, Recent Files |
| `src/runAnything.ts`, `src/fileStructure.ts` | Run Anything, File Structure |
| `src/bookmarks.ts`, `src/scratches.ts` | Bookmarks, scratch files |
| `src/localHistory.ts`, `src/autoSave.ts`, `src/glob.ts` | Local History, auto save |
| `src/vcs/` | Changelists, Shelf, Resolve Conflicts, Git helpers |
| `scripts/fetch-icons.mjs`, `icons/` | Icon theme generator and the generated theme |
| `src/test/` | Unit tests and the integration suite |

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The icons come from the IntelliJ
Platform and are Apache-2.0 as well. VsIDEA is not affiliated with or endorsed by JetBrains or
the OpenIDEA project.
