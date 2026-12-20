---
date: 2026-12-02
order: 2
---

## December 2, 2026 (night) — The garden in Finder (File Provider 0 → 1a)

Branch `feat/file-provider-spike` (unpushed). Plan: `FILE-PROVIDER-PLAN.md`; server design: `FILE-PROVIDER-SYNC-API.md`.

### Shipped (local)
- ✅ Phase 0 spike: placeholders, eviction, CRUD, remote change, offline retry, keep-both conflicts, `.dgnote` UTI/Open With/Quick Look.
- ✅ Layout B spike (notes that hold content): pair follow, clash rule, trash/drag-out recovery, cycles, tags, offline; owner Finder checks 4/4.
- ✅ 1a read API: trigger cursor + purge log, Redis counter, `garden:sync`, change feed, downloads, `sync:check` gate, trigger smoke.

### Owner (pending)
- ✅ Migration 2 `20261202130000_content_sync_row_links` committed (`9d692ff0`); 22/22 trigger cases, drift clean.
- ✅ Secret Manager secret `digital-garden-redis-url` created (2026-12-04).
- ✅ Production `prisma migrate deploy` for both migrations (2026-12-04).

### Next
- ✅ Read-first: extension on the real API ("Digital Garden (dev)"): browse + download read-only; exact sizes in the feed.
- ⚪ 1b writes (create/upload/rename/move/trash ↔ Put Back, cycles, `:contents` translation, delete-rule setting).
- ⚪ Separate bug PR: OnlyOffice save-back never uploads the edited bytes — filed as **#331**.
