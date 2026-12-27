---
date: 2026-12-27
branch: feat/scribe
---

**December 27, 2026** *(branch `feat/scribe`; one migration, `20261226120000_scribe_conversation_kind`, owner-run; no TipTap change)* — Scribe, the top-level chat that finds things in the garden, adds to them, or opens a chat in the right place, is rebased onto main and follows the current design rules. Its colors come only from palette roles, and its files are in `MIGRATED_REGIONS`. The sheet keeps Tab inside, returns focus on close, closes one layer per Escape, and works at phone width with a Sessions toggle. A failed load no longer looks like an empty list or a missing connection. The shared chat's empty state, header and composer controls moved to roles too, which fixes near-invisible hint text in dark mode for the sidebar chat as well. Moves and their undo now run through the shared organizing service, and sign-out forgets Scribe's browser state. **Not verified:** no AI turn has run end to end; that is the post-deploy smoke ([plan](../work-tracking/SCRIBE-PLAN.md)).
