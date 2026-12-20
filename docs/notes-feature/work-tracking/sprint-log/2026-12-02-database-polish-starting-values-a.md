---
date: 2026-12-02
order: 6
---

## December 2, 2026 — Database polish: starting values, a Canceled state, format-aware marks

**PR #325 merged `03ee93eb`; Vercel deployed.** Branch `feat/status-defaults-and-number-icons` (worktree removed).

### Shipped
- Every simple value type chooses what new rows start with — text, long text, number, date (a fixed date, or **Today**/**Now** resolved on the creator's device), URL, email, phone, plus status, select and lists (`config.defaultValue` / `defaultToday`; checkbox keeps `defaultChecked`). One resolver, `resolveColumnDefault`, stamped in `createRows` and re-encoded there. New status columns start at their first To-do option. Person, note-link, file and relation defaults deferred.
- Fourth status group, **Canceled** (closed without finishing); one `STATUS_GROUPS` list replaces seven hand-copied unions.
- Number columns show `$ € £ … ¤` / `%` as their mark (header, schema rail, hidden-columns list) through one `columnGlyph()`.
- Fix: "+ New option" from a cell applies instead of erroring; pasting several new values into a free-form list no longer erases all but the last.
- Database notices clear themselves (7s; 12s with Undo; paused while hovered or focused).

### Deploy
- Vercel only. No migration (column config is JSON). No Hocuspocus redeploy.
