---
title: Minor enhancements 2026-W53 — move undo, context reports, MCP tools first
status: in review
last_updated: 2026-12-30
---

# Minor enhancements 2026-W53: general

The flashcard items chosen in the same run are in
[ENHANCEMENT-2026-W53-flashcards.md](ENHANCEMENT-2026-W53-flashcards.md).

## #189 — Undo button for Context menu > move / AI move

**Status:** built · **Date:** 2026-12-30 · **Track:** solo · **Est.:** S–M

**Where it lives.** `lib/features/content/move.ts`, `lib/features/content/move-toast.ts`,
`lib/domain/content/move-content.ts`, `FolderSearchFlyout.tsx`, `tree-clipboard.ts`.
**Approach.** The move route also returns where each item came from (old parent and the sibling it
sat after), read inside the move's own transaction. Undo is that same move route run backwards,
newest first, so paths and sibling order are rebuilt by the code that already does it.
Restoring raw `displayOrder` numbers was rejected: folders have gaps and ties.
**Decisions taken on defaults.** One failed restore does not stop the rest (alternative: stop at the
first). The AI move's "Undo & try again" toast went from 8 s to the shared 5 s (alternative: keep 8 s
there). Cut/paste moves get the same Undo.
**Known limit.** An item whose note owned it (referenced content) returns to its old folder, and the
note's ownership may not come back.
**Smoke.** `- [ ] **Smoke #189:** select two neighbouring files, move them with More ▸ Move, press Undo on the toast within 5 s → both are back in their old folder in their old order`

## #365 — Prefer the Digital Garden MCP tools, and explain when a browser is needed

**Status:** built · **Date:** 2026-12-30 · **Track:** solo · **Est.:** S

**Where it lives.** `SERVER_INSTRUCTIONS` in `lib/domain/mcp/server.ts`,
`scripts/validate-mcp-protocol.ts`.
**Approach.** A routing rule near the top of the server instructions, pinned by a gate that reads the
first 500 characters. A missing grant is explicitly not a reason to use a browser.
**Decisions taken on defaults.** The instructions length ceiling went from 6,500 to 6,800 characters
rather than cutting other text (alternative: trim elsewhere; most lines are pinned by gates).
**Smoke.** `- [ ] **Smoke #365:** on prod, ask a connected assistant to add a row and rename a note without naming a tool → it uses the Digital Garden tools and does not open a browser`

## #224 — AI context improvements: a status toast for the context action

**Status:** built · **Date:** 2026-12-30 · **Track:** solo · **Est.:** S–M

**Where it lives.** `ContextAiPanel.tsx`, `lib/domain/ai-context/run-report.ts`,
`generation-error.ts`, `metadata.ts`, `app/api/studio/metadata/[nodeId]/generate/route.ts`.
**Approach.** The generate route returns what the run did; the panel shows a loading toast, then
model, connection, mode, tokens, estimated cost and time. It says when there was no readable text and
when Enhanced ran on the Standard model. Failures are one plain sentence. Also covers #226, the
loading affordance sub-issue.
**Decisions taken on defaults.** Only the panel's Generate / Regenerate button reports (it is what the
issue shows). The tree's right-click "Update AI context" drains in the background and still only says
"started" (alternative: have it wait and report a folder total).
**Smoke.** `- [ ] **Smoke #224:** open a note's Context tab and press Regenerate context → a toast names the model, connection, mode, tokens and cost; with a broken API key the toast says to update it, with no JSON`
**Smoke.** `- [ ] **Smoke #226:** press Regenerate context → a loading toast and a spinning button show until the result arrives`

## Considered, not chosen

- #412: already planned in bug-squash PR #418.
- #353: asks for workspace targets in the move menu and a link to them. A larger request than the
  Undo here; it touches the same toast, so build it on top.
- #411, #389, #199, #198: ranked lower; not picked in this run.
