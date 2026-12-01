---
title: File Provider Plan — the garden as a Finder location
status: >
  Phase 0 (signing + loading spike) PASSED 2026-11-21 on the free Personal Team; Finder
  Remove Download confirmed. Keep Downloaded moved to Phase 2 as a custom action.
  Branch feat/file-provider-spike.
  Owner chose Approach B (macOS File Provider) over a mirror folder. Motive: offload Mac
  disk into the garden — files show in Finder, download on open, can be evicted, and edits
  made offline sync on reconnect.
owner: centervalentine
extends: DESKTOP-APP-PLAN.md (replaces its M4 "Vault mirror" for the Finder use case)
related:
  - desktop/native/file-provider/             # Phase 0 spike (standalone Xcode project via XcodeGen)
  - lib/domain/content/write-note-content.ts  # the only legal write path for note content (Phase 2+)
  - lib/domain/mcp/auth.ts                    # McpToken bearer — interim credential until M1's device session
  - app/api/onlyoffice/callback/route.ts      # updates fileSize but NOT checksum — fix before checksum = contentVersion
---

# File Provider Plan

**Goal.** A "Digital Garden" location in Finder's sidebar that mirrors the garden's folder
tree. Files appear without taking disk space, download when opened, and can be removed
again ("Remove Download"). A file pinned with "Keep Downloaded" stays local. Edits made
offline upload when the network returns. Opening a note goes to the Desktop app (Tiptap).
Opening a `.docx` or `.xlsx` goes to its native app, and the bytes round-trip unchanged.

**Why File Provider (not a mirror, FUSE, or WebDAV).** It is the system API iCloud Drive,
Dropbox, and Google Drive use. Placeholders, eviction, pinning, offline queueing, and Finder
badges all come from macOS. A mirror would put back on the disk the very bytes we are
trying to offload. FUSE needs a third-party driver, and its FSKit backend is immature.
Finder's WebDAV client is slow and has no offline mode.

## Architecture consequences

- **The extension is its own process.** macOS launches it when Finder needs it, even if
  Electron is closed. So the sync engine is **Swift, talking to the server directly**. It
  never relays through Electron.
- **Electron's role shrinks to three jobs:** register the domain, hold sign-in (and share a
  bearer token with the extension through a Keychain access group), and open notes.
  Registering the domain needs a small native addon or helper, because `NSFileProviderManager`
  must be called from the app that contains the extension.
- **Packaging.** The `.appex` must sit in `Contents/PlugIns` with its own sandbox and App Group
  entitlements, and the app must run from `/Applications`. Forum reports say hidden folders
  such as `.claude/` hit sandbox denials.
- **Two versions per item.** A content version (download again?) and a metadata version
  (rename or move?). Files use `FilePayload.checksum`. Notes use the payload `updatedAt`
  or the canonical bodyHash.

## Owner decisions (2026-11-18)

- **Notes are writable in Finder.** In Electron they are always writable through the normal
  Tiptap → Y.Doc path, and this plan never touches that. The hard case is a `.dgnote` opened
  in a *non-garden* app and saved back. That requires the block-level merge below, which is
  now a **Phase 2 requirement**, not an option.
- **`.dgnote`, still openable as Markdown.** The exported UTI is `org.davidvalentine.garden.note`.
  It conforms to `net.daringfireball.markdown` and `public.plain-text`, and its body is the
  lossless markdown (`tiptapToMarkdown`). Double-click opens the Desktop app; Markdown
  editors appear under Open With, and Quick Look and Spotlight read it as text.
- **Finder shows everything.**

  | Content | In Finder |
  |---|---|
  | Folders | folders |
  | Files | their own format, byte-exact |
  | Notes | `.dgnote` |
  | Databases | `.csv` (`exportDatabaseCsv`) |
  | Bookmarks | `.webloc` |
  | Chats | `.dgchat` |
  | Workflows | `.dgworkflow` |
  | HTML / code | native extension |

  **Rule:** a type with no native file format becomes `.dg<type>`, owned by the Desktop app,
  with readable JSON inside.
- **M1 is informed** (message to the desktop session, 2026-11-18). It owns: a bearer token in
  a shared Keychain access group, `electron-builder` room for `PlugIns/` and entitlements,
  the exported UTIs and document types in `extendInfo`, and routing `open-file` the same way
  as deep links.

## Note semantics — why external saves need a merge

A note saved back from an external editor replaces the **whole document**:
- Edits made in the app or by AI since the file was downloaded are lost, unless the save
  carries a base version.
- `blockId`s key Y.Doc sub-maps (Excalidraw scenes, Mermaid sources, Note Window history).
  Blocks rendered as plain markdown don't carry their IDs, so a rebuild orphans that state.
- Comment anchors drift.

Writable notes therefore need a server-side **block-level merge**: rewrite only the changed
blocks, keep the IDs of unchanged ones, and write a conflict copy when the base version is
stale. It goes through `writeNoteContent`, guarded by `isDestructiveRewrite`.

**Open:** CSV write-back. Editing a database's `.csv` in Numbers means row and column changes,
a separate merge problem. Until that is designed, saves to a `.csv` become a conflict copy
rather than a database edit.

## Phases

### Phase 0 — Signing + loading spike (standalone; no server, no Electron)

Built in `desktop/native/file-provider/`: a SwiftUI host app plus a replicated File Provider
extension, backed by a **fake server** in the App Group container. The fake server has an
"offline" toggle that makes every call fail with `serverUnreachable`.

- [x] Builds and signs with the **free Personal Team** (`NL5KNKV4FU`) — App Group + sandbox entitlements accepted
- [x] Domain registers; "Digital Garden" appears in Finder's sidebar — **after the user enables it** (finding 1)
- [x] Enumeration: seeded folders/files list correctly; open → `fetchContents` downloads (8 MB: 0 KB → 8192 KB on read, SHA-256 matches the server blob)
- [x] Remove Download → placeholder: **pass**. `evictUbiquitousItem` → 0 KB with the logical size kept, and Finder shows **Remove Download** once items declare `contentPolicy` (finding 6). Keep Downloaded: **not offered by Finder to third-party providers**, so it is a Phase 2 custom action (finding 3)
- [x] Create, rename, move, and delete in Finder reach the fake server (rename + move coalesce into one `modifyItem`; deletes become tombstones)
- [x] Remote change + `signalEnumerator` → Finder updates (change seen in 1.3 s; a downloaded file is re-fetched on its own)
- [x] **Offline:** edit while unreachable → toggle online → the system retries → server has the edit (uploaded 6 s after reconnect)
- [x] Conflict: local offline edit plus a remote edit to the same file → the resolution policy applies (placeholder keep-both: server copy stays, `Readme (conflict from this Mac).txt` is created and uploaded)
- [x] `.dgnote` → UTI `org.davidvalentine.garden.note` conforms to Markdown + plain text; default app is the host; Open With lists TextEdit, Xcode, Chrome, etc.; Quick Look renders a thumbnail; `open` delivers the URL to the host

**Exit:** all pass, or the failure is named. If signing fails, the answer is to enroll in the
Apple Developer Program ($99/yr) before Phase 1. **Result (2026-11-21): passed on the free
team. Only Keep Downloaded remains, and it needs one Finder click.**

### Phase 0 findings (2026-11-21)

1. **A new domain starts disabled, and only the user can enable it.** It registers fine, but
   every operation fails with `-2011 "Sync is not enabled"` and the Finder folder hangs
   (`fts_read: Operation timed out`) until the user turns it on in **System Settings →
   General → Login Items & Extensions → Extensions → File Providers (ⓘ)**.
   `pluginkit -e use` elects the plugin but doesn't enable the domain. The app can open the
   pane (`x-apple.systempreferences:com.apple.ExtensionsPreferences?extensionPointIdentifier=com.apple.fileprovider-nonui`),
   so **Phase 3 needs a first-run step**: open the pane, poll until the domain is enabled,
   then confirm. The setting survives an app reinstall. The `taskgated-helper` "no eligible
   provisioning profiles" log line was a red herring.
2. **An evicted file cannot be opened offline, not even to overwrite it.** Writing to a
   placeholder needs a fetch first, so it times out while the server is unreachable. That is
   the price of offloading disk; pinning is how a user opts a file out of it.
3. **Finder's "Keep Downloaded" is not available to us.** It stays hidden even with a correct
   `contentPolicy`; the iCloud pin xattr is protected, so setting it by hand is ignored
   (`isKeepDownloaded = 0`). **Phase 2:** add our own Finder item through
   `NSExtensionFileProviderActions` + `performAction(identifier:onItemsWithIdentifiers:)`,
   which sets the item's policy to `.downloadEagerlyAndKeepDownloaded`. **A pin is per-Mac
   state**, so it lives in the extension's App Group store and never in the server's change
   feed: pinning on one Mac must not force downloads on another.
4. **Reconnect has to nudge the system.** `fileproviderd` backs off failed operations, by
   about 18–20 min after 10 failures. The 6 s upload happened because reconnect called
   `signalEnumerator`. Phase 2 must signal whenever the network returns (`NWPathMonitor`) or
   uploads wait out the backoff.
5. **A remote change re-downloads files that are already downloaded.** That is bandwidth
   spent on files the user opened once; consider `contentPolicy` to evict on remote update
   for large files.
6. **Items must declare `contentPolicy`.** The `.allowsEvicting` capability is deprecated
   "in favour of `NSFileProviderContentPolicy`". An item that declares neither still evicts
   programmatically, but Finder hides **Remove Download**. With root `.downloadLazily` and
   children `.inherited`, the system derives the evict bit (`rwdpfetT`) and Finder shows it.
   Changing item declarations needs a metadata-version bump to reach Finder (`--touch-all`).

### Phase 1 — Server sync API (web side; parallel with M1)

- A change feed: everything changed since a cursor, from `ContentNode` and payload `updatedAt`,
  with `deletedAt` tombstones and a record of hard purges.
- Item versions; downloads (files: presigned R2; notes: rendered markdown); uploads over the
  existing two-phase flow; and move, rename, and trash over the existing APIs.
- A bearer credential: a `sync` capability on `McpToken` for now, M1's device session later.
- Fix: the OnlyOffice save-back must update `checksum`.

### Phase 2 — Real sync

The extension talks to Phase 1. Files are read-write. Notes are read-write through the
block-level merge (owner decision above). Reconnect signals the enumerator (finding 4).

### Phase 3 — Into Electron (after M1 lands)

The `.appex` goes into Electron's bundle via `electron-builder`. Electron registers the
domain, shares the token through a Keychain access group, and handles the `open-file` → note
route.

## Open decisions

1. CSV write-back semantics (see above).
2. Final bundle ID, picked in M1. The `.appex` ID must be a child of it.
