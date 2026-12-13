---
date: 2026-12-01
---

## December 1, 2026 — MCP: charters and schema editing

Branch `feat/mcp-charters-schema` (worktree `.claude/worktrees/mcp-charters`). Plan: `MCP-CHARTERS-AND-SCHEMA-PLAN.md`.

### Shipped
- `garden_change_columns` — add / describe / options / move, plan → apply with `expectSchema`, read-back outcomes; `garden:write-schema` grant (Settings → MCP shows "Change columns").
- Charters over MCP: compiled default read with banner (both channels), `parts: ["source"]`, `CHARTER ·` in search and tree, `types: ["charter"]`, MCP-phrased manifest + preflight; chat's manifest resolves through the same resolver.
- `garden_record_sitting`; a charter in reach brings its own ledgers.
- `writeCells` row lock (lost-update fix); grid select-all, row numbers, URL links open.
- PR #306 merged into this branch. Renames and deletes over MCP are ISOLATED tools (`garden_rename_columns`, `garden_delete_columns`) with their own grant and the user's request required; deleted columns restore from the side panel.
- Column protection ("Protect from AI changes"); new-quest race closed with an advisory lock.
- Sort and filter from the column header: hover ⌄ (and right-click) → Sort ascending / descending / Remove sort / Filter by this column…; header arrow and filter marks; a table with no view gets its first view on the first header sort or filter. The Sort and Filter bar is unchanged.

### Deploy
- Vercel only. No migration. No Hocuspocus redeploy.
- Existing MCP tokens lack `garden:write-schema`: mint a new token or reconnect through OAuth consent to use column editing.

### Smoke (owner, production)
- [ ] From Claude Code, `garden_read` a charter with no `parts` → the visible result opens with the CHARTER banner and the compiled phases
- [ ] `garden_search` for a word in a charter's title → the hit reads `CHARTER · "<title>"`
- [ ] `garden_read` a charter with `parts: ["source"]` → the raw note and its `updatedAt`
- [ ] An existing token calls `garden_change_columns` → refusal names `garden:write-schema`
- [ ] New token: `plan` adding a column that already exists → `already_present`, nothing written
- [ ] Rename a column in the grid between `plan` and `apply` → apply refused with a fresh plan; nothing written
- [ ] "Add Salary after Company" → plan, apply → Salary sits after Company; inbox notice arrives
- [ ] A charter whose manifest marks a column missing → ask the client to add it → `garden_read` the charter again resolves it
- [ ] `garden_record_sitting` on an existing quest → Sittings +1, Items added, master ledger shows the same numbers
- [ ] Grid: header checkbox selects all loaded rows; row numbers show at rest; clicking a URL cell's text opens the link
- [ ] A token with only "Change columns" calls `garden_rename_columns` → refusal names `garden:rename-delete-columns`
- [ ] "Rename Stage to Pipeline" from a client → plan, apply → renamed; the inbox notice quotes the request and warns about hand-typed links
- [ ] "Delete the Notes column" → plan, apply → gone; side panel → Deleted columns → Restore brings it back with its values
- [ ] Protect a column in its editor → shield appears; ask a client to rename, delete, move or re-describe it → refused, naming the protection; its cells still accept writes
- [ ] Two clients record the first sitting of the same new quest at once → one quest row, one quest ledger
- [ ] Hover a column header → ⌄ appears; Sort descending → rows reorder, an ↓ shows on the header, the Sort bar reads 1
- [ ] Right-click another header → Sort ascending → it becomes sort 1, the first column's arrow reads 2
- [ ] ⌄ → Filter by this column… → the Filter panel opens with that column chosen; Apply → a filter mark shows on the header
- [ ] A brand-new table (no view) → header sort → a "View 1" appears and the rows sort
