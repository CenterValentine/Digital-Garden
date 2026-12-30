---
date: 2026-12-27
branch: feat/themes-thinketh
---

**December 27, 2026** *(PRs #398 and #400; no migration)*: **Thinketh is selectable, and the census can audit any look.**

- Settings → Appearance → Look: Classic or Thinketh, and for Thinketh five accents (Brass, Sage, Mist, Silver, Ember). Opt-in; the default stays Classic. Every accent is held to the same contrast gate as the base palette.
- The color census runs under any look: `pnpm census --palette=thinketh`, or Actions → Color census → Run workflow with a palette. An audit is judged on its own, splitting "must fix" (the look made it unreadable) from "review" (already unreadable in Classic). Each screen proves the look actually loaded, and an audit can never be written as a baseline.
- First Brass audit over 60 screens, light and dark: 540 must-fix, 324 in product UI, 299 of those on settings pages.
- BACKLOG: the admin chooses the instance's design theme.
