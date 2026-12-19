---
date: 2026-12-19
branch: feat/chat-workspace-awareness
---

**December 19, 2026** *(branch `feat/chat-workspace-awareness`, follows PR #371; no migration, no TipTap change; new gate `chat:workspaces:check`; `ai:drift:check` and `mcp:open:check` extended)* — the in-app chat now knows about workspaces the way the MCP tools already did, and is deliberately tame with that knowledge.

**Three chat tools.** `list_workspaces` (which workspaces exist, what each is for, the workbenches under them), `open_content` (show the user content in a workspace; several items that belong together become one arranged link, 5 to 13 spread over a quad) and `update_workspace_description`. Every read of a user's workspaces goes through the one function that drops workspaces hidden from AI, so "Hide from AI" holds here too, and a hidden or missing workspace named in a call quietly means Main, so nothing can be probed.

**Its own family and settings section.** The three tools are a `workspaces` family in the tool menu and a "Workspaces" section in Settings → AI (own `workspace-metadata.ts`, as flashcards and workflows have), not `dialog`/`writing`/Core. Owner call: the goal of workspaces is how the user's work is PRESENTED, and the family leaves room to build on that. Structure tools (move, tag, sort) are a different sphere and would be their own family when built.

**Tame in code, not in prose.** The user's setting decides whether `open_content` is in the toolbox at all ("Don't open anything" removes it), and what a call does: the default leaves an Open button and nothing opens until the user clicks it; "Open it for me" opens directly. No argument overrides that. One open action per message, and a refused attempt still spends it, so a loop cannot open a pile. What the model is told never claims the page opened (it cannot see it). The prompt adds one line, only when the user has two or more workspaces, naming the one they are in and saying to offer first.

**One description, edited with the user's eyes open.** There is still ONE workspace description. `update_workspace_description` waits for the user's approval (the approval card shows the exact new text), is judged against the FULL saved text (a description longer than the AI is shown is left to the user, so an edit cannot cut it), keeps the old text, and is cleared as "the AI's" by any hand edit. Workspace settings shows "Last edited by AI" with **Restore previous**.

**New notes follow the workspace.** When the chat has no other target folder, the folder the active workspace is scoped to is the default for where new notes land. Any explicit target, the open content's folder, or the chat's own folder still wins.

**The setting says what happens.** "Let AI open notes on its own" became "When an AI wants to show you a note": *Offer, and I click to open* (default), *Open it for me*, *Don't open anything*. The stored values (`ask`/`always`/`off`) are unchanged, so no migration; the same setting governs MCP and the chat. The arrangement option's copy was also corrected: since #371's last change, four items get a pane each, and the settings page still said four became tabs.

**Not done, on purpose.** An "open it when I ask" tier would need a judgment of the user's last message; it is left out rather than guessed at. Grouped items (each group a pane) remain a schema change. The workspace list in an already-open tab does not refresh when the AI edits a description (the new text shows on reload).

**Owner smoke (post-merge, local is fine):** ask the chat "where should my job-search notes live?" with two or more workspaces; accept an offer and confirm the Open button appears and nothing opens until clicked; switch the setting to *Open it for me* and confirm a single open lands in the named workspace; ask it to reword a workspace description, approve the card, then Restore previous in Workspace settings; set *Don't open anything* and confirm the chat no longer offers to open.
