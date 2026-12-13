---
date: 2026-12-04
---

## December 4, 2026 — The garden in Finder, writable (File Provider 1b + Phase 2)

Merged as PR #334. Details: `FILE-PROVIDER-PLAN.md` (1b finished, Phase 2 built).

### Shipped (local)
- ✅ Shared move / rename / trash / store-file services; the web routes and Finder use the same rules.
- ✅ Finder writes: rename, move, trash ↔ Put Back, delete, create, saves, large files (presigned); owner smoke 7/7 on the first set.
- ✅ Three-way block-level `.dgnote` merge (live-document-safe), keep-both on conflict; `sync:merge:check`.
- ✅ Helper (adaptive poll, Redis-only peek), web tree self-refresh, Keep Downloaded.
- ✅ Keychain token — dropped 2026-12-05 (decision D6): the token stays in the App Group file.

- ✅ Owner smoke: read-only 15/15, writes 7/7, combined writes + Phase 2 PASS (2026-12-04).

### Owner (pending)
- ✅ After merge (2026-12-04): Secret Manager `digital-garden-redis-url` → Hocuspocus redeploy (revision 00016-czf) → prod `prisma migrate deploy` (both sync migrations; 1981 sync rows, 47 triggers).
- ✅ Xcode re-sign-in no longer needed (Keychain dropped).
