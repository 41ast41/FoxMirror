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
- **Extension** (`extension/`, coming next): replaces Brave's bookmarks with the Firefox
  tree using Brave's own bookmark API, so the bookmark file can't be damaged.
- **Installer** (coming later): `FoxMirror-Setup.exe`, per-user, no admin rights.

## Status

| Part | State |
|---|---|
| Icon | Done (`assets/`) |
| Helper | Working: finds profiles, reads bookmarks while Firefox is open, chunked messaging |
| Extension | Not started |
| Installer | Not started |

## Building the helper

Needs Rust (MSVC toolchain).

```
cd helper
cargo build --release
```

Testing commands:

```
foxmirror-host --list            # profiles found
foxmirror-host --dump            # summary of the default Firefox profile
node tools/nm-test.mjs <exe>     # talks to the helper like a browser would
```

## Notes

- Separators and Firefox-only smart folders (like "Most Visited") are skipped, since
  Chromium browsers don't support them.
- Turn off bookmark syncing in Brave Sync / Vivaldi Sync, or it may bring back old bookmarks.
