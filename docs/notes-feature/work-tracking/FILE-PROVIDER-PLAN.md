---
title: File Provider Plan — the garden as a Finder location
status: >
  Phases 0–2 DONE 2026-12-04 — Finder reads and writes the garden (owner smoke: read-only
  15/15, writes 7/7, combined writes + Phase 2 PASS), merged as #334 and live in production.
  Phase 3 decisions taken 2026-12-04 (IDs is.thinketh.garden, token in the App Group, Electron
  execs the Swift helper); helper commands built. Left: install + smoke the renamed build,
  the "My Garden" label check, tag sync decision, CSV write-back, D (APNs push).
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

### Change detection and server cost (owner decision 2026-12-01)

macOS never checks for remote changes on its own; the extension only hears about them when
nudged (`signalEnumerator`). Browsing Finder costs nothing on the server because listings
are served from the local replica. Opens, saves and moves cost about $0. **The only
recurring meter is "did anything change?"**, which is the same trap as POLLING-DISCIPLINE-PLAN
(an ungated poll keeps Neon awake: ≈ $20/mo).

**Chosen: C, a gated poll answered from a change counter.**
- A **per-user change counter** lives in a cache and is bumped at ONE choke point for content
  writes (a Prisma extension on ContentNode and payload writes, with a check script pinning
  that every writer passes through it).
- The **change feed checks the counter first.** If the counter equals the cursor, it returns
  "nothing new" without querying Postgres. If the counter isn't in the cache, it queries
  Postgres once; that costs one wake and never misses a change.
- **A small login helper** (`SMAppService` agent, bundled in the Desktop app, ~10 MB) nudges
  the extension every 60 s **only while the Mac is in use**: screen unlocked and input within
  the last few minutes. It pauses on lock and sleep, and nudges immediately on wake, unlock
  and network return (finding 4). The extension's cursor is the only cursor, so the helper
  keeps no sync state. The extension can't host the timer itself because macOS stops it
  when idle.
- **Adaptive cadence (owner request 2026-12-01).** The counter's cache entry also stores
  `lastChangedAt`, so every answer, including "nothing new", returns `quietFor` without a
  query. The helper backs off on garden-wide quiet: <10 min → 60 s, 10–30 min → 2 min,
  30 min–2 h → 5 min, >2 h → 15 min (cap). It **resets to 60 s** on a real change from any
  device (including edits in the Desktop app, which bump the counter) or on local garden
  activity in Finder (the extension stamps the time of opens, saves and moves in the App
  Group). **App focus is NOT a signal:** an open but idle Desktop app changes nothing, and
  focusing it is redundant for the same reason as E. Wake, unlock and network return trigger
  one immediate check. Trade-off: after a long quiet spell, a remote change
  can take up to 15 min to reach Finder, because opening an already-downloaded file never
  calls the extension. D closes that gap.
- **D14 estimate:** with backoff, about 3.5k short calls a month per Mac (8 h/day at the Mac,
  about 1 h of it in the garden), against about 14k at a fixed 60 s → **< $0.05/mo**. Neon
  wakes only when something really changed. Backoff also caps the database fallback when
  the counter isn't in the cache.
- **Trigger-agnostic feed.** Nothing in the feed or counter assumes a poller. D replaces the
  helper's timer with pushes and adds a sender; the server side is otherwise unchanged.

**Rejected or deferred:**
- A: ungated poll, ≈ $20/mo.
- B: gated poll hitting Postgres, ≤ $6/mo.
- **D: APNs push. NEXT, "in the near future" (owner, 2026-12-01).** It gives updates within
  seconds and removes the helper, because the push wakes the extension directly. Its costs:
  the $99/yr program (free teams can't use push; possibly already paid if M1 needs Developer
  ID/notarization), an APNs key, a device-token table (migration), token cleanup, and
  **per-user rate limiting**, because Hocuspocus saves every few seconds while typing and AI
  bulk edits write hundreds of rows. The limiter's state has to be shared by Vercel and Cloud
  Run. Push is best-effort, so keep a check on wake as a safety net.
- **E: Electron nudging Finder.** Redundant with C for remote changes, because Electron hears
  about them from the same server, no sooner. Its only gain is instant Finder freshness for
  edits made in Electron on this Mac, which closes a ≤60 s window where an outside editor
  could save a stale `.dgnote` and produce a conflict copy. That's safe (nothing is lost), so
  E is deferred until that actually happens. It's about five lines once Phase 3's native
  addon exists.

**Storage, the point of the feature:** R2 charges $0.015/GB-mo after 10 GB free, with no
egress fees. 100 GB offloaded costs about $1.35/mo. File bytes move directly between the
Mac and R2 and never pass through Vercel.

### Notes that hold content: layout B (owner brief, 2026-12-02)

Any note may hold children (main #327 generalises `holdsContent()`). In Finder, a note with
≥1 child in scope shows as **two items**: `Title.dgnote` (the body, the same identifier and
path as always) and a folder `Title/` that exists only in Finder, with the **server-sent**
identifier `<noteId>:contents`. The two are **paired by identifier, never by name**. The
`.dgnote` holds the body only, never a generated list of children.

**Where the brief and this plan's decisions differ, the decisions below win (owner,
2026-12-02).**

| Gap | Resolution | Lands in |
|---|---|---|
| 1. Pair stays together on moves | Every write response returns every item it changed (the note + `:contents`). The extension applies them and calls `signalEnumerator(.workingSet)`. **VERIFY** whether macOS moves the file on disk when `modifyItem` returns a different parent or name | spike, 1b, Phase 2 |
| 2. Rename either half | Renames the note; the other half follows. `Title/` never becomes a standalone folder | 1b |
| 3. Name clashes | **PATH STABILITY WINS** (overrides the brief): gaining or losing a contents folder never renames the `.dgnote`. On a clash only the folder takes "(2)", and the gap-14 badge shows which note it belongs to. Names are compared **case-insensitively and Unicode-normalised** (APFS) | Phase 2 |
| 4. First child from Finder | **(a) + (c), stored per Mac** (overrides the server option): an "Add Contents Folder" custom action creates an empty `:contents` locally. No schema | Phase 2 |
| 5. Last child leaves | **Stays.** Any `:contents` this Mac has shown is recorded locally and kept, even when empty, until the note is deleted, so an open Finder window never jumps away | Phase 2 |
| 6. Trash | Soft delete only, and Put Back works. Trashing `Title/` trashes its children and keeps the note; trashing `Title.dgnote` follows the garden's delete rule for notes with children, built **as a setting**. Dragging `Title/` out of the domain counts as a delete, so it is recoverable from the trash | 1b |
| 7. Cycles | Server rejects; extension returns the item at its old parent (method per the gap-1 VERIFY) | 1b, spike |
| 8. Synthetic ids | The extension translates `<id>:contents` → `<id>` before any request; the server returns 400 for any non-UUID id. Pinned by a test | 1b |
| 9. Parent bumps | **DONE**, migration `20261202120000_content_sync_state` (`ab88736e`): membership changes bump the old and new parent; purges bump the surviving parent. Tests P1–P10 | — |
| 10. Purges | The feed reports `<id>:contents` purged alongside every purged id | 1a |
| 11. Racing moves | The halves share the note's metadataVersion, so the baseVersion conflict resolves to the server's location for both | 1b |
| 12. Duplicates | Duplicating `Title/` → a plain folder of copies; duplicating `.dgnote` → a childless note. Nothing pairs by name | Phase 2 (verify) |
| 13. Scope | A token root that is a note → the domain root maps to `<noteId>:contents`. Partly in-scope children: `:contents` counts in-scope children only | 1a |
| 14. Badge | Spike an `NSFileProviderItemDecoration` on `:contents` | spike |
| 15. Tags on `Title/` | Decline; never stored on a Finder-only item. **VERIFY** what macOS does with a declined tag | spike |
| 16. Offline | The system replays queued moves and renames; the gap-1 follow step re-pairs. A folder has no content, so no conflict copy | Phase 2 (verify) |
| 17. Other holder types | `:contents` doesn't depend on type (`Report.pdf` + `Report/`) | 1a |

**Spike results (2026-12-02, fake server with a Finder projection layer: `Provider/Projection.swift`).**
Driven from the terminal; disk paths are under the CloudStorage folder.

- **Gap 1 VERIFY: YES, macOS adopts the server's answer on disk.** A rename the server
  normalised (`Read#me.txt` → `Read-me.txt`) was renamed locally in 0.5 s. A move the
  server refused (a cycle) was moved back by macOS within 0.3 s, once the extension
  returned the item at its OLD parent with no error. **The `.allowsReparenting` fallback is
  not needed.**
- **Pair follow (1, 2): pass.** Moving `Project/` moved the note, and `Project.dgnote`
  followed within 0.5 s. Renaming either half renamed the other within 0.5 s. Each write
  returns the projected item, then calls `signalEnumerator(.workingSet)`.
- **Clash (3): pass.** A real `Archive/` beside `Archive.dgnote` gave the contents folder
  `Archive (2)/`; the note kept its name.
- **First child (4a): pass (declared).** `fileproviderctl evaluate` offers "Add Contents
  Folder" on a `.dgnote` only (NO on folders and other files). Finder click still to be
  confirmed.
- **Last child leaves (5): pass.** The empty folder stays: anything shown is sticky per Mac.
- **Trash (6): pass at disk level.** Trashing `Roadmap/` trashes exactly its children and
  keeps the note; moving it back restores exactly those. **Dragging `Roadmap/` out of the
  domain** reaches the extension as `deleteItem`. The rule: a delete is permanent ONLY when
  the item is already in Finder's trash (Empty Trash); a delete from anywhere else becomes a
  trash, which was verified recoverable. **macOS coalesces quick reversals:** trash-and-back
  within a second never reaches the extension at all.
- **Cycle (7): pass**, server-side (see gap 1). The Finder alert rule is declared and needs
  a Finder drag to confirm.
- **Duplicates (12): pass.** `cp -R Roadmap/` → a plain folder with its own UUID; no pairing
  and no label.
- **Badge (14): pass.** A `Sharing` decoration with the text "Note contents" appears on the
  contents folder only. No custom icon type was needed.
- **Tags (15): solved by reporting an explicit EMPTY `tagData`.** Declining while reporting
  none (nil) leaves the tag on this Mac only; an explicit empty list makes macOS **undo**
  the tag on disk.
- **Offline (16): pass.** A contents-folder rename made offline replayed on reconnect; the
  note followed in 1.1 s; no conflict copy.
- **Owner Finder checks (2026-12-02): all four pass.**
  1. "Add Contents Folder" on `Empty.dgnote` showed an empty `Empty/`. A file moved into it
     arrived with parent `…:contents` and was stored under the note, so gap 8's translation
     is proven through Finder.
  2. Put Back: the owner trashed and restored `Papers/` (a real folder holding a pair), and
     the pair came back intact. Put Back of a *contents folder* itself uses the same path as
     the disk-level test above; only Finder offering the menu item is unconfirmed.
  3. Dragging `Launch.dgnote` onto `Launch/` showed the Info.plist alert, and nothing
     reached the extension, which is correct.
  4. The "Note contents" label shows beside the name in list view and under it in icon view.
     **It matters:** Finder hides `.dgnote`, so the note and its folder both read "Empty",
     and the label is what tells them apart.
- **For Phase 2:** Finder tags on *real* items are also not synced today (`tagData` is nil,
  so they stay on this Mac only; the spike's duplicate carried a local Red tag). Decide
  later whether tags sync to the garden.

### Read-first: the extension on the real API (2026-12-03)

Owner choice: connect the extension to the 1a read API BEFORE building 1b writes. A second
location, **"Digital Garden (dev)"** (domain `garden-dev`), reads the real garden through
`/api/sync/*`; "Digital Garden" stays on the fake server for the offline, conflict and
layout-B experiments. No second System Settings switch was needed: the toggle covers the
extension, not each location.

- **Extension side:** `Provider/SyncAPI.swift` (bearer client; drops `Authorization` on
  the presigned-storage redirect, because S3/R2 reject two auth methods),
  `Provider/SyncStore.swift` (this Mac's metadata, fed by the change feed; anchor is
  `<epoch>:<generation>`; a 410 starts a new epoch → macOS re-enumerates),
  `Provider/RemoteItem.swift` (read-only items). The token lives in an App Group JSON file:
  **spike only**; Phase 3 uses a Keychain access group.
- **Finder names** are assigned per folder on the Mac: compared case-insensitively and
  Unicode-normalised, **stable** (a given name is kept while its title is unchanged), and a
  `:contents` folder yields on a clash. Verified: duplicate titles → `Plan.dgnote` +
  `Plan (2).dgnote` (the existing note kept its name); a root NOTE `Projects` with a child
  beside a real `Projects/` folder → `Projects.dgnote` + `Projects (2)/`.
- **Read-only holds:** renames and creates inside folders are refused ("Operation not
  permitted"). **The root is the exception:** macOS lets a file be created there, and it
  then sits "uploading" with our message ("read-only in Finder until Phase 1b"). 1b makes
  the root writable anyway.
- **FINDING: a file must report its EXACT size.** With `documentSize == nil`, macOS keeps
  the downloaded file EMPTY. With a placeholder size, macOS treats that size as the file's
  length until it applies the item the download returned, so a reader that sizes its read
  from the file (plutil, many editors) sees a TRUNCATED document on first open. That's
  data loss once Finder can save. Fix: the feed reports the exact byte size of every
  generated file, rendered by the same function as the download (so the private-content
  seam stays single) and cached in Redis per version (`lib/domain/sync/sizes.ts`).
  Verified: feed size = served bytes 5/5; first reads by plutil and exact-size reads get
  the whole file.
- **Dev-server quirk:** the first download timed out (>30 s) while Next compiled the route
  on its first hit; macOS retried in the background. Production doesn't compile on demand.
- **Test garden:** `scripts/seed-finder-fixtures.ts` (local only, idempotent) builds 42 items
  under "Finder fixtures": folders three deep, notes holding notes two levels deep,
  databases (with quoting), bookmarks, code, HTML, daily notes, and edge cases (case and
  NFC/NFD clashes, "/" and ":" in titles, a 100+ character title, an empty folder, a
  private-only note, plus a referenced note and a trashed note that must NOT appear). All
  verified in Finder 2026-12-03.
- **Sidebar name — OWNER DECISION 2026-12-03: "My Garden".** The production domain's
  `displayName` is `My Garden` (the `garden-dev` / "Digital Garden (dev)" names are spike
  only). macOS composes the label as "⟨app⟩ - ⟨domain displayName⟩", so **VERIFY in Phase 3**
  that the sidebar reads "My Garden" and not "Digital Garden - My Garden"; if it composes,
  decide then between accepting it and naming the bundle so the label still reads as
  intended. Later, per-workplace locations would follow the same voice (e.g. "My Garden ·
  Work") — not decided.
- **Live changes:** an app write (Prisma, from a script) followed by `signalEnumerator`
  reached Finder in one pull. Until the Phase 2 helper exists, the spike host sends that
  nudge (`--signal-dev`).
- **Owner read-only smoke — 15/15 PASS (2026-12-03).** Browsing, naming (case/NFC clashes,
  sanitised titles, hidden + trashed absent), downloads (note, private-only note empty, CSV
  quoting, `.webloc`, code, HTML), Remove Download, and a web-app edit reaching Finder after
  `--signal-dev` (needs `pnpm dev:collab` — notes save through the Y.Doc). Refusals are
  **up front**, not after the fact: read-only items make Finder hide Rename / Move to Trash
  and ignore drops (nothing reached the server). The root is the exception — macOS ignores
  its capabilities — which 1b's writable root resolves.

### Phase 1 — Server sync API (web side; parallel with M1)

**Design: [FILE-PROVIDER-SYNC-API.md](FILE-PROVIDER-SYNC-API.md)** (awaiting owner review).

- A change feed: everything changed since a cursor, from `ContentNode` and payload `updatedAt`,
  with `deletedAt` tombstones and a record of hard purges. It answers from the change counter
  first (see "Change detection" above).
- The per-user change counter and the single write choke point that bumps it, plus its check
  script.
- Item versions; downloads (files: presigned R2; notes: rendered markdown); uploads over the
  existing two-phase flow; and move, rename, and trash over the existing APIs.
- A bearer credential: a `sync` capability on `McpToken` for now, M1's device session later.
- Fix: the OnlyOffice save-back must update `checksum`.

**1b progress (2026-12-03).**
- **Shared rules, extracted:** `lib/domain/content/move-content.ts`, `rename-content.ts`,
  `trash-content.ts` — the web routes and Finder call the same code.
- **Built + verified:** `PATCH`/`DELETE /api/sync/items/:id` (D10) — rename, move, trash ↔ Put
  Back, permanent delete only from Finder's Trash, `:contents` acting on its note. Finder's
  Trash holds only what Finder trashed (`via: "finder"` on the trash entry snapshot).
  `pnpm sync:writes:smoke` (30 checks over HTTP). The dev location renames, moves, trashes
  and puts back from the terminal (system APIs = Finder's paths).
- **Trap:** a folder must report `.allowsAddingSubItems` or macOS mounts it `r-x`, and every
  rename/move INSIDE it fails with EACCES — even with the file itself renameable. Capability
  changes only reach Finder when the item is re-reported (re-register the location in dev).
- **Known gaps:** a Finder rename of a Google-Drive-backed file leaves the Drive copy's name
  (the Drive rename needs the browser cookie); a `:contents` folder trashed from Finder
  shows its children loose in the Trash, not inside the folder.
- **Owner Finder smoke — 7/7 PASS (2026-12-03):** rename, move, refused cycle (snaps back),
  the "This note holds other content" alert (Continue trashes note + contents), Put Back,
  Empty Trash (permanent; not in the web Trash), web-trashed content leaves Finder without
  entering its Trash. Observations:
  - **The web app's tree doesn't see Finder's changes until refreshed** — it has no
    outside-change signal (Finder is the first purely external writer). Candidate fix: the
    tree checks the same Redis change counter on focus / while visible (D3, ~free).
  - **Finder → garden needs no nudge; garden → Finder does** until the Phase 2 helper polls
    (`--signal-dev` in the spike). Relaunching Finder doesn't pull.
  - **Put Back stacks the note and its `:contents` folder on one icon position** in icon view:
    the folder returns via the server's answer and Finder places it where the note sits. No
    File Provider API sets icon positions; View → Clean Up fixes it. Cosmetic.
- **1b finished (2026-12-04)** — owner asked to go straight on into Phase 2 and test it
  all together:
  - **Create** (`POST /api/sync/items`): folder; `.dgnote` → note; files ≤ 4 MB inline
    via the shared `store-file` service (the MCP upload uses it too); Finder dotfiles →
    `excludedFromSync`, kept on the Mac.
  - **Large files** (`/api/sync/uploads` + `/complete`): presigned PUT straight to storage,
    an HMAC-signed token instead of a pending row, server-computed checksum. **Found:** R2
    and S3 presigned uploads had NEVER worked — they sign the SSE header but didn't hand it
    to the uploader (403); fixed in both providers.
  - **Saves** (`PUT /api/sync/items/:id/content?baseVersion=`): files/code/HTML replace
    when unchanged underneath (files keep their garden title — `keepTitle`), `.webloc` takes
    its URL, `.csv` never rewrites a database (kept as a copy). Any conflict keeps both:
    "… (conflict from this Mac)" beside the item; the Mac's file reverts.
  - **The web tree refreshes itself** after Finder changes (per-user Redis signal, checked
    every 30 s while active and on return to the tab).
  - `pnpm sync:writes:smoke` — 60 checks over HTTP, cleanup in `finally`.

### Phase 2 — Real sync

The extension talks to Phase 1. Files are read-write. Notes are read-write through the
block-level merge (owner decision above). Reconnect signals the enumerator (finding 4).

**Built (2026-12-04):**
- **Block-level `.dgnote` merge** (`lib/domain/sync/note-merge.ts`): three-way diff3 by
  top-level block — lists item by item — over the Finder rendering (LCS from `node-diff3`).
  Untouched blocks keep their ORIGINAL node (ids, comments, private inline text); private
  blocks the file never had stay put; the Mac can't change a block holding private text;
  overlapping changes → keep both. The base is always what the Mac downloaded (remembered
  per version at download). **For a note with a live document the merge runs INSIDE the
  collaboration server's transaction** (`finderMerge` on `/internal/apply`) — merging
  against the payload would undo an open editor's last seconds of typing. Pinned by
  `pnpm sync:merge:check` (22 checks, mutation-tested) — needs a Hocuspocus redeploy.
- **The helper** (host `--poll`, login agent via `SMAppService.agent`): asks
  `/api/sync/changes?peek=1` (Redis only — never Postgres or the cursor) with the
  extension's last token; only while the Mac is in use; wake/unlock/network return check at
  once; cadence 60 s → 2 → 5 → 15 min on garden-wide quiet, back to 60 s on a change or
  local Finder activity. Verified: a web rename reached Finder in ~55 s untouched.
- **Keep Downloaded / Stop Keeping Downloaded** custom actions; pins per Mac.
- **Keychain token** — tried, then **dropped (decision D6, 2026-12-04)**: macOS needs a
  `keychain-access-groups` entitlement (the App Group alone gives -34018), which needs a
  provisioning profile, and on the free team that profile lapses about weekly. The token
  stays in the App Group file (`--configure`); the Keychain code was removed.
- **Spike build trap:** after the failed profile fetch, builds need
  `CODE_SIGN_ALLOW_ENTITLEMENTS_MODIFICATION=YES` (cached profiles were dropped).
- **Owner smoke — combined writes + Phase 2: PASS (2026-12-04).**
- **Still open:** tag sync (owner decision); D (APNs push) "near future".

### Phase 3 — Into Electron (after M1 lands)

**Owner decisions 2026-12-04** (recorded as DESKTOP-APP-PLAN D6–D8):

- **D6 — token in the App Group, no Keychain group.** The token sits in the team-prefixed
  App Group container (`LocalState/sync-config.json`, mode 0600). That container needs the
  team's signature but no provisioning profile, so nothing lapses weekly on the free team.
  Both targets are signed Apple Development under NL5KNKV4FU, never ad-hoc (ad-hoc can't hold
  an App Group). **Re-check after 2026-12-11** that a profile-less build still loads after
  a week.
- **D7 — IDs.** App `is.thinketh.garden`, extension `is.thinketh.garden.FileProvider`, App
  Group `NL5KNKV4FU.is.thinketh.garden`. Document types `is.thinketh.garden.note` (`.dgnote`,
  conforms to Markdown + plain text), `.chat` (`.dgchat`) and `.workflow` (`.dgworkflow`),
  rank Owner. Electron's Info.plist declares them; M1 owns that. The URL scheme stays
  `digitalgarden://` for now.
- **D8 — Electron execs the Swift helper; no Node native addon.** The host binary ships in
  the app bundle (e.g. `Contents/MacOS/garden-fp`, plus its LaunchAgent plist), and the
  `.appex` goes in `Contents/PlugIns` through an electron-builder afterPack hook with
  per-target entitlements (M1).

**Helper commands (built 2026-12-04)** — each prints one JSON object and exits 0/1. Full
list: `desktop/native/file-provider/README.md`.

| Command | Desktop app uses it for |
|---|---|
| `--configure <url>` (token on stdin) | after sign-in: hand over the server and device token |
| `--register-domain "My Garden"` | first run / every launch (idempotent; also renames) |
| `--resolve <path>` | `open-file` → `{kind, contentId}` → the same route as `digitalgarden://` |
| `--install-poller` / `--remove-poller` | the background change check (login agent) |
| `--signal`, `--remove-domain` | pull now; sign-out |

- **The helper is unsandboxed** (found while building `--resolve`): a sandboxed host gets
  NSCocoaError 257 reading the path, even inside a File Provider location. Unsandboxed, it
  resolves any path. The domain check matters: `~/Documents` resolves too, because iCloud
  Drive is a File Provider domain. The App Group still works without the sandbox. The
  extension stays sandboxed.
- **Still to verify on the renamed build:** the extension loads under the new IDs (a new
  bundle ID is a new app, so the System Settings toggle has to be switched on again),
  `--resolve` on a real item, and whether the sidebar reads "My Garden" or "⟨app⟩ - My
  Garden".
- **First-run onboarding** must open the File Providers pane (Phase 0 trap: a new domain is
  disabled until the user switches it on).

## Open decisions

1. CSV write-back semantics (see above).
2. Tag sync.
