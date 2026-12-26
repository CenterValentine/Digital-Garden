---
last_updated: 2026-12-26
status: hygiene reads built (#374); move, rename, trash and restore built for MCP; in-app writes, tag and sort designed, not built
audience: contributors and AI assistants
---

# Organizing tools — a structure family for the AI

When this plan was written the AI could create folders and shortcuts, and only the in-app chat could rename
(`rename_note`; MCP never had a rename). Neither could move, tag, sort or pin anything, or *find* clutter. This plan adds a new tool family, **`organizing`**, in two
steps: hygiene **reads** first (built in this PR), structure **writes** later (designed here, each behind its
own consent, receipt and undo).

It is deliberately a different sphere from the `workspaces` family
([`workspace-metadata.ts`](../../../lib/domain/ai/tools/workspace-metadata.ts)), which is about how work is
**presented**. Organizing changes **where things live**.

## Owner decisions (2026-12-19)

| Question | Answer |
|---|---|
| Family name | `organizing` |
| What "pin" means | **Both**, as two separate tools: a workspace tab's pinned state, and a second surface still to be named (see Findings) |
| First reads | All four: stale tabs, orphans, likely duplicates, empty folders |
| MCP consent for the writes | **One** grant, `garden:organize`; the reads go to MCP now and need no new grant |

## Principles this has to respect

1. **Existing structure is the path of least resistance** ([PRODUCT-PRINCIPLES §1](../core/PRODUCT-PRINCIPLES.md)).
   The AI proposes homes the user **already has**. It never invents folders, tags, collections or workbenches,
   and the tool text says so. Out of scope on purpose: AI-invented structure of any kind.
2. **AI context is the user's money** (§3). Reports are compact and ranked, and every report states its total
   ("showing 1–15 of 47"). Levers (`kind`, `days`, `folder`, `workspace`, `limit`, `offset`) change what is read;
   a lever that is clamped says so. There is no hard cap that silently truncates.
3. **Tameness lives in the harness, not the prompt.** Reads have no write power at all. Writes (later) need
   approval, run one batch per turn, and report *done* versus *sent*.
4. **What is hidden stays hidden.** A workspace hidden from AI contributes no tab, no count and no name; a
   report carries titles, ids and ages and never a note body.

## Tool inventory

| Tool (in-app / MCP) | Kind | Status | Consent | Receipt / undo |
|---|---|---|---|---|
| `find_clutter` / `garden_find_clutter` | read | **built** | none (the read grant) | n/a |
| `garden_move_items` (move **and** reorder; `mode: "plan"` previews) | write | **built (MCP)** | `garden:organize` | from → to, with the calls that undo it |
| `garden_rename_items` | write | **built (MCP)** | `garden:organize` | old → new title |
| `garden_trash_items` | write | **built (MCP)** | `garden:trash` + the user's yes on every request | restorable for 30 days |
| `garden_restore_items` (no ids = list the trash) | write | **built (MCP)** | `garden:trash` | n/a |
| `move_items` (in-app chat) | write | designed | in-app approval card | same service, `organize-service.ts` |
| `tag_items`, `untag_items` / `garden_tag_items` | write | designed | same | before/after tag set, undoable |
| `sort_folder` / `garden_sort_folder` | write | designed | same | previous order + previous kept sort, undoable |
| `pin_tab` (a workspace tab) | write | **blocked: see Findings** | same | previous state |
| a second pin tool (surface to be named) | write | **blocked: surface unknown** | same | previous state |

### One read tool, not four (decision)

`find_clutter` takes a `kind` (`overview` default, `stale_tabs`, `orphans`, `duplicates`, `empty_folders`)
instead of four separate tools. Every tool's JSON schema is sent on every request, and BYOK users pay for it;
four schemas would be a permanent tax for something used occasionally. One tool also makes the economical path
the natural one: ask for the **overview** (counts and a few names), then open one kind. The cost is that the
Settings toggle covers all four; if a user ever wants to switch one off alone, split it then (the engine already
dispatches per kind).

### What each read means

- **Stale tabs.** An item that has been in a visible workspace for N days (default 14) **and** has not been
  edited for N days. Both clocks must be old, so something the user is still writing in is never stale however
  long its tab has sat there. The garden keeps **no view history** (`ContentNode.lastViewedAt` is written only by
  flashcards), so this means "sitting and not edited", and the tool says that rather than "unread". Ranked by idle
  time. Workspaces hidden from AI, and their workbenches, contribute nothing.
- **Orphan notes.** A primary note at the top level (no folder), holding nothing, with no live note linking to it,
  no tag, no live shortcut pointing at it, older than N days (default 7, so this week's captures get a chance to
  be filed). The daily/weekly notes the garden generates for itself (`metadata.periodicNote`) are excluded: they
  sit at the top level by default and are structure, not drift. Ranked longest-untouched first.
- **Likely duplicates.** Notes with the same **visible** text (an md5 the database computes over the
  private-stripped `searchText`; the model sees only ids), or the same normalised title in **one** folder
  ("Plan", "Plan (2)", "Copy of Plan"). The same title in two different folders is not flagged. A group is
  reported once. Text under 40 characters never groups (two blank notes are not one note twice).
- **Empty folders.** A primary folder with nothing in it (any role, so a folder holding only hidden items is not
  called empty), older than N days, and not the target of a shortcut.

## What is built in this PR

- `lib/domain/organizing/` — `hygiene-pure.ts` (levers, rules, ranking, paging, wording; pure),
  `hygiene-queries.ts` (the reads), `hygiene-service.ts` (`runHygiene`, the one entry point for both surfaces).
- `loadAiStaleTabs` in `extensions/workplaces/server/ai-visibility.ts`, the only place workspace tabs are read for
  an AI, behind the same `visibleToAi` filter as the workspace listing.
- In-app: `organizing-metadata.ts` + `organizing-tools.ts` (`find_clutter`), the `organizing` menu family, an
  "Organizing" settings section, `FACTORY_FILES` entry, route spread.
- MCP: `garden_find_clutter` (read-only annotation, no capability check, the token's folder reach and workspace
  reach applied), schema, instructions.
- Gate `pnpm organizing:check` (104 checks, in `build`; 59 mutants killed) and a hardening of
  `pnpm workspace:ai:check` (see Findings).

## The MCP writes, as built (2026-12-26)

Judged and applied in `lib/domain/organizing/organize-service.ts`; exposed by `lib/domain/mcp/tools/organize.ts`.
Every change goes through the service the tree and Finder already use (`moveContent`, `renameContent`,
`trashContent`, `restoreTrashItem`).

- **Four tools, not six.** An assistant's own proposal was `garden_move`, `_rename`, `_reorder`, `_archive`,
  `_restore` and `_move_preview`. A reorder is a move inside one parent and a preview is `mode: "plan"` (the column
  tools' pattern), so both are arguments: every tool schema is sent, and paid for, on every request.
- **"Archive" is the trash.** The garden has no separate archived state, and adding one would be a parallel structure.
- **Trash is its own grant, and always asks.** The 2026-12-19 decision (one `garden:organize`) covered move, tag, sort
  and pin. Deletes are isolated everywhere else in this server, so trash and restore are `garden:trash`. The user
  confirms in a form, or on `/approve/<id>` when the client can't show one. The approval is bound to every id that
  would go, so a note added to the folder afterwards needs a new yes.
- **All or nothing at judgement.** One refused item and nothing changes; a failure while writing is reported per item.
- **Undo is a replay, not a tool.** The receipt carries the exact `garden_move_items` calls that restore the old
  places. This replaces the app-only `garden_undo_organizing` below for MCP: ChatGPT and Claude Code have no card to
  put a button on, and the inverse of a move is a move under the same grant. A kept sort that a manual reorder
  turned off is not turned back on, and the receipt says so.
- **Refused on purpose:** anything in, or into, a Live Demo (its files can be public; `garden_demo_*` has its own
  grant); referenced items (they belong to a note or database); a scoped token's own root, and the top level for a
  scoped token; trashing chats.
- **Known limits.** Restoring brings back what was *inside* an item. Items *attached* to it (a charter's ledgers)
  stay in the trash as their own entries, as in the app; the result names them. A Google Drive file's Drive copy
  keeps its old name, because that rename needs the browser's session.
- `pnpm organizing:check` and `pnpm mcp:approvals:check` pin this; `pnpm organizing:smoke` runs it on a local database.

## The remaining writes (designed; not built)

All writes share one shape so the family stays tame and auditable.

### Seams to reuse (verified in code)

| Concern | Where |
|---|---|
| Moving content | `moveContent` in `lib/domain/content/move-content.ts` — **the one service** the tree route and the Finder sync use. It enforces container rules, cycle checks, sibling placement and the order lock. It returns `previousParentId`, `finalParentId`, `displayOrder` and `sortCleared`. |
| What may hold content | `HOLDING_POLICY` / `canHoldContent` in `lib/domain/content/containers.ts` (ONE table; `pnpm containers:check`). A move into a leaf is refused by the service; the tool must say why in the model's terms. |
| Arrival order and sorts | `sibling-order.ts` (`slotForArrival`, `applyKeptSort`) and `sibling-slot.ts` (`claimSiblingSlot`, `lockSiblingOrder`, `readKeptSort`/`writeKeptSort`). A folder's kept sort lives at `FolderPayload.viewPrefs.treeSort`. |
| Tags | `app/api/content/tags/content/{add,remove}` and `lib/domain/content/tag-sync.ts` |
| Workspace revision stamps | `saveAiDescription` (preserves `updatedAt`) and `moveWorkspaceTab` (leaves the source row's stamp alone) are the two worked examples. |

### Rules every write follows

1. **Into folders that already exist.** `move_items` takes a destination folder id/name that must resolve to an
   existing live folder (or a note that holds content, per the policy). It refuses an unknown one and says
   `create_folder` is a separate, deliberate act. Tags: attach **existing** tags; creating a tag is the user's
   explicit ask, not a side effect.
2. **Approval and one batch per turn.** In-app: `needsApproval: true` (the generic approval card, which must show
   every `from → to`), and `MAX_BATCHES_PER_TURN = 1` where a refused attempt still spends the budget
   (`decideChatOpen` is the pattern). A batch is bounded (proposed: 25 items, the same as row writes) and a larger
   request returns "ask for the next batch" — a lever, not a silent cut.
3. **Judged in `execute`, with teaching results.** Schemas describe shape only; `execute` resolves, refuses and
   normalises (`workspace-tools-pure.ts` is the pattern: one pure module the gate pins).
4. **Receipts say *done* or *sent*.** The result is built from what `moveContent` actually returned, never from
   the request. It lists each item `from → to`, every refusal with its reason, and any side effect the user would
   otherwise miss (`sortCleared`: "the folder's A–Z sort was turned off").
5. **A way back.** The receipt carries the before-state (parent, order, tag set, previous kept sort). Undo is
   **not a model tool**: it is a button on the receipt in the app and, over MCP, an app-only
   `garden_undo_organizing` (the same shape as `garden_revert_edit`, which only restores when the item is still as
   the AI left it, so the user's later changes are never wiped). The before-state rides the persisted message
   parts, so there is **no new table and no migration**. If the owner later wants a durable cross-chat log,
   that is an `OrganizingBatch` table (a migration, owner-run).
6. **Hidden and private.** Targets must pass the same filters as the reads (a hidden workspace's tabs cannot be
   named); no write reads a note body; titles in receipts follow the existing seams.
7. **Out-of-band stamps.** Moving content touches `ContentNode` rows, not `ContentWorkspace.updatedAt`. Any write
   that changes a workspace's tab membership or pin state follows the `moveWorkspaceTab` / `saveAiDescription`
   rule: preserve the stamp unless another window must see it, and then bump it deliberately.

### MCP consent

One grant, **`garden:organize`**: "Move, tag and sort your items — into folders and tags you already have, when
you ask. Every change comes back as a receipt you can undo." Added to `MCP_CAPABILITIES` (never to
`DEFAULT_MCP_CAPABILITIES`), labelled in `McpGrantFields.tsx`, mapped in `validate-mcp-surface.ts`, checked at
call time with `requireCapability`. Every tool is listed regardless of grant (house rule). A `garden:organize`
token cannot do anything the in-app AI could not do with approval.

## Findings that changed the design

1. **`ContentWorkspaceTab.isPinned` is not a usable pin.** The server never writes it (membership upserts leave it
   at the default `false`), and the client's `isPinned` is session state that `restoreWorkspace` sets to `true` for
   every restored tab. So a `pin_tab` write has no durable home today. It needs a product call before any code:
   either make pin a real, persisted, restored property (schema + client + layout restore), or drop it.
   The second pin surface (the pane "+" picker, or shortcuts) has not been named. **Ask the owner when the writes
   begin.** This is why neither pin tool is in the first slice.
2. **`ContentNode.bodyHash` is effectively unused** (nothing in the app writes it), so duplicate detection could not
   use it. `NotePayload.searchText` is the private-stripped egress column, so fingerprinting it is both possible and
   private-safe.
3. **A blind spot in `workspace:ai:check`.** It forbade `\bcontentWorkspace\b` in the AI/MCP layers, but the word
   boundary meant `contentWorkspaceTab` was not caught, so a tab read could have bypassed the hidden-workspace
   filter. The gate now forbids `contentWorkspace[A-Za-z]*` and also walks `lib/domain/organizing`.
4. **Auto-generated notes look like orphans.** Weekly/daily notes sit at the top level by default; the first run on
   real data listed twelve of them as clutter. They are excluded.

## Known limits (stated, not hidden)

- An empty folder that a workspace uses as its view root can be listed. Excluding it would mean reading workspace
  rows (including hidden ones) just to leave things out; the tool tells the model to ask before suggesting a
  folder go.
- "Same text" compares visible text only; two notes that differ in private passages read as duplicates, and the
  report says "private parts are not compared" and to read both first.
- Duplicate detection reads every live note's (id, title, parent, fingerprint) for the owner in one query. That is
  the same "the garden is small" assumption the MCP scope makes; revisit if a garden reaches tens of thousands of
  notes.

## Post-deploy smoke (AI and MCP are verified on production)

See the PR's post-deploy checklist. In short: ask the chat for an overview, open each kind, page with `offset`,
confirm a hidden workspace's tabs never appear, confirm a folder-scoped MCP token sees only its folder, and confirm
the tool never claims it moved anything.
