---
date: 2026-12-30
branch: fix/bug-squash-2026-W53
---

**December 30, 2026** *(branch `fix/bug-squash-2026-W53`, the standing bug-squash PR; no migration, no TipTap change, no Hocuspocus redeploy, no desktop rebuild; one stylesheet, two new static files, no component or palette value changed)* — the Tree Rings artwork no longer rides in the stylesheet every look downloads.

**The problem.** When the growth-ring artwork merged (#408) its two drawings were written inline into `app/palette-motifs.css` as `data:` URIs, about 14 KB of the file's 20 KB. That stylesheet is imported by `app/globals.css`, so Classic and Thinketh users downloaded and parsed art they would never see. The #408 PR named it as a known cost and a follow-up.

**The fix.** The two drawings are now plain files: `public/images/palettes/growth-rings.svg` (6.1 KB, about 1.5 KB gzipped) and `public/images/palettes/growth-disc.svg` (7.3 KB, about 1.9 KB gzipped), byte-for-byte the SVG the data URIs decoded to. `app/palette-motifs.css` shrinks from 19,943 to about 6,600 bytes and its library is two `url("/images/palettes/….svg")` lines. The paths are root-absolute because the stylesheet is served from `/_next/static`, so a relative path would resolve there. Nothing else changed: `tree-rings.ts` still sets `motif-art: var(--art-growth-rings)` and `motif-art-disc: var(--art-growth-disc)`.

**Why only Tree Rings pays now.** A custom property that holds a `url()` is not fetched when it is declared; the browser requests a mask image when a rule actually paints it. Only a look that sets `--motif-art` makes the `::after` rule resolve to an image, so Classic and Thinketh never request the files. `proxy.ts` already passes any `.svg` path straight through (no tenant resolution, no auth), so the files are served on every host, and the app's `img-src 'self'` policy already covers them.

**Docs and comments kept in step.** The CLAUDE.md sentence on `motif-*` variables now says the art lives as SVG files in `public/images/palettes/`; the comment at the top of `lib/design/palettes/tree-rings.ts` described the artwork as it was in the first version (bottom corners) and now describes the placements that shipped.

**How it was checked.** A static page set rendered in headless Chromium, once with the stylesheet from `main` (inline art) and once with this one (files), in light and dark, with the look on and off. The results go in the PR body.
