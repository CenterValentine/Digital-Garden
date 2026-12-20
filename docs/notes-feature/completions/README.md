# Completions — one file per entry

The log of finished work, formerly the "Recent Completions" section of [STATUS.md](../STATUS.md). Each entry is its own file, so two PRs never edit the same line and the log cannot produce merge conflicts. Older entries (before 2026-11-12) are archived verbatim in [`../work-tracking/history/`](../work-tracking/history/).

## Read it

```bash
pnpm status                 # last 30 days, newest first
pnpm status --days 90       # a longer window (--all for everything)
ls -r docs/notes-feature/completions | head     # no tooling needed: names sort newest first
```

## Add an entry

Create `<YYYY-MM-DD>-<slug>.md` (lowercase slug, e.g. `2026-12-12-bug-squash-consolidation.md`). The file starts with a small frontmatter block, then the entry itself, written exactly as the old inline entries were:

```markdown
---
date: 2026-12-12
---

**December 12, 2026** *(branch `feat/x`, PR #123; migration / gates …)* — what shipped, and why it matters.
```

- `date` — required, `YYYY-MM-DD`, must match the file name and the date in the entry's first line.
- `order` — optional whole number. Only for two entries on the same day: the lower number is shown first. New entries default to `0`, so they land on top of their day.
- `branch`, `pr` — optional metadata.
- The first line of the body must open with the bold date (`**December 12, 2026**`), so a reader sees the date in any view.

Never add a completion to STATUS.md: `pnpm status:check` (part of `pnpm build`) fails if an entry appears there. Rationale and design: `scripts/status-log.ts`.
