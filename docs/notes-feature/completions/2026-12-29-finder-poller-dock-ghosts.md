---
date: 2026-12-29
branch: fix/finder-poller-dock-ghosts
---

**December 29, 2026** *(branch `fix/finder-poller-dock-ghosts`; no migration; compared in throwaway bundles, then installed as build 202612300216)*: **The Finder helper stays running, and stops leaving icons in the Dock.**

- **Symptom:** up to three extra "Digital Garden" icons in the Dock's recent apps; removing one brought another.
- **Cause:** the poller (`garden-fp --poll`) started a SwiftUI app. Inside the Desktop app it reads Electron's Info.plist, whose `NSPrincipalClass` (`AtomApplication`) the helper doesn't contain, so AppKit registered it as a second "Digital Garden" and exited with code 1. launchd restarted it about every 10 s (16,166 runs), and it never polled.
- **Fix:** `--poll` runs on a plain run loop, before any app startup.
- **Check:** `pnpm desktop:rebuild` now fails if launchd doesn't report the poller as running. `poller=1` in `--status` only means registered, which hid this.
- **Evidence:** same bundle shape, 20 s each. Old: registered as an app, exit 1. New: still running, no app registration, timer firing. Installed: one process, no restarts, first poll reported changes and the Finder store updated for the first time since December 16.
- **Also: AI garden links.** The MCP server instructions now leave the choice of link to the AI, recommend offering both app and browser links, and say that Claude Code's VS Code panel can't open `digitalgarden:` links (its Markdown renderer blanks them) while the `/open/<id>` launcher still reaches the app. Guarded by `open-link:check`.
