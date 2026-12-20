---
date: 2026-12-02
order: 5
---

## December 2, 2026 (later) — The assistant knows what new rows start with

Branch `feat/defaults-reach-the-assistant` (worktree `.claude/worktrees/defaults-followup`). Follow-up to PR #325.

### Shipped
- The AI schema digest (chat and MCP) names each column's default; #325 had put it only in the schema export.
- `insert_rows` / `garden_insert_rows` report the defaults that filled left-out columns, read back from the database; rejected cells are described truthfully.
- MCP insert receipt in `structuredContent` as well as text (Claude Code shows only the structured channel).
- BACKLOG: deferred defaults (person, note link, file, relation, stored timezone).

### Deploy
- Vercel only. No migration. No Hocuspocus redeploy.
