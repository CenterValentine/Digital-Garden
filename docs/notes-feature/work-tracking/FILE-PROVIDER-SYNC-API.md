---
status: 1a BUILT 2026-12-02 on feat/file-provider-spike (unpushed). Decisions 1–6 + D9 approved. Both migrations committed by owner (ab88736e, 9d692ff0); full build green. Pending owner: Hocuspocus REDIS_URL secret, prod migrate deploy after merge.
owner: centervalentine
extends: FILE-PROVIDER-PLAN.md (Phase 1)
related:
  - prisma/schema.prisma                        # ContentNode :104-196, payloads, FilePayload.checksum :356
  - lib/database/client.ts                      # the one shared Prisma client (Hocuspocus imports it too)
  - lib/domain/collaboration/documents.ts       # collab store: writes NotePayload + CollaborationDocument, never ContentNode
  - lib/domain/mcp/tokens.ts                     # validateMcpToken stamps lastUsedAt on EVERY call
  - lib/domain/ai/resumable/redis.ts             # the only Redis client today (ioredis, Upstash)
  - lib/features/trash/service.ts                # hard deletes :145, :240 (daily cron)
---

# File Provider Sync API: Phase 1 design

The server half of [FILE-PROVIDER-PLAN.md](FILE-PROVIDER-PLAN.md). It has to answer
**"what changed since cursor X?" without waking Neon when the answer is "nothing"**. That is
change-detection option C, chosen 2026-12-01.

## Facts that shape it (verified 2026-12-01)

1. **A note edit doesn't touch `ContentNode`.** The collab store (`documents.ts`) writes
   `NotePayload` and `CollaborationDocument` only. `ContentNode.updatedAt` therefore misses
   every collaborative edit, so the feed must see payload changes too.
2. **183 write sites** across ContentNode, 12 payload tables, DataRow, DataColumn and
   CollaborationDocument, with **no** Prisma `$extends` or middleware anywhere. One raw
   `UPDATE` exists (`sibling-slot.ts`, `displayOrder`) and deliberately leaves `updatedAt`
   alone. Finder doesn't show order, so the feed can ignore it.
3. **Hard deletes leave no record.** There's a single purge (`trash/service.ts:145`), a daily
   cron purge (:240), folder-assist undo, and the user-delete cascade. Nothing records the
   purged ids.
4. **No index on `updatedAt`.** ContentNode has `[ownerId, deletedAt]` and others, but nothing
   that serves "changed since".
5. **Postgres is the only store reachable from both Vercel and Hocuspocus.** Redis
   (`ioredis`, Upstash) is used by the AI resumable streams. Cloud Run has only
   `DATABASE_URL` and two collab secrets, but it ships the same code, so adding `REDIS_URL`
   there makes it reachable.
6. **Bearer auth writes on every call.** `validateMcpToken` stamps `lastUsedAt` per request.
   Reused as-is, **every poll would wake Neon**, which defeats option C.
7. **`bodyHash` is not a note's version.** Only the REST save path stamps it, and collab saves
   leave it stale.

## Design

### D1. Cursor: one monotonic sequence, kept by the database

- Add `ContentNode.syncSeq BIGINT`, assigned from one Postgres sequence
  (`content_sync_seq`), with an index on `(ownerId, syncSeq)`.
- **Postgres triggers**, not application code, set it:
  - `BEFORE INSERT OR UPDATE` on ContentNode, ignoring an update that only changes
    `displayOrder`.
  - `AFTER INSERT/UPDATE/DELETE` on each payload table, plus DataRow and DataColumn (these
    reach their node through `tableId → DataPayload.contentId`), bumping the owning node's
    `syncSeq`.
- Why triggers: they're the one choke point that **can't be bypassed** by the 183 sites, by
  raw SQL, by scripts, or by Hocuspocus. The application-level alternative is a Prisma
  extension that has to know the owner of every write. Prisma doesn't model triggers, so the
  `migration-drift` gate is unaffected. Triggers come from `migrate deploy`; `db push` alone
  won't create them, and `db:local:bootstrap` already runs migrate first.
- **Feed query:** `WHERE ownerId = $1 AND syncSeq > $cursor ORDER BY syncSeq LIMIT 500`. Soft
  deletes come back as rows with `deletedAt` set.
- **Late commits.** Sequence numbers are handed out at statement time, so a slow transaction
  can commit a lower number after a higher one has been read. The feed therefore re-scans an
  overlap (`syncSeq > cursor − overlapWindow`, worked out from the last 2 minutes), and the
  extension ignores items whose versions it already has.

### D2. Hard deletes: a purge log, and a cursor that can expire

- A new table `ContentPurgeLog(contentId, ownerId, syncSeq, purgedAt)` is filled by an
  `AFTER DELETE` trigger on ContentNode. The trigger fires per row, so cascades are covered.
- Entries older than **90 days** are pruned by the existing purge cron.
- A client whose cursor is older than the oldest entry gets **`410 cursor-expired`**. The
  extension maps that to `NSFileProviderError.syncAnchorExpired`, and **macOS then runs a
  full re-enumeration by itself**. No custom recovery code is needed.

### D3. "Anything changed?" counter, kept in Redis

- One key, `sync:changed`, holding `{gen, lastChangedAt}` and bumped with `INCR` + `SET`.
- **v1 is garden-wide, not per user.** The bump sites don't know the owner without an extra
  query. A garden-wide counter can only over-notify, never under-notify: another user's edit
  costs one database check. Move to per-owner keys if more than one person becomes active.
- **Where the bump happens:** a Prisma client extension in `lib/database/client.ts` runs after
  every write operation on the watched models. Hocuspocus imports the same module, so it's
  covered too, **once `REDIS_URL` is added to the Cloud Run deploy** (an owner action). Bumps
  are fire-and-forget (`waitUntil` on Vercel) and debounced in-process to **at most one per
  5 s** per process, so a typing burst on the 2 s / 10 s collab store debounce costs
  ~1 command per 5 s.
- **Gate:** see D9. It also fails when the Hocuspocus deploy config lacks `REDIS_URL`.
- **When there's no Redis** (missing key, outage, or local dev without it), the feed asks
  Postgres: one wake, never a missed change.

### D4. How the feed decides whether to query Postgres

The extension sends `GET /api/sync/changes?cursor=<syncSeq>&seen=<gen>`.

1. Read `sync:changed` from Redis.
2. If `gen == seen` **and** `lastChangedAt` is more than **2 min** ago → return
   `{ changed: false, gen, quietFor }`. Postgres isn't touched.
3. Otherwise query Postgres (D1/D2) → return
   `{ items, deletions, purges, cursor, gen, quietFor, hasMore }`.

The 2-minute rule covers a write whose bump landed before its transaction committed. The
database is awake in that window anyway, because someone just wrote. `quietFor` drives the
helper's backoff, from 60 s up to 15 min.

### D5. Auth: a `garden:sync` capability, with verification served from Redis

- A new McpToken capability, **`garden:sync`**, read-only in Phase 1a.
- The token check is cached in Redis (`sync:tok:<tokenHash>` → `{ownerId, caps, rootIds,
  expiresAt}`, TTL 10 min), and **`lastUsedAt` is stamped only when the request reaches
  Postgres anyway**. That keeps the "nothing new" answer completely free of database work.
- Revoking a token deletes its cache key, so it takes effect immediately.
- The token's `rootIds` scope which subtree appears in Finder: the existing MCP concept,
  reused.
- M1's device session replaces this later; the feed doesn't care which credential it gets.

### D6. Items, versions and file names

| Field | Source |
|---|---|
| identifier | `ContentNode.id` |
| parent | `parentId` (the token root → the File Provider root) |
| **contentVersion** | the payload's `updatedAt` (epoch ms) for every type. It moves on collab saves (fact 1) and avoids the stale `bodyHash` (fact 7). |
| **metadataVersion** | `ContentNode.updatedAt` (rename, move, trash) |
| size | files: `fileSize`; generated types: unknown until rendered (macOS accepts nil) |

**Extension by type:**

| Type | In Finder |
|---|---|
| Note | `.dgnote` |
| File | its own name |
| Database | `.csv` |
| Bookmark | `.webloc` |
| Chat | `.dgchat` |
| Workflow | `.dgworkflow` |
| HTML | `.html` |
| Code | its language's extension |

**Names.** The server returns the raw title plus the extension. **The extension** makes names
unique within a folder ("Title (2).dgnote") and keeps the mapping in its local database,
because Finder requires unique names but the garden doesn't. Titles are cleaned of `/` and
`:` characters. These are rules for the extension; the server doesn't rewrite titles.

### D7. Content download

`GET /api/sync/items/:id/content?version=<contentVersion>`

- **Files:** `302` to a presigned R2 URL, so the bytes never pass through Vercel.
- **Generated types:** rendered on request through the existing converters:
  - notes: `MarkdownConverter` / `tiptapToMarkdown`, **after `stripPrivateContent`**, because
    this is a new egress point and `private:content:check` must list it;
  - databases: `exportDatabaseCsv`;
  - chats and workflows: JSON.
- **`409 version-mismatch`** when the item has moved on since that version. The extension
  retries after the next feed check.

### D8. Staging

- **1a (read-only), this PR:** migration (`syncSeq`, sequence, triggers, purge log, index,
  backfill); counter extension + gate; `garden:sync` + cached verification; `/api/sync/changes`;
  `/api/sync/items/:id/content`. The spike's extension switches from the fake server to these
  endpoints (Phase 2 starts read-only).
- **1b (writes):** create, upload (two-phase, **server-computed checksum**), rename, move,
  trash, each with `baseVersion`. The `.dgnote` block-level merge comes after.

### D9. Coverage for future write sites (APPROVED 2026-12-01; built as `pnpm sync:check`)

Ordinary new write sites need **nothing**: triggers (D1) live in the database, and the
counter bump (D3) lives in the one shared Prisma client. What's enforced are the four ways
around them:

1. **New synced tables.** A registry, `lib/domain/sync/synced-models.ts`, classifies every
   model related to `ContentNode` as `synced` or `notSynced` (with a reason). The client
   extension's watch list is read **from this registry**, so there's one list, not two.
2. **Raw SQL writes** to a synced table must be on an allowlist (today only `sibling-slot.ts`,
   which reorders only).
3. **A second Prisma client.** `new PrismaClient` is allowed only in `lib/database/client.ts`,
   `prisma/seed.ts` and `scripts/`.
4. **Writes outside the app** (manual production SQL, backfills) can't be caught by any gate.
   Instead, **`sync:changed` expires after 24 h**: the next check after expiry asks Postgres
   once. Finder is at most a day stale after an out-of-band write; cost ≈ $0.07/mo.

**`pnpm sync:check`** enforces 1–3:
- every model with a relation path to `ContentNode` appears in the registry;
- every synced table has a `CREATE TRIGGER` in `prisma/migrations/**`;
- every raw write to a synced table is allowlisted;
- no stray `new PrismaClient` exists;
- the Hocuspocus deploy has `REDIS_URL`.

It is added to `build` and to the CI gates list. It is **mutation-tested**: drop a trigger,
add an unregistered payload model, add a raw `UPDATE`, add a second client, remove
`REDIS_URL`. Each must fail the check.

### D10. Writes (1b, designed 2026-12-03)

**One rule set per action, shared with the web app.** Finder never gets its own copy of a
rule: moves go through `lib/domain/content/move-content.ts`, renames through
`rename-content.ts`, trash through `trash-content.ts`, Put Back and permanent delete through
`lib/features/trash` — the same code the tree's drag, rename and Delete use (extracted from
their routes in 1b).

**`PATCH /api/sync/items/:id`** — `{ name?, parentId?, trashed?, baseMetadataVersion? }`,
applied in the order trash → move → rename. The response carries **every item the write
changed** (the item, its `:contents` half, old and new parents) in feed shape, so the
extension applies all of them at once (gap 1).

- **Ids.** `parentId` is a Finder id: `root`, a UUID, or `<uuid>:contents` (stored as the note,
  gap 8). A cycle is refused by the move service (400 → `.cannotSynchronize`, which Finder
  shows as the "can't be moved" alert and macOS moves the item back).
- **Names → titles, server-side and pure** (`titleForRename` in `feed-logic.ts`, tested by
  `sync:check`): the kind's own extension is stripped; `:` (Finder's on-disk form of a typed
  `/`) becomes `/`. A name equal to the item's current Finder name — or to it plus the
  extension's own " (n)" uniqueness suffix — changes **nothing**, so moving
  `Q3- plan - review.dgnote` never rewrites the stored title `Q3: plan / review`.
- **Metadata conflicts: last writer wins.** A rename or move is an intent, not an edit of
  someone else's text; a refusal would only make Finder snap the user's rename back.
  `baseMetadataVersion` is accepted and logged, not enforced. (Content conflicts are
  different: keep both — owner, 2026-12-03.)
- **`:contents` folders act on their note.** Rename or move one → renames or moves the note
  (the pair stays together). Trash one → trashes the note's children at ONE instant, note
  stays; Put Back → restores exactly that instant's children.

**Trash ↔ Finder's Trash (owner-facing rule).** `trashed: true` moves the item to the garden's
trash exactly as Delete does in the web app (what it holds goes with it). The trash entry
records `via: "finder"` in its existing `contentSnapshot` JSON — no schema change. **Only
items trashed from Finder appear in Finder's Trash**: emptying the Mac's Trash permanently
deletes what it holds, so content trashed in the web app must never be within its reach.
Web-trashed items simply leave Finder; Put Back for them is the web app's Trash.

**`DELETE /api/sync/items/:id`** — permanent delete, **only from the trash**
(`purgeTrashItem`). A live item is trashed instead (the fake-server rule, verified in the
spike): Finder's "Delete Immediately" on a live item can't skip the 30-day net.

**Still to design in 1b:** `POST /api/sync/items` (create folder; `.dgnote` → note via
`createNoteFromMarkdown`; small file ≤ 4 MB inline, larger via the presigned two-phase upload
with a server-verified checksum); `.dgnote` content writes refused → keep-both conflict copy
until the Phase 2 merge.

## 1a as built (2026-12-02): what changed from the design

- **D1: the cursor lives in a side table, `ContentSyncState`, not a `ContentNode.syncSeq`
  column.** A BigInt on ContentNode would break JSON serialisation of every API response
  that returns whole nodes, and `{...existing}` copies would copy the cursor. The side
  table also lets a parent bump (layout B gap 9) write without re-firing the ContentNode
  trigger. Payload triggers fire **per statement**: a 50-row DataRow write bumps its
  database once. Tests: `pnpm sync:triggers:smoke` (11 cursor + 8 membership + 3 row-link
  cases, rolled back).
- **D1: `DataRowLink` is synced** (found by `sync:check` on its first run). Relation cells
  export as linked-row titles, and link writes never touch DataRow. Its trigger reaches the
  database through `DataColumn.tableId` and does NOT skip cascades: deleting a row in
  database B changes A's .csv. Second migration `20261202130000_content_sync_row_links`
  (owner). **Known limit:** a linked row's *title* changing in another database is not
  propagated; that .csv refreshes on its own database's next change.
- **D3: scripts must still exit.** The first smoke found every script that wrote content
  hung at exit once Redis was configured (the bump's connection held the event loop).
  `syncRedis()` unrefs the socket, and an in-flight bump holds a timer of at most 2 s, so
  a script's last write still reaches the counter.
- **D3/D5: Redis keys carry a database fingerprint** (`sync:v1:<sha256(host/db)[:12]>`):
  local dev shares the hosted Upstash instance, and a local write must never look like a
  production change.
- **D5: `lastUsedAt` is stamped only on a cache miss**, so for sync tokens it means "within
  the last 10 minutes". Verified: ~20 polls → one stamp.
- **D7: a downloaded `.dgnote` has private content and comment marks stripped** (registered
  in `private:content:check`). **Phase 2's write-back merge must keep private blocks the
  file never contained.**
- **Layout B in the feed:** a non-folder with visible children emits `<id>:contents`
  (paired, the note's name without extension); its children report it as their parent;
  a purge reports both ids. A token with ONE root makes that node the domain root (gap 13).
- **Sizes (added 2026-12-03, read-first):** every generated file's `size` in the feed is
  its exact rendered byte count, from the same renderer as the download and cached in Redis
  per `<id>:<contentVersion>` (`lib/domain/sync/sizes.ts`). A placeholder size truncates a
  first read on macOS (FILE-PROVIDER-PLAN "Read-first").
- **Gate:** `pnpm sync:check` (in `build`, so in CI). It was mutation-tested 9/9 against a
  scratch mirror (`SYNC_CHECK_ROOT`): an unclassified model, a dropped trigger, removed
  parent bumps, ignored-column drift, the missing link migration, `REDIS_URL` removed, the
  hook unwired, a raw write, and a second client.
- **End-to-end (local, :3016):** 401 without a token; the first page is correct, including
  layout B; a quiet repeat poll returns `changed:false` without Postgres; an out-of-band SQL
  edit stays invisible until the next app write moves the counter, and then both changes
  arrive; downloads work (no private text leaks, .csv rows, .webloc); `:contents` → 400,
  stale version → 409, unknown id → 404.

## Not in this design: OnlyOffice save-back is a data-loss bug

`app/api/onlyoffice/callback/route.ts:162-182` downloads the edited document, **never uploads
it to storage** (a TODO), then sets `fileSize` and bumps `updatedAt`. Edits made in OnlyOffice
are dropped, and the stored size no longer matches the stored bytes. This needs its own
`fix:` PR before any sync, not a footnote in this one.

## Owner decisions needed

1. **Postgres triggers + `syncSeq` + `ContentPurgeLog`**: a migration that is owner-run in
   production, and the repo's first triggers.
2. **Redis for the counter**, and **adding `REDIS_URL` to the Hocuspocus Cloud Run deploy**.
3. **A garden-wide counter in v1**, with per-owner keys later.
4. **Token checks from a cache, with `lastUsedAt` stamped only on database-touching calls.**
   That changes the meaning of the MCP "last used" display for sync tokens.
5. **Staging 1a read-only first**, with writes in 1b.
6. **Fixing OnlyOffice as its own bug PR.**

## Cost check (D14)

| | Per month |
|---|---|
| Polls (adaptive) | ~3.5k/Mac → Vercel ≈ $0.005; Redis ≈ 3.5k GETs |
| Bumps | ≤ 1 per 5 s per writing process while active → ~10–40k Redis commands |
| Neon | woken only by real changes, cache misses, and the 2-min hot window (when the user is active anyway) |
| **Total** | **< $0.05**, plus Redis commands (check how much the Upstash plan includes) |
