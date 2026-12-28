---
date: 2026-12-27
branch: feat/thinketh-logo
---

**December 27, 2026** *(branch `feat/thinketh-logo`; no migration, no TipTap change, no Hocuspocus redeploy; no desktop rebuild; `default-nav:check` rules C, E and G extended)* — both top bars now draw the home page's logo, with no medallion. The IDE bar showed a gold-ring medallion around a circle-clipped drawing, and the default bar showed the engraving on a round dark tile. The home page draws neither: it shows the engraving bare, a serif wordmark over a small mono tagline, and a thin horizon line the tree stands on. Both bars now render one shared `ThinkethLockup` (`components/client/logo/ThinkethLockup.tsx` + `thinketh-lockup.css`), so they cannot drift from the home page or from each other.

**How the tree follows the theme.** The engraving is cream line art on transparent, drawn for dark pages, and its shading is its alpha channel (about 98% of its visible pixels are partial alpha, in one narrow cream band; measured with sharp). So it is painted as a CSS mask filled with `currentColor` instead of shown as an image: it takes the bar's ink role and follows the chosen Look and light/dark mode, with no tile behind it and no `dark:` variants. The mask is Next's optimised rendition (3 to 5 KB, via `getImageProps`) rather than the ~770 KB original, and is preloaded. The horizon line is the palette's brand ramp (`--gold-primary`) at 70%, drawn over the bar's own bottom border under the logo.

**What changed.** `NotesLogo` lost the ring, the two opaque day/night drawings and the circular clip, and keeps only the native shell's "home" behaviour. `NavBar` dropped its tile and its text rules. Typography moved to the home page's: wordmark 20px at weight 500, tagline 9px. The medallion drawings in `public/images` stay, because the personal home page still uses them.

**A defect this fixes.** Below 640px the default bar set its name to `display: none`, which removed the brand link's only text from the accessibility tree and left it with no accessible name (its other content is an aria-hidden drawing). The lockup hides text visually (`sr-only`), never `display: none`; verified in a browser at 420px, where the link is still found by its name.

**Gates.** `default-nav:check` rule E now asserts both bars render the shared lockup and that the medallion stays gone; rules C and G cover both stylesheets, and G allows no colour literal at all now that the tile's `#0a0908` is gone, and checks every variable they read is a key all palettes define. `ThinkethLockup.tsx` joined `MIGRATED_REGIONS`. Mutation-tested: 17 of 18 cases behaved as designed (the 18th was a control I wrote wrongly, a data attribute naming the medallion drawing, which the gate rightly refuses anywhere in `NotesLogo`).

**Verified** in headless Chromium against a served worktree, signed in for the IDE: both bars under Classic and Thinketh, light and dark, at 1280px and 420px. The bars keep their 72px and 56px heights; the tree stands on the bar's bottom edge; its paint equals the bar's ink in every Look; no horizontal overflow; no page errors. **Not verified:** the Sage, Mist, Silver and Ember accents (they differ from Thinketh only in the brand ramp and accent), a real Windows high-contrast mode (the `forced-colors` rule is untested), and `pnpm build`.

**Census.** The wordmark and tagline change size and weight, so every IDE and default-bar census entry for them changes and the Classic baseline needs a CI rebaseline in this PR. The on-demand palette audit (#400) never writes a baseline, so it adds nothing to commit.
