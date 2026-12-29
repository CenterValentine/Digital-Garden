---
date: 2026-12-28
branch: feat/published-themes
---

**December 28, 2026** *(branch `feat/published-themes`; no migration)*: **Published pages are cleaned as the last step before a visitor sees them.** Groundwork for published themes ([plan](../work-tracking/PUBLISHED-THEMES-PLAN.md), section 7).

- Article HTML goes through one sanitizer (`lib/domain/content/published-html-sanitizer.ts`), which covers every block, including ones not written yet. Editor previews use `setPreviewHtml`. Cover images use `coverStyle`.
- Published pages send a content security policy in report-only mode (`lib/domain/platform/published-policy.ts`). Violations arrive at `/api/csp-report` and are logged as `csp:violation`. It is enforced by changing the header name once the reports are quiet.
- Bold text, table headers and table lines are visible in light mode.
- Links above an article, on site home pages, in the sitemap and in `llms.txt` are right for `/u/<site>` addresses and nested sections.
- Galleries, counters, diagrams and newsletter forms work on `/u/<site>`, which never loaded the page script (`components/public/PublicPageScript.tsx`).

Gate: `pnpm publishing:safety:check`. It attacks every attribute in the publishing schema through the real renderer, and checks that every block fixture comes out unchanged.
