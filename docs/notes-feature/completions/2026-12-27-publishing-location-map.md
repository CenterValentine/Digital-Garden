---
date: 2026-12-27
branch: feat/publishing-journey
pr: 397
---

**December 27, 2026** *(branch `feat/publishing-journey`, PR #397; no migration)*: **Choose where something is published on a map of the site, and no two things can share an address.** Publishing a note, adding a section, and moving or renaming either one now use one **Location** control: a tree of the site with the new item drawn where it will land, and a path field that always matches it. Typing `/writing`, `writing/essays`, spaces or a pasted link all work, an existing path means "inside it", and missing sections are created with a note saying so. Sections can move to another parent, and old links follow in whatever order things were renamed or moved. Fixes a bug where an article could take a section's address and hide its page: sections and live articles are now checked against each other on create, move, rename, publish and scheduled publish. Rules live in `extensions/publishing/lib/location.ts`; gate: `pnpm publishing:destination:check`.

The whole publishing UI (panel, Publish tab, menus, dialogs, status icons) takes its colors from the active palette, so it follows Classic and every Thinketh accent. All of `extensions/publishing/components` is in `MIGRATED_REGIONS`.
