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

On 2026-12-27 the whole migration history, this one last, was replayed into an
empty local database with `migrate deploy`. `prisma migrate diff` against
`schema.prisma` then came back empty (no drift). The 2026-11-05 rolled-back
run of the same SQL filled `lastMessageAt` on 191 of 202 existing rows.

**The shared local dev database** already has these columns, recorded under the
migration's old name (`20261104120000_scribe_conversation_kind`), so the new
name shows as pending there and `migrate deploy` would fail on "already
exists". Mark it applied instead:

```bash
pnpm exec prisma migrate resolve --applied 20261226120000_scribe_conversation_kind
```

That database also has older failed rows from other branches and is missing
main's Live Demos columns, so expect more repair before `migrate deploy` runs.

## Steps

```bash
pnpm exec prisma migrate status
pnpm exec prisma migrate deploy
pnpm exec prisma generate
pnpm typecheck
```

`migrate deploy` above targets the local Docker database in `.env.local`
(after the repair described above). For production, run
the deploy with the production URL inline (never `db push`, never a reset):

```bash
DATABASE_URL="<prod url>" pnpm exec prisma migrate deploy
```

Commit `prisma/schema.prisma` and
`prisma/migrations/20261226120000_scribe_conversation_kind/` together in the
same PR, so the `migration-drift` gate (replay the history into a shadow DB,
assert it reproduces `schema.prisma`) passes.

## Also before merge: Scribe's key

In Vercel (Production), set `SCRIBE_DEEPSEEK_API_KEY`. Optional:
`SCRIBE_QUICK_MODEL` (default `deepseek-flash`), `SCRIBE_STANDARD_MODEL`
(default `deepseek-v4-pro`). Without the key, Quick and Standard answer
"Scribe isn't set up on this server yet".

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
