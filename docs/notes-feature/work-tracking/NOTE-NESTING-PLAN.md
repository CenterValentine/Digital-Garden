---
status: BUILT on feat/note-nesting (2026-12-02); gate-green pending full build; owner smoke + prod scripts owed
owner: centervalentine
branch: feat/note-nesting (worktree .claude/worktrees/note-nesting, from main e35635e3)
extends: PR #327 (charter nesting)
related:
  - docs/notes-feature/core/PRODUCT-PRINCIPLES.md         # principles 1 + 2 + 3
  - docs/notes-feature/work-tracking/FILE-PROVIDER-SYNC-API.md  # Finder layout B (`<noteId>:contents`), brief sent to that agent
---

# Any note can hold content

**Goal.** Every note can hold children the way a folder does (charters first, #327).
Children are stored plainly: `parentId` = the note, role `primary`, no `ownedByNoteId`.
A note that holds content keeps its type and its icon; it gains a chevron in the tree and
a **Contents** section below its body. Other types stay leaves, but turning one on later
is a one-line change in `HOLDING_POLICY`.

Plus: **folders take custom icons**, a folder's view no longer picks its icon, and
**documents never take custom icons**: each kind has its own glyph.

**No schema change, no TipTap schema change, no Hocuspocus redeploy.**

## Owner decisions (2026-12-02)

| # | Decision | Built as |
|---|---|---|
| D1 | "+ New" with a note selected lands **inside** it. With nothing selected, or an item that can't nest, it lands in the parent, as before | One predicate for create, paste and drop: `canHoldContent` |
| D2 | A drop on a note that holds nothing yet needs a hover first. Dragging must show where the item goes; items that can't nest never hint that they can; precision the same or better | 600 ms hover; until then, the beside line plus an arming fill (`drop-edge.ts takesDropInside`, shared by the preview, `disableDrop` and the release) |
| D3a | Backfill folders' view icons as custom icons | `scripts/backfill-folder-view-icons.ts` (dry run by default) |
| D3b | No custom icons on documents of any sort; give each document kind its own icon | `document-icons.ts`: custom icons on folder / note / database / chat / bookmark / workflow / goal only, server-enforced. Word, Excel, PowerPoint, PDF, JSON, Markdown, text, code, archive and media each get a glyph and tint. No document uses the note glyph |
| D4 | Duplicating asks "only the item" (default) or "with nested content" | `DuplicateNestedDialog`, shown for a non-folder that holds content; a folder always copies its contents |
| D5 | A note's AI context also covers what it holds | A live, model-free "Holds:" index at every AI note read (`holds-index.ts`) |
| D6 | Contents section collapsed by default for notes | `contents-section-store` kind `note` |
| D7 | Charter quest artifacts land inside the charter, or wherever the user says | Quest home = the charter itself. The charter text's output directives still decide where outputs go |

## Adversarial findings, and what happened to each

| # | Finding | Status |
|---|---|---|
| A1 | Implicit "+"/paste would silently change meaning | Resolved by D1: inside a note is now the intended behavior |
| A2 | Accidental nesting while reordering | D2 hover + arming fill; the shared `takesDropInside` keeps preview and result identical (pinned + mutation-tested in `tree:smooth:check`) |
| A3 | AI context never reached a note's children | Refresh walk descends into holders (not databases, whose children are attachments, so no surprise spend); opt-out re-mark covers notes; "Holds:" index at every note read |
| A4 | Server parent checks were scattered and disagreed | create-document, simple upload, move, view route, MCP write/upload/create-folder, AI create/docx tools all read the table. POST `/content` and presigned initiate were already permissive. `containers:check` pins the seams |
| A5 | Duplicate copied **trashed** children of folders; non-folders lost their children | Fixed (`deletedAt: null`) + D4 |
| A6 | Folder-assist `repath` walked folders only | Walks children of any type |
| A7 | **Prod: the nightly trash purge has failed since ~Jan 2026.** 463 rows were past the window, the oldest from 2026-01-24. The single `deleteMany` hit the NO ACTION parent→child foreign key | Purge works on subtrees, one statement per expired root, each in its own try (`lib/features/trash/subtree.ts`). `trash:subtree:smoke` reproduces the old failure |
| A7b | The cron deleted file **blobs before** that failing delete, so for ~10 months every expired file kept a restorable row with no bytes behind it | Rows first, blobs after |
| A7c | "Delete now" from the trash never removed a file's blob, and failed on any item with children | Uses the subtree purge |
| A8 | **Prod: 21 live rows sat under trashed ancestors.** Hidden in the tree but still found by search, MCP and AI reads | Delete now stamps the subtree with one instant, restore clears exactly that instant, and the trash shows "with N items inside". `scripts/trash-subtree-backfill.ts` stamps the legacy rows (owner-run) |
| A9 | Charter quests landed beside a note charter | D7 |
| A10 | Context-menu bloat | View options only when a note holds something; "Add inside" on every note |
| A11 | Folder icons would lose meaning | D3a backfill |
| A12 | Folder-only on purpose: workplace view roots, the periodic-notes home, the chat's target-folder chip, browser-bookmark app roots, folder-shortcut mirroring, "folders first" sort, Studio's source picker | Left alone; a note with children is still a note to these |
| A13 | Finder | Layout B brief sent; needs the D1 trigger to bump old/new parents |
| #327-1 | Add › Word/Excel document inside a charter 400'd ("Parent must be a folder") | Fixed by A4 |
| #327-2 | Content GET served a moved / re-viewed item stale for 30 s (per-route cache) | The client sends `?fresh=1` for 30 s after any tree change or view write; the GET skips its cache for it |
| #327-3 | Unmarking a charter hid its Contents section while its children stayed | The section is now driven by the data (shows whenever the note holds something) |
| #327-4 | Deleting a charter left its children live but hidden | A8 |
| New | The delete dialog said "This folder contains…" for every type and never mentioned restore | Names the type; says restore brings nested content back |
| New | A Word document drew the same glyph as a note | D3b |

## Still open

- **Owner smoke** (lines in CURRENT-SPRINT).
- **Prod scripts** (owner-run, in this order, after deploy):
  1. `scripts/trash-subtree-backfill.ts`: dry run first. It prints what the next nightly
     purge will delete (prod: ~463 trashed items plus everything under them). Restore
     anything you want back before the next 04:00 UTC run.
  2. `scripts/backfill-folder-view-icons.ts`.
- Pre-existing, not fixed here:
  - workflows inside a trashed folder aren't deactivated (only the trashed node itself is);
  - a rename doesn't recompute descendants' `ContentPath`;
  - Studio's source picker offers only folder children.
- Finder: see the brief (17 items) and the D1 trigger change.

## Out of scope

- Other types holding content: flip the entry in `HOLDING_POLICY`, then give the
  type's viewer a Contents section. The Finder layout is already type-independent.
- A note as a workplace view root.
