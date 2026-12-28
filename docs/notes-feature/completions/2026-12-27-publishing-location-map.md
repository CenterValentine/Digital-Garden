---
date: 2026-12-27
branch: feat/publishing-journey
pr: 397
---

**December 27, 2026** *(branch `feat/publishing-journey`, PR #397; no migration)*: **Choose where something is published on a map of the site, and no two things can share an address.** Publishing a note, adding a section, and moving or renaming either one now use one **Location** control: a tree of the site with the new item drawn where it will land, and a path field that always matches it. Typing `/writing`, `writing/essays`, spaces or a pasted link all work, an existing path means "inside it", and missing sections are created with a note saying so. Sections can move to another parent, and old links follow in whatever order things were renamed or moved. Fixes a bug where an article could take a section's address and hide its page: sections and live articles are now checked against each other on create, move, rename, publish and scheduled publish. Rules live in `extensions/publishing/lib/location.ts`; gate: `pnpm publishing:destination:check`.

The whole publishing UI (panel, Publish tab, menus, dialogs, status icons) takes its colors from the active palette, so it follows Classic and every Thinketh accent. All of `extensions/publishing/components` is in `MIGRATED_REGIONS`.

The Publishing panel is easier to scan: each site has its own band, top-level sections have a thin line between them, nested ones share a line down the side, and a section is shown by its path alone (its name is on hover). Sites, sections and articles all have one actions menu, by right-click or a "⋯" button (`components/view-mode/RowMenu.tsx`). A public site's home and section pages have their top spacing back: they nested a second `<main>`, which `globals.css` strips of padding on public pages.

**Settings → Sites & Domains** matches the panel: a New site form that draws the address among the ones you have, turns spaces into hyphens as you type, and says whether it is free (`GET /api/user/tenants/address`); then one card per site with the same band and actions menu. It no longer claims every address works without setup.

**Publish is a view inside the right sidebar's Context tab**, beside AI Context, Links and Tags, instead of a top-level tab. `revealContextSubTab(contentId, "publish")` (`state/context-rail-store.ts`) opens it from elsewhere; a saved `"publish"` tab opens Context.

**A section is edited in a dialog** (`components/dialogs/EditSectionDialog.tsx`), laid out like New section, not in the right sidebar. Changes typed there survive a click outside it. The sidebar's `"view"` tab stays for a left view with a panel of its own (the calendar inspector), so an open book, which claims the `"extension"` tab, can't hide it.

## Publishing from the panel

- Every site and section menu (⋯ or right-click) has New section and Publish content; sites have no separate + button. Publish content reuses `ContentTreePicker` with only notes eligible, then opens the usual publish dialog.
- An article's address under Context → Publish opens when live and has its own copy button; "Copy public URL" left the menu.
- The publish dialog shows Public title and Type without a disclosure.

## The "Grown in thinketh" credit

Redrawn as a one-line colophon with hover motion, and each site's owner can now switch it
off (Settings → Sites & Domains). On until they do; custom domains never show it. Also
fixed: the `/u/<slug>` layout's site lookup threw without a trace and was silently
swallowed, which affected its tab title.
