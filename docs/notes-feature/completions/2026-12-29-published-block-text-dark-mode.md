---
date: 2026-12-29
branch: feat/published-design-dialog
---

**December 29, 2026** *(branch `feat/published-design-dialog`; CSS only; no migration of its own, no TipTap change, no Hocuspocus redeploy; ten publishing snapshots re-recorded)* — block text that vanished on published pages is readable again. In dark mode the general `.dark .public-prose` rules for headings, links and quotes outranked each block's own colors, so a pricing card's name, a call-to-action headline, a person's name, social links and a testimonial were white on white. Those dark copies said the same thing as the light rules (both read theme variables), so they are gone. Also fixed: layouts with no card of their own (outline and minimal banners, minimal testimonial and newsletter) get light text in dark mode; FAQ and feature list cards and the habit tracker's header and name column get a dark fill; the table of contents and a project card's live link, which only had dark-page colors, now read in light mode; Thinketh's and Growth Rings' quote styles no longer reach into the designed pull quote.

**Verified** by measuring the contrast of every text element in all 47 fixture blocks, and in 81 layouts of 16 of them, in headless Chromium, before and after: nothing reads worse, and no white-on-white remains. Three muted gray labels (bookmark domain, logo strip label, habit chip) stay below 3:1, unchanged and the same in both modes.
