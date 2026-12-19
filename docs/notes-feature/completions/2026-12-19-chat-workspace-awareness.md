---
date: 2026-12-19
branch: feat/chat-workspace-awareness
---

**December 19, 2026** *(branch `feat/chat-workspace-awareness`, follows PR #371; no migration, no TipTap change; new gate `chat:workspaces:check`; `ai:drift:check`, `mcp:open:check` and `mcp:surface:check` extended; new MCP grant `garden:write-workspaces`)* — the in-app chat now knows about workspaces the way the MCP tools already did, and is deliberately tame with that knowledge.

**Three chat tools.** `list_workspaces` (which workspaces exist, what each is for, the workbenches under them), `open_content` (show the user content in a workspace; several items that belong together become one arranged link, 5 to 13 spread over a quad) and `update_workspace_description`. Every read of a user's workspaces goes through the one function that drops workspaces hidden from AI, so "Hide from AI" holds here too, and a hidden or missing workspace named in a call quietly means Main, so nothing can be probed.

**Its own family and settings section.** The three tools are a `workspaces` family in the tool menu and a "Workspaces" section in Settings → AI (own `workspace-metadata.ts`, as flashcards and workflows have), not `dialog`/`writing`/Core. Owner call: the goal of workspaces is how the user's work is PRESENTED, and the family leaves room to build on that. Structure tools (move, tag, sort) are a different sphere and would be their own family when built.

**Tame in code, not in prose.** The user's setting decides whether `open_content` is in the toolbox at all ("Don't open anything" removes it), and what a call does: the default leaves an Open button and nothing opens until the user clicks it; "Open it for me" opens directly. No argument overrides that. One open action per message, and a refused attempt still spends it, so a loop cannot open a pile. What the model is told never claims the page opened (it cannot see it). The prompt adds one line, only when the user has two or more workspaces, naming the one they are in and saying to offer first.

**One description, edited with the user's eyes open.** There is still ONE workspace description. `update_workspace_description` waits for the user's approval (the approval card shows the exact new text), is judged against the FULL saved text (a description longer than the AI is shown is left to the user, so an edit cannot cut it), keeps the old text, and is cleared as "the AI's" by any hand edit. Workspace settings shows "Last edited by AI" with **Restore previous**.

**New notes follow the workspace.** When the chat has no other target folder, the folder the active workspace is scoped to is the default for where new notes land. Any explicit target, the open content's folder, or the chat's own folder still wins.

**The setting says what happens.** "Let AI open notes on its own" became "When an AI wants to show you a note": *Offer, and I click to open* (default), *Open it for me*, *Don't open anything*. The stored values (`ask`/`always`/`off`) are unchanged, so no migration; the same setting governs MCP and the chat. The arrangement option's copy was also corrected: since #371's last change, four items get a pane each, and the settings page still said four became tabs.

**MCP can edit a description too.** `garden_update_workspace`, behind its own grant `garden:write-workspaces` (relabelling how your work is presented is a different consent from writing notes; a token does not get it by default, and the grant screen says the old text can be restored). The same pure rules as the chat: the target must be a workspace this token may see (hidden, missing, out of reach and workbenches are one answer), the edit is judged against the FULL saved text, the old text is kept, and the result tells the AI to say exactly what changed. There is no approval card on MCP: the grant is the consent. The model-facing instructions also stopped saying four items become tabs.

**An edited description shows at once.** When the chat's description edit lands, the workspace list refetches once (it kept its own copy, which waited for the next poll).

**Not done, on purpose.** An "open it when I ask" tier was dropped (owner, 2026-12-19): it would need a judgment of the user's last message, and the open setting stays Off / Offer / Always. When the AI opens or offers is steered by the `open_content` tool description and the offer-first prompt hint, and bounded by the harness (tool absent when off, one open per turn). Grouped items (each group a pane) remain a schema change. 

**Owner smoke (MCP, after deploy):** mint a token with the new grant, ask the AI to reword a workspace description, check Workspace settings shows "Last edited by AI" and Restore previous works; with a read-only token the call is refused naming `garden:write-workspaces`.

**Owner smoke (chat, local is fine):** ask the chat "where should my job-search notes live?" with two or more workspaces; accept an offer and confirm the Open button appears and nothing opens until clicked; switch the setting to *Open it for me* and confirm a single open lands in the named workspace; ask it to reword a workspace description, approve the card, then Restore previous in Workspace settings; set *Don't open anything* and confirm the chat no longer offers to open.

**A description edit does not move the revision stamp.** An AI's description write is a guarded `updateMany` that matches the `updatedAt` it read and writes the SAME value back (retrying up to 3 times, then a plain write rather than lose the edit). A plain `update` would bump the stamp, which would 409 the owner's next layout save and make every other window reconcile the active workspace's tabs. Verified against the local Postgres: the guarded write keeps the stamp, a stale guard writes nothing, a plain update bumps it. The chat then refetches the workspace list once (`refreshWorkspacesNow`, the sync poll's own loader), so the new description shows at once instead of on the next 15 s poll.
