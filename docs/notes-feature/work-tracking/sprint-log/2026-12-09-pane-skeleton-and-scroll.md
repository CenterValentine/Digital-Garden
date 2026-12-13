---
date: 2026-12-09
order: 2
---

## December 9, 2026 — Stuck tab skeleton + scroll memory (branch `fix/pane-skeleton-and-scroll`)

### Shipped
- Render-time warm paint gates on `contentTypeFor`, never the stale `warmAppliedFor` marker — the stuck-skeleton bug (`lib/domain/content/pane-paint.ts`)
- Gate `pane:paint:check` (in `build`): exhaustive model check over the real cache, repro + third-tab scenarios, cache-age pins, source pins; mutation-tested ×2
- Scroll memory waits for the editor to hold THIS note (`ready`), stops recording synchronously on change, restores for up to 5 s (reader input wins), callback ref for late-mounting regions
- Cache age per type: non-note 30 min, notes 5 min (coupled to runtime idle eviction)
- `by-content` drops non-UUID ids; chat cache never stores `temp-` ids; temp-id panes give up after 15 s with Close tab

### Owner smoke (local, passed 2026-12-09)
- [x] A → B → A, type in B until saved, A → B → A — A loads every time
- [x] Scroll partway down a long note, switch away and back (quickly, and again after 6+ min) — same spot
- [x] Open a folder or database, leave it 10 min, come back — opens instantly (no skeleton) — run at 7 min
