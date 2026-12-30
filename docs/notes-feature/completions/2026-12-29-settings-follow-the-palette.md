---
date: 2026-12-29
branch: feat/themes-settings-roles
---

**December 29, 2026** *(branch `feat/themes-settings-roles`; no migration)*: **Settings pages follow the palette.** Step 3e-1 of the themes work, chosen from the first Thinketh audit, where 299 of 324 product findings were on settings pages.

- The sidebar group headings (DATA, PUBLISHING, EXTENSIONS) use solid muted text. See-through text fails on at least one look at any opacity below 100%, and that one color pair was 165 audit rows.
- 46 settings files, including every extension's settings dialog, moved from hard-coded grays, washes and tints to palette roles. The Thinketh settings must-fix list went from 299 to about 51; under Classic, failing text on 33 settings screens fell from 380 to 156 (light) and 392 to 102 (dark), with none newly failing.
- Solid `bg-primary-fill` buttons that had no text color now use `text-primary-foreground`. Hue chips and info boxes keep their hue with shades that pass on every ground.
- Browser Bookmarks' inactive "Capture & privacy" sections are real `<fieldset disabled>`, not `pointer-events-none opacity-55`, so keyboard users can no longer reach controls that do nothing.

Left for later: the global placeholder role, the site-pages composer, a Classic `on-gold` raise, and about 140 groups the migration tool flags for a human.
