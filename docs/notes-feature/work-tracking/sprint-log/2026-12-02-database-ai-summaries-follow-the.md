---
date: 2026-12-02
order: 4
---

## December 2, 2026 (evening) — Database AI summaries follow the schema

Branch `feat/database-summaries-follow-schema` (worktree `.claude/worktrees/db-summary-hash`).

### Shipped
- `computeSourceHash` hashes a database's schema inputs (`schemaSemantics`), so schema edits make its stored AI summary stale instead of being cleared as over-marked.
- Legacy hashes re-baselined without spend unless a column changed after generation.
- New gate `data:summary-hash:check` (in `build`).
- Owner-run `scripts/mark-stale-database-summaries.ts` for summaries the bug already left behind.

### Deploy
- Vercel only. No migration. No Hocuspocus redeploy.
- Then, once, against production (owner): dry run, review the list, `--apply`.
