# Self-hosted Google fonts

Variable `latin` subsets from [Fontsource](https://fontsource.org) (`@fontsource-variable/*` 5.3.x), each under the SIL Open Font License 1.1 (`OFL-<font>.txt` beside it). Loaded with `next/font/local` in `app/layout.tsx`.

**Why not `next/font/google`:** since 2026-12-06 Google Fonts sometimes answers with `fonts.gstatic.com/l/font?kit=…&skey=…` URLs. Next 16.0.10's Turbopack can't parse the `&` in that query ("next/font/google queries have exactly one entry"), so any build could fail on any font, depending on which form Google returned. Local files take Google out of the build entirely.

**Updating a font:** `npm pack @fontsource-variable/<font>`, copy `files/<font>-latin-wght-normal.woff2` (and `-italic` where used) and its `LICENSE` here, and check the weight range in its `wght.css` matches `layout.tsx`.
