---
date: 2026-12-06
order: 3
---

**December 6, 2026** *(branch `fix/self-hosted-fonts`, PR #341, Vercel preview green)* — **Builds no longer depend on Google Fonts.** Since 06:53 UTC every Vercel build (incl. the #340 production deploy) failed: Google began answering data-centre requests with `fonts.gstatic.com/l/font?kit=…&skey=…` URLs and Next 16.0.10's Turbopack splits that `&` inside its `next/font/google` import query. The six fonts now ship in `public/fonts/google/` (Fontsource variable latin, OFL) via `next/font/local`.
