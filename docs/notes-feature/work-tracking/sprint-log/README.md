# Sprint log — one file per entry

The dated sections of the old "Current Sprint Addendum" in [CURRENT-SPRINT.md](../CURRENT-SPRINT.md). Each entry is its own file, so two PRs never edit the same line. Older sections (before 2026-11-12) are archived verbatim in [`../history/`](../history/).

## Read it

```bash
pnpm status --log sprint            # last 30 days, newest first (--days N, --all)
ls -r docs/notes-feature/work-tracking/sprint-log | head
```

## Add an entry

Create `<YYYY-MM-DD>-<slug>.md` (lowercase slug). Frontmatter, then the section exactly as it was written inline:

```markdown
---
date: 2026-12-12
---

## December 12, 2026 — Title (branch `feat/x`)

### Shipped
- …
```

- `date` — required, `YYYY-MM-DD`, must match the file name and the date in the `## Month D, YYYY` heading.
- `order` — optional; for two entries on the same day, the lower number is shown first (default `0` = on top).
- `branch`, `pr` — optional metadata.

Never add a section to CURRENT-SPRINT.md: `pnpm status:check` (part of `pnpm build`) fails if one appears there.
