---
date: 2026-12-29
branch: feat/published-site-frame
---

**December 29, 2026** *(branch `feat/published-site-frame`; **migration `20261228120000_content_description`, run `npx prisma migrate deploy` before merging**; no TipTap change, no Hocuspocus redeploy; no desktop rebuild; new gate `published:themes:check`)* — published sites get themes made of parts, and every item can carry a description. Plan: [PUBLISHED-THEMES-PLAN.md](../work-tracking/PUBLISHED-THEMES-PLAN.md), phases 1 and 2.

**Themes.** Classic (the default), Thinketh and Growth Rings. Each kind of page is a list of parts the owner turns on, off and reorders (`lib/domain/publishing/themes/parts.ts`); a theme decides how a part looks, not whether it is there. Sections cannot be turned off on a section page. Front and section pages now have page numbers, where they used to show only the ten newest articles, and count the articles in nested sections. The line under a site's name is editable. Published pages take their colors from theme roles, follow the visitor's device unless the owner turns on a light/dark button, and share one frame, top band, breadcrumbs and Home setting. Designed blocks are not themed.

**Every existing site changes** from the old look to the new Classic. The personal site keeps its colors until its owner picks a theme, but its section and article pages use the new layout.

**Descriptions.** "+ Description" sits beside a note's title, on hover and while renaming; the text shows under the title and takes no space when empty. The Context rail's new **Overview** view holds the description and the outline, replacing the Outline tab. The publish dialog offers the description as the article's introduction and lets the author pick which tags readers see. A description never reaches a live page by itself: re-publishing asks first.

**Verified** in headless Chromium against a served worktree on a throwaway database copy: parts, page numbers and settings (28 checks), description, Overview, publish dialog and live page with real saves (14 checks), all three themes at desktop and phone width in light and dark. **Not verified:** Safari, Firefox.

**Known, not fixed here.** In dark mode the generic published heading color outranks some designed blocks' own, so a pricing card's name and a call-to-action headline vanish on their light cards. The same rules are on `main`.
