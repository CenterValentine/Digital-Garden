---
title: Thinketh rebrand — replace NoteTrellis with the Thinketh marketing site + brand public articles
status: planning
created: 2026-12-14
branch: feat/thinketh-rebrand (worktree .claude/worktrees/thinketh-rebrand) — ONE PR
source: ~/Downloads/design_handoff_thinketh_site (Claude Design handoff; README.md is the spec)
next: Stripe billing (only after this lands)
---

# Thinketh rebrand plan

## Where things stand (verified 2026-12-14)

- **The domain cutover is done.** `thinketh.is` and `www.thinketh.is` answer 200, `notetrellis.com` 308s to `https://thinketh.is/`, and production `PLATFORM_DOMAIN` is already `thinketh.is`. That page still says "NoteTrellis" 8 times, so what's left is the **brand**, not DNS.
- **The design** is the handoff at `~/Downloads/design_handoff_thinketh_site`: seven pages plus a shared nav and footer, written as `.dc.html` prototypes (inline styles, with a `DCLogic` class per file holding state). Its `README.md` is the spec. Copy that folder into the repo at `docs/design/thinketh-handoff/` so the reference outlives Downloads.
- **Fonts are already self-hosted.** `app/layout.tsx` loads Newsreader (`--font-newsreader`, normal and italic) and JetBrains Mono (`--font-jetbrains-mono`) with `next/font/local`. **Do not follow the README's "load with `next/font/google`"**: Google font URLs break Turbopack builds here (see `public/fonts/google/README.md`).
- **Settings storage exists.** `PlatformSetting` (key → Json) can hold the pricing mode and the waitlist with no migration, the same way live-demos stores its request list (`extensions/live-demos/server/deps.ts`).
- **Email exists.** Resend sends from `notify.thinketh.is` (`lib/domain/account-mail`).

## ⚠ The routing trap: marketing routes collide with tenant routes

The handoff maps pages to bare paths (`/about`, `/pricing`, `/models`, `/contact`, `/docs`, `/as-a-man-thinketh`). In this app a top-level `app/<x>/page.tsx` beats `app/(public)/[...path]` on **every host**:

- `davidvalentine.org/about` is David's personal About page today (the catch-all renders it). A new `app/about/page.tsx` would replace it with Thinketh marketing.
- The same leak exists already: **`davidvalentine.org/contact` serves the NoteTrellis contact page** (checked live). `/docs`, `/privacy`, `/terms`, `/help`, `/guides`, `/status`, `/community` and `/features` leak the same way, and so would `yourname.thinketh.is/pricing`.

**Fix: the marketing site lives at `app/platform/<page>`, and the proxy rewrites into it only for the platform apex.**

```
proxy.ts — when normalizeHost(host) === PLATFORM_DOMAIN and the path is in PLATFORM_PAGES:
  NextResponse.rewrite(new URL(`/platform${pathname}`, request.url))   (nonce headers kept)
app/platform/layout.tsx — calls assertPlatformHost(), so a direct /platform/* hit on another host 404s
PLATFORM_PAGES (one exported list in lib/domain/tenancy/platform-pages.ts):
  /about /models /pricing /contact /docs /as-a-man-thinketh /privacy /terms /status /help /guides /community
```

The old top-level `app/{contact,docs,privacy,terms,status,help,guides,community,features,notes-system}/` directories are **deleted**. On other hosts those paths then fall through to the tenant catch-all, which fixes today's leak. `/` keeps its host dispatch in `app/page.tsx`, now rendering the new landing. Redirects (handoff): `/features` → `/#contents` and `/notes-system` → `/about`, as 301s, **only on the platform host** (in the proxy, next to the rewrite, not in `next.config` where they'd hit every host). Pin all of this with a `platform-routes` smoke: the platform host rewrites, the personal host doesn't, and a tenant subdomain doesn't.

**Both-domains rule:** the app (`/content`, sign-in, MCP) keeps working on both `davidvalentine.org` and `thinketh.is`. Only the marketing pages are apex-only, by design. Links from marketing to `/sign-in` and `/sign-up` stay relative, so they land on the host the visitor is already on.

**Local dev:** `PLATFORM_DOMAIN=thinketh.localhost MULTITENANT_ENABLED=true pnpm dev`, then open `http://thinketh.localhost:3015`.

## Phases (one PR, commits in this order)

### R0 — Foundations (no visible change)
- `app/platform/layout.tsx`: host gate, an always-dark surface (`body` background `#0A0908` on these routes, no white overscroll, ignores the app's light/dark theme), and a `.thinketh` token scope.
- `app/platform/thinketh.css`: the handoff tokens as CSS variables under `.thinketh`: background/raised layers, the rule scale, the cream/text scale, coral `#E0A08F`, red `#c9402f`, warm `#6b3a2e`, green `#7fa37a`, easing `cubic-bezier(.19,1,.22,1)`. Merge `#F2EDDE` into `#F5EFDC`, as the README suggests. Everything scoped under `.thinketh`, nothing bare (the lesson from the `field-notes.css` spacing leak).
- Asset: `public/images/thinketh/logo-tree-night-cut.png`.
- `lib/domain/platform/pricing-mode.ts`: `getPricingMode(): 'live' | 'waitlist'`, read server-side from `PlatformSetting` key `thinketh.pricingMode`, **defaulting to `waitlist`**. An owner-only toggle in admin settings. Drop the prototype's admin pill, localStorage key, window event and `?mode=`.
- Motion primitives (client): `<Reveal>` (IntersectionObserver fade-up 34px / 1s) and `usePrefersReducedMotion()`. Reduced motion turns off sway, reveals, typing, the scroll thread, every auto-cycle and the agent run. The prototype doesn't do this; production must.
- Icons: self-host the provider/platform marks from the `simple-icons` package (CC0) as inline SVG tinted `#8a8270`, instead of calling `api.iconify.design` at runtime.

### R1 — Shared chrome
- `ThinkethNav` (client: Product hover/click panel with a 140ms close delay, the ≤860px sheet with scroll lock, Escape, `aria-expanded`/`aria-current`). Takes `pricingMode` and the current path, so the label reads Pricing / Early access and the CTA reads Sign up / Request access.
- `ThinkethFooter` (server). Three link columns, plus `contact@thinketh.is` and the bottom row.
- Replaces `components/home/platform-chrome.tsx` (deleted in R5).

### R2 — Simple pages (shared subpage header pattern)
- `/docs`, `/as-a-man-thinketh` (chapter data as a typed constant), `/about` (cycling word, four ways, principles, the name).
- `/contact`: topic pills (`?topic=` preselects), validation shown on submit only. `POST /api/platform/contact` sends through Resend to `contact@thinketh.is` with `reply-to` set to the visitor's address. Rate-limited with the existing limiter and a honeypot field. Success state: "Thank you, {first name}" with **Write another**.

### R3 — Pricing + Models
- `/pricing`: both states from `getPricingMode()`. In **live** mode, the tiers follow the `pricingCard` attrs (Seed / Garden $10 or $8 / Grove $16 or $13 per seat) with the Monthly/Yearly toggle; the "preview" note stays. In **waitlist** mode, the `#enroll` form posts to `POST /api/platform/waitlist`. The FAQ keeps a separate question set per state. **The Stripe phase later swaps the tier CTAs for Checkout; nothing here should assume Stripe.**
- Waitlist storage: append to `PlatformSetting` key `thinketh.waitlist` (`{name,email,plantingFor,note,at}`, deduplicated by email, inside a transaction, the same as the live-demos request list), plus a notification email to the owner. No migration. Stripe's phase promotes it to a real table.
- `/models`: fetch `https://ai-gateway.vercel.sh/v1/models` **server-side** with `revalidate: 86400` (no client CORS, no per-visit fetch), and fall back to the static list. The client side handles only search, type pills and "+N more". Status line: "live from the AI gateway" vs "A selection of…".

### R4 — Landing (`/`), the large one (211 KB prototype)
Split into section components under `components/platform/landing/`: `Hero` (tree, sway, shuffle-bag Allen quotes with `aria-live`, ghosted "Any Intelligence." acronym, platform row and "+" models popover), `Lifecycle` (5 chapters, fill timer, 180ms hover intent, per-chapter mock screen), `Ownership` (sentence builder, 5-segment meter, presets auto-cycling every 3.2s until the first interaction, and the "self-hosting forces your own database" rule), `AssistantRun` (typed run that starts on intersection, "Don't slop", "Supervise your intelligence."), `Charters` (animated charter card), `Catalog` (8-principle ledger; row 07 = `#publish` auto-opens on that hash), `Finale`, and `SectionThread` (the coral SVG thread). Ship the defaults `acronym=Ghosted`, `productHero=Lifecycle`; drop the hidden `08 — Sites`. Every timer clears on unmount. Server-render the static copy; client islands only where there's state.

### R5 — Remaining platform pages, cleanup, redirects
- Re-skin `/privacy`, `/terms`, `/status`, `/help`, `/guides`, `/community` with the subpage pattern and Thinketh copy. The handoff doesn't design these; they reuse the header pattern and footer.
- Delete `PlatformHome.tsx`, `platform-chrome.tsx`, `FeaturesPage.tsx`, `NotesSystemPage.tsx` and the old top-level route directories. Add the two platform-host 301s.

### R6 — Brand sweep (beyond the marketing site)
- **App identity:** `app/layout.tsx` metadata `Digital Garden` → `Thinketh` (`applicationName`, `siteName`, title template `%s · thinketh`), `public/site.webmanifest` name, `app/page.tsx` `UnconfiguredLanding`.
- **Icons:** favicon.ico / 16 / 32, apple-touch, android-chrome-192/512, `app/icon.png` from the official mark (`logo-tree-night.png`). The detailed tree blurs at 16px, so the small sizes need a **simplified mark** (see D5). The mobile app icon still uses the older `logo-neuron-tree.png` (#170) and switches too.
- **Code and config:** `reserved-slugs.ts` (add `thinketh`, keep `notetrellis` reserved), `.env.docker.example`, `components/personal/field-notes-markup.ts` (sign-in link → relative `/sign-in`), `globals.css` comment, proxy/host-gate/live-demos comments, live-demos test fixtures (`validate-live-demos.ts` and `validate-demo-tools.ts` use `notetrellis.com` as the example origin; switch them to `thinketh.is` and keep the "evil-lookalike" cases), the n8n comment, `N8N-EMBED-RUNBOOK.md`.
- **Gate:** `pnpm brand:check`. It fails on `NoteTrellis|notetrellis|Note Trellis` outside an allowlist (the reserved slug, the redirect code, this plan, history docs). Mutation-test it: plant one occurrence and see it fail. Wire it into `build` and `ci:gates`.

### R7 — Public articles carry the brand appropriately
Today a published article has **no `generateMetadata`**, so every article's tab and social card say "Digital Garden", and there's no colophon. Plan:
- **Per-article metadata** in `app/(public)/[...path]` and `app/u/[slug]/[...path]`: `title` = item title, template `%s · <site name>`; `openGraph.siteName` = the tenant's `displayName`; `openGraph.type = article`, description from the item excerpt; canonical URL on the primary host.
- **Colophon** (server component, small, both themes) at the foot of articles and listings on tenant sites: "Grown in **thinketh**", with the tiny tree, linking `https://thinketh.is`. Free `yourname.thinketh.is` and `/u/` sites show it. Custom-domain and personal sites decide per D1.
- **Icons:** tenant pages use the Thinketh favicon unless the tenant has its own (future).
- The publishing visual gate renders blocks through `app/(test)/test/publishing-fixtures`, so the colophon (layout-level) doesn't churn its snapshots. Check `pnpm publishing:audit:themes` for the colophon's colors.

## Verification
- `pnpm typecheck`, `pnpm lint` (ratchet), `pnpm brand:check`, the `platform-routes` smoke and every existing gate. Run builds under `memguard` with heap ≤4096 MB, never 8192 (Mac rule, 2026-12-05). If the local build can't fit, let CI/Vercel build it.
- Headless Playwright on `thinketh.localhost`: each page at 1440 / 860 / 390 widths, reduced-motion on and off, nav sheet, Product panel, `#publish` deep link, contact and waitlist submit. Also a check that `davidvalentine.localhost/about` still renders the personal About page and `/contact` there no longer shows platform copy.
- Prod smoke lines go in the PR (smoke marker format).

## Decisions

**Settled by the owner, 2026-12-14:** every recommendation below stands. D6 is assumed to receive mail; check it after launch and make it work if it doesn't.
- **D1 — Colophon on custom-domain / personal sites?** Recommend: on free subdomain and `/u/` sites only; davidvalentine.org stays unbranded (its own identity), and custom domains get a per-site switch later.
- **D2 — Pricing mode at launch:** recommend `waitlist` (Early access) until Stripe ships.
- **D3 — Waitlist storage:** recommend `PlatformSetting` now (no migration), a table with Stripe.
- **D4 — App name:** recommend the IDE tab/PWA become "thinketh", keeping "digital knowledge garden" as the descriptor.
- **D5 — Small favicon:** needs a simplified tree mark for 16–32px (Claude Design, or a hand-cut crop of the trunk and crown).
- **D6 — `contact@thinketh.is`:** does that inbox exist and receive mail? (MX on thinketh.is exists; the address must be routed.)
