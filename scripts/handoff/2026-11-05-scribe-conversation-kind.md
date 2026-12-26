# Handoff — Scribe conversation kind migration (2026-11-05)

`prisma/` is owner-owned, so this change ships for you to apply. Unlike the
2026-09-15 handoff there is no patch to `git apply`: the schema edit and the
migration folder sit in the `feat/scribe` working tree, ready to commit
together (SCRIBE-PLAN.md §2 P1, PR 1 "the migration train"). It adds one
enum, three columns, one index and one self-referential FK on
`Conversation`:

- `enum ConversationKind { note_chat, scribe }`
- `Conversation.kind ConversationKind @default(note_chat)` — what a
  conversation IS; set at create, never patched. Every existing row stays
  `note_chat`.
- `Conversation.parentConversationId String? @db.Uuid` — lineage, self-relation
  `"ConversationLineage"`, `onDelete: SetNull` (deleting a Scribe session leaves
  its delegated child chats as roots, never deletes them).
- `Conversation.lastMessageAt DateTime? @db.Timestamptz(6)` — the real activity
  clock written by `appendMessage`; `updatedAt` also moves on renames.
- `@@index([ownerId, kind, lastMessageAt])` — Scribe's session stream.

Additive only: nothing existing changes shape, so the migration deploys AHEAD
of the code. The code without the migration fails on the first conversation
read (`toSummary` selects `kind`), so deploy the migration first.

The migration ends with a backfill:

```sql
UPDATE "Conversation" c SET "lastMessageAt" = (SELECT MAX(m."createdAt") FROM "ConversationMessage" m WHERE m."conversationId" = c.id);
```

Empty chats keep `NULL`; the API falls back to `updatedAt` for them.

## Validation so far

The SQL was validated against the local Docker Postgres
(`digital_garden_dev`) in a rolled-back transaction on 2026-11-05
(`BEGIN; …; ROLLBACK;`): every statement ran clean and the backfill touched
202 rows (191 gained a `lastMessageAt`, 11 empty chats stayed null).

It was **not** applied with `migrate deploy`: that database carries a failed
migration from another branch (`20261026120000_research_runs_follows_chunks`,
P3009), which blocks every deploy until it is resolved. That is yours to
settle (`prisma migrate resolve --rolled-back <name>` or `--applied`, whichever
reflects what actually happened) — I did not touch it.

The Prisma client was regenerated (`pnpm exec prisma generate`) and
`pnpm typecheck` is green against it.

## Steps

```bash
pnpm exec prisma migrate status
pnpm exec prisma migrate deploy
pnpm exec prisma generate
pnpm typecheck
```

`migrate deploy` above targets the local Docker database in `.env.local`
(after the failed research-runs migration is resolved). For production, run
the deploy with the production URL inline (never `db push`, never a reset):

```bash
DATABASE_URL="<prod url>" pnpm exec prisma migrate deploy
```

Commit `prisma/schema.prisma` and
`prisma/migrations/20261226120000_scribe_conversation_kind/` together in the
same PR, so the `migration-drift` gate (replay the history into a shadow DB,
assert it reproduces `schema.prisma`) passes. It was not run locally — no
`SHADOW_DATABASE_URL` is set in this worktree.

## What the code expects once applied

- `Conversation.kind` / `parentConversationId` / `lastMessageAt` in every
  summary (`lib/features/conversations/service.ts` `toSummary`,
  `SUMMARY_SELECT`), and `GET /api/conversations/[id]`.
- `listConversations({ kind })` — omitted means `note_chat`, so every
  pre-Scribe caller (sidebar tabs, picker, folder history, MCP chat search)
  keeps seeing only note chats; Scribe passes `kind: "scribe"` and gets
  sessions ordered `lastMessageAt desc nulls last, updatedAt desc`.
  `listConversationsByContent` filters `note_chat` too.
- `createConversation({ kind, parentConversationId, targetFolderId,
  seedMessage })` — the create-time binding (F3) and the delegation handoff
  (P5): the seed is written as the first user turn in the same transaction
  and sets `lastMessageAt`. A `scribe` kind with `originContentNodeId` /
  `fromContentNodeId` is refused (400), and `ensureConversationContentNode`
  refuses `scribe` sessions (D8 — no chat ContentNode, ever).
- `appendMessage` stamps `lastMessageAt`; `forkConversation` records
  `parentConversationId = source` and inherits the source's kind.
