---
current_epoch: 18
current_sprint: 68
sprint_status: in-progress
---

# Digital Garden Content IDE - Status

**Single source of truth for current development status**


MAINTENANCE INSTRUCTIONS (for AI assistants & developers):

ALWAYS UPDATE when:
- Completing a work item -> Add a file to completions/ (NOT an entry in this file)
- Starting work -> Change Planned to In Progress
- Significant progress -> Update percentages
- Encountering blockers -> Add to "Active Blockers"

WHAT TO UPDATE:
1. Work Items: Update status emoji
2. Recent Completions: create completions/<YYYY-MM-DD>-<slug>.md (format: completions/README.md).
   Never write an entry into this file — `pnpm status:check` fails the build if one appears here.
3. Progress: Recalculate (Completed Points / Total Points) * 100
4. Known Issues: Add/remove/update blockers

There is no `last_updated` field: the log is one file per entry, so the newest file name is the
newest date (`ls -r completions | head -1`). The frontmatter epoch/sprint fields change only at
sprint boundaries.

SYNC WITH: work-tracking/sprint-log/ (detailed per-entry tracking; CURRENT-SPRINT.md points to it)
FULL GUIDE: STATUS-MAINTENANCE-GUIDE.md (its "Recent Completions" sections predate the per-entry log)

SPRINT EXECUTION PROTOCOL:
Before commencing any sprint, always ask the user for input on the sprint plan
before planning and executing. There may be additions or modifications.
-->

## Current Work

> **Reconciled 2026-06-11.** This project runs **multiple parallel feature epochs/worktrees**, not a single linear sprint ladder. The frontmatter `current_epoch`/`current_sprint` reflect the primary in-flight focus; the lists below reflect reality across worktrees.

### Active Epoch: Epoch 18 — Multi-Tenancy Foundation
**Status**: In progress (Phase 1) — worktree `feature+multi-tenancy`, dev DB isolated (Neon `dev-david`, `pg_trgm` enabled). Phase 0 ✅; additive schema + tenancy helpers + backfill underway.
**Theme**: Additive multi-tenant schema, tenancy helper module, backfill
**Detailed Plan**: `docs/notes-feature/work-tracking/epochs/epoch-18-multi-tenancy.md` (+ `MULTI-TENANCY-PLAN.md`)

**Other in-flight worktrees** (parallel): Epoch 19 — Flashcards FSRS (`flashcards-fsrs`); `ai-chat-polish`; `ai-flashcards-tools`; `mobile-webview-spike`; `speed-reader`; **Agentic Browsing** (`feat/agentic-browsing` — Phase 0 + hardening + Phase 1 shipped, PR pending; `AGENTIC-BROWSING-PLAN.md`).

### Next (booked, not started): Epoch 13 — People + Collaboration
**Duration**: 6 sprints (58–63) — Foundations · People View + Mount UX · Tree Policy Hardening · Person Mentions · Hocuspocus Collaboration · Share + Media Prototype
**Detailed Plan**: `docs/notes-feature/work-tracking/epochs/epoch-13-people-and-collaboration.md`

### Planned: Offline Work epoch (number TBD)
Durable offline editing for the **plain/REST save path** (continuous localStorage draft + reconnect replay), tab-content preload, and clearer collaboration-degraded UX. Continuation of the May-17 anti-overwrite ("Phase I") guards and the 2026-06-11 canonical-`bodyHash` hotfix (#56). Today the conflict resolver only protects the **online plain path**; the collab path relies on Y.js IndexedDB + CRDT, and plain-path offline edits are **not** durably persisted (in-memory; reload can lose them).

## Recent Completions

Completed work is logged **one file per entry** in [`completions/`](completions/), not in this file — two PRs never write the same line, so the log no longer produces merge conflicts. Entries before 2026-11-12 are archived verbatim in [`work-tracking/history/completions-archive-2026-02-to-2026-10.md`](work-tracking/history/completions-archive-2026-02-to-2026-10.md).

- **Read recent entries:** `pnpm status` (last 30 days; `--days N`, `--all`), or `ls -r docs/notes-feature/completions | head`.
- **Add an entry:** create `completions/<YYYY-MM-DD>-<slug>.md` — format in [`completions/README.md`](completions/README.md). Never add a completion to this file (`pnpm status:check` fails the build if one appears here).

## Up Next

### MCP Apps — open in the app, note cards, approvals, runs (planned 2026-12-10, P0/P1/P8 built 2026-12-13)
Plan: [MCP-APPS-PLAN.md](work-tracking/MCP-APPS-PLAN.md) (branch `feat/mcp-apps`). Owner accepted D1–D22. **Built and gated:** P1 (`/open/<id>` launcher, no-reload desktop opens, `openUrl` on MCP results, `garden open`, sign-in redirect fix, Settings → Links & Desktop), the code side of P0 (`mcp:protocol:check`: both protocol eras served; SDK has no Tasks runtime) and P8 (`robots.txt`, `llms.txt`, `sitemap.xml`, Markdown alternates, Settings → Sites → Search & AI). **Also built:** P2 note card (a versioned `ui://` card on four tools plus the app-only `garden_item_status`; `mcp:apps:check` + `mcp-apps:smoke`). **Next:** P2b, P5 + P6. Owner smoke on production is owed (BACKLOG). The garden skill pack is a separate sprint.

### Epoch 12: Sprint 54 - Tab Drag + Adaptive Pane Reshaping
Direct tab dragging between panes, single-pane split targets, and adaptive layout collapse are in progress. Next checkpoint is manual smoke on port `3001`.

**See**: [Epoch Plans](work-tracking/epochs/) for detailed sprint breakdowns

## Known Issues & Blockers

### Active Blockers
- **macOS Finder**: File picker not opening on dev machine — blocks manual testing of import feature
- **macOS mmap**: `mmap failed: Operation timed out` on `git push` from main working directory — workaround: git bundle → fresh clone → push from /tmp

### Known Editor Bugs
- *(All Sprint 36 targets resolved — see Recent Completions)*

### Known Limitations
- **Sprint 31 Import**: Untested pending Finder fix
- **PDF/DOCX Export**: Stub implementations
- **AI Chat**: Requires user-provided API keys (BYOK configured in /settings/ai)
- **Outline Panel**: Auto-scroll on editor scroll needs intersection observer
- **Chat mentions**: Only injects note `searchText` (max 2000 chars), not full TipTap JSON

### Technical Debt
- [ ] Server-side TipTap extensions missing WikiLink and Tag parsers
- [ ] Metadata sidecar import consumer not yet implemented
- [ ] Chat export only handles plain text messages (no tool call/result rendering)

## Metrics

### Velocity (Last 6 Sprints)
- Sprint 29: ~20 points (Tool Surfaces)
- Sprint 30: ~15 points (Universal Editor)
- Sprint 31: ~20 points (Import System)
- Sprint 32: ~15 points (Editor Stability & Polish)
- Sprint 33: ~18 points (AI Foundation + Settings)
- Sprint 34: ~25 points (Chat UI + Tools + Mentions)
- **Average**: ~19 points/sprint

### Epoch Progress
- **Epoch 7** (AI Integration): ✅ Sprints 33-34 complete; Sprints 35-36 redirected to Epoch 8
- **Epoch 8** (Editor Stabilization): ✅ Complete — Sprints 35-36 complete
- **Epoch 9** (Editor Enhancements): Sprint 37 complete; remaining sprints deferred to Epoch 11
- **Epoch 10** (AI TipTap): ✅ Complete — Sprints 38-42 complete

## Roadmap

### Epoch 10: AI TipTap (✅ Complete — Sprints 38-42)
**Theme**: AI providers, BYOK, agent editing tools, edit highlighting, chat outlines, image generation
**Status**: 5/5 sprints complete ✅

### Epoch 11: Editor Enhancements (Planned — Remaining Epoch 9)
**Theme**: URL/OG embeds, YouTube, drag/reorder, templates, snapshots, context menu

### Future (Unplanned)
- **Collaboration & Sharing** — real-time editing, sharing, security review
- **UI Revisions** — theming, custom styles
- **Main Panel Multiple Tabs** — multi-document editing
- **YouTube Playlists & Summarizing** — video content management

## Quick Links

- [Current Sprint](work-tracking/CURRENT-SPRINT.md) - Sprint 54 details
- [Backlog](work-tracking/BACKLOG.md) - Prioritized work items
- [Epoch Plans](work-tracking/epochs/) - Epoch 8, 9, 10, future stubs
- [TipTap Editor Rules](guides/editor/TIPTAP-EDITOR-RULES.md) - Editor behavior rules
- [AI Development Guide](../CLAUDE.md) - For AI assistants
- [Start Here](00-START-HERE.md) - Documentation index

---

**Last Updated**: Mar 12, 2026
**Next Review**: Sprint 42 kickoff (AI Image Generation)
