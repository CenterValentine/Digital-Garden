---
title: Scribe — plan
status: PR 1 BUILT on `feat/scribe`, rebased onto main and moved to palette roles 2026-12-27, PR open — see "Where we are" below (owner decisions settled 2026-09-26, D10–D12 added 2026-11-04)
last_reviewed: 2026-12-27
created: 2026-09-26
origin: owner brainstorm 2026-08-31 ("tutor" — a per-chat mode that closes the gap between what the user is doing and their note tree), redefined 2026-09-25 as a top-level surface named Scribe
related: core/AI-ARCHITECTURE.md (lifecycle, resolution ladder, §9 changing things safely), AI-V3.1-PLAN.md ("Deferred to AI V4 — conversation memory bank"), FOLDER-CONTEXT-CAPSULE-PLAN.md (capsules, freshness, Chips & traceability precedent), AI-RELATIONAL-DATABASE-REACH-PLAN.md (P2 one-Apply proposals, P6 prefer the user's existing table), AI-BULK-ROW-READING-PLAN.md (§4.6 fold and lifetimes), AI-V3.4-MODEL-ROUTING-PLAN.md (feature routes, `model-routing:check`), core/PRODUCT-PRINCIPLES.md
---

# Scribe — plan

References are **file + symbol**, not line numbers. When this doc contradicts the code, the code wins — then fix this doc.

## Where we are — 2026-12-30 (working status)

Reconstituted from the planning conversations and the branch on 2026-12-10. Everything below §0 is the design; this section says how much of it exists. "Built" means committed on `feat/scribe` and passing `typecheck`, `lint` and every `pnpm build` gate on 2026-12-29 (the `next build` step itself has not been re-run since 2026-11-05). **None of it is on main.** The first real DeepSeek turns ran on 2026-12-30; the approval flow was then driven end to end with a stand-in model, not a real one.

### How we got here

| Date | Where | What happened |
|---|---|---|
| 2026-08-31 | session `e3043a62` (transcript gone; memory note survives) | **Magic Chat**: long-press the "+" tab → blank chat that places the question in the tree before answering. Six open questions; never written down (Appendix A reconstitutes it). |
| 2026-08-31 | session `5e60733a` "Tutor feature" | **Tutor → Gardener**: a per-chat mode with an intensity dial. Retired in full on 2026-09-26 (D6). |
| 2026-09-25/26 | `5e60733a` | Owner redefines it as **Scribe**, a surface. This plan written (F1–F12, P1–P10, D1–D9). |
| 2026-09-30 | `docs/scribe-plan` (`4c08d41f`) | Plan committed alone on a docs branch, parked (no docs-only PRs). |
| 2026-10-17 | `5e60733a` | Owner asks how Scribe helps with **meeting follow-ups**. Answer recorded in §8; not planned. |
| 2026-11-04 | `5e60733a` | D10 (reorganize only on request) and D11 (located content is a link) added; build starts. |
| 2026-11-05 | `bb88674c` | **PR 1 built**. Full `pnpm build` green. |
| 2026-11-07 | `86ac4a78` → `971d7cfb` | Launcher moved to the nav bar; local migration hand-applied; rung ↔ model assignment became a setting; OpenAI / xAI / Google models added; "+" tree picker; header and composer-scroll fixes. Last activity before the rebase. |
| 2026-12-27 | this branch | Rebased onto main (through #398). UI moved to palette roles and listed in `MIGRATED_REGIONS`; keyboard, focus and narrow-window behavior reworked; moves and undo now use the shared organizing service. |

### PR 1 — planned vs built

| Piece | Plan | State | Notes |
|---|---|---|---|
| `ConversationKind`, `parentConversationId`, `lastMessageAt` + backfill | P1 | ✅ Built | Migration `20261230120000_scribe_conversation_kind`; handoff `scripts/handoff/2026-11-05-scribe-conversation-kind.md`. **Not run in production.** |
| `kind` filter on every existing list caller | P1 | ✅ Built | Note tabs and the picker pass `note_chat`. |
| `reasoning` as an emittable capability; `allowedPresetIds`; `scribe` feature spec | P6 | ✅ Built | `capabilities.ts`, `router.ts`, `registry.ts`; `model-routing:check` extended. |
| Rung ladder (Quick / Standard / Deep) + `ScribeRungPicker` | P6 | ✅ Built | Plus **Settings → AI → Scribe models** (`settings.ai.scribe.rungModels`, `deriveScribeRungOptions`), added 2026-11-07, which goes beyond the plan. |
| Catalog: OpenAI / xAI / Google reasoning models on the automatic ladder | P6, P8 | ✅ Built | `grok-3-mini`, `gemini-2.5-flash`; `AI-CAPABILITY-MATRIX.md` regenerated. |
| Launcher in `NotesNavBar` (`Sparkles`, ⌘J), sheet (view option A), setup card | P8, D12 | ✅ Built, smoked headless | In-flight badge built; unresolved-proposal count waits for PR 2. |
| Session rail, grouped Today / Yesterday / This week / Earlier, filter | P2, P8 | ✅ Built | Filter is the list route's `q`, over titles. |
| Session segmentation | P2 | 🟡 Partial | Idle gap only (`SCRIBE_SESSION_IDLE_MS` = 8 h). Fold-size trigger not built. The "New session" divider is transient, not persisted. |
| `launchedFrom` chip | P9 | 🟡 Partial | Rides the body + store; a reloaded session forgets it. |
| Tool allowlist (`SCRIBE_TOOL_ALLOWLIST`) + whole-tree read scope | P3 | ✅ Built | `lib/domain/ai/scribe/policy.ts`; `scope: "whole-tree"` in `resolve.ts`. The list also has `read_content`, `search_web`, `read_page`, `view_image`, `notify_user` and `get_deck`, beyond the plan's. |
| Locate ladder (ledger → exact → fuzzy → ask) | P3 | 🟡 By prompt | No `locate.ts`. The `## Scribe` section orders the steps, and ledger hits are fed into it. The ladder is model-followed, not code-enforced. Decide whether PR 2 needs it in code. |
| Ledger (`settings.ai.scribe.ledger`) | P2 | ✅ Built | Read into the prompt each turn; `declined` overrides `landed`. |
| Directness rule (`shouldLandDirectly`) | P3, D5 | ✅ Built | The dry run is a **column check**, not full cell validation (BACKLOG). |
| Undo for direct landings and reorganizes | P3, P11 | 🟡 Partial | `POST /api/ai/scribe/undo` (not `/api/data/rows/undo` as P3 named it). **Undo works for inserts only**: `update_row` landings carry no previous cells. |
| Data-tool `__contentWrites` receipts | P3, F8 | ⚪ Not built | Scribe uses its own `__rowWrites` receipt, rendered by `ChatMessage.tsx` `scribeActions`. |
| `open_scoped_chat` delegation + seeded first turn + `parentConversationId` | P5, D4 | ✅ Built | Child gets a content node at create time. |
| "Started by Scribe" divider in the child chat | P5 | ⚪ Not built | `metadata.seededBy` is stored; nothing renders it yet. |
| `move_content` (approval card, receipts, `__reorganize` undo); `rename_note` | P11, D10 | ✅ Built | Runs through `moveItems` (`lib/domain/organizing/organize-service.ts`), the service behind the MCP organize tools. Move, reorder and undo were run against a local database 2026-12-27. |
| Link-form (`→ @[Title](id)`) lines in tool results + prompt rule | P12, D11 | ✅ Built | |
| Gate `scribe:check` | §6 | ✅ Built | Directness (8 combinations), ledger, allowlist, prompt tool names, receipts, advertisement, rung ladder. In `build`. |
| **Smoke** | §6 | ❌ Not done | Headless only: launcher, sheet, session create + list, focus, Tab and Escape, light and dark, wide and 390 px. **No locate / land / delegate turn has run** (the smoke user has no gateway connection). |

### PR 2, PR 3, dictation — not started

Nothing from P4 (`propose_landing`, `__landingProposal`, compound card, plant/bug "create a database"), PR 3 (`/scribe` route, `GET /api/conversations/search`, ledger inspector, thresholds as settings) or P10 (dictation) exists in code. The design for each is unchanged below.

### What stands between PR 1 and main, in order

1. **Merge #419** (leaks in ordinary chat). This branch is built on it.
2. **Vercel variables:** `SCRIBE_MAIN_API_KEY`, and `REDIS_URL`, without which an approval card can't be answered.
3. **Owner runs the production migration** (`20261230120000_scribe_conversation_kind`) before the deploy: the code reads `Conversation.kind` on every conversation read. If main gains a later migration first, re-date this one again.
4. **Review and merge PR 1** (opened 2026-12-27).
5. **Production smoke** (§6 and D14) with a real model.

Done since 2026-12-29: the color census now opens Scribe (setup card, chat, level menu, model settings), which caught a dark-mode header name under the contrast floor; fixed.

Done since 2026-12-10: the rebase; the migration re-date (replays from empty with no drift); Live Demos reconciled (every Scribe conversation query carries `OWNER_CONVERSATION`, enforced by `demos:gateway:check`).

### Decisions owed by the owner

| # | Question | Recommendation |
|---|---|---|
| O1 | Demo transcripts and Scribe sessions both need hiding from note chat surfaces: two mechanisms, or fold demos into `kind`? | **Built as recommended:** both kept, and Scribe's queries spread `OWNER_CONVERSATION`. Say so if you want them folded together later. |
| O2 | Magic Chat's entry point (Appendix A): should long-pressing the "+" tab open a Scribe session? | Yes, as a second launcher into the same sheet with `launchedFrom` set to the active pane's content. Small, and it fits after PR 1. |
| O3 | Session thresholds: 8 h idle, 40 % of context (§8). | Leave as constants until a week of real use; PR 3 makes them settings. |
| O4 | Should the locate ladder be enforced in code (`locate.ts`) or stay in the prompt? | Stay in the prompt for PR 1. Move it to code in PR 2 if smoke shows Scribe skipping the ledger or guessing targets. |
| O5 | Meeting follow-ups (§8): PR 4, or later? | After PR 2. The first slice is ledger resurfacing plus a due-today Inbox digest cron; it needs scheduled notifications, which do not exist yet. |

## 0. What Scribe is

Scribe is the highest-level chat in the product, with the highest privilege. Its skill is **finding the right place in the user's note system** — the sea of folders, notes, and databases from the root down — and then doing one of three things:

1. **Locate** — surface the note, folder, or database the user is actually looking for.
2. **Land** — make a small, atomic addition to something that already exists: a row in the joke list, an identification attached to a plant record, a suffix in the suffix database. When the target's context is stale or thin, the landing carries **context enhancements** alongside it, each independently rejectable.
3. **Delegate** — for anything bigger, open a chat *inside* the note system, bound to the right folder or note, seeded with what the user asked for, and hand the user over. Scribe does no dirty work.

Two rules ride on top of the three jobs (owner, 2026-11-04):

- **Every located thing is a link.** When Scribe names a note, folder, database, or row it found, the name is an openable link — never a bare title the user has to go hunting for (P12).
- **Reorganizing is on request only.** Scribe can move notes between folders, reorder siblings, and rename — but only when the user explicitly asks for that, never as a side effect of locating or landing (P11).

The through-line is the product's first principle: **extend the user's existing setup; never invent structure unless asked.** Scribe offers to create a plant database when there isn't one, but it looks for one first, and the offer is a proposal.

Scribe is one continuous presence, not one endless transcript: it is a chronological, searchable stream of **sessions**, all under one identity, launched from a standout affordance at the top of the page rather than from inside any note.

Scribe runs on **reasoning models only**, offered as a cheap→expensive ladder, and **only through the user's Vercel AI Gateway connection**. Its picker is a fixed set of rungs, not the general make-and-model picker.

Voice input (dictation) is part of the definition and lands after the text surface (§2 P10).

**The marketing line** (owner): every AI is trying to be a scribe; this is the only AI Scribe without a pet name. Known: ElevenLabs sells a speech-to-text model named "Scribe" (our `transcribe/types.ts` header already names it as a follow-up provider). Not a blocker; the docs' only prior hit is that one line, so the name is free in the codebase.

**Worked examples** (owner, 2026-09-25):

| The user says | Scribe does |
|---|---|
| "Add '…' to my joke list" | Locates the joke list database; on a first landing, proposes the row; on later landings against a fresh target, adds the row directly with an Undo receipt (§2 P3). |
| "What plant is this?" *(photo)* | Identifies the plant; locates a plant database if one exists and offers to add a row; if none exists, offers to create one (a proposal, never silent). |
| "What bug is this?" | Same shape; the offer is "add to" or "create". |
| "Add *pseudo* to my English suffix definitions" | Locates the most appropriate suffix database; notices its context is stale; proposes the row **and** the context enhancements as separate sections; the user rejects the enhancements they don't want and accepts the row; the definition lands as "false". |
| "Draft the cover letter for the Acme role" | Delegates: opens a chat bound to the Acme opportunity, seeded with the request, and navigates the user there (§2 P5). |
| "Where's my note on sourdough starters?" | Locates it and answers with the note as an openable link, plus its folder as a link; no landing, no delegation (P12). |
| "Move the three recipe notes in Inbox into Cooking/" | Reorganizes because the user asked: proposes the moves as one approval card naming each note and its destination; applies on approval; receipts link every moved note (P11). |

## 1. Findings

Everything below was verified against `feat/relational-reach-for-ai` on 2026-09-26.

### F1 — Conversations have no kind (data-model gap)

`prisma/schema.prisma` `Conversation` carries `title`, `archivedToContentNodeId`, `activeContextId`, `targetFolderId`, timestamps, soft delete — and no discriminator of any sort. The only enums nearby are `ChatMessageRole` and `ConversationAssociationSource`. `ConversationSummary.lastMessageAt` is an alias of `updatedAt` in `lib/features/conversations/service.ts` `toSummary`; a chronological session list needs a real column. `forkConversation` creates a lineage-less copy; `ConversationMessage.parentId` (`"MessageBranch"`) is the only lineage precedent.

### F2 — Nothing searches conversations (search gap)

`listConversations` filters by owner, `targetFolderId`, and associations, ordered `updatedAt desc`, cursor-paged. There is no search route; `ConversationPicker.tsx` filters client-side by title only and says so in its own comment. `ConversationMessage.textCache` exists "for FTS" but has no index. "Searchable" is infrastructure, not a filter.

### F3 — Every chat surface is ContentNode-keyed (surface gap)

`ChatViewer.tsx` resolves a conversation from a content node (`by-archived-content`); the inverse is `POST /api/conversations/[id]/open-in-page` → `ensureConversationContentNode`. `createConversation` never sets `targetFolderId`; it is set only by a later PATCH from the target-folder picker (`ChatPanel.tsx`, `ChatViewer.tsx`). No route mounts a chat for a folder directly, and no create path binds a folder at creation. Scribe (which lives above the tree) and the seeded child chat (which must be born bound to a folder) both need create-time binding.

### F4 — Reasoning is model metadata, and a feature cannot be pinned to a template (routing gap)

`lib/domain/ai/providers/types.ts`: `ModelCapability` has no `reasoning` member; reasoning lives on `ModelMeta` as `reasoning?: "auto" | "enabled"` plus `thinkingBudgetTokens`, and `app/api/ai/chat/route.ts` `buildProviderOptions` already synthesizes per-vendor thinking options from it. `lib/domain/ai/features/capabilities.ts` `effectiveCapabilities` never emits `"reasoning"` (nor `"low-cost"`), so both `CapabilityFlag`s are inert as *required* capabilities — the registry comment above the `role-*` specs records this. `lib/domain/ai/features/router.ts` `resolveFeatureRoute` has three tiers (user routes → registry default → last-resort auto-bind across all connections) and nothing in `FeatureSpec` expresses "only this template"; tier 3 will bind any feature to a direct Anthropic key that satisfies `["text"]`. `components/settings/AIFeatureRoutingPage.tsx` renders every non-`role-` feature with a free connection dropdown.

### F5 — The gateway's reasoning rungs are thin (catalog gap)

`lib/features/ai-connections/templates.ts` `VERCEL_GATEWAY` (`adapterKind: "vercel-gateway"`, ids `provider/model`) seeds 13 models. Catalog-tagged reasoning models today: `anthropic/claude-sonnet-4` (enabled, 5k budget), `openai/o3-mini` (auto), `google/gemini-2.5-pro` (enabled), `deepseek/deepseek-v4-pro` and `-flash` (auto). `openai/o1-mini` is seeded but has **no catalog entry** (no ceiling, no reasoning config); `claude-opus-4` has no `reasoning` field. `scripts/validate-ai-drift.ts` gate 2 requires `maxOutput >= 16_000` for any reasoning-tagged model. `costTier: "low" | "medium" | "high"` is the only cheap→expensive signal in the codebase.

### F6 — The live picker enumerates everything (UI gap)

`components/content/ai/MakeAndModelPicker.tsx` builds "all catalog providers × user connections × availability" and renders a "via Vercel Gateway" badge by mirroring the server's selection order. A fixed ladder resolved against one gateway connection replaces that machinery wholesale for Scribe; `ModelPinToggle`, `MixedProviderChip`, and the `reasoning/` renderers are reusable as-is.

### F7 — Locating a database is exact-title or jurisdiction (locate gap)

`lib/domain/data/server/resolve.ts` `resolveDatabaseRef` accepts a UUID, the chat's bound table, or an **exact case-insensitive title** among the user's `data` nodes (two matches → refusal; zero → "run `search_content`"). `resolveJurisdiction` then requires an explicit association, a charter registry, or relation-graph reachability. Folder capsules (`lib/domain/ai-context/capsule.ts` `assembleFolderCapsule`) index a database child as one line — `[data] "Title" — one-liner (~N tok, coverage, id)` — schema digest only, never rows. "My joke list" is an *intent*, not a title; Scribe needs a resolution ladder above `resolveDatabaseRef` and a jurisdiction that spans the whole tree (§2 P3).

### F8 — Row writes leave no receipt and no undo (traceability gap)

`lib/domain/ai/content-write-receipts.ts` (`__contentWrites`) is emitted by `registry.ts`, `editor-tools.ts`, and `workflow-tools.ts` — **not by `data-tools.ts`**. Two undo patterns exist: folder-assist serializes the inverse operation into the response (`UndoPayload { prevParents, createdFolderId? }`, echoed back to `/undo`, never stored server-side) and write tools ship a pre-write snapshot under `__revertSnapshot` that the client keeps for an Undo chip and `stripRevertSnapshots` removes before the model sees it. `insert_rows` (`INSERT_CAP = 25`, `CONFIRM_THRESHOLD = 10`) returns prose and offers neither.

### F9 — Proposal cards are single-apply (UX gap)

`ChatMessage.tsx` sniffs `__deckProposal` / `__cardProposal` / `__columnOptionsProposal` sentinels and renders cards that own one Apply. The `__…Proposal` convention is what the follow-ups "decisions" gate keys on, so a new sentinel is covered automatically. Nothing renders a proposal whose *sections* accept or reject independently — the suffix example needs exactly that.

### F10 — Long conversations only fold; nothing segments (continuity gap)

`lib/domain/ai/context-diet.ts` stubs superseded iteration history and bulk reads (`bulkReadFoldStates`, lifetimes `turn | run | chat`, pinned allowance `2 × bulkReadTokenThreshold`); `compact-tool-outputs.ts` drops provider-executed search parts. Nothing summarizes older turns or says "this conversation is too long, start another"; `chat-errors.ts` only maps a provider overflow to `CONTEXT_OVERFLOW` after the failure. The run ledger (`run-ledger.ts`) is the deliberate cross-batch memory that survives the fold. V4's memory-bank seed (`AI-V3.1-PLAN.md`, "the tree is the memory; context is a cache") is the designed successor and is not built.

### F11 — Speech-to-text is file-based and OpenAI-only (voice gap)

`lib/domain/ai/transcribe/transcribe.ts` `transcribeAudio` supports `whisper-1` / `gpt-4o-transcribe`; `app/api/ai/transcribe/route.ts` takes an existing audio `FilePayload` node, not bytes. No mic or `MediaRecorder` affordance exists anywhere in `components/`; the only entry point is the file-tree context-menu item "Transcribe to note".

### F12 — There is no global top bar (launcher gap)

~~The tri-panel (`ResizablePanels.tsx`) is the top of the page.~~ **Corrected 2026-11-07:** there IS a global bar — `components/client/nav/NotesNavBar.tsx`, 56 px, fixed above the tri-panel and also on Settings and Admin, carrying the notifications bell (`NotificationBell`) and the profile menu. The Inbox tab in `LeftSidebarHeader.tsx` is a second notifications surface, not the only one. The launcher belongs in that bar (owner call, §2 P8).

### Noise, recorded so it is not rediscovered

- "Front door" already means the write-through-the-Y.Doc path (`AI-COLLAB-WRITE-PATH-PLAN.md`). Do not reuse it for Scribe.
- The August "tutor / gardener" design (a per-chat mode with an intensity dial, `Conversation.settings` JSON column) is retired in full; see D6.
- `execute-with-fallback.ts` has no adapter branch — model resolution happens in the caller's `attempt`; the gateway branch is `resolveChatModelFromConnection` `case "vercel-gateway"`.
- `settings.ai.folderAssistant.recent` is the only "remember what the user declined" precedent (`MEMORY_CAP = 12`, newest-first, a later rejection overrides an earlier success).

## 2. Design

### P1 — Scribe is a conversation kind, not a mode

Schema (one migration, additive):

```prisma
enum ConversationKind {
  note_chat
  scribe
}

model Conversation {
  // …existing…
  kind                 ConversationKind @default(note_chat)
  parentConversationId String?
  parentConversation   Conversation?  @relation("ConversationLineage", fields: [parentConversationId], references: [id], onDelete: SetNull)
  childConversations   Conversation[] @relation("ConversationLineage")
  lastMessageAt        DateTime?
  @@index([ownerId, kind, lastMessageAt])
}
```

- `kind` is set at create; the PATCH surface does not expose it.
- `parentConversationId` is set by delegation (P5) and, retroactively, by `forkConversation`.
- `lastMessageAt` is written by `appendMessage`; `toSummary` stops aliasing. Backfill from `MAX(ConversationMessage.createdAt)` in the migration.
- **Scribe sessions do not materialize a `chat` ContentNode.** They are the one conversation kind that exists above the tree; `archivedToContentNodeId` stays null and `ensureConversationContentNode` refuses `kind: scribe`. Whether Scribe *outputs* should ever be persisted as referenced content under a session is V4's question (§8), not this plan's.
- `listConversations` gains `kind?: ConversationKind`; default behavior unchanged (both kinds), and every existing UI passes `kind: "note_chat"` so Scribe sessions never appear in note tabs or the picker.

### P2 — Sessions under one Scribe, with a ledger between them

**Segmentation.** A Scribe session is a `Conversation` of `kind: scribe`. The client opens a new one when either holds:

- idle gap since `lastMessageAt` exceeds `SCRIBE_SESSION_IDLE_MS` (proposed 8 hours — owner call, §8), or
- the model-visible transcript (post-fold) exceeds `SCRIBE_SESSION_FOLD_TOKENS` (proposed 40% of the rung's `contextWindow`, measured the same way `bulkReadCeilingFor` measures).

Segmentation is a client decision made on send, never mid-turn, and the boundary is visible (§5, "New session" divider). The previous session stays in the stream; nothing is summarized. This is the honest version of "forever": bounded transcripts, unbounded history.

**The stream.** Scribe's view lists sessions newest-first by `lastMessageAt`, grouped Today / Yesterday / This week / Earlier (the grouping `ConversationPicker` lacks). Titles come from the existing `auto-title` route (`chat-title-generation`), unchanged.

**The Scribe ledger** — the cross-session memory, and the piece that makes the second "add to my joke list" instant. A per-user document under `settings.ai.scribe.ledger`, generalizing `settings.ai.folderAssistant.recent`:

```ts
type ScribeLedgerEntry = {
  intent: string;            // normalized phrase the user used ("joke list")
  targetId: string;          // ContentNode id (database, note, or folder)
  targetTitle: string;
  targetType: "data" | "note" | "folder";
  status: "landed" | "declined" | "delegated";
  at: number;
  sessionId: string;
};
// SCRIBE_LEDGER_CAP = 48, newest-first; a later `declined` for the same
// (intent, targetId) overrides an earlier `landed` — same rule as folder-assist.
```

Read on every Scribe turn and rendered into the prompt as `• "joke list" → Humor/Joke List (landed 3×, last 2026-09-20)` / `• DECLINED: "bugs" → Garden/Pests (do not repeat)`. Consulted in code by P3's directness rule. This is deliberately small: V4's memory bank replaces it with retrieval over the tree; until then the ledger is the stand-in, exactly as the run ledger stands in for summarization (F10).

### P3 — Locate before act; freshness gates directness

**Tool allowlist.** Scribe attaches a fixed subset, resolved by a `scribePolicy` in the chat route rather than by `settings.ai.toolConfig`:

- Locate: `search_content`, `searchNotes`, `read_folder_context`, `describe_database`, `query_database` (index tier), `list_decks`, `search_decks`, `getCurrentNote` (for the viewed note, when the user launched Scribe from one).
- Land: `insert_rows`, `update_row`, `propose_deck_with_cards`, `propose_cards_from_media`, `propose_landing` (P4, PR 2).
- Delegate: `open_scoped_chat` (P5).
- Reorganize, on request only: `move_content`, `rename_note` (P11).
- Never: editor tools, iteration/research runs, workflow tools, `create_folder`, `create_note` (a new note is a delegation or a proposal, not a Scribe write).

**Jurisdiction.** Scribe's `toolCtx` carries `scope: "whole-tree"`; `resolveJurisdiction` accepts it for **reads** anywhere the tenant owns, and for writes only to a target the ledger already names or the user just confirmed. "Highest privilege" means the whole tree is readable; it does not mean silent writes anywhere.

**Target resolution ladder** (above `resolveDatabaseRef`, in `lib/domain/ai/scribe/locate.ts`):

1. Ledger hit on the normalized intent → target id (status `landed`).
2. Exact title via `resolveDatabaseRef` (databases) or `search_content` exact match (notes, folders).
3. Fuzzy: `search_content` with `types` narrowed by the request's shape (a row-shaped request searches `["data"]` first), ranked with the capsule one-liners of each candidate's parent folder.
4. Ambiguous or empty → the model asks, listing ≤3 candidates the way folder-assist's `needs_confirmation` does, and may offer to create.

**Directness rule** (the owner's "freshness-gated directness", mirrored from folder-assist's `memoryReferenced` rule — model confidence never authorizes a silent write):

> **Since D14 (2026-12-30)** this gate is replaced: after the owner's one-time yes, adds and edits run directly, and only the calls D14 lists ask.

A landing is **direct** (executed immediately, Undo receipt attached) only when all hold:

- the target came from ladder rung 1 (a prior `landed` for this intent and target), and
- the target's capsule coverage is `fresh` (`CapsuleChildRow.coverage`, i.e. `AgenticMetadata` present and not `contextDirty`) — for a database, its schema digest is current, and
- the request is a pure append or single-cell update whose values satisfy the target's columns without inventing options (`insert_rows` validation passes with zero rejections in a dry run).

Otherwise the landing is a **proposal**: in PR 1, `insert_rows` / `update_row` run with `needsApproval: true` under Scribe (the existing `ToolApprovalCard` pause); in PR 2, the compound card (P4). **The first landing on any target is always a proposal.** A declined proposal writes `declined` to the ledger.

**Undo.** Direct landings return a `__rowWrites` receipt beside the prose: `{ tableId, tableTitle, rowIds, operation: "inserted" | "updated", undo: { deleteRowIds?: string[]; restoreCells?: Record<rowId, cells> } }` — the folder-assist shape (the inverse serialized into the response, echoed back to `POST /api/data/rows/undo`, never stored as a pending row). The client keeps it for the Undo chip the way `__revertSnapshot` is kept, and `stripRevertSnapshots` learns the new key so the model never sees it. Data tools also start emitting `__contentWrites`-style receipts so the receipts line and tree refresh work for rows (F8).

### P4 — One proposal, sections that accept or reject independently (PR 2)

`propose_landing` returns a `__landingProposal` sentinel and writes nothing:

```ts
type LandingProposal = {
  __landingProposal: true;
  target: { id?: string; title: string; type: "data"; create?: DataSchemaProposal }; // create = the plant/bug case
  rows: Array<Record<string, unknown>>;
  enhancements: Array<
    | { kind: "description"; nodeId: string; before: string; after: string }
    | { kind: "directive";   nodeId: string; before: string; after: string }
    | { kind: "column-options"; columnKey: string; add: string[] }
    | { kind: "one-liner";   nodeId: string; after: string }
  >;
  reason: string;
};
```

The card renders the row(s) as one section and each enhancement as its own section with accept/reject. **Apply executes the accepted set in one transaction**: create the table if `target.create` (reusing the linked-schema create route from `AI-RELATIONAL-DATABASE-REACH-PLAN.md` P2), insert rows, then write enhancements through the same paths the Studio uses (description → node, directives → `AgenticMetadata` guidance, column options → the `propose_column_options` apply). Rejected enhancements are recorded on the card and in the ledger as `declined` with the enhancement kind, so Scribe stops proposing that kind for that target. Lifecycle follows `reference: proposal card lifecycle` — withdrawn / superseded / obsolete / already-exists; supersession by message order, never auto-withdrawal.

Staleness that *triggers* enhancements is read, not guessed: `ensureFolderContextFresh` on the target's parent with a short budget (the `read_folder_context` value, 3 000 ms); `stale` or `none` coverage is what licenses the model to draft enhancement sections, and the card's header says why ("Context for Vocabulary/ is stale — last refreshed 2026-08-14").

### P5 — Delegation is a seeded child chat

`open_scoped_chat` (tool, `needsApproval: false` — opening a chat writes nothing to the tree the user did not already ask for):

```ts
input:  { targetContentId: string; seed: string; title?: string }
output: { conversationId, contentNodeId, targetTitle, ...__contentWrites envelope }
```

Server: `createConversation(userId, { kind: "note_chat", originContentNodeId: targetContentId, targetFolderId: <folder of target>, parentConversationId: <scribe session>, title })` — the create-time binding F3 lacks, added to `CreateConversationInput` — then `appendMessage` with the seed as the first **user** turn, `metadata.seededBy: { conversationId: scribeSessionId }`, then `ensureConversationContentNode` so the child is ContentNode-keyed like every other chat. The client receives the receipt, renders the delegation chip (§5), and navigates to the child via the existing `open-in-page` path. The child's first assistant turn starts on open (the same "run on mount when the last message is a user turn" behavior the engine already has for promoted chats). In the child, a `ModelSwitchDivider`-style divider reads "Started by Scribe · *seed title*" and links back.

The seed is the charter-style handoff: what the user asked, the target Scribe chose and why (one line), and what Scribe already learned (candidate ids, a capsule excerpt) so the child does not re-locate. The child inherits the folder's capsule, tools, and output target by virtue of being bound to it — locating well *is* the handoff.

### P6 — Reasoning-only, gateway-only, a ladder not a picker

> **Since D13 (2026-12-30)** this describes the Deep level only.

**Open from D14:**
- **Web search is not asked about.** A query goes to the person's search provider.
- **The same-origin check covers the chat and undo routes only.** Other save routes rely on the session cookie, which published subdomains also send.

**Open from D13:**
- **No per-person limit.** Any account can spend the DeepSeek balance.
- **Recorded cost is the turn only.** Summary and title calls are not in a reply's cost figure.
- **Privacy.** Note text Scribe reads goes to DeepSeek and is stored in China. Its privacy policy lists training as a use of input and does not say API input is excluded. Users should be told before launch.

- **Make `reasoning` real.** `effectiveCapabilities` gains a fourth source: `getModelMeta(bareId)?.model.reasoning` set → emit `"reasoning"`. The declared-but-inert `CapabilityFlag` becomes emittable; the `role-*` specs keep `reasoning` as *preferred* (unchanged behavior). Add a drift assertion that `CapabilityFlag` ⊇ emittable set so the two unions stop drifting silently (F4 noted the gap).
- **Pin the template.** `FeatureSpec` gains `allowedPresetIds?: string[]`, enforced in all three `resolveFeatureRoute` tiers (a user route on another connection is skipped with a reason, the registry default must match, auto-bind only walks allowed connections) and in `AIFeatureRoutingPage` (`FeatureRow` / `listCompatibleModels` filter by it). `scribe` = `{ requiredCapabilities: ["text", "tools", "reasoning"], allowedPresetIds: ["vercel-gateway"], minContextWindow: 128_000, defaultSuggestion: { presetId: "vercel-gateway", modelId: "anthropic/claude-sonnet-4" } }`.
- **The ladder.** Rungs derive from the gateway connection's models that satisfy the spec, bucketed by catalog `costTier`: **Quick** (low), **Standard** (medium), **Deep** (high); within a bucket, `compareModelRecency` picks the default and the rest sit behind a disclosure. `ScribeRungPicker.tsx` replaces `MakeAndModelPicker` in the Scribe composer; the picked rung rides the body as `providerId`/`modelId` exactly as today, so the route stamp, `ModelSwitchDivider`, and the reasoning renderers work unchanged. No gateway connection → the Scribe view shows the setup card (link to `/settings/ai/connections`), never a fallback to another key.
- **Catalog work** (gate 2 + `pnpm ai:matrix` + `ai:pricing:check`): give `claude-opus-4` its `reasoning` config; add `openai/o1-mini` to the catalog or drop it from the gateway seeds; confirm every rung's `maxOutput >= 16_000`; extend `scripts/validate-model-routing.ts` to assert the `scribe` spec's `defaultSuggestion.modelId` is in `VERCEL_GATEWAY.defaultModels` (today the script only checks `MODEL_ROLES`, so a `scribe` entry would pass vacuously). Mutation-test the new assertion.

### P7 — The prompt is a policy section, not a persona

`SystemPromptContext` gains `scribe?: { ledgerText: string; launchedFrom?: { contentId; title } }`; `buildSystemPrompt` emits a `## Scribe` section after identity and before capability blocks (section order is part of the caching design — `prompt-cache:check`). The section says, in this order: what Scribe is for (locate → land → delegate); the ledger; the directness rule in the model's terms ("a first landing is always a proposal; do not claim a write you did not make"); the enhancement rule ("draft enhancements only when the capsule says stale or none, as separate sections"); the delegation rule ("anything that takes more than one write, or edits prose, is `open_scoped_chat`"); and the product principle ("prefer the user's existing table over a new one; offer creation, never assume it"). Every tool name in it must resolve (drift gate 4).

The August decision stands: Scribe's behavior is prompt-layer over existing tools. There is no second model pass, no runtime router, and no intensity dial (D6).

### P8 — The surface: a launcher above the tri-panel, and a Scribe view

**Launcher.** A control in the global nav bar (`NotesNavBar`), beside the notifications bell — owner call 2026-11-07, replacing PR 1's first placement in `LeftSidebarHeader`'s icon row (the sidebar row is view tabs; Scribe is not a view). The glyph is `Sparkles` (`ScribeIcon`, one export every Scribe surface imports): the mark most AI products share, so it reads as "the assistant" before any label; the gold tint says it is ours. On Settings and Admin the bar renders but the sheet does not (it mounts in `ConditionalNotesLayout` so `Cmd+J` survives content full screen, which hides the bar); there the launcher flags the sheet open and routes to `/content`. Keyboard: `Cmd+J` (free; `Cmd+/` is Search). The launcher badge shows an in-flight turn (Scribe keeps working when the sheet is closed); a count of unresolved proposals is PR 2.

**Rung ↔ model assignment is a setting (owner, 2026-11-07: "include ChatGPT, xAI and Gemini models … make that configurable at the settings site").** Settings → AI → **Scribe models** lists every model on the gateway connection, grouped by vendor, with one choice each: *Auto* (the catalog decides — reasoning models bucketed by cost tier; the row says where, or why not), *Quick / Standard / Deep* (assigned, ahead of the automatic ones; the first assigned is the rung's default), or *Off*. Stored as `settings.ai.scribe.rungModels` (`lib/domain/ai/scribe/rungs.ts` — `deriveScribeRungOptions(models, config)`): an assigned model never also classifies automatically, unnamed models still do, an id the connection no longer lists is skipped. The model LIST stays the connection's (Settings → AI → Connections, *Fetch from API*). Catalog additions so the automatic ladder covers the three vendors out of the box: `grok-3-mini` is reasoning (Standard), `gemini-2.5-flash` gets an entry (reasoning, Quick). The composer also gets a **"+"** that opens `ContentTreePicker` and inserts the same `@[Title](id)` pill a tree drop does (owner, same day).

**Scribe view — three options, chosen at build** (owner asked for options, not a pick):

- **A. Command sheet.** A top-anchored sheet that drops over the tri-panel (Spotlight-shaped): composer first, the current session below it, a thin session rail on the left. Dismisses on Escape; the tri-panel stays where it was. Best for "ask, land, go back to work".
- **B. Top drawer.** A resizable pane that pushes the tri-panel down (an Allotment row above the existing columns). Scribe and the note the user is editing stay visible together. Best for delegation-heavy use, where the child chat opens below while Scribe stays put.
- **C. Full route.** `/scribe` as its own page: chronological stream, session list, search, ledger inspector. Most room; loses the "over the work" feel. Likely the *history* surface regardless (A or B for the live surface, C for browsing).

Recommended pairing to prototype first: **A + C** — the sheet for live use, the route for history and search — because A reuses the existing ChatPanel composer and message renderer with the least layout surgery, and C is where F2's search lands.

**Session list + search.** PR 1 ships the chronological, grouped list with client-side title filter (the picker's current behavior, scoped to `kind: scribe`). PR 3 adds `GET /api/conversations/search?kind=scribe&q=` over `title` and `textCache` — `pg_trgm` first (already enabled on the dev database for Epoch 18), a `tsvector` column if trigram recall proves insufficient.

### P9 — Launch context travels with the session

When Scribe is launched from a note, folder, or database, the launch carries `launchedFrom: { contentId, title }` into the body and prompt (P7) and pre-seeds ladder rung 2 with that node's subtree. The user can clear it (a chip in the composer). This is `activeContextId`-shaped plumbing: state in the Scribe view, PATCHed to the session, in the three body sites (`prepareSendMessagesRequest`, the `chatBodyResolvers` effect, `reRunBody`).

### P11 — Reorganize only when asked (owner, 2026-11-04)

`move_content` (new tool, `needsApproval: true` always): moves one or more nodes the user owns to a destination folder (or root) and/or reorders them among their siblings (`placement: "top" | "bottom" | { afterId }`), reusing folder-assist's `executeMove` primitives (`lockSiblingOrder`, `claimSiblingSlot`, `updateMaterializedPath`) and the same cycle check. The approval card lists each node as a link, its current location, and its destination. The result carries `__contentWrites` receipts per node (operation `updated`, noun by type) and a `__reorganize` undo payload (`prevParents`, `prevOrders`) the client keeps for an Undo chip, folder-assist style. `rename_note` is already explicit-ask-only and joins the allowlist.

The rule is enforced in two places (harness over prompt): the tool description says ONLY on an explicit reorganize request and refuses silently-inferred moves ("tidy this up" without naming what and where → ask first), and the `## Scribe` prompt section states that locating and landing never move anything. `create_folder` stays off the allowlist: a destination that does not exist is proposed, not created, and the user picks where.

### P12 — Every located thing is a link (owner, 2026-11-04)

Chat already renders `@[Title](contentId)` as a pill that opens the node (`MentionPill` in `ChatMessage.tsx`); `[[Title]]` resolves by title and is weaker. Scribe makes the id form mandatory and makes it hard to get wrong:

- Under Scribe, `search_content`, `read_content`, `describe_database`, and `open_scoped_chat` results **pre-render the link form** for every item they return (`→ @[Title](id)` on its own line), so the model copies rather than composes. A link the harness wrote cannot have a wrong id.
- The prompt section says: name content only as the `@[Title](id)` form the tool result handed you; never a bare title, never a `[[wiki-link]]`; when you did not find something, say so instead of linking.
- The ledger (P2) stores `targetId` + `targetTitle`, and its prompt rendering uses the same form, so a ledger hit is already a link.
- Receipts: `__contentWrites` already carries id + title; the receipts line renders as links today.

### P10 — Voice, after the text surface

A mic affordance in the Scribe composer: `MediaRecorder` → `POST /api/ai/transcribe/bytes` (a new bytes-accepting sibling of the node-keyed route, same `transcribeAudio`) → transcript into the composer, sent on confirm (never auto-sent). Provider ladder follows the existing STT feature route; ElevenLabs Scribe is the natural second provider and the `transcribe/types.ts` header already reserves it. Wake-word or push-to-talk is out of scope; "voice-activated" means dictation in v1.

## 3. Decisions — settled with the owner

| # | Decision | Consequence |
|---|---|---|
| D1 | The feature is named **Scribe**. | Marketing line as in §0; ElevenLabs collision noted, accepted. |
| D2 | Scribe is a **surface**, not a per-chat mode. | `Conversation.kind`, own launcher, own view; nothing injects into ordinary chats. |
| D3 | **Sessions under one Scribe** (2026-09-26). | Idle-gap and fold-threshold segmentation; chronological stream; ledger carries cross-session facts; no summarization (V4). |
| D4 | **Seeded child chat** for delegation (2026-09-26). | `open_scoped_chat`; create-time folder binding; `parentConversationId`; child's first turn seeded as a user message with provenance. |
| D5 | **Freshness-gated directness** for writes (2026-09-26). | First landing always proposes; later landings on a fresh, ledger-known target write directly with Undo; model confidence never authorizes. |
| D6 | The August **intensity dial is retired** (2026-09-26). | Default = extend the existing setup; escalation is per-request in prose. No setting, no chip. |
| D7 | **Reasoning-only, gateway-only**, preset ladder. | `reasoning` becomes emittable; `allowedPresetIds` on `FeatureSpec`; rungs by `costTier`; no fallback to other keys. |
| D8 | Scribe transcripts stay **off the tree**. | No `chat` ContentNode per session; V4 decides whether outputs materialize as referenced content. |
| D9 | Prompt-layer over existing tools (carried from 2026-08-31). | No second model pass, no runtime router, no new render path for offers beyond the compound card. |
| D13 | **Quick and Standard are included** (2026-12-30; replaces D7 for those two levels). | Thinketh pays, on its own DeepSeek key: `SCRIBE_MAIN_API_KEY`, models from `SCRIBE_QUICK_MODEL` / `SCRIBE_STANDARD_MODEL` (`scribe/included.ts`). Only the caller's own Scribe session gets it. Deep stays on the user's gateway. No connection is needed to use Scribe, and the setup card is gone. Folder summaries and session titles made for it are Thinketh's cost too (Quick model, thinking off, at most 200 summary calls per person per day) and never fall back to the user's connection. |
| D14 | **One yes for changes; a card for deleting and sending** (2026-12-30; replaces D5 and the approval half of D10). | Scribe asks once whether it may add, edit, move and rename without asking (`settings.ai.scribe.allowChanges`, also a switch in AI settings). Deleting, trashing and anything that leaves the garden asks every time (`scribe/tool-risk.ts`; an unlisted tool asks). So do delegating, AI-context edits, code, demo, n8n and theme writes, issue reports, and any write or page read carrying a web address the person or a search didn't give. A call runs only if this request cleared it or an approval the server recorded matches it exactly, once (`scribe/guard.ts`, `scribe/approval-store.ts`). The card draws the server's record, not the model's wording. |
| D15 | **Scribe has the garden's MCP tools** (2026-12-30; the owner expected this from the start). | Bridged in-process from the MCP server (`scribe/mcp-bridge.ts`), behind D14. Where the app already has a tool for the same job (search, rows, move, rename), Scribe keeps the app's, for its links and Undo. Nine tools load every turn; the rest are summoned. Replaces D10's "`create_folder` off the allowlist". |
| D10 | **Reorganize only on request** (2026-11-04). | `move_content` + `rename_note`, always approval-gated, never inferred; `create_folder` off the allowlist. |
| D11 | **Located content is always a link** (2026-11-04). | Tool results pre-render `@[Title](id)`; the prompt forbids bare titles and wiki-links for found content. |
| D12 | Build started 2026-11-04 on `feat/scribe` (worktree `.claude/worktrees/scribe`); view option A chosen for PR 1. Launcher: first built in the left header row, moved to the global nav bar beside Notifications with the `Sparkles` glyph on 2026-11-07 (owner). | The `/scribe` route (option C) waits for PR 3. |

## 4. PR shape — three release trains, then voice

Each train is one branch and one PR (`feat(scribe): …`), sprint format, smoke steps as individual checklist lines, production smoke checklist titled post-deploy. Docs ride with the train that changes behavior (no solo docs PRs).

### PR 1 — "Scribe: a place above the tree" (the migration train)

- **Schema** (P1): `ConversationKind`, `kind`, `parentConversationId`, `lastMessageAt` + backfill; `listConversations` `kind` filter; every existing caller passes `note_chat`; `toSummary` reads the column. Migration handed to the owner as a reviewable script (additive; deploys ahead of code).
- **Routing** (P6): `reasoning` emission; `allowedPresetIds`; `scribe` spec; `ScribeRungPicker`; catalog fixes; `model-routing:check` extension, mutation-tested; `pnpm ai:matrix` regenerated.
- **Surface** (P8, P9): launcher (placement chosen in the PR), Scribe view option A, session list grouped by day, client-side filter, `launchedFrom` chip.
- **Policy** (P3, P7): `scribePolicy` tool allowlist; whole-tree read jurisdiction; `## Scribe` prompt section; the locate ladder; ledger read/write (`settings.ai.scribe.ledger`, four registrations); directness rule with `needsApproval` as the proposal form; `__rowWrites` receipt + `/api/data/rows/undo` + Undo chip; data-tool `__contentWrites` receipts.
- **Delegation** (P5): `open_scoped_chat`, create-time binding, seeded first turn, "Started by Scribe" divider, delegation chip.
- **Reorganize on request** (P11): `move_content` with approval card, receipts, undo payload; `rename_note` on the allowlist.
- **Links** (P12): link-form lines in Scribe tool results; prompt rule; ledger rendering.
- **Gate classification**: `open_scoped_chat` in `ALL_TOOL_IDS` + metadata (user-visible in Settings → AI Tools, default on, only attachable under Scribe policy); `__rowWrites` in `stripRevertSnapshots`' key list.

Why one train: the schema, the routing pin, and the surface are useless apart — a Scribe view with no `kind` filter leaks into note tabs; a `kind` with no surface is dead weight; a surface on the general picker violates D7.

### PR 2 — "Scribe: landings that improve context"

- `propose_landing` + `__landingProposal` + `LandingProposalCard.tsx` (P4), one-transaction Apply reusing the linked-schema create route for `target.create`.
- Enhancement writes through Studio paths; per-section `declined` ledger entries.
- Freshness read (`ensureFolderContextFresh`, 3 000 ms budget) as the license for enhancement sections; the card header states the staleness.
- The plant/bug "create a database" offer, via `target.create`.

### PR 3 — "Scribe: search and the ledger inspector"

- `GET /api/conversations/search` (P8) with `pg_trgm`; the `/scribe` route (option C) with search and day grouping.
- Ledger inspector in the Scribe view (see and delete entries — the only way to un-decline).
- Session segmentation thresholds as settings (`SCRIBE_SESSION_IDLE_MS`, fold fraction) if PR 1's constants prove wrong in use.

### Later — "Scribe: dictation" (P10)

Mic, bytes endpoint, provider ladder for STT, ElevenLabs Scribe as a second provider.

## 5. Chips & traceability

Every Scribe turn leaves a durable line the transcript keeps; live chips settle into those lines. Click-to-expand on any chip shows nodes touched, model rung, and token spend from the existing turn accumulator.

**Locate chip.** `locating` ("Looking for your joke list…") → `located` ("Joke List · Humor/ · via ledger") or `candidates` ("3 candidates — pick one") or `none` ("Nothing matches — create one?"). Expand: the ladder rung that resolved it, candidates considered, capsule coverage of the target's folder. Durable line: `Located Joke List (Humor/) · ledger · fresh · 0 model tokens` / `Located Suffixes (Vocabulary/) · search (2 candidates) · stale since 2026-08-14`.

**Landing chip, direct (P3).** `writing` → `landed` ("Added 1 row to Joke List · **Undo**") → on undo `reverted` ("Removed the row · Undo used"). Failure: `failed` ("Nothing was written: <validation reason>") — the dry-run rejection text verbatim. Durable line: `Added row 3f9a… to Joke List · direct (prior landing 2026-09-20, context fresh) · Undo unused`. The receipts line reads `Inserted 1 row in Joke List` from the new data-tool receipt.

**Landing card, proposal (P3 PR 1 / P4 PR 2).** PR 1 uses `ToolApprovalCard` states (`awaiting` → `approved` / `denied`); the durable line records the verdict: `Proposed 1 row to Suffixes · denied by user`. PR 2's compound card: `proposed` → `applying` → `applied` ("1 row · 2 of 3 enhancements applied") or `failed` ("Nothing was created: <reason>", proposal kept). Each section shows `accepted` / `rejected`; rejected sections are struck through and persist so the transcript shows what the user turned down. Header names the license: "Context for Vocabulary/ is stale — last refreshed 2026-08-14". Applied state keyed by proposal hash in localStorage as the other cards do, with the same "already exists" server check for `target.create`. Durable line: `Landed pseudo → Suffixes · row applied · description enhancement declined · column options accepted`.

**Delegation chip (P5).** `opening` → `opened` ("Chat opened in Acme Corp/ — **Open**") with the child's title once auto-titled. Failure: `failed` ("Couldn't open a chat there: <reason>"). Durable line: `Delegated to "Cover letter — Acme" (chat 7c1e…) in Careers/Acme Corp/ · seeded 412 chars`. In the child: a divider `Started by Scribe · "Cover letter — Acme" · ← back to Scribe`, persisted as a message part so it survives reload and appears in transcripts.

**Reorganize card (P11).** `ToolApprovalCard` states (`awaiting` → `approved` / `denied`); the card body lists `@[Title](id) · from Inbox/ → Cooking/` per node. After approval: `moved` ("Moved 3 notes to Cooking/ · **Undo**") → `reverted` on undo. Durable line: `Moved 3 notes → Cooking/ (requested) · Undo unused`. The receipts line lists each moved note as a link.

**Located links (P12).** Not a chip. Every found item in Scribe's prose is a pill; clicking opens it in the main panel without closing the sheet. The trace is the pill itself, which survives in the transcript.

**Rung chip (P6).** The existing route stamp renders `Standard · anthropic/claude-sonnet-4 · via Vercel Gateway`; a rung change mid-session uses `ModelSwitchDivider` unchanged ("switched to Deep by you"). A missing gateway connection renders the setup card, not a chip.

**Session boundary (P2).** `New session · 9 h idle` or `New session · previous reached 41% of context` as a divider in the stream, persisted on the new session's first message metadata (`sessionBoundary: { reason, previousSessionId }`).

**Ledger writes.** Silent by design except when a `declined` is recorded: `Won't suggest Garden/Pests for "bugs" again · undo in ledger`.

**Degraded states.** Capsule refresh over budget → the locate chip says `stale-served` and the durable line carries `(refresh skipped: budget)`, matching `read_folder_context`'s note. Undo endpoint failure → the chip stays `landed` with an inline error, never silently flips.

## 6. Gates and smoke

- `pnpm ai:drift:check`: gate 2 (every rung ≥ 16k output), gate 3 (`open_scoped_chat`, `propose_landing` classified), gate 4 (every tool name in the `## Scribe` section resolves). New assertion: `CapabilityFlag` covers every flag `effectiveCapabilities` can emit. **Mutation-test** by removing `"reasoning"` from the union and expecting a FAIL.
- `scripts/validate-model-routing.ts`: assert the `scribe` spec's default model is in `VERCEL_GATEWAY.defaultModels` and its `allowedPresetIds` names an existing template. Mutation-test by pointing the default at a direct-vendor preset.
- `pnpm ai:matrix:check`, `pnpm ai:pricing:check` after catalog edits.
- Migration-drift gate; `prisma migrate diff` SQL in the handoff script; `pnpm typecheck && pnpm lint && pnpm build`.
- Unit: the directness rule as a pure function (`shouldLandDirectly({ ledgerHit, coverage, dryRun })`) with the eight combinations; ladder rung 3 ranking; session boundary predicate.
- Transaction test (PR 2): inject a failing enhancement, assert no row and no table were created.

**Smoke on production** (post-deploy checklist in the PR body):

1. Launcher visible above the tri-panel; `Cmd+J` opens Scribe; no gateway connection → setup card, no other key used (check the route stamp never shows a direct vendor).
2. Wire the gateway; the rung picker shows Quick / Standard / Deep only, all reasoning-tagged; the general picker never appears.
3. "Add '<joke>' to my joke list" the **first** time → locate chip resolves via search → approval card → approve → row in the grid → durable line says `proposal · approved`.
4. Same request a second time → locate chip says `via ledger` → row lands directly with Undo → Undo removes it → grid confirms.
5. Mark the joke list's folder context dirty (edit its description) → a third landing is a proposal again, chip says why.
6. "Add pseudo to my English suffix definitions" against a stale folder (PR 2) → compound card with row + enhancements → reject one enhancement, accept the rest → grid has the row, the folder's description changed, the rejected one did not; ledger shows the decline.
7. "What plant is this?" with a photo and no plant database (PR 2) → identification in prose → card offers `create` + row → Apply → database and row exist under the folder the card named.
8. "Draft the cover letter for the Acme role" → delegation chip → child chat opens bound to the opportunity, first user turn is the seed with the Scribe provenance divider, assistant starts → back link returns to the same Scribe session.
9. Leave Scribe idle past the threshold, send again → `New session` divider; the previous session is listed under Yesterday; its title persisted.
10. Note tabs and the conversation picker show **no** Scribe sessions; the Scribe list shows **no** note chats.
11. PR 3: search "pseudo" from the `/scribe` route → the session from step 6 is the top hit.

## 7. Non-goals

- Scribe does not run charters, iterations, research runs, workflows, or prose edits. It delegates them.
- No new container vocabulary: Scribe creates databases only through a proposal the user applies, in a folder the user can see, and never creates folders itself.
- No unrequested reorganizing: Scribe never moves, reorders, or renames anything as a side effect of locating or landing (P11).
- No per-chat Scribe toggle, no intensity dial, no "Scribe inside a note chat".
- No runtime LLM router and no second model pass per turn.
- No summarization or compaction of older sessions; V4 owns that.
- No wake-word or always-listening voice.
- No cross-tenant reach: "whole tree" is the tenant's tree (Epoch 18 scoping applies to every query the locate ladder issues).

## 8. Open items

- **Session thresholds** — 8 h idle and 40 % of context are proposals; the owner sets them after a week of use (PR 3 makes them settings).
- **Should Scribe outputs ever materialize?** D8 keeps transcripts off the tree. V4's seed says AI outputs persist as referenced content under the chat; for Scribe the "chat" has no node. Options: a per-user `Scribe/` reference folder, or nothing until V4. Decide when V4 starts.
- ~~**Launcher placement and view option** — two placements and three views in P8; chosen in PR 1 with mockups.~~ Settled (D12): nav bar beside Notifications, view option A for PR 1, C in PR 3.
- **Rung labels** — Quick / Standard / Deep, or the model names verbatim. Labels hide vendor churn; names are honest. Lean labels with the model name in the chip.
- **Direct landing scope** — D5 covers appends and single-cell updates. Whether "mark the Acme row as applied" (a status change on a located row) counts as a landing or a delegation is a judgment the first weeks decide; start strict (proposal).
- **`open_scoped_chat` on a note, not a folder** — binding is via `originContentNodeId` (referenced placement under the note) with `targetFolderId` = the note's parent. Confirm the child inherits the note's capsule the way a side chat does today.
- **Meeting follow-ups** (owner question, 2026-10-17) — captured as options, not planned: debrief capture into the project note or daily note, person-bound follow-ups on `Person` records, calendar events via the quick-add parser, a due-today Inbox digest cron, and contextual resurfacing from the ledger. The cheapest on-principle pair is resurfacing + digest; none of it needs a new container.
- **The tutor idea itself** — "help the user's system grow with them" survives inside Scribe as the enhancement sections. If a per-note "grow this" affordance is ever wanted, it is a Scribe launch with `launchedFrom`, not a new mode.

## Appendix A — Magic Chat (owner idea, 2026-08-31), reconstituted

The session where this was proposed (`e3043a62`) no longer has a transcript, and the `MAGIC-CHAT-SHORTNOTES.md` it offered was never written. This appendix rebuilds it from that day's memory notes, then shows where Scribe answered each question.

**The idea.** Long-press the **"+"** tab to open a blank chat. Before the AI answers, it works out where in the file tree the question belongs. When the target is unclear, it sends a short ambiguity message recommending candidates instead of guessing.

**Why it matters.** It is the first statement of Scribe's **locate** job, and of the principle behind it: the user's existing structure is where the answer should land.

**The six open questions, and where each one landed:**

| # | Question (2026-08-31) | Answered by | State |
|---|---|---|---|
| 1 | Does the placement feed the answer? | P5 + P9: placement *is* the context. A delegated child chat inherits the folder's capsule and tools; `launchedFrom` seeds the locate step. | Answered |
| 2 | Is targeting blocking or parallel with the answer? | P3 + §5: locate runs first, visibly (the locate chip). Scribe answers only after it has a target, or asks. | Answered (blocking) |
| 3 | What does "placed" mean concretely? | Three outcomes, not one: a **landing** in an existing item (P3/P4), a **delegation** to a chat bound there (P5), or a **link** to what was found (P12). Scribe sessions themselves stay off the tree (D8). | Answered |
| 4 | How do you recover from a wrong guess? | The first landing is always a proposal (D5); direct landings carry Undo; a `declined` ledger entry stops the repeat (P2). | Answered; update-undo still open (BACKLOG) |
| 5 | Ambiguity threshold, and how is the message delivered? | P3 rung 4: two or more candidates, or none, → the model lists ≤3 candidates and may offer to create; the locate chip shows `candidates`. | Answered in the prompt; code enforcement is O4 |
| 6 | What does long-press mean on desktop? | Not answered. Scribe's launcher is the nav-bar button + ⌘J. | **Open: decision O2** |

**What is left of Magic Chat as its own thing:** only the entry point. Long-press "+" → a Scribe session with the active pane as `launchedFrom` would make "ask from where I am" a single gesture. On desktop, long-press needs a fallback: ⌥-click on "+", or a "Ask Scribe…" item in the "+" menu.
