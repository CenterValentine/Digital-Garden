# Handoff: Thinketh marketing site (replaces NoteTrellis)

Target repo: `CenterValentine/Digital-Garden` (branch `main`).

## Overview
Thinketh is the new public brand for the platform marketing surface. This package replaces every NoteTrellis-branded public page with a seven-page site that shares one nav and one footer:

| Prototype file | Route | Replaces |
| --- | --- | --- |
| `Thinketh Landing - Cinematic v3.dc.html` | `/` on `PLATFORM_DOMAIN` | `components/home/PlatformHome.tsx` |
| `Thinketh About.dc.html` | `/about` (new) — nav label "How it works" | `components/home/NotesSystemPage.tsx` (`/notes-system`) |
| `Thinketh Models.dc.html` | `/models` (new) | — |
| `Thinketh Pricing.dc.html` | `/pricing` (new) | — |
| `Thinketh Contact.dc.html` | `/contact` | `app/contact/page.tsx` |
| `Thinketh Docs.dc.html` | `/docs` | `app/docs/page.tsx` |
| `Thinketh As a Man Thinketh.dc.html` | `/as-a-man-thinketh` (new) | — |
| `ThinkethNav.dc.html` | shared component | header in `components/home/platform-chrome.tsx` |
| `ThinkethFooter.dc.html` | shared component | footer in `components/home/platform-chrome.tsx` |

Redirect the superseded routes: `/features` → `/#contents` and `/notes-system` → `/about` (301, in `next.config` `redirects()`).

## About the design files
These files are **design references built in HTML**: prototypes that show the intended look and behavior. They are not production code to paste in. Recreate them in the repo's existing environment (Next.js App Router, React server components where possible, client components for the interactive parts), following its established patterns.

To view them: open any `.dc.html` file in a browser from this folder (keep `support.js`, `uploads/` and the two shared components next to the pages). Every style is inline on the element, so reading the source gives exact values. The logic class at the bottom of each file (`class Component extends DCLogic`) is a React-class-style component: `state`, `componentDidMount`, and `renderVals()` (the values the template reads).

Prototype-only artifacts to drop in production:
- The "Admin · Pricing On / Off · Waitlist" pill (bottom-left on Landing and Pricing). In production this is an admin setting.
- `localStorage` key `thinketh.pricingMode`, the `thinketh:pricing` window event and the `?mode=` query param. They simulate the admin setting.
- Landing tweak props `acronym`, `productHero` (ship the defaults: `Ghosted`, `Lifecycle`) and the hidden `08 — Sites` section (`hidden`, `display:none`).
- `export/` in the design project (an older v1 landing export). Superseded by this package.

## Fidelity
**High-fidelity.** Final colors, type, spacing, copy and interactions. Recreate pixel-accurately. The marketing surface intentionally does not use the app's light/dark theme or Tailwind palette; it is always dark (`#0A0908`). Set the page background on `<body>` for these routes to avoid white overscroll.

## Rebrand checklist (NoteTrellis → Thinketh)
- Brand name: `NoteTrellis` → `Thinketh` (wordmark is lowercase `thinketh`).
- Domain: `notetrellis.com` → `thinketh.is`. `PLATFORM_DOMAIN=thinketh.is`; Vercel wildcard `*.thinketh.is`; update `.env.docker.example` comment.
- Free publishing address: `yourname.thinketh.is`; permanent link: `thinketh.is/u/yourname`.
- Email: one inbox, `contact@thinketh.is` (drop `hello@` / `support@notetrellis.com`).
- Update metadata (`title`, `description`, `openGraph`) on every public route, plus comments in `app/page.tsx`, `PlatformHome.tsx`, `platform-chrome.tsx`, `FeaturesPage.tsx`, `NotesSystemPage.tsx`, `app/docs`, `app/contact`, `app/features`.
- Run a full-repo search for `NoteTrellis|notetrellis|Note Trellis` before merging; a partial scan found the files above, but not every file was covered.

## Link mapping
Prototype links point at sibling files. Map them as follows:
- `Thinketh%20Landing%20-%20Cinematic%20v3.dc.html#x` → `/#x` (on the landing itself, `#x`)
- `Thinketh%20About.dc.html` → `/about`; `Thinketh%20Models.dc.html` → `/models`; `Thinketh%20Docs.dc.html` → `/docs`; `Thinketh%20Contact.dc.html` → `/contact` (`?topic=teams` preserved); `Thinketh%20As%20a%20Man%20Thinketh.dc.html` → `/as-a-man-thinketh`
- `Thinketh%20Pricing.dc.html?mode=…` → `/pricing`; `…?mode=waitlist#enroll` → `/pricing#enroll`
- `https://thinketh.is/sign-in|sign-up|privacy|terms` → existing in-app routes `/sign-in`, `/sign-up`, `/privacy`, `/terms`
- Landing anchors: `#what`, `#connect` (Ownership), `#assistant`, `#charters`, `#contents` (Everything inside), `#publish` (opens catalog row 07), `#start`. All sections use `scroll-margin-top:90px` (publish row: 100px) to clear the fixed nav.

## Shared chrome

### Nav — `ThinkethNav` (variant "Horizon", the default)
- Fixed, `top:0; height:96px; z-index:50`; flex, `align-items:flex-end; justify-content:space-between; gap:22px; padding:0 34px 16px` (20px side padding ≤860px). No bar: background `linear-gradient(rgba(10,9,8,.97) 45%, rgba(10,9,8,0))`.
- Logo link: tree image 78×78 (`margin-bottom:-17px`, opacity .95) + wordmark `thinketh` (Newsreader 500, 20px, `letter-spacing:.02em`, `#FAF6E8`) over the tagline `Digital knowledge garden` (JetBrains Mono 9px uppercase, `#6f6857`; hidden ≤520px).
- Coral horizon line under the logo only: 1px, from `left:-30px` to `right:-70px`, `bottom:-16px`, `linear-gradient(90deg, rgba(224,160,143,0) 0%, rgba(224,160,143,.7) 22%, rgba(224,160,143,.7) 62%, rgba(224,160,143,0) 100%)`; draws in with `scaleX(0→1)`, 1.2s `cubic-bezier(.65,0,.35,1)`. The tree's roots sit on this line.
- Center links (JetBrains Mono 11px, `letter-spacing:.13em`, uppercase, gap 26px, `#8a8270`; hover/current `#FAF6E8`, `transition:color .3s`):
  - **Product ▾**: opens on hover (closes 140ms after leave) or click. Panel: `top:100%`, 22px gap, `width:min(560px,90vw)`, grid `repeat(auto-fit,minmax(220px,1fr))`, gap 2px, padding 8px, bg `#12100C`, border `1px #2a271f`, radius 8px, shadow `0 24px 48px rgba(0,0,0,.6)`; enters with `translateY(8px) scale(.97)` → none, .3s `cubic-bezier(.19,1,.22,1)`. Items (title Newsreader 16.5px `#F5EFDC` / line 14px `#8a8270`, padding 10px 12px, radius 5px, hover bg `#1c1914`):
    - Scribe AI: "The built-in assistant that reads and writes in your garden." → `/#assistant`
    - Charters: "Multi-step AI prompts that run once or on a schedule." → `/#charters`
    - Supported models: "Hundreds of models from every major AI company." → `/models`
    - Ownership: "Host it with us, or keep every piece in accounts you own." → `/#connect`
    - Publishing: "Turn any note into a page at your own address." → `/#publish`
    - Everything inside: "All features, in 8 principles." → `/#contents`
  - **How it works** → `/about` (current on /about)
  - **Pricing** → `/pricing` (label becomes **Early access** when pricing is off)
- Right: `Sign in` (Mono 11px, `#F5EFDC`, hover `#E0A08F`) and the primary CTA (Mono 11px, `letter-spacing:.12em`, `#0A0908` on `#F5EFDC`, hover `#FAF6E8`, padding 10px 17px, radius 2px): **Sign up** → `/sign-up`, or **Request access** → `/pricing#enroll` when pricing is off.
- ≤860px: center links and Sign in collapse into a 44×44 menu button (hamburger ↔ ×). The menu is a full-height sheet below the nav (`top:96px`, bg `rgba(10,9,8,.98)`, border-top `#2a271f`, padding 14px 24px 40px, scrolls; page scroll locked while open): Product items with descriptions, then How it works / Pricing / Sign in rows (Mono 12px), then a full-width CTA. ≤520px the CTA moves into the sheet only. Escape closes the menu and the Product panel.
- Alternate variant "Crest" (centered tree + name, links split either side, glass bar) is kept on record for editorial or splash pages; not used by any shipped page.

### Footer — `ThinkethFooter`
- `border-top:1px solid #1c1a14; padding:54px 40px 32px`. Inner `max-width:1100px`, grid `repeat(auto-fit,minmax(170px,1fr))`, gap 42px.
- Brand column: 25px tree (opacity .75) + `thinketh` (Newsreader 500, 18px, `#F5EFDC`); tagline "An AI-native notes system for the growing mind." (15.5px, `#6f6857`, max-width 230px).
- Column heads: Mono 10px, `letter-spacing:.24em`, uppercase, `#8a8270`, 15px below. Links: Newsreader 16px, `#8a8270`, hover `#F5EFDC` (.25s), gap 10px; the current page's link is `#F5EFDC`.
  - Product: Connect your AI, The assistant, Charters, Supported models, Publishing, Pricing / Early access
  - Learn: About, *As a Man Thinketh*, 1903, Docs & guides, Source code (GitHub)
  - Help: Contact, contact@thinketh.is
- Bottom row: `margin-top:42px; padding-top:22px; border-top:1px solid #1c1a14`, wraps; Mono 10.5px `#5c5648`: "thinketh.is — © 2026" | Privacy · Terms · Sign in (hover `#8a8270`).

## Pages

Common page pattern (all subpages): `padding:170px 40px 40px` header, centered, background `radial-gradient(ellipse 70% 55% at 50% 0%, #14120E 0%, #0A0908 72%)`; eyebrow Mono 11.5px `letter-spacing:.34em` uppercase `#8a8270`; H1 Newsreader 300 `clamp(40px,5.4vw,72px)`, line-height 1.04, `letter-spacing:-.02em`, `#F2EDDE`, `text-wrap:balance`, with an italic `#E0A08F` second clause; lede Newsreader 19px/1.7 `#9A927F`, max-width ~600px. Label/content rows are flex-wrap: label `flex:0 0 190px`, content `flex:1 1 420px; min-width:0`, so they stack on phones.

### 1. Landing (`/`)
Sections in order (`data-screen-label` in the file):
1. **Hero** — min-height 100vh; two-column auto-fit grid (`minmax(min(100%,340px),1fr)`, gap 48px 80px, max 1160px). Left: the tree (`width:min(420px,72vw)`, drop-shadow glow, slow `sway` ±0.6deg) with a rotating James Allen quote caption (fades 1.2s, every few seconds, shuffle-bag order; first quote plays once). Right: "Any Intelligence." headline (ghosted-acronym treatment: coral `A`/`I` initials with a 2px coral rule on the left), lede, **Start your garden** CTA + "watch it work ↓" link to `#assistant`, then a platform row (web, desktop, mobile, browser extension, MCP icons; "+" opens a popover of more models).
2. **What it is** (`#what`) — "A notes app where *you grow* from what *you do.*" and the 5-chapter lifecycle (Capture, Organize, Nurture, Grow, Share). Each chapter auto-advances on a fill timer; hover switches immediately (180ms intent delay). The right pane shows a mock app screen per chapter (cobrowser clip, daily page, review queue, assistant, published page).
3. **Ownership** (`#connect`) — clickable sentence builder: "Your garden runs on [our servers], keeps notes in [our database], keeps attachments in [our storage], thinks with [the models we provide], and is published at [yourname.thinketh.is]." Each token cycles its options on click. A 5-segment meter counts "yours" layers (`#E0A08F` filled / `#2a271f` empty) with labels from "We tend everything" to "Every layer is yours". Presets: Ready to go, Bring your AI, Fully yours. Presets auto-cycle every 3.2s until the first interaction. Rule: self-hosting the app forces your own database. Footnote: "Stored where you choose · Exports to Markdown · Open source".
4. **Built-in assistant** (`#assistant`) — an animated agent run in a mock window (typed prompt, tool steps, results; starts when scrolled into view), then two cards: "Don't slop" (AI text highlighted) and "Supervise your intelligence." (approve button demo).
5. **Charters** (`#charters`) — two columns (`repeat(auto-fit,minmax(min(100%,340px),1fr))`): explanation + example steps with model chips; right, an animated charter card that steps through rows with **Run now / Every Friday, 4pm / Share**.
6. **Everything inside** (`#contents`) — the 8-principle catalog ledger; rows expand on click (`toggleCat`), lines draw in on scroll with a coral sheen; row 07 is `#publish` and auto-opens on that hash.
7. **Start** (`#start`) — finale, min-height 90vh; large tree rising from the bottom, floating seeds; quote, H2, **Start your garden** + "I have an account →", "Free to start, no card needed. Or *read the code* and run it yourself."

Motion: elements with `data-reveal` fade up 34px over 1s `cubic-bezier(.19,1,.22,1)` when they enter the viewport (IntersectionObserver). A thin coral thread (`svg[data-thread]`) connects section eyebrows as you scroll. All keyframes are in the file's `<helmet><style>`.

### 2. About (`/about`)
Header "A note isn't a document. / *It's a living part of* {you. | your vision. | your team.}" (word cycles every 3.2s with a .5s blur/fade). Then **Four ways** (I · Plan/t, II · Sow, III · Grow/Tend, IV · Harvest; label `#c9402f` Mono 11.5px `.3em`; H3 Newsreader 300 `clamp(28px,3vw,40px)`), **Why it exists** (four principle rows), **The name** (Allen quote), CTA "Tend the garden of your mind."

### 3. Models (`/models`)
Fetches `https://ai-gateway.vercel.sh/v1/models` on mount; falls back to the static list in the file. Status line: green dot + "N models · P providers · live from the AI gateway" or a muted "A selection of…". Sticky filter bar (`top:96px`, under the nav): search (matches model name, id or provider) + type pills (All/Text/Image/Video/Audio/Embedding/Other; active `#E0A08F` fill). Provider groups sorted Anthropic, OpenAI, Google, SpaceXAI, xAI, DeepSeek, Mistral, Meta, then by size; first 10 models shown with "+ N more". Empty state: "No models match that search." Final row: local models via Ollama / LM Studio.

### 4. Pricing (`/pricing`)
Two states driven by the admin setting:
- **On (live)**: "Plant for free. *Pay when it grows.*", Monthly/Yearly pill toggle, three tiers in one bordered panel (Seed Free; **Garden** $10/mo or $8 billed $96 yearly, recommended, raised card with `#6b3a2e` border; Grove $16/seat/mo or $13 billed $156 per seat yearly, "Talk to us" → `/contact?topic=teams`). Tier fields follow the `pricingCard` block attrs (tierName, price, period, description, features, ctaLabel, ctaUrl, highlighted). Note: "Prices shown are a preview and may change before launch."
- **Off (waitlist)**: "The garden opens *a few plots at a time.*", request form (`#enroll`: name, email required, "Planting for" Myself / A team / Research, optional note) → success "You're on the list." In production POST to a waitlist API route. Nav label → Early access, CTA → Request access.
- Both: "Run it yourself" dashed strip (toggle `showSelfHost`), "About AI costs" (Bring a key / See every run / Set a ceiling), FAQ accordion (one open at a time; separate question sets per state).

### 5. Contact (`/contact`)
Left: "Write to us. *A person reads it.*", email card → `mailto:contact@thinketh.is`, "Found a bug in the code? Open an issue →" (GitHub issues). Right: form card — topic pills (General, Support, Teams & pricing, Press; `?topic=` preselects; each changes the message placeholder), Name, Email (required, regex), Message (≥10 chars). Errors show on submit only (border `#6b3a2e`, message `#E0A08F` Mono 10.5px). The prototype opens a prefilled mailto; in the app, POST to an API route and send server-side, then show "✓ Ready to send / Thank you, {first name}." with **Write another**.

### 6. Docs (`/docs`)
"The documentation lives *with the code.*" and four link rows to GitHub (Start here, Feature inventory, Self-hosting, Report an issue), **View on GitHub** button, "Can't find something? Write to us →".

### 7. As a Man Thinketh (`/as-a-man-thinketh`)
Book header and seven chapters (numeral, title, one-line idea, 2–3 pull quotes in italic Newsreader 300 `clamp(21px,2vw,25px)` with a `#3a362c` left rule). Chapter data is an array in the logic class.

## Design tokens
Colors
- Background `#0A0908`; raised `#0E0C09`, `#100E0B`, `#12100C`, `#16130E` (featured tier), `#1A1712`; hover fill `#1c1914`; header glow `#14120E`
- Rules `#1a1813`, `#1c1a14`, `#1f1c16`, `#241F19`, `#2a271f` (default), `#3a362c` / `#3d3529` (stronger)
- Cream: `#FAF6E8` (wordmark, hover), `#F5EFDC` (primary button, landing headings, footer wordmark), `#F2EDDE` (subpage headings), `#E9E3D2` (strong body). Consider merging `#F2EDDE` into `#F5EFDC` as one heading token.
- Text: `#B8AF9A` (quote), `#9A927F` (body), `#8a8270` (muted, labels, links), `#6f6857` (dim), `#5c5648` (fine print)
- Accent coral `#E0A08F` (italic emphasis, links); red `#c9402f` (numerals, eyebrows, `::selection` bg); warm border `#6b3a2e` (focus, error, featured); green `#7fa37a` (success, live)

Type
- Newsreader (Google Fonts; opsz 6..72; 300/400/500; italic 300/400): display, headings, body
- JetBrains Mono 400/500: eyebrows, nav, buttons, labels (always uppercase with .1–.34em tracking)
- Cormorant Garamond italic: only in the landing's "Original" hero acronym option (not shipped by default)
- Scale: H1 `clamp(40px,5.4vw,72px)`; section H2 `clamp(28px,3vw,40px)`–`clamp(34px,4.2vw,56px)`; lede 19px/1.7; body 16–18.5px/1.6–1.7; labels 9–12px
- Load with `next/font/google` in the marketing layout instead of the `<link>` tags.

Shape and depth
- Radius: buttons 2px; inputs 2px; pills 999px; cards 8–12px
- Shadows: menus `0 24px 48px rgba(0,0,0,.6)`; feature cards `0 40px 90px rgba(0,0,0,.55)`; forms `0 60px 120px rgba(0,0,0,.55)`
- Easing: `cubic-bezier(.19,1,.22,1)` for reveals and pop-ins

Breakpoints: nav collapses ≤860px; tagline and nav CTA hide ≤520px; everything else reflows with auto-fit grids and flex-wrap.

## Accessibility and motion
- Respect `prefers-reduced-motion`: disable tree sway, reveals, typing, the thread, auto-cycling (quotes, lifecycle, ownership presets) and the agent run. The prototype does not implement this yet. `motion.ts` bans glow and rotation in the app UI; the hero tree glow and sway are a deliberate marketing exception.
- Decorative images are `alt=""` + `aria-hidden`; the hero tree has `alt="The thinketh tree"`; the hero quote caption is `aria-live="polite"`.
- Product button uses `aria-expanded` / `aria-haspopup`; current nav link gets `aria-current="page"`.

## State
- `pricingMode: 'live' | 'waitlist'` — global admin setting (read server-side; pass to nav, footer, pricing).
- Landing: lifecycle step + fill timer, hover intent; ownership tokens `{app, db, files, ai, addr}` + preset auto-cycle; open catalog row; quote index; agent-run and charter animation timers (start on intersection, clear on unmount).
- Pricing: billing period, open FAQ, waitlist form use + submitted email.
- Contact: topic, name, email, message, tried (show errors), sent.
- Models: fetched list, live flag, query, type filter, expanded providers.

## Assets
- `uploads/logo-tree-night-cut.png` — the thinketh tree (transparent PNG). Place at `public/images/thinketh/logo-tree-night-cut.png`. Used in nav (78px), footer (25px), hero (≤420px), assistant avatar (24–28px) and finale (≤860px).
- Provider and platform icons load from `api.iconify.design` (simple-icons) tinted `#8a8270`. Self-host or swap for the repo's icon set.

## Files
- Pages: the seven `Thinketh *.dc.html` files above
- Shared: `ThinkethNav.dc.html`, `ThinkethFooter.dc.html`
- Runtime for viewing the prototypes: `support.js`
- Image: `uploads/logo-tree-night-cut.png`
