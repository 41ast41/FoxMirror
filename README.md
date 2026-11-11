<p align="center"><img src="assets/icons/png/icon-128.png" width="96" alt="FoxMirror icon"></p>

# FoxMirror

Offline one-way bookmark mirror from Firefox to Brave/Vivaldi.

Firefox (or LibreWolf, Zen, Waterfox, Floorp) stays the main browser. FoxMirror keeps
Brave or Vivaldi's bookmarks as an exact copy of it. Firefox's bookmarks are only
ever read, never changed. Everything stays on your PC: no accounts, no cloud, no network.

## How it works

```
Firefox profile ──(read a copy)──> FoxMirror helper ──(native messaging)──> FoxMirror extension ──> Brave bookmarks
```

- **Helper** (`helper/`): a small Windows program. The browser starts it only when the
  extension asks for bookmarks; it copies `places.sqlite` to a temp folder, reads the
  copy, sends the tree, and exits. Nothing runs in the background.
- **Extension** (`extension/`): makes Brave's bookmarks match the Firefox tree using
  Brave's own bookmark API, so the bookmark file can't be damaged. It only changes what
  differs (a sync with no changes writes nothing), and saves Brave's original bookmarks
  once before the first mirror. Extension ID: `hkecamkccjokecplmakgdmdndfgllnpf`.
- **Installer** (`installer/`): `FoxMirror-Setup-<version>.exe`. Installs per-user to
  `%LOCALAPPDATA%\Programs\FoxMirror` with no admin rights, registers the helper with
  Brave, Vivaldi, Chrome and Edge, and opens a short guide for adding the extension.
  Uninstalling removes the registration too.

Where things go in Brave:

| Firefox | Brave |
|---|---|
| Bookmarks Toolbar | Bookmarks bar |
| Bookmarks Menu | "Bookmarks Menu" folder inside Other bookmarks |
| Other Bookmarks | Other bookmarks |
| Mobile Bookmarks | Mobile bookmarks |

## Status

| Part | State |
|---|---|
| Icon | Done (`assets/`) |
| Helper | Working: finds profiles, reads bookmarks while Firefox is open, chunked messaging |
| Extension | Working in Brave: mirrored 27,742 bookmarks / 1,255 folders exactly |
| Installer | Working: installed, registered, extension loaded from the install folder and syncing |

## Building

Needs Rust (MSVC toolchain) and Inno Setup (`scoop install extras/inno-setup`).

```
powershell -File tools/build-installer.ps1    # helper + dist/FoxMirror-Setup-<version>.exe
```

The version comes from `extension/manifest.json` and must match `helper/Cargo.toml`.

Testing commands:

```
foxmirror-host --list            # profiles found
foxmirror-host --dump            # summary of the default Firefox profile
node tools/nm-test.mjs <exe>     # talks to the helper like a browser would
node tools/mirror-test.mjs [exe] # mirroring logic against a simulated browser
node tools/extension-key.mjs     # prints the extension ID
```

## Trying the extension (before the installer exists)

1. Build the helper, then register it: `foxmirror-host --register hkecamkccjokecplmakgdmdndfgllnpf`
2. In Brave, open `brave://extensions`, turn on Developer mode, click **Load unpacked**, pick `extension/`.
3. Click the FoxMirror icon and **Start mirroring**.

Undo with `foxmirror-host --unregister` and removing the extension.

## Notes

- Separators and Firefox-only smart folders (like "Most Visited") are skipped, since
  Chromium browsers don't support them.
- Turn off bookmark syncing in Brave Sync / Vivaldi Sync, or it may bring back old bookmarks.
