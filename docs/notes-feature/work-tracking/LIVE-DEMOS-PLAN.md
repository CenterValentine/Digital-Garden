---
status: building — **Production smoke 2026-12-10: passing except the phone-chat render and cloud workspaces (not demoed); L3 and L4 behaviours have no production trace yet (STATUS.md, BACKLOG "smoke and setup still owed").** **L1 MERGED (PR #340, `586abf1c`, 2026-12-06)**, prod migration applied. P0 done: thinketh.is live, notetrellis.com on Vercel nameservers with apex + www 308 → thinketh.is; `*.notetrellis.com` waits on a green production deploy (blocked 2026-12-06 by the Google-fonts build failure, fixed on `fix/self-hosted-fonts`). **L2a BUILT 2026-12-06** on `feat/live-demos-l2` (9 MCP tools incl. `garden_demo_render`; `mcp:demos:smoke` 36/36). **L2b BUILT** same branch (demos in Finder, server-side). **L2b leftovers + L2c + L2d BUILT 2026-12-08** on `feat/live-demos-l2-finish` (toolchain mode, `garden` CLI + Claude Code plugin, cloud workspaces behind the cost wall) — unsmoked; the workspace switch is default OFF. §14 holds the AI-workflow design decided 2026-12-05/06. **§15 (third-party services: HubSpot, Intercom, Salesforce, …) drafted 2026-12-08**; it extends L4–L7 and adds L4b; V1–V11 in §11 are Open; V12–V18 decided 2026-12-08. **§16 (demo dependency trust list) decided 2026-12-08** (D40–D43); it adds L2e. **L4 part 1 + L2e BUILT 2026-12-09** on `feat/live-demos-l4` (one PR, D44–D48): `.env` items, email/workflow/vendor actions (Stripe, HubSpot, Intercom test accounts), signed inbound hooks, the dependency trust list with its admin panel, MCP tools, publish/command checks and deny-by-default cloud workspaces — unsmoked in production. **L5 BUILT 2026-12-09** on `feat/live-demos-l5` (D50–D54): the demo assistant (`ai` action + `dg.chat()`), budgets, transcripts in the Live Demo tab, the owner-chat predicate, `/api/cron/demo-sweep`; migration applied on production 2026-12-10; switch default OFF; live smoke 25/25 on a mock model.
created: 2026-12-02
updated: 2026-12-10
owner_decisions: one demo origin for all demos — **notetrellis.com**, freed when the platform rebrands to **thinketh.is**; a subdomain per demo with a random suffix; demos are public and expire; cross-demo isolation is not a concern; the demo domain talks to DG only through fixed gateway endpoints; DG publishes one-way; everything stays in this repo; **Live Demo is a content type under + New → Code**; expiry lives on that item; no approval workflow for gateway actions; AI may publish and unpublish; drafts are visible only to their signed-in creator; prospect AI chats live 30 days; email goes through Resend (shared with notifications).
---

# Live Demos: client mockups that behave like the real product

A **Live Demo** is a garden item (+ New → Code → Live Demo) that publishes a working
website at `<name>-<suffix>.notetrellis.com`. Its files are ordinary garden items: HTML,
code and uploaded files, written by you or by AI (Claude Code, Claude Design artifacts, DG's
own chat). The site can call back into DG through a **gateway** for databases, n8n
workflows, email (Resend), AI chat, Stripe test checkouts and fake logins. Every call is
logged so abuse is visible. Demos expire on the date you set.

**Why it exists:** freelance pitching. A prospect who opens a link that behaves like *their*
product, wired to real workflows, is a prospect who signs. LLMs are the fastest way to
produce the mock; DG is where it lives, gets wired up and gets shown.

---

## 0. Domains (P0 — prerequisite)

| Domain | Today | After P0 |
|---|---|---|
| `thinketh.is` | Cloudflare DNS, nothing served, Cloudflare Email Routing | **The platform home** (`PLATFORM_DOMAIN`). Added to Vercel project `digital-garden-web` on 2026-12-03, waiting on DNS |
| `notetrellis.com` | Platform home, Cloudflare proxy → Vercel, Namecheap email forwarding | Apex: **permanent redirect to thinketh.is** (Vercel domain redirect; the app never serves it again). `*.notetrellis.com`: **the demo origin** |
| `davidvalentine.org` | Owner's garden (IDE + public site) | Unchanged |

**Why notetrellis.com is safe as the demo origin:** DG session cookies are host-only (no
`Domain=` attribute), and after P0 nothing on `notetrellis.com` runs the app. The apex
only redirects. AI-written scripts on `acme-7f3k.notetrellis.com` share a site with nothing
that holds a DG session. **Rule: the notetrellis.com apex must never serve DG again.**

### P0 steps

1. **thinketh.is DNS (owner, Cloudflare dashboard)**: delete the existing proxied `A`/`AAAA`
   records on `@`. Add `CNAME @ → cb7e9b290d0dbdf9.vercel-dns-017.com` and
   `CNAME www → cb7e9b290d0dbdf9.vercel-dns-017.com`, **both DNS-only (grey cloud)**.
   Leave the `MX` and `TXT` (Email Routing) records alone. Alternative: Vercel's Domain
   Connect link applies the same records with one click.
2. `vercel domains verify thinketh.is` and `www.thinketh.is` both pass.
3. Google Cloud Console → OAuth client → add the redirect URI
   `https://thinketh.is/api/auth/google/callback` (the callback is built from
   `request.url`, so each host needs its own entry).
4. Check that production `WORKFLOWS_CALLBACK_BASE_URL` does not use `notetrellis.com`
   (n8n callbacks would break when the apex starts redirecting).
5. **Rebrand PR**: NoteTrellis → Thinketh copy (`app/page.tsx`, `app/contact`,
   `components/home/platform-chrome.tsx`, `PlatformHome.tsx`, legal pages, …); add
   `thinketh` to `reserved-slugs.ts`.
6. Cutover: set production `PLATFORM_DOMAIN=thinketh.is`, redeploy, then switch the
   `notetrellis.com` apex to a permanent redirect → `thinketh.is` in Vercel.
7. **notetrellis.com nameservers → Vercel** (`ns1.vercel-dns.com`, `ns2.vercel-dns.com`, set
   at the registrar). Vercel only issues wildcard certificates for domains on its own
   nameservers. **Before switching**, recreate in Vercel DNS: `MX` eforward1–3 (10),
   eforward4 (15), eforward5 (20) `.registrar-servers.com`, and the SPF `TXT`
   `v=spf1 include:spf.efwd.registrar-servers.com ~all`. Then add `*.notetrellis.com` to
   the project.
8. Later, if tenant subdomains (`<slug>.thinketh.is`) are wanted: the same wildcard
   question for thinketh.is. Moving its nameservers would cost Cloudflare Email Routing,
   so tenants may be added one by one instead. Out of scope here.

---

## 1. Judged against the product principles

- **Principle 1: existing structure is the path of least resistance.** A Live Demo is a
  **holder** in `lib/domain/content/containers.ts` (`HOLDING_POLICY`): it holds content
  like a note does, keeps its own type, and every create / drop / upload / move / MCP / AI
  path that reads that table works inside it for free. The site's files are ordinary
  children. **You can also point a demo at a folder you already keep** (§4.2): the
  structure you maintain *is* the site, with no copy.
- **The demo is its own permission boundary.** The gateway can only reach resources
  **inside the demo**: databases, workflows, `.env`, the charter note. Since D2 removes
  approvals, this is what keeps an AI-written demo from writing into your real Clients
  database. Wiring a resource from *outside* the demo is a deliberate act you do in the
  sidebar (a link, not a move).
- **Principle 2: unrefined → structured.** Prospect submissions land as rows in the demo's
  own databases, marked demo-written. They can be reviewed, kept or bulk-deleted.
- **Principle 3: AI spend is the user's money.** The AI action prices every call with
  `lib/features/ai-connections/usage/pricing.ts` and shows the spend for each demo. The
  "levers, never caps" rule covers the owner's *own* use. **Anonymous visitors spending
  the owner's key get hard budgets.**
- **Supporting views go in the right sidebar** (CLAUDE.md owner rule). The main panel
  shows the site; the controls live in a **Live Demo** sidebar tab.

### Why this is an extension (gating ladder)

Templates and blocks can't do this. It needs runtime contributions (a hostname serving
branch, a public API, per-request expiry and limit checks) and several coordinated parts
of the app (a content type and viewer, a sidebar tab, a Settings section, Code menu
entries, a cron). Extension id: `live-demos`.

---

## 2. Architecture

```
                 publish (one-way snapshot)
 Live Demo item ─────────────────────────────► R2 release ◄── demo host (*.notetrellis.com)
   ├─ index.html, app.js, img/… (site)                          serves files, holds no secrets
   ├─ Leads (database)       ┐                                      │
   ├─ Route ticket (workflow)│ resources the gateway may use        ▼ prospect's browser
   ├─ .env                   │                        DG gateway /api/demo-gateway/<slug>/…
   └─ Assistant (charter)    ┘ ◄──────────────────────  databases · n8n · Resend · AI · Stripe test
```

| Piece | Lives in | Deployed as |
|---|---|---|
| Content type, viewer, sidebar tab, Code menu, settings | `extensions/live-demos/` + core content-type registration | DG app |
| **Gateway** | `app/api/demo-gateway/` → `extensions/live-demos/server/gateway/` | DG app (only it touches the database and secrets) |
| **Demo host** | `extensions/live-demos/server/host/` | **Now:** first branch in `proxy.ts`. **Later (L7):** its own Vercel project from this repo, like `server/hocuspocus/` |
| **SDK** (`dg.call`, `dg.track`, `dg.chat`, `dg.login`, `dg.checkout`) | `extensions/live-demos/sdk/` | Served by the host at `/_dg/sdk.js` |
| Client deliverables | Their own repos | Export (L7) |

---

## 3. Traps found in the code (each is built into a phase)

1. **`proxy.ts` lets `/api/*`, `/_next/*` and image/font paths through *before* anything
   else** (`proxy.ts:140`). The demo-host branch must be **the first statement in
   `proxy()`** and an allowlist (release files, `/_dg/*`), or `acme.notetrellis.com/api/…`
   reaches DG.
2. **`proxy.ts` has no `config.matcher`,** so it runs on every path. The demo branch must
   be cheap: one cached host lookup, no session validation.
3. **CSP is path-scoped in `next.config.ts`.** Demo responses set their own permissive
   CSP (inline scripts and CDNs, which AI mocks depend on).
4. **`/f/[token]` redirects to presigned R2 URLs**, so relative paths would resolve
   against R2. The host streams bytes itself.
5. **The shared viewer uses `sandbox=""`.** Demo previews iframe the demo origin, never
   `srcdoc` on DG's origin.
6. **`consumeRateLimit` writes counters to Postgres.** Vercel Firewall rate rules go in
   front; `consumeRateLimit` is for low-volume, expensive actions (AI, email, Stripe).
7. **A new `ContentType` reaches many `switch` statements** (`FileNode.tsx`,
   `tab-icons.ts`, `ContentTreePicker.tsx`, `PeoplePanel.tsx`, search, export). A
   `default:` branch hides gaps. `HOLDING_POLICY` is exhaustive on purpose, so `demo` and
   `env` must be classified there or the build fails (good).
8. **Wildcard certificates need Vercel nameservers** (P0 step 7).
9. **Third-party cookies are unreliable inside iframes** (Safari blocks them). Draft
   preview therefore puts its credential in the **hostname**, not a cookie (§4.5).
10. New extension → both registries (`pnpm extensions:check`). New Settings section → four
    registrations. New AI tools → `ai:drift:check` classification. New MCP tools →
    `mcp:surface:check`.
11. `prisma/` is owner-protected. Every phase marked 🗄 ships a migration handoff script;
    prod `migrate deploy` is owner-run.
12. No new TipTap nodes are planned, so no Hocuspocus redeploy.

---

## 4. The Live Demo content type — interface and logistics (draft for refinement)

### 4.1 Where it lives in the menu

`components/content/menu-items/new-content-menu.tsx` gets a **Code** submenu:

```
+ New
  └─ Code
       ├─ Code Snippet        (moved from top level)
       ├─ HTML Document       (moved from Documents)
       ├─ Environment (.env)  (L4)
       └─ Live Demo…          (L1, opens the dialog below)
```

### 4.2 The "New Live Demo" dialog

```
┌ New Live Demo ─────────────────────────────────────────────┐
│ Name       [ Acme — Support Portal              ]          │
│ Address    [ acme-support ]-7f3k.notetrellis.com   ⟳       │
│ Expires    (•) 14 days  ( ) 30 days  ( ) Date…  ( ) Never   │
│                                                            │
│ Start from                                                 │
│  ◉ Blank starter        index.html + styles.css            │
│  ○ Upload               .zip or folder (Claude export,     │
│                         a Claude Code project)             │
│  ○ A folder I already have   [ pick… ]  served live,       │
│                              nothing copied                │
│  ○ Ask AI               opens a chat aimed at this demo    │
│  ○ From Claude Code     copy a one-line instruction        │
│                                                            │
│                                  [ Cancel ]  [ Create ]    │
└────────────────────────────────────────────────────────────┘
```

- **Address:** the prefix comes from the name and is editable. The 4-character suffix is
  random and regenerable (⟳), and can be removed only in Settings ("allow bare slugs").
  Uniqueness is checked live.
- **Expires:** the default comes from Settings. "Never" is allowed but shows a warning
  chip on the demo for as long as it's live.
- **Every demo starts as a Draft.** Creation never publishes.
- **The five starting points** are the "pointing vs generation" choice:

| Start from | What happens | Site files live |
|---|---|---|
| Blank starter | Creates `index.html` + `styles.css` children | Inside the demo |
| Upload | Unzips/uploads into children, keeping paths (existing two-phase upload, target = the demo) | Inside the demo |
| **A folder I already have** | `DemoPayload.siteRootId` = that folder. **Nothing is copied**; the folder's files are the site | **In your folder** (resources still go inside the demo) |
| Ask AI | Creates the demo, then opens a DG chat with `Conversation.targetFolderId` = the demo (an existing field) and a starter prompt; the AI writes files with its existing tools | Inside the demo |
| From Claude Code | Creates the demo and copies an instruction: *"Port <artifact URL or this project> into Live Demo `<id>` with garden_sync_folder"* | Inside the demo |

One resolver decides where the site's files are:
`resolveDemoSiteRoot(demo) = demo.siteRootId ?? demo.id`. Publish, preview, preflight and
the sync tool all call it, the same "one predicate" pattern as `containers.ts`.

### 4.3 In the tree

- Icon: a globe, with a **status dot**: grey = draft, green = live, amber = expires within
  48 hours, red = expired or paused.
- It expands like a note with children. A demo that points at a folder shows a small
  "site → /Clients/Acme/mock" row at the top, a link and not a move.
- Context menu: Publish / Unpublish, Copy link, Preview draft, Extend 7 days, Open live.

### 4.4 Opening it — the viewer

```
┌ secondary toolbar (content-specific, allowed by the toolbar rule) ───────────────┐
│ ● Live  acme-support-7f3k.notetrellis.com  ⧉   [▭ ▯ ▮]  Draft|Live   [Publish ▾] │
├──────────────────────────────────────────────────────────────────────────────────┤
│                                                                                  │
│            iframe of the demo at the chosen width (desktop/tablet/phone)         │
│            showing the DRAFT (token host, §4.5) or the LIVE release              │
│                                                                                  │
├──────────────────────────────────────────────────────────────────────────────────┤
│ Contents: index.html · app.js · img/ · Leads (db) · Route ticket (flow) · .env    │
└──────────────────────────────────────────────────────────────────────────────────┘
```

**Right sidebar → Live Demo tab** (`lib/extensions/content-sidebar.ts` claim):

- **Status & expiry**: status, expiry picker, quick "+7 days", the pause switch.
- **Releases**: list with publisher (you / AI), time, file count; *Roll back*.
- **Activity**: views (sessions, pages, last opened: "Acme opened it 3 times, last 2h
  ago"), gateway calls, denials, spend.
- **Actions**: the gateway actions this demo exposes (§6), each with on/off and limits.
- **Source**: "ported from artifact … version N" / "Claude Code" / "folder /Clients/…",
  with a *Check for updates* hint.
- **AI**: model, budget, charter note, transcript list (§7).

### 4.5 Draft preview (D4: only the signed-in creator)

Drafts must not run on DG's own origin, because the mock's scripts would run with your
session. So "behind DG auth" works like this:

1. The viewer (signed in) asks DG for a preview. DG checks the session and that the
   viewer owns the demo, then mints a **random 128-bit token**: `DemoPreviewToken
   { token, demoId, userId, expiresAt = now + 2h }`.
2. The iframe loads `https://draft-<token>.notetrellis.com/`. The host sees a `draft-`
   label, looks up the token, and serves the **live tree** (unpublished files) instead
   of a release.
3. Without a valid, unexpired token there is nothing to see. External users can't view
   drafts. Tokens are revocable, and leaving the viewer lets them lapse.

The **hostname is the credential**, so root-relative links (`/app.js`) work, no cookies
are needed (trap 9), and it works in iframes on every browser.

### 4.6 Publishing ("generation")

1. `resolveDemoSiteRoot` → walk the tree. A **title is the filename**, nested folders are
   directories.
2. **What gets published**: `html`, `code` and `file` items only. **Never published**:
   databases, workflows, `.env`, notes (charter, README), chats. Those are *resources*
   the gateway may use.
3. **Preflight** (shown before publishing, and on every AI publish):
   - **Blocks:** no `index.html`; path collisions; **secret-looking strings in site files**
     (`sk_`, `rk_`, `xoxb-`, `ghp_`, `AKIA`, `-----BEGIN`); a single file over 25 MB.
   - **Warns:** absolute external links to localhost; large inline data URIs; links to
     missing files.
4. **Snapshot:** each file goes to `demos/<demoId>/<releaseId>/<path>` in R2 (server-side
   copy for files already in R2; text upload for HTML/code payloads). A `DemoRelease`
   manifest is written, `currentReleaseId` is set, and the host cache for the slug is
   purged.
5. Releases are **immutable**: rollback just re-points `currentReleaseId`.
6. **Who can publish (D3):** you, DG's AI chat, or MCP (`garden_publish_demo`:
   publish, unpublish, extend). Every AI publish records `publishedBy: ai` and its
   source.

### 4.7 Serving

The host resolves `slug` → `DemoPayload` → release (cached, tag-invalidated). It enforces
**status, expiry and global kill on every request**, then streams from R2 with the right
`Content-Type`, its own CSP and immutable caching for hashed assets. An expired or paused
demo shows a branded "This preview has ended" page. **Nothing is deleted**; extending the
expiry brings it back.

### 4.8 AI's view of a demo

- **MCP:** `garden_sync_folder` (L2: bulk write by path under a folder-level revision,
  prune on request, per-file receipts) and `garden_publish_demo` (publish / unpublish /
  extend / status). A new capability, `garden:demos`, is shown on the token consent
  screen.
- **DG chat:** the same two operations as chat tools (classified for `ai:drift:check`).
  A chat whose `targetFolderId` is a demo gets a short system note on how demos work.
- **Claude Design → demo:** Claude Code reads the design artifact (`Artifact read` with
  `paths`) and calls `garden_sync_folder` into the demo. The demo records the artifact
  URL and version. Updates are **pulled** (the demo's *Check for updates* compares
  versions), because there is no durable push from Claude.

---

## 5. Data model (sketch, finalized per phase)

| Model | Phase | Fields (sketch) |
|---|---|---|
| `DemoPayload` 🗄 (payload of `ContentType "demo"`) | L1 | `contentId`, `slug` (unique), `status` (`draft`/`live`/`paused`), `expiresAt?`, `siteRootId?` (pointed folder), `currentReleaseId?`, `source` JSON, `settings` JSON (AI model/budget, charter id, email sender name) |
| `DemoRelease` 🗄 | L1 | `id`, `demoId`, `manifest` JSON (`path → { storageKey, contentType, size, sha256 }`), `publishedAt`, `publishedBy` (`user`/`ai`), `preflight` JSON |
| `DemoPreviewToken` 🗄 | L1 | `token` (unique), `demoId`, `userId`, `expiresAt` |
| `DemoEvent` 🗄 | L1 (views) → L3 | `id`, `demoId`, `kind` (`view`/`action`), `action?`, `visitorId` (first-party id on the demo subdomain), `ipHash`, `outcome` (`ok`/`denied`/`limited`/`expired`/`error`), `reason?`, `latencyMs`, `costMicros?`, `draft` bool, `at`, `dedupeKey?` (L4: vendor webhook event id, unique per demo, §15.6). 90-day retention |
| `DemoAction` 🗄 | L3 | `demoId`, `alias` (what the SDK calls), `kind` (`db.read`/`db.insert`/`n8n`/`email`/`webhook`/`stripe`/`ai`/`login`, + `vendor` (L4) and `sign` (L6), §15), `targetId?` (a resource **inside the demo**, or an explicitly linked one), `config` JSON, `limits` JSON, `enabled`. Created from presets, with no approval step (D2) |
| `EnvPayload` 🗄 | L4 | `contentId`, `ciphertext` (`lib/infrastructure/crypto/encryption.ts`), `names` text[]. The ciphertext holds **typed entries**: `value` (L4) and `oauth` (L4b), each with an optional account pin (§15.4, §15.8). No extra columns |
| `Conversation` (existing) 🗄 | L5 | **+ `demoId?`** (FK → demo content, cascade), **+ `expiresAt?`**, **+ `visitorId?`** |
| Settings | L1 | demo origin (`notetrellis.com`), verification via `lib/infrastructure/vercel/domains.ts`, default expiry, allow bare slugs, global kill, default limits, AI budget defaults |
| `HOLDING_POLICY` | L1 | `demo: "holder"`; `env: "leaf"` (L4) |

Expiry is derived on each request (`now > expiresAt`). No job has to run for a demo to
expire.

---

## 6. The gateway

**Built in L3 (D35): the gateway lives on the demo's own host**, under `/_dg/`:
`GET /_dg/sdk.js`, `POST /_dg/api/<alias>`, `POST /_dg/track`
(`extensions/live-demos/server/gateway.ts`, routed from `serveDemoRequest`). Same origin
as the page, so **no CORS at all**. The demo is named by the Host header, never by the
path or the body, so one demo can never call another's actions. **The gateway never reads a DG
session**; the only cookie it reads is the demo's own `dg_v` visitor id. The SDK is public;
aliases are identifiers, not secrets.

Every call, in order: servable (live, unexpired, unpaused, kill off; drafts: the owner's
token, and the kill covers drafts too) → the action is in the release (drafts: in
`garden.actions.json` as it stands) → not switched off → body ≤ 16 KB → limits → the
database is **still inside the demo** (`demoOwnsDatabase`, every call) → run → `DemoEvent`.

**Actions are declared in a file**, `garden.actions.json` at the site root (never published
as a file). Publish resolves each action to a database id, a view id and **immutable column
keys** and freezes them into `DemoRelease.manifest.actions` (D36). Renaming a column
doesn't break a live demo; removing one answers 409 naming the field.

| Kind | Behaviour |
|---|---|
| `db.read` | All rows, a **shared saved view** (its filters and sorts), or `rows: "visitor"` (only the caller's own rows; none → an empty list, never all). Declared fields only; option **labels**, not ids; text through `stripPrivateText` (seam in `pnpm private:content:check`). `limit` ≤ 100 |
| `db.insert` | Strict per field: declared fields only (typos refused by name), no objects, no new select options, text ≤ 2,000 (long text ≤ 10,000), email/url validated. `createRows` + `writeCells`; rows stamped `draftedBy: "demo"`, `draftedByRef: <visitor>` (never counted as AI-drafted) |
| Readable / writable columns | text, longText, number, checkbox, date, select, multiSelect, status, url, email, phone (+ createdAt/updatedAt to read). Never: relation, person, contentLink, file, formula, rollup, lookup |
| `workflow` (was `n8n`, D44) | Runs a workflow item inside the demo through DG's own dispatcher (which can call n8n); callbacks into the garden off by default |
| `email` | **Resend**, through the same send module the notifications work introduces (`RESEND_API_KEY` / `EMAIL_FROM` already exist in production). The sender display name is per demo; the address is `@notetrellis.com` once that domain is verified in Resend (DKIM/SPF records go into Vercel DNS after P0 step 7). Recipient allowlist (default: the prospect's email domain), per-demo daily cap, a small "demo" footer |
| `sms` | Through n8n (no direct provider in L4) |
| `webhook` (inbound) | `/api/demo-gateway/<slug>/hooks/<name>` → a workflow **or database** inside the demo only; every hook has a signature verifier (§15.6) |
| `stripe` | Test-mode Checkout with the key from the demo's `.env`; **refuses any `sk_live_`/`rk_live_` key** on save and on every call |
| `vendor` | A declared call to a third-party API (HubSpot, Intercom, Salesforce, …) through a vendor profile: exact host, `URLPattern` path, declared inputs, the secret injected from the demo's `.env`, the response stripped to a declared shape, test accounts only (§15.3, §15.8) |
| `sign` | A short-lived identity proof for a vendor widget (Intercom JWT, HubSpot visitor token); the subject is the L6 demo session, never the request (§15.5) |
| `ai` | §7 |
| `login` | §8 |
| `track` (built in) | Custom events from `dg.track()`; page views need no SDK, because the host logs HTML requests itself |

**Abuse visibility (built in L3):** `consumeRateLimit` per visitor (IP hash, else the
`dg_v` cookie) per action per minute (read 60, insert 10), per demo per hour (3,000), track
120/min; 16 KB bodies; per-demo pause and global kill; an **owner email** (Resend,
`notifyOwnersInBackground`, at most one an hour per demo) when a demo is rate limited or its
errors spike (> 20 in 10 min). A **Demos overview** (Settings → Extensions → Live Demos)
lists every demo's 7-day calls, denials and limits, the busiest visitors and spend.
Vercel Firewall rules in front are an **owner dashboard step** (see L3).

**On/off switches** (`DemoPayload.settings.actionsDisabled`) apply to the live site at once
(D2): the instance that saved forgets its cache immediately; other instances within the
15-second slug cache.

---

## 7. AI in demos (and D5: transcripts)

- **The model call:** the owner's BYOK connection through the existing provider layer in
  `lib/domain/ai/`; the model chosen per demo; the **charter** is a note inside the demo
  (the existing charter path); streaming. **No tools into the garden** except its own
  `db.read` actions, so prompt injection can't reach further than the demo.
- **Budgets:** priced before and after with `pricing.ts`; per-demo and global daily
  budgets; when exhausted, a graceful "the demo assistant is resting" reply.
- **Transcripts reuse the existing chat storage (D5):** a prospect's chat is a
  `Conversation` owned by the demo's creator, with `demoId`, `visitorId` and
  `expiresAt = createdAt + 30 days`. Messages, rendering and persistence are all reused,
  and you read them in the demo's AI section with the normal chat renderer.
  *(As built, D51/D54: the model is the owner's "Live Demo Assistant" feature route, not
  chosen per demo, and transcripts show as plain bubbles in the Live Demo panel in the right sidebar; both
  upgrades are in the backlog.)*
  - **One predicate keeps them out of your own chat surfaces:** `isOwnerConversation`
    (`demoId IS NULL`), applied to the chat list, chat search, `garden_chats_search` /
    `garden_chat_read`, AI context and associations. Pinned by `demos:gateway:check`.
  - **Expiry cron:** a new daily `/api/cron/demo-sweep` in `vercel.json` (beside
    `purge-trash`) **hard-deletes** conversations past `expiresAt`. They are not your
    content, so they skip the trash. The same job prunes `DemoEvent` rows older than 90
    days and lapsed `DemoPreviewToken`s.
  - **Why reuse is right here:** a separate table would duplicate message storage,
    rendering and the AI SDK message format for no gain. The cost is one predicate at the
    chat seams, and that has a gate.

## 8. Fake logins

Demo users are **rows in a database inside the demo** (name, role, avatar, optional fixed
demo password, or click-to-sign-in as a persona). The gateway issues a short-lived demo
session scoped to that demo; the SDK offers `dg.login()` / `dg.user()` / `dg.logout()`.
Never real credentials. The login screen can be styled as the client's.

---

## 9. Phases

Each phase is one PR that ships alone and ends at a smoke-testable state. Static hosting
first, secrets last.

### P0 — Platform → thinketh.is, NoteTrellis → demo origin (§0)

Owner DNS steps + a rebrand PR + cutover. **L1 can't serve demos until step 7 (nameservers
+ wildcard) is done**, but L1 code can be built and tested locally in parallel (the host
branch keys off a setting, and local dev can use `*.localhost`).

### L0 — Spike (about 1 day, no merge)

- [ ] After P0 step 7: confirm the `*.notetrellis.com` wildcard certificate issues on Vercel.
- [ ] Throwaway host branch first in `proxy.ts` on a preview deployment; confirm
      `x.notetrellis.com/api/content/content/tree` and `/content` **don't** reach DG.
- [ ] Shape check: one real Claude Design artifact and one Claude Code mock. Do they use
      root-relative paths, CDN React or a build step? This decides whether L6's build step
      exists at all.

### L1 — The Live Demo content type, static publishing, expiry, views 🗄

- [ ] `extensions/live-demos/` scaffold (both registries), Settings section (demo origin,
      default expiry, bare slugs, global kill).
- [ ] `ContentType "demo"` + `DemoPayload` + `HOLDING_POLICY.demo = "holder"`, plus the
      trap-7 switch sweep.
- [ ] **Code** submenu (Code Snippet and HTML moved in) + the **New Live Demo** dialog
      with **Blank** and **A folder I already have**. The other starting points come in L2.
- [ ] `resolveDemoSiteRoot`; publish (§4.6) with preflight; releases + rollback.
- [ ] Host branch (§4.7) + draft preview tokens (§4.5) + view logging.
- [ ] Viewer (§4.4) + Live Demo sidebar tab (status, expiry, releases, views).
- [ ] Gate `pnpm demos:host:check` (mutation-tested): DG paths unreachable on the demo
      origin, expired/paused/unknown handling, draft tokens required and lapsing,
      `.env`/database/note items never published.
- Smoke: create a demo → draft preview in DG → publish → open on notetrellis.com → set
  expiry to the past → ended page → extend → live → roll back.

### L2 — Working on a demo with AI (revised 2026-12-06; design in §14)

L2 is now four phases. Desktop work never needs a sandbox; the cloud workspace exists for
**phone + toolchain demo + a command that has to run** (§14.1).

#### L2a — MCP demo tools (every AI, desktop or phone)
- [x] Path-based tools (§14.3): `garden_demo_files` (list by path), `garden_demo_read`,
      `garden_demo_search`, `garden_demo_edit` (exact-text patch, unique match, stale-write
      check), `garden_demo_write` (many files, create or replace by path),
      `garden_demo_delete`, `garden_demo_render` (draft screenshot + console errors + failed
      requests), `garden_demo_publish` (publish / unpublish / extend / status).
- [x] New grant `garden:demos` on the consent screen.
- [x] Server instructions + tool-result guidance generated from ONE source (§14.7),
      "desktop always preferred".
- [x] Gate `demos:tools:check` (mutation-tested).
- Built 2026-12-06. **Rendering (revised 2026-12-07):** DG ships NO browser library — `playwright-core` ran Vercel's build out of memory. Production renders via a Browserless service over HTTP (`DEMO_RENDER_URL`, `DEMO_RENDER_TOKEN`; home-server container); dev via `scripts/demo-render-local.mjs` as a child process; otherwise `garden_demo_check` (browser-free: missing files, broken links, title/viewport). Vercel Sandbox backend built 2026-12-07 (D26); `scripts/demo-render-local.mjs` replaced by `PLAYWRIGHT_RENDER_CODE` run with `node -e`.
- Smoke: Claude (MCP) creates a demo's files, patches one, renders the draft at phone
  width, reads a console error it introduced, fixes it, publishes.

#### L2b — Demos in Finder (desktop)
- [x] `demo` becomes a Finder kind (a folder); the floor (§14.4) in the File Provider
      extension AND the server sync endpoints; `.dgignore` (demos only, additive).
- [x] New text files inside a demo (UTF-8, < 1 MB) become **code items**; binaries stay
      file items (D17).
- [x] Per-demo file-count / size / burst limits (owner email at most hourly).
- [x] Keep Downloaded for toolchain demos (the feed's `keepDownloaded`; the extension maps it
      to `.downloadEagerlyAndKeepDownloaded`); "last changed from …" in the Live Demo tab
      (`DemoEvent` kind `change`, source finder / ai / garden / workspace, 60 s bursts
      coalesce).
- [x] A demo-into-demo move from Finder is refused by the move service (D24, #340).
- [x] Owner check (read 2026-12-08): the server answers 400 with the D24 message; the
      extension's `modifyItem` pulls and answers with the server's parent, so Finder **puts
      the folder back silently** — no message (File Provider has no channel for one). Smoke
      it; a notification from the Desktop app is the follow-up if the silent snap-back
      confuses.
- Built 2026-12-06, server-side only (the extension needs no change: refusals answer
  `excluded`, which it already keeps local). `demos:sync:smoke` 15/15; the existing
  `sync:writes:smoke` 60/60.

#### L2c — Releases from a build (desktop)
- [x] Toolchain mode per demo (suggested when a `package.json` with `build` appears).
- [x] Helper: `garden-fp --publish-demo <demo-id> <dir>`, `--locate <content-id>`; the
      Desktop app's **"Connect Claude Code"** step installs the `garden` CLI on PATH and the
      Digital Garden Claude Code plugin (skill + MCP) (§14.7).
- Built 2026-12-08 (D30–D32). Build upload = list → presigned PUTs → complete (server reads
  text back for the secret scan); the skill is generated from `ai-guidance.ts`
  (`demos:guidance:check`). swiftc + desktop tsc + `claude plugin validate` pass.
- Smoke: Connect Claude Code… → `garden status` in a new terminal → in Claude Code, build a
  Vite demo in its Finder folder → `garden publish-demo <id> ./dist` → the address serves it.

#### L2d — Cloud workspaces for phone sessions (Vercel Sandbox)
- [x] Lazy start on the first `garden_demo_run`; DG-orchestrated sync; draft host proxies
      to the sandbox behind a secret header (§14.5).
- [x] The cost wall (§14.6): ledger, $5/month ceiling, cleanup cron (GET), spend webhook.
- [x] Session status line in every tool result; first-start message for the user (§14.8).
- [x] `garden_demo_run` behind its own grant `garden:demos-run` on top of `garden:demos` (D16) —
      missed in #344, added 2026-12-08. Existing connectors must re-consent to run commands.
- Built 2026-12-08 (D33–D34), **default OFF** (Admin → Live Demos → Cloud workspaces).
  Not smoked live: whether `fs/write`'s tar creates parent folders, that port 3000's route
  comes back on resume, and Vite through the gate are the three things to watch.
  Owner setup: `DEMO_SPEND_WEBHOOK_SECRET` (Production) + a Vercel Spend Management webhook
  to `/api/live-demos/spend-webhook`; the cron needs the existing `CRON_SECRET`.
- Smoke: from the Claude phone app, add a dependency to a toolchain demo, build, view the
  draft, publish; leave it idle → it pauses; resume → the status line says so.

#### L2e — Dependency trust (new, §16)

Built 2026-12-09 with L4 part 1 (D47, D48).

- [x] Seed list and built-in denials in code; the signed list in `PlatformSetting`
      (`DEMO_DEPS_SIGNING_KEY`, fail closed); one writer; audit trail; owner emails
      (each approval, hourly pending, a failed-closed alert, the daily auto-accept digest
      from the workspace sweep).
- [x] Admin → Live Demos → **Dependencies**: requests with their signals (age, downloads,
      provenance, install scripts, OSV, look-alike warning), approve / deny with a reason,
      auto-accepts with *Undo*, revocation listing affected demos.
- [x] MCP tools `garden_dependency_request` / `garden_dependency_status`; the status line
      on every demo tool result; guidance from `ai-guidance.ts` (and the Claude Code skill).
      Chat tools wait until chat has demo tools (D48).
- [x] Enforcement: the managed block in the demo's `pnpm-workspace.yaml`; the cloud
      workspace deny-by-default with only the npm registry allowed; the check before each
      cloud command; the publish check (direct dependencies + locked versions' age;
      lockfile required for toolchain publish); CDN imports (V16).
- [x] Gate `pnpm demos:deps:check` (33 checks; 52 of 53 mutations caught, the survivor
      equivalent) and `pnpm demos:deps:smoke` (26, local database).
- Smoke: the AI asks for `chart.js` → the request appears with its signals → approve →
  the next tool result says so → publish passes; a look-alike name is flagged; an entry
  written straight into the database is ignored and the owner is emailed; a package
  published yesterday is refused at publish.

### L3 — Gateway core + SDK + abuse visibility 🗄

Built 2026-12-08 (D35–D39).

- [x] Gateway on the demo host + SDK (`dg.call`, `dg.track`); actions declared in
      `garden.actions.json`, frozen per release, switched on/off per action with no
      approvals (D2). Actions reach **only databases inside the demo**; "explicitly linked"
      outside resources are deferred (BACKLOG).
- [x] `db.read` (all rows / shared view / visitor's own; private-content seam) and
      `db.insert` (strict input, visitor-stamped rows).
- [x] Rate limits, pause/kill, owner email alerts, Demos overview. Firewall rules: owner
      step below.
- [x] **Demo databases** (owner's L3 ask): `garden_demo_data` (MCP, `garden:demos`) and the
      tab's Demo data section — `create` (plain columns, inside the demo), `clear`,
      `save-seed`, `reset` (to the seed), `delete` (trash). Every op but create is refused
      for any database not inside the demo (D37). Seeds: JSON in the owner's storage,
      ≤ 1,000 rows / 512 KB.
- [x] **Third-party scripts in drafts** (owner's L3 ask, client side): drafts run with a
      CSP that allows only the demo, inline code and the library CDNs, so a pasted
      HubSpot/Intercom/Salesforce tag is blocked until the demo's "Load third-party scripts
      in drafts" switch is on; published sites are unchanged (D38). Server-side
      integrations are L4+.
- [x] Gate `pnpm demos:gateway:check` (22 checks, 23/23 mutations caught) and live smoke
      `pnpm demos:gateway:smoke` (66 checks against the local database through
      `serveDemoRequest`; seeds skip without R2).
- [ ] **Owner:** a Vercel Firewall rate-limit rule on `/_dg/api/*` for the demo domain
      (e.g. 120 req/min per IP → deny 10 min); register `notetrellis.com` on the Public
      Suffix List (one demo can't set cookies for another; the gateway doesn't rely on it).
- Smoke (production): a lead form inserts into the demo's database; a list renders from a
  view; hammering trips the limit and appears in the overview; save seed → reset.

### L4 — Secrets and outbound actions 🗄

Part 1 built 2026-12-09 with L2e (D44–D48).

- [x] `ContentType "env"` (Code → Environment): encrypted `EnvPayload`, key/value form
      editor (never a Y.Doc), logged reveal, names-only egress predicate + gate
      `pnpm env:secrets:check` (search, AI reads, MCP, AI context, history, export, share,
      `/f/`, duplicate). `EnvPayload` never syncs to devices (`sync:check`).
- [x] Actions: `workflow` (replaces `n8n`, D44), `email` (Resend, shared send module,
      category `demo`, D46), inbound hooks, Stripe test mode through the `vendor` kind
      (live keys refused). `sms` waits for the SMS work (BACKLOG).
- [x] **Third-party services, part 1 (§15):** `.env` entries typed (`value` only here);
      vendor profile registry with `stripe`, `hubspot`, `intercom` (no `generic`, V13); the `vendor`
      action kind (§15.3); account probes + pins and Settings → *Test accounts I own*
      (§15.8); webhook verifiers (§15.6) and the hook → database target; per-profile kill
      switch (default on, D46); records tagged and listed for bulk delete (V9).
- [ ] Per-app vendor receivers for HubSpot and Intercom — deferred (D45).
- [x] Gate `pnpm demos:vendors:check` (mutation-tested, §10); `demos:gateway:smoke` covers
      `.env`, refusals and signed hooks locally.
- Smoke: form → workflow → email arrives through Resend; Stripe test checkout completes;
  `garden_read` on the `.env` shows names only; searching a secret value finds nothing.
  **Vendors:** a form creates a contact in a HubSpot developer test account, and the
  response carries only the declared fields; a `STANDARD` HubSpot token is refused on
  save; a Stripe webhook lands as a row in the demo's database, and a replayed copy
  doesn't.

### L4b — Vendor connections (new, §15.4 and §15.7)

- [ ] Half-day spike first (§15.10: HubSpot visitor identification on test accounts,
      ECA consent across orgs, Intercom workspace tell, Developer Edition hostname).
- [ ] `oauth` `.env` entries; Salesforce profile; client credentials for the owner's
      Developer Edition / scratch orgs; the prospect consent link (web server flow + PKCE,
      `oauth4webapi`), refresh under an advisory lock, production orgs revoked on connect;
      revocation and idle refresh in `demo-sweep`.
- [ ] Vendor preset catalog (§15.7), *Add integration ▸* in the Live Demo tab, MCP + chat
      tool `garden_demo_integrate` (names only, never values); Segment, Calendly and
      Zendesk profiles.
- Smoke: a demo connects to a scratch org with client credentials and lists
  opportunities through a fixed SOQL template; the consent link against a sandbox
  stores a rotating token; the same link against a production org is refused and the
  token revoked; the AI adds the Intercom preset and asks the owner for the secret.

### L5 — AI in demos 🗄

Built 2026-12-09 (D50–D54). Migration `20261210120000_live_demos_assistant`.

- [x] `ai` action + `dg.chat()` widget helper; charter; budgets; `Conversation` columns;
      `isOwnerConversation` predicate at the chat seams; `/api/cron/demo-sweep`.
      The predicate is `OWNER_CONVERSATION` (`lib/features/conversations/owner-scope.ts`),
      spread into every owner-side `prisma.conversation` query (chat list/read/search,
      associations, MCP chat tools, AI context, trash, admin AI runs, rename/duplicate).
- [x] V8 accepted: the assistant may call the demo's **read-only** actions (`db.read`, a
      `vendor` GET) as tools, run through the gateway's own runner (switches, fences,
      limits, events). Writes are refused when the actions file resolves.
- Built after review (2026-12-12): replies can be formatted (`dg.chat(…, { into })`, `dg.format()`; marked +
  DOMPurify served as `/_dg/format.js`, no images or raw HTML) — the chat UI itself is always the page's own;
  the *No build yet* page shows the exact command (`garden locate <id> --path`).
- Smoke: a chatbot demo answers from its charter; the transcript appears in the Live Demo panel in the right sidebar,
  **not** in your chat list or MCP chat search; the budget trips; the sweep deletes a
  backdated transcript.

### L6 — Fake logins, and a build step if L0 found a need

- [ ] `login` action + SDK helpers (§8).
- [ ] `sign` action + `dg.sign()` (§15.5): Intercom Messenger JWT (`jose`), legacy
      `user_hash` until 2027-01-31, HubSpot visitor token; subject from the demo session
      only; persona `user_id`s namespaced per demo.
- [ ] esbuild for multi-file JSX/TSX → static release files, **run in the cloud workspace
      or on the desktop, never on DG's server** (D40): bundling demo packages inside DG
      would be exactly the crossover §16 rules out.
- Smoke: sign in as a persona → the Intercom Messenger shows that persona's
  conversations; a request that names a different email gets the session's persona
  anyway.

### L7 — Graduation

- [ ] Move the demo host to its own Vercel project from this repo (trigger: the first
      abuse event or heavy traffic).
- [ ] Export: a demo → a starter repo on GitHub (SDK calls swapped for stubs, README
      listing the gateway actions that need real backends) for client handover. Secured
      hosting on your own servers happens only if the client's deliverables live there.
      `vendor` and `sign` actions export as stubs for the client's own server; the README
      lists the `.env` names, vendor profiles, webhook endpoints, and the test accounts
      to hand over or delete.

---

## 10. Gates added

| Gate | Phase | Pins |
|---|---|---|
| `demos:host:check` | L1 | Host allowlist, expiry/pause/kill per request, draft tokens, what never publishes |
| `demos:gateway:check` | L3 (+L5) | Actions file parsing, frozen releases, the order of checks, the inside-the-demo fence (gateway + data ops), strict input, visitor scope, SDK same-origin, draft CSP; **L5:** read-only tools only, the assistant's order of checks, both budgets and the reservation, the limits pinned to §7, the charter render run for real (private text gone, markdown not fences), `OWNER_CONVERSATION` at every owner chat query, the sweep's kinds, the switch default OFF (mutation-tested: 12/12) |
| `demos:format:check` | L5 | The committed `/_dg/format.js` bundle matches its source and RUNS in jsdom: chat markdown formats; images, scripts, frames, forms, styles, handlers and non-http(s) links are dropped; the SDK streams into an element as safe HTML and falls back to TEXT |
| `demos:gateway:smoke` (not in `build`; needs the local DB) | L3 (+L4, L5) | 115 end-to-end checks through `serveDemoRequest`; L5 drives `serveAssistant` with a mock model (no spend). Preloads `scripts/lib/tiptap-cjs-interop.mjs` so `tiptapToMarkdown` loads under tsx as it does in Next |
| `private:content:check` (extended) | L3 (+L5) | The `db.read` egress seam; the assistant's charter render (`assistant-prompt.ts`) |
| `env:secrets:check` | L4 | Names-only at every egress seam; live Stripe keys refused; **every profile's live key shapes refused; `oauth` entries names-only (L4b)** |
| `demos:vendors:check` | L4 (+L4b, L6) | Host and path outside the action refused; redirects refused; no action can name a host outside a vetted profile; responses stripped to the declared shape; the secret never in a response or log; production probes refuse per profile (fixtures); each verifier accepts the vendor's documented example and rejects a changed body, an old timestamp and a replay; per-app receivers route only to pinned demos; `sign` ignores a subject in the request |
| `containers:check` (existing) | L1 | `demo` classified as a holder |
| `demos:tools:check` (extended) | L2c/L2d | tar round-trip, toolchain settings, build claims, workspace policy, spend-webhook signature, the cron on GET, drafts never start a machine, `garden_demo_run` behind `garden:demos` |
| `demos:guidance:check` | L2c | The Claude Code skill matches `ai-guidance.ts` |
| `demos:deps:check` | L2e | One writer of the trust list; a bad signature fails closed to the seed; no MCP, chat or gateway path approves; non-registry specs refused; publish refuses untrusted direct dependencies and versions younger than the release age; auto-accept classes accept only what §16.5 allows (scope trust never matches a name prefix); look-alike names flagged; DG server code never installs or imports a demo package; cloud workspaces start deny-by-default |

All new gates go into `build` and `ci:gates` and are mutation-tested before merge.

## 11. Decisions (settled 2026-12-03 unless marked)

| # | Decision |
|---|---|
| D1 | Expiry lives on the Live Demo item (`DemoPayload.expiresAt`), created from + New → Code → Live Demo |
| D2 | No approval workflow. Actions are on/off presets per demo; safety comes from **demo-scoped resources**, limits and logs |
| D3 | AI may publish, unpublish and extend (logged as `publishedBy: ai`) |
| D4 | Drafts are visible only to their signed-in creator, through short-lived token hostnames on the demo origin (§4.5) |
| D5 | Prospect AI transcripts reuse `Conversation` with `demoId`/`expiresAt` (30 days), deleted by a daily cron |
| D6 | Slugs = chosen prefix + random suffix |
| D7 | Demo origin = `notetrellis.com` after the platform moves to `thinketh.is` |
| D8 | Email = Resend, shared with notifications |
| D9 | **Desktop always preferred.** Work from a desktop never uses a sandbox; the cloud workspace is for phone sessions (owner, 2026-12-06) |
| D10 | Build-free is the default; **toolchain mode** per demo. Source always lives in DG; a release is the source (build-free) or a build's output (toolchain). The modes can switch either way |
| D11 | Local builds publish through the **Desktop app's helper** (`garden-fp --publish-demo`), not an MCP upload (the MCP server can't read the Mac's disk) |
| D12 | MCP guidance says **desktop first**, and lives in tool results as well as server instructions; skill + MCP text generated from one source with a drift gate |
| D13 | A Digital Garden **Claude Code plugin** (skill + MCP config) installed and kept current by the Desktop app's "Connect Claude Code" step |
| D14 | Sync floor in code (`node_modules`, `.git`, `.env*`, build caches…) enforced by the extension AND the server; `.dgignore` only adds; refusal is **per file** ("stays on this Mac"), never the whole sync |
| D15 | Sandbox drafts are served through DG's **private draft host** (server-side proxy + secret header); the `*.vercel.run` address never reaches a browser or a chat |
| D16 | Cloud workspace: lazy start, **5-minute idle stop**, **2-hour session ceiling**, **1 running per user**, 2 vCPU, `sfo1`, a dedicated `dg-sandboxes` Vercel project, separate grant `garden:demos-run`; a second demo's start stops the first |
| D17 | Inside demos, new text files from Finder become **code items** (UTF-8, < 1 MB); binaries stay file items |
| D18 | Snapshots: keep the latest only, **expire 3 days after last use** (a return after that rebuilds in ~1–2 min, clearly announced) |
| D19 | **Hard wall: $5/month** sandbox ceiling enforced by DG (refuse starts + stop the running one), Vercel-side session timeouts, a GET cleanup cron, Spend Management as a **webhook tripwire only** (never "pause production") |
| D20 | Per-plan usage caps (e.g. per 5 hours) wait for billing (backlog) |
| D21 | Sessions are explained by the **tools**: a status line in every sandbox tool result and a first-start message the AI relays (§14.8) |
| D22 | Concurrent desktop/phone edits: automatic, DG is the source of truth; a file changed on both sides keeps **both copies** (Finder's convention) |
| D23 | Live reload through the proxy is later; on a phone, reload-on-save is enough |
| D24 | A demo never inside another demo, any route (create, move, Finder, duplicate) — built in #340 |
| D25 | No browser library inside DG. Rendering goes to a browser service over HTTP (Browserless on the home server now); a Vercel Sandbox backend comes next sprint behind an admin setting, **default off**; `garden_demo_check` is the always-available fallback (owner, 2026-12-07) |
| D26 | **Sandbox rendering, as built (2026-12-07):** Admin → Live Demos switch (`PlatformSetting`), default OFF; order Browserless → Sandbox → dev Playwright → browser-free check; one base `dg-render-base` (Chrome .deb + Playwright on Ubuntu 26.04; snapshot never expires) forked per render, non-persistent, 2-min Vercel-side timeout; every session in `SandboxUsage`; the $5 wall covers all sandbox purposes |
| D27 | **A website is a Live Demo** — one `DEMO_ROUTING_RULE` in the instructions and every tool that could take a web page; the live result of a page written outside a demo repeats it and diagnoses a stale client tool list (owner, 2026-12-07) |
| D28 | **A demo's files open as code** — html/code items get `CodeContentViewer` (CodeMirror 6), never the note editor; a demo page has no inline preview (relative CSS/JS only resolve on the draft host), it links to the demo instead (2026-12-07) |
| D29 | **Vercel Sandbox over REST, never the SDK** — `@vercel/sandbox`'s methods are Workflow steps; `withWorkflow` compiles them into DG's step route and the 8 GB builder runs out of memory (PR #343). `vercel-sandbox-api.ts` makes the 7 calls; `demos:tools:check` refuses the SDK coming back (2026-12-08) |
| D30 | **Toolchain mode is a per-demo setting** (`DemoPayload.settings`, no migration), offered when a top-level `package.json` has a build script. A toolchain demo publishes a BUILD only — `publishDemo` refuses its sources with both routes named; `dist/`, `build/`, `out/` never sync into the garden; Finder keeps the demo downloaded (2026-12-08) |
| D31 | **Desktop builds publish through the helper**, never as garden content: list → presigned PUTs to the release's own keys → complete. A signed token pins the file list; the server reads text back for the secret scan; nothing is written until preflight passes (2026-12-08) |
| D32 | **One guidance source reaches Claude Code** — the plugin's skill is generated from `ai-guidance.ts`; Connect Claude Code installs the `garden` CLI (a copy that finds the app by bundle id) and the plugin through `claude plugin` (2026-12-08) |
| D33 | **One persistent sandbox per demo** (`demo-<id>`, keep 1 snapshot, 3-day expiry, forked from `dg-toolchain-base`); one running session per user; idle 5 min / 2 h ceiling enforced by tool-time extensions + a 10-min cron; running sessions count against the $5 wall; Vercel's spend webhook switches all sandbox work off (2026-12-08) |
| D34 | **Opening a draft never starts a machine** — a toolchain draft proxies to a running dev server (gate secret added server-side) or shows the latest build with a "paused" bar; only `garden_demo_run` or the tab's Start button starts one (2026-12-08) |
| D35 | **The gateway is on the demo's own host** (`/_dg/sdk.js`, `/_dg/api/<alias>`, `/_dg/track`), not on the garden's origin: same-origin, no CORS, the demo named by the Host header only, no DG session ever read (2026-12-08) |
| D36 | **Actions are a file, frozen per release** — `garden.actions.json` at the site root (never published) resolves at publish to database/view ids and immutable column keys in `DemoRelease.manifest.actions`; drafts resolve it live. Data is live, actions are frozen (2026-12-08) |
| D37 | **Demo databases are ordinary garden databases inside the demo**, visible in the tree under it; `clear`/`reset`/`delete` exist only for databases inside a demo and are refused for any other, by MCP and UI alike. Linking outside resources is deferred (2026-12-08) |
| D38 | **Drafts block third-party scripts by default** (CSP: self, inline, library CDNs); a per-demo switch lifts it for drafts. Published sites keep the permissive CSP; server-side third-party integrations are L4+ (2026-12-08) |
| D39 | **Running commands is a separate grant** — `garden_demo_run` needs `garden:demos` **and** `garden:demos-run` (it spends money); existing connectors must be reconnected to get it (2026-12-08) |
| D40 | **The dependency trust list is for demos only, with zero crossover** — DG never installs, downloads, imports or runs a demo package; the cloud workspace reaches only the npm registry; nothing is shared with DG's own dependencies; L6's build step runs in the workspace or on the desktop, never on DG's server (§16.1; owner, 2026-12-08) |
| D41 | **Trust by name**, with a minimum release age and install scripts off unless the entry allows them; registry packages only; deny always wins; OSV-flagged malicious packages denied automatically; enforced in the demo's pnpm settings, before each cloud command and at publish (§16.2; owner, 2026-12-08) |
| D42 | **The list is an admin setting, secured:** seed and built-in denials in code; one writer behind `requireRole("owner")` and a fresh sign-in; entries signed with `DEMO_DEPS_SIGNING_KEY` and failing closed to the seed; audit trail and an email per approval; only a person approves (§16.4; owner, 2026-12-08) |
| D43 | **A dependency approval workflow is compatible with D2.** D2 covers prospects using a live demo at runtime; this is a build-time supply-chain decision that pauses the AI only on a new package (owner, 2026-12-08) |
| D44 | **`workflow` replaces the `n8n` action kind.** A demo action runs a workflow item INSIDE the demo through DG's own dispatcher; that workflow may call n8n. One kind for every workflow engine, and the fence (resources inside the demo only) stays in one place (2026-12-09) |
| D45 | **Per-app vendor receivers (HubSpot, Intercom) are deferred.** Their webhooks are signed per app, not per demo, so they need an app-registration store; until then the per-demo hook URL refuses those verifiers and the UI says "coming later" (2026-12-09) |
| D46 | **Demo email is its own `EmailCategory` (`demo`)**, and every outbound kill switch (email, Stripe, HubSpot, Intercom) **defaults ON**: off answers 503 at once. They are emergency brakes, not opt-ins; the paid sandbox switches stay default OFF (2026-12-09) |
| D47 | **"Fresh sign-in" = a session created in the last 30 minutes** (`Session.createdAt`, which renewals never move). The admin panel offers *Sign in again* through Google; the writer re-checks it, so a stolen older cookie can't change the list (2026-12-09) |
| D48 | **L2e details:** lockfiles are read as text with no YAML dependency (pnpm 9 and npm v2+; yarn/bun refused for a toolchain publish); a locked version whose publish time can't be confirmed BLOCKS; the registry's small metadata format is used first (`modified` older than 7 days proves every version old enough), the full document only for packages changed this week; a trusted name is never its own look-alike; chat dependency tools wait for chat demo tools (2026-12-09) |
| D49 | **The spend webhook trips at 100% only.** Vercel's `budget.reached` also fires at 50% and 75% (and every 100% step past the budget); those are left to Vercel's own notifications and DG's ledger emails. A body without a readable threshold still trips. The budget is a `dg-sandboxes` project budget of $5, matching D19 (2026-12-09) |
| D50 | **The demo assistant is off until the owner turns it on.** `liveDemos.assistant` defaults OFF (it spends the owner's money, unlike the D46 emergency brakes); `liveDemos.assistantDailyUsd` caps all assistants together (default $2/UTC day); each `ai` action has its own `dailyBudgetUsd` (0.05–5, default 1). Over a budget, off, unrouted or unpriced → a 200 "resting" reply, the reason logged for the owner (2026-12-09) |
| D51 | **The model is the owner's "Live Demo Assistant" feature route, primary model only** — no fallback chain mid-stream (a stream can't be replayed on a second model without double billing). A model with no price row can't be budgeted, so the assistant rests. A per-demo model choice is deferred (2026-12-09) |
| D52 | **The budget ledger is `DemoEvent.costUsd` (kind `ai`).** Before the model runs, the reply's worst case (every step resends the prompt + full output) is reserved under a per-owner advisory lock, global checked first; the actual cost replaces it after. Usage telemetry counts demo spend on purpose — it is the owner's money (2026-12-09) |
| D53 | **The charter is a note inside the demo, read live and fenced on every call**; private text and comment anchors are stripped before it becomes markdown (a private-content seam). A conversation belongs to the visitor cookie that started it; anyone else naming it gets a new one (2026-12-09) |
| D54 | **Transcripts are the owner's, never in their chat surfaces.** `OWNER_CONVERSATION` (`demoId: null`) is spread into every owner-side conversation query, admin AI runs and trash included; the Live Demo tab reads them as plain bubbles (the full chat renderer is deferred). The daily sweep hard-deletes expired transcripts and prunes only LOG event kinds older than 90 days — `record`/`change` stay (2026-12-09) |
| Open | §4 interface details (dialog wording, viewer layout, what the tree shows) — owner refinement |
| Open | Do support items (databases, workflows) appear in the publish preview's "not published" list, or stay silent? |
| V1 ✓ | **One generic `vendor` action kind** with per-vendor profiles (host, auth, key shapes, probe, verifiers) as data, rather than a kind per vendor. Recommended (§15.3) |
| V2 ✓ | **No production vendor account ever**, for any vendor: live key shapes refused, an account probe pins each credential, an unclassifiable account passes only if it is on the owner's *Test accounts I own* list, and production never passes even when listed (§15.8) |
| V3 ✓ | "Your real tools" means **a test account the owner mirrors to look like the prospect's**, or **the prospect's own sandbox by consent**, never their production account (§15.8) |
| V4 ✓ | `vendor` methods: GET, POST, PATCH, PUT on declared paths; **no DELETE** in v1 |
| V5 ✓ | Salesforce: **client credentials** for the owner's Developer Edition / scratch orgs; **web server flow + PKCE** consent link for a prospect's sandbox; tokens in the demo's `.env` as `oauth` entries; prospect tokens revoked 7 days after the demo expires (§15.4) |
| V6 ✓ | Per-app webhooks (HubSpot, Intercom) go to **one receiver per vendor app**, routed by account id to the demos pinned to that account; other vendors get a URL per demo (§15.6) |
| V7 ✓ | The `sign` subject comes **only from the L6 demo session** (or the anonymous visitor before L6), never from the request; `user_id`s namespaced per demo (§15.5) |
| V8 ✓ | The L5 demo assistant may call the demo's **read-only** `vendor` actions as tools (today it may use only `db.read`) |
| V9 ✓ | Records a demo creates in a vendor test account are **tagged `dg_demo=<slug>`** where the vendor allows it and **listed for bulk delete** in the Demos overview; nothing is deleted automatically (owner, 2026-12-08) |
| V10 ✓ | The AI may add presets and create `.env` **names**, but **never reads or writes values**; the owner fills them in the form editor (§15.7) |
| V11 ✓ | The owner may keep one `Vendors/.env` of test-account keys **outside** demos and link it in; a prospect's credentials always live inside that prospect's demo (§15.3) |
| V12 ✓ | **Stripe over REST, no `stripe` SDK** — checkout calls are plain `fetch`, and the webhook check is hand-written in `node:crypto`, as D29 did for Vercel Sandbox (§15.11; owner, 2026-12-08) |
| V13 ✓ | **No `generic` vendor profile in v1.** Every host comes from a vetted profile, so DG needs no private-address protection yet; `generic` returns only with a connect-time address check (§15.3; owner, 2026-12-08) |
| V14 ✓ | `jose` added directly in L6, `oauth4webapi` in L4b (§15.11; owner, 2026-12-08) |
| V15 ✓ | Hand-written HMAC webhook checks in `node:crypto`, each pinned to the vendor's documented example (§15.11; owner, 2026-12-08) |
| V16 ✓ | CDN imports in build-free pages are checked at publish against the same list and release age; unpinned URLs warn in v1 (§16.7; owner, 2026-12-08) |
| V17 ✓ | Minimum release age **7 days** (§16.2; owner, 2026-12-08) |
| V18 ✓ | The auto-accept classes of §16.5: `@types/*`, the ★ scopes, and the metadata bar (≥ 2 years old, ≥ 1 M weekly downloads, provenance, no install scripts, no malicious or open high/critical advisory, not a look-alike name) (owner, 2026-12-08) |

## 12. Out of scope

Per-demo custom domains · real authentication in demos · live payments · production
vendor accounts, the prospect's included (§15.8) · server code that
runs per demo (shape-3 apps graduate to their own deployment) · cross-demo isolation ·
tenant subdomains on thinketh.is.

## 13. Estimates (rough, one developer + agent)

P0 1 day (+ DNS propagation) · L0 1 day · L1 6–8 days · L2 3 days · L2e 3–4 days · L3 4–5 days · L4 6–8 days
(4–5 + §15 part 1) · L4b 4–5 days (+ a half-day spike) · L5 3–3.5 days · L6 3–5 days ·
L7 2.5–3.5 days. A HubSpot + Intercom pitch needs L4 + L6; Salesforce also needs L4b. **P0 + L1 + L2 make pitching possible**: static or
AI-generated mocks on notetrellis.com, with drafts, expiry and view tracking.

## 14. Working on a demo with AI (decided 2026-12-05/06)

### 14.1 Who works where
| You're on | Demo | How the AI works | Sandbox |
|---|---|---|---|
| Desktop (Mac) | any | Claude Code edits the demo's Finder folder; local npm, dev server, Playwright; saves sync to DG; local builds publish through the helper | **never** |
| Phone | build-free (default) | MCP tools; DG renders the draft for the AI to see | no |
| Phone | toolchain | MCP tools + `garden_demo_run`; the cloud workspace starts when a command first needs one | on demand |

DG never detects the device: the desktop AI runs commands locally and never calls
`garden_demo_run`, so the sandbox only starts when a command must run and no machine is
available.

### 14.2 Source and release
Every demo has **source** (garden items, always synced, always editable by any AI) and
**releases** (immutable snapshots the address serves). Build-free: a release is the
source. Toolchain: a release is a build's `dist/`, uploaded by the helper (desktop) or by
the cloud workspace (phone). Build output never syncs as garden content.

### 14.3 MCP demo tools (L2a)
Path-based, so the AI sees "files in a folder" whether it is on a desktop or a phone, and
never needs item ids or the code-item/file-item distinction. Patch edits follow Claude
Code's `Edit`: exact text, must be unique, refused when the file changed since it was read
(`expectUpdatedAt`). `garden_demo_render` drives a headless browser against a fresh
one-time draft address (desktop / tablet / phone width) and returns a screenshot, console
errors and failed requests: the AI's "see" step, without which it writes blind.

### 14.4 Finder (L2b)
- **Floor (code, both ends):** `node_modules`, `.git`, `.env*`, `.next`, `.vercel`, `.turbo`,
  `.cache`, `__pycache__` and similar never sync, from any folder. A `!` line in
  `.dgignore` can't un-ignore them (shown as "can't un-ignore").
- **`.dgignore`** (demo root, a normal file) adds patterns; toolchain defaults `dist/`,
  `build/`, `out/`.
- **Limits:** per-demo file count, total size and new-file burst; over the limit, new files
  stay on the Mac and the owner gets an email.
- **Code items:** new UTF-8 text files < 1 MB inside a demo become code items (editable in
  DG, searchable, patchable remotely, scanned for secrets at publish).

### 14.5 Cloud workspace (L2d)
- **DG drives the sandbox from outside** (Sandbox SDK); the VM holds no DG credential.
  Before each command DG pushes changed garden files in; after it, DG pulls changed files
  back through **the same ingestion path Finder uses** (floor, `.dgignore`, limits, secret
  scan all apply). `node_modules` lives only in the sandbox snapshot.
- **Draft host proxy:** while a session runs, `draft-<token>.<origin>` forwards to the
  sandbox's port server-side; a small gate on that port answers only requests carrying
  DG's secret header. When no session runs, the draft shows the last stored build plus a
  "Cloud session paused — resume?" bar; opening a draft never starts a paid machine.
- **Snapshots:** persistent sandbox per demo (`demo-<id>`), `keepLastSnapshots: 1`,
  expiration 3 days. A base sandbox with Vite/React/Tailwind preinstalled is forked for new
  toolchain demos.
- **Secrets** (with L4's `.env`) are injected by the sandbox network policy, never written
  into the VM.

### 14.6 The cost wall
Pricing (Vercel docs, 2026-12-06, Pro, `iad1`): memory $0.0212/GB-h **including idle**
(1-minute minimum), active CPU $0.128/h, snapshot storage $0.08/GB-month, creations
$0.60/M, network included; no stop/resume fee. Idle memory (~$0.0014/min at 4 GB) passes a
resume's cost after ~2 minutes, so stopping fast is always cheaper.

Layers, so no single failure (DG crashing included) leaves a machine running:
1. Vercel-side session timeout (~10 min, extended only while tools are active) + 2-hour ceiling.
2. Fixed by construction: 1 running per user, 2 vCPU, one snapshot per demo.
3. DG ledger (per-session CPU/network from `stop()`, per-minute estimate while running):
   **$5/month** → refuse starts, stop the running session, email the owner; email at 50%.
4. Cleanup cron every 10 min (**must answer GET** — Vercel crons send GET): stop sessions
   with no recent DG activity, delete snapshots of deleted demos.
5. Vercel Spend Management budget with a **webhook only** → DG switches sandbox starts off
   at **100%** of the budget (D49). Scope it to the `dg-sandboxes` **project**: Vercel's
   product scopes split Sandbox into separate line items (CPU, memory, creations, transfer).
   Its "pause production" option would take DG and every demo offline, so it stays off.

### 14.7 Guidance that reaches the AI
- Server instructions (every MCP client): *Live Demos: always work on the user's desktop
  when you can run commands there… use the `garden_demo_*` tools and the cloud workspace
  only when no desktop is available.*
- Tool results (where the AI acts): reading a demo, or publishing a toolchain demo with no
  build, returns "How to work on this demo": `garden --status` → local folder path →
  `npm run build` → `garden publish-demo <id> ./dist`, else `garden_demo_run`.
- Helper additions: `--publish-demo <id> <dir>`, `--locate <content-id>`; the Desktop app
  installs a `garden` command on PATH (survives the Thinketh app rename).
- One source generates the server text, the tool-result block and the Claude Code skill;
  a `*:check` gate fails on drift. The Desktop app installs and updates the Digital Garden
  Claude Code plugin.

### 14.8 Sessions the user understands
Every sandbox tool result starts with a status line, e.g.
`Cloud session: running · pauses after 5 idle min · max 2 h · files saved to DG after
every step · packages cached 3 days`. The first start returns a message the AI relays:
work is saved to the garden after every change; the workspace pauses when idle and runs
up to 2 hours at a time; resuming takes seconds; after 3 days unused it rebuilds in about
1–2 minutes. The Live Demo tab shows the same state and this month's spend.

## 15. Third-party services (drafted 2026-12-08; V1–V11 accepted by the owner 2026-12-08)

The pitch this serves: *"this is your product, wired to your real tools."* The prospect's
HubSpot gets the lead, their Intercom greets the signed-in user, their Salesforce shows the
opportunity. HubSpot, Intercom and Salesforce come first; Segment, Calendly, Zendesk and
Stripe beyond test checkout follow the same pattern.

**What §15 builds on (settled, not reopened):** demos are static sites on
`*.notetrellis.com`; the gateway (§6, L3) runs named per-demo actions, is CORS-limited to
the demo origin, never reads garden cookies, and treats slug and alias as public. Safety
comes from demo-scoped resources, on/off presets with no approvals (D2), limits and logs.
Vendor snippets already load (the host's CSP allows any script source); L3 blocks
third-party scripts on draft hosts unless the demo opts in; notetrellis.com goes on the
Public Suffix List, so vendor cookies can't cross demos. L4's `.env` values never leave the
server (names-only egress, `env:secrets:check`). Sandboxes are REST-only (D29) and the $5
wall (D19) is untouched: nothing in §15 starts a machine.

### 15.1 The layers of an integration

Every vendor setup is a mix of the same layers. Use the cheapest one that works.

| Layer | What runs, where | Secret? | Phase |
|---|---|---|---|
| 1. In-page snippet | The vendor's script with a **public** id (HubSpot hub id, Intercom `app_id`, Segment write key, a Calendly embed) | No | Works today; L3 draft rule |
| 2. Outbound call | A `vendor` action: the gateway calls the vendor's API with a secret from the demo's `.env` (§15.3) | Yes | L4 |
| 3. Identity signing | A `sign` action: the gateway returns a short-lived proof of who the demo user is (§15.5) | Yes | L6 |
| 4. Inbound webhook | Vendor → `/hooks/<name>` → verified → a database or workflow **inside the demo** (§15.6) | Signing secret | L4 |
| 5. Connection | A credential that isn't a static key (Salesforce OAuth), kept as a typed entry in the same `.env` (§15.4) | Yes | L4b |

A lead form that posts to HubSpot's unauthenticated Forms endpoint is layer 1 alone: no
gateway, no secret, nothing to abuse but a test account's form.

### 15.2 Inventory

Bracketed numbers are the sources at the end of §15 (official docs, read 2026-12-08).

| Need | HubSpot | Intercom | Salesforce |
|---|---|---|---|
| **Public, safe in the page** | Hub id in the tracking code; form GUIDs. `POST api.hsforms.com/submissions/v3/integration/submit/{portalId}/{formGuid}` is unauthenticated and CORS-enabled; fields must exist on the form; no sensitive-data properties [1] | `app_id` (workspace id) in the Messenger boot. The workspace's **trusted domains** must list the host, or the Messenger answers 403; one leading wildcard allowed (`*.notetrellis.com`) [7] | Nothing the presets rely on. (Web-to-Lead posts an org id without auth; not checked against current docs) |
| **Server-side secret** | Static access token of an app installed in a test account (project apps: *Test installs → Show*; legacy private apps: *Auth* tab), sent as `Bearer`. Developer API keys don't work on test accounts [2][3] | Access token of a private app (Developer Hub → Configure → Authentication), regenerated per workspace [8] | No static API key. An **External Client App** (ECA) gives a consumer key + secret [11] |
| **OAuth** | Not needed for accounts you own. Only if a prospect installs your app in their portal (later) | Not needed for private apps | Required. **Client credentials** (key + secret → token as a named integration user; no refresh token) [12]; **JWT bearer** (X.509 cert, pre-approved, no refresh token) [13]; **web server flow**: PKCE required, refresh-token rotation and a 30-day idle TTL enforced on ECAs created from July 2026; two parallel refreshes with one token fail [14] |
| **Identity signing** | **Visitor Identification:** the server posts the visitor's email to `/visitor-identification/v3/tokens/create` and gets a token valid 12 h; the page sets `hsConversationsSettings.identificationEmail/Token`. Professional/Enterprise only. A vendor-minted token, not an HMAC [4] | **Messenger Security (JWT):** HS256 signed with the web Messenger secret; `user_id` required, `exp` recommended; passed as `intercom_user_jwt`. An invalid JWT stops the Messenger loading. `user_hash` (HMAC-SHA256) is deprecated; Messenger Security becomes required for all workspaces on **2027-01-31** [9] | None for these demos (Embedded Messaging has its own; out of scope) |
| **Webhooks back into the demo** | App webhooks: `X-HubSpot-Signature-v3` = base64 HMAC-SHA256 (client secret) of method + URI + raw body + `X-HubSpot-Request-Timestamp`; reject older than 5 min [5]. **One URL per app**, not per account | `X-Hub-Signature: sha1=` hex HMAC-SHA1 of the raw body with the app's client secret; no timestamp [10]. **One URL per app** | No signed generic webhook. A Flow **HTTP Callout** posts JSON to any URL, with auth from a Named Credential (headers can't be set per call); Outbound Messages are SOAP; Change Data Capture needs a Pub/Sub subscriber [15] |
| **Test account** | Developer test accounts: up to 10, expire after 90 days without API calls. Development sandboxes need Enterprise [6] | Free development workspaces, US region only (EU/AU develop in a paid workspace) [8] | Developer Edition: free, kept while you log in [16]; scratch orgs from a Dev Hub in Developer Edition [17]; sandboxes |
| **Production tell** | `GET /account-info/2026-09/details` → `accountType`: `STANDARD`, `DEVELOPER_TEST`, `SANDBOX`, `APP_DEVELOPER` [6] | **None found.** Pin the workspace id; allow only listed workspaces (§15.8) | My Domain host: `*.develop.`, `*.scratch.`, `*--<name>.sandbox.my.salesforce.com` [18]; then `SELECT IsSandbox, OrganizationType FROM Organization` [19] |

The next four follow the same pattern and need no new design:

| Vendor | In the page | Server-side | Webhooks back | Test / production tell |
|---|---|---|---|---|
| Segment | Write key in analytics.js (public by design) | HTTP Tracking API with the write key [20] | Source functions receive webhooks (`onRequest`); the Webhooks destination posts events to a URL [21] | No test mode: a source per demo, workspace pinned and listed |
| Calendly | Embed, no key | Personal access token or OAuth | `Calendly-Webhook-Signature: t=…,v1=…` = hex HMAC-SHA256 of `"<t>." + raw body`; reject older than 180 s [22] | No sandbox: a dedicated demo account, pinned and listed |
| Zendesk | Web Widget key | API token | `X-Zendesk-Webhook-Signature` = base64 HMAC-SHA256 of timestamp + body, with `…-Signature-Timestamp` [23] | Trial or sandbox; subdomain pinned and listed |
| Stripe (beyond checkout) | `pk_test_` | **`rk_test_` preferred** (restricted key) | `Stripe-Signature`, verified in `node:crypto` against Stripe's documented scheme (V12) [25] | Stripe sandboxes; the key prefix is the tell (`_test_` / `_live_`) [24] |

### 15.3 The outbound action: one `vendor` kind with vendor profiles

**Recommendation: one generic action kind, `vendor`. What differs per vendor lives in a
vendor *profile*: data, plus at most a probe and a verifier.** (V1)

- The safety work is the same for every vendor: a host allowlist, path matching, input
  slots, secret injection, stripping the response, caps and logging. Built once, it has one
  set of bugs and one gate matrix. Per-vendor kinds would copy that code, or share it, and
  shared code is a profile under another name.
- Vendors differ in a few declarative ways: host, auth scheme, how to tell production, how
  they sign webhooks, what their keys look like. That fits a profile, not a kind.
- A **`generic`** profile could cover the long tail (any HTTPS API with a bearer or header
  key) under the same rules. **Not in v1 (V13):** until then every host comes from a vetted
  profile, and a new vendor is a new profile file.

**Vendor profile** (`extensions/live-demos/lib/vendors/<id>.ts`, one file per vendor, an
exhaustive registry like `HOLDING_POLICY`):

| Field | HubSpot example |
|---|---|
| `id` | `hubspot` |
| `hosts` | `api.hubapi.com`, exact. Salesforce's host comes from its connection and must be one of the sandbox / scratch / develop partitions |
| `auth` | `bearer` · `basic` · `header:<name>` · `connection` (OAuth, §15.4) |
| `keyShapes` | live and test patterns for `.env` save and publish preflight (Stripe's are documented; HubSpot's `pat-<region>-…` is observed, not documented) |
| `probe` | `GET /account-info/2026-09/details` → `{ accountId, kind: test / sandbox / production / unknown }` |
| `verifiers` | `hubspot-v3` (§15.6) |
| `presets` | §15.7 |

**`vendor` action config** (`DemoAction.config` for kind `vendor`):

| Field | Rule |
|---|---|
| `profile` | A registered profile id |
| `secret` | The **name** of an entry in a `.env` inside the demo or linked into it. Never a value |
| `method` | GET, POST, PATCH or PUT. **No DELETE in v1** (V4) |
| `path` | A WHATWG **`URLPattern`** pathname (`/crm/v3/objects/contacts/:id`; a global in Node 24). The host never comes from the page |
| `input` | Declared fields with types and max lengths, validated with zod like the rest of the gateway. They fill `:params`, named query keys or body slots. An undeclared field → 400 |
| `body` | A JSON template whose leaves are literals or `{input.x}`. Fixed fields the page can't override, e.g. a `dg_demo = <slug>` source property where the vendor has one |
| `response` | The **allowed output shape**: a zod object built from the declared fields and parsed in zod's default *strip* mode, so anything undeclared is dropped. Vendor headers never pass through |
| `limits` | Per visitor (`consumeRateLimit`), a **per-demo daily cap** (default 200 calls), and a per-vendor-account daily cap shared by every demo pinned to that account (§15.9) |

**Running a call:** resolve the demo, action and profile → read the `.env` entry
server-side → check the account pin (§15.8) → build the URL from the profile host and the
filled pattern → `fetch` with `redirect: "manual"` (a redirect is an error), a 10 s
timeout, a 64 KB request cap and a 512 KB response cap → strip the response → log a
`DemoEvent` with the alias, method, **path pattern (not the filled values)**, vendor
status and latency. The log never holds the body or the secret. A vendor's error text is
never passed to the page verbatim: the page gets `{ ok: false, status, code }`, and the
logged copy is scrubbed of the secret first, because error bodies can echo a token.

**When `generic` arrives (after v1):** the owner types the host; HTTPS only; DG and
notetrellis.com hosts refused; addresses in private or reserved ranges refused **at connect
time** (Node's `net.BlockList`), not only when the host is first resolved.

**How it stays inside L3's rules:** the resource an action reaches is an `.env` **entry**.
`targetId` is an `.env` item inside the demo, or one linked in the sidebar like any outside
resource. The owner may keep one `Vendors/.env` holding their test-account keys and link
it into each demo, rather than copying keys around (principle 1; V11). A prospect's own
credentials always live inside that prospect's demo. Presets switch on and off with no
approvals (D2). Slug and alias stay public. The worst a stranger can do is run the
declared call with declared inputs, within caps, against a test account.

### 15.4 OAuth vendors (Salesforce)

**Where tokens live: in the demo's `.env`, as a typed entry.** No new table or content
type. The encrypted JSON in `EnvPayload` gets two entry kinds: `value` (L4's key = value)
and `oauth` (`flow`, `clientId`, `clientSecret?`, `instanceUrl`, `orgId`,
`refreshToken?`, `accessToken`, `expiresAt`, account pin). Names-only egress already covers
it: AI, search and export see `SALESFORCE · oauth · scratch org · 00D…`, never a token. No
schema change: `names` stays `text[]` and the ciphertext stays JSON. The `.env` inside the
demo already holds its credentials, so this adds no new structure (principle 1).

**Which flow depends on whose org it is:**

| Org | Flow | Who consents | What is stored |
|---|---|---|---|
| The owner's Developer Edition or scratch org (**default**) | **Client credentials** on an ECA in that org, running as an integration user with a minimal permission set | The owner, once, in Salesforce Setup | Consumer key + secret; a cached access token. No refresh token exists |
| The prospect's sandbox (when they ask for "our org") | **Web server flow + PKCE**, login host `test.salesforce.com` | The prospect's admin, through a one-time consent link from the Live Demo tab | Refresh token (rotating) + access token |
| Any production org, the owner's included | **Refused** | n/a | The token is revoked at once; nothing is stored |

- **Consent link:** DG mints a `state` bound to (demo, `.env` item, entry name, PKCE
  verifier), single-use, valid 30 minutes. The callback is on DG's platform host, never the
  demo origin, so a token never touches a page. The callback runs the probe (§15.8) before
  storing anything. A production org gets its token revoked
  (`/services/oauth2/revoke`) and the page says *"This is a production org. Live Demos
  only connect sandboxes."*
- **Refresh:** an access token within 5 minutes of expiry is refreshed on use, under a
  Postgres advisory lock on the `.env` item, because with rotation a second parallel
  refresh revokes the chain [14]. The new refresh token is written in the same transaction.
  `invalid_grant` marks the entry *Reconnect* in the Live Demo tab; calls answer
  `503 vendor_disconnected`, logged. The daily `demo-sweep` refreshes prospect entries of
  live demos so the 30-day idle TTL can't lapse on a quiet demo.
- **Ending:** prospect tokens are revoked 7 days after their demo expires (V5). The
  owner's client-credentials entries stay.
- **Libraries:** `oauth4webapi` (panva; no dependencies, a certified OAuth/OIDC client)
  for PKCE, code exchange, refresh and client credentials; `jose` for a JWT-bearer
  assertion if a certificate flow is ever needed, and for Intercom JWTs (§15.5). Not
  `jsforce`: it is large and brings its own token handling, which we'd have to work
  around. The REST API is plain `fetch`.
- **Considered and not chosen: Vercel Connect.** It stores and refreshes provider tokens,
  Salesforce included. But its connectors are team-level objects, created and attached to
  a project by CLI or dashboard. A credential there sits outside the demo, so the demo
  would stop being its own permission boundary, and the owner would keep a second
  structure beside the garden. Worth another look for the owner's *own* integrations, not
  for prospects'.

### 15.5 Identity signing: the `sign` action

`sign` returns a short-lived proof of who the demo user is, for vendor widgets that need
one. (V7)

- **The subject never comes from the page.** It is the persona row of the L6 demo session
  (id, name, email). Before L6 the only subject is the anonymous `demo-<slug>-<visitorId>`.
  A `sign` that took an email from the request would let anyone open any person's Messenger
  history in that workspace.
- **`user_id`s are namespaced per demo** (`demo-<slug>-<personaId>`), so two demos that
  share a test workspace never share a person.
- **Persona emails** are demo addresses from the L6 rows, never a real prospect's address
  unless the owner put it in the row.

| Vendor | `sign` returns | How |
|---|---|---|
| Intercom | `intercom_user_jwt`: HS256, `user_id`, `email`, `name`, `exp` = 1 h | `jose` `SignJWT`; key = `.env` entry `INTERCOM_MESSENGER_SECRET` |
| Intercom, legacy | `user_hash` = hex HMAC-SHA256 of `user_id` | `node:crypto`. Offered only to a workspace not yet on JWT; removed after 2027-01-31 |
| HubSpot | `identificationEmail` + `identificationToken` | A fixed `vendor` call to Visitor Identification, cached 12 h per (demo, persona) [4] |

The SDK gains `dg.sign("<alias>")`; the preset snippet passes the result to
`Intercom('boot', …)` or `hsConversationsSettings`.

### 15.6 Inbound webhooks from vendors

L4's inbound `webhook` (`/api/demo-gateway/<slug>/hooks/<name>` → a workflow inside the
demo) gains **verifiers** and a second target: **a database inside the demo** (a field
mapping; rows marked demo-written, as `db.insert` does).

Rules for every verifier:

1. Read the **raw body** (`await request.text()`) before parsing. HubSpot and Calendly
   both warn that re-serialised JSON breaks the signature [5][22].
2. Compare in constant time (`crypto.timingSafeEqual` on equal-length buffers).
3. Apply the vendor's own timestamp window, then **dedupe on the vendor's event id**
   (an optional `dedupeKey` on `DemoEvent`, unique per demo; no new table), so retries and
   replays write once.
4. The signing secret is an `.env` entry name. A hook with no verifier can't be saved.
5. Verify before anything else reads the payload. A failure → 401 and a `DemoEvent` with
   outcome `denied`, reason `signature`.

| Verifier | Vendor | Check | Built with |
|---|---|---|---|
| `hubspot-v3` | HubSpot | HMAC-SHA256 of method + URI + body + timestamp, base64, ≤ 5 min [5] | `node:crypto`. The URI is DG's public URL as registered with HubSpot, not `request.url` behind the proxy |
| `intercom-sha1` | Intercom | `sha1=` HMAC-SHA1 of the body [10]. No timestamp, so the event-id dedupe is the replay guard | `node:crypto` |
| `stripe` | Stripe | `Stripe-Signature`: HMAC-SHA256 (`whsec_` secret) of `"<t>." + body`, ≤ 5 min [25] | `node:crypto` (V12: no SDK) |
| `calendly` | Calendly | `t` / `v1`, ≤ 180 s [22] | `node:crypto` |
| `zendesk` | Zendesk | base64 HMAC-SHA256 of timestamp + body [23] | `node:crypto` |
| `standard-webhooks` | Svix-format senders | `webhook-id` / `-timestamp` / `-signature` | `standardwebhooks`: the scheme Resend's `webhooks.verify` already checks in `app/api/email/webhook/route.ts` |
| `shared-header` | Salesforce Flow HTTP Callout (a Named Credential's custom header), Segment's Webhooks destination, n8n | A header equals an `.env` secret | `node:crypto`. The weakest verifier, offered only where the vendor can't sign |

Five verifiers use `node:crypto` directly because each is about ten lines (V15). The vendors'
official helpers, where they exist, come bundled in full API clients. The gate checks each
verifier against the vendor's documented example.

**Webhooks that are per app (HubSpot, Intercom).** These vendors send every event for an
app to one URL, whichever account it came from, so a per-demo URL can't be registered.
Instead there is one **vendor receiver** per profile:
`/api/demo-gateway/_vendor/<profile>/<appId>`. It verifies the event once, reads the
account id (HubSpot `portalId`, Intercom `app_id`), and routes the event to the live demos
whose `.env` entry is pinned to that account (§15.8). Nothing reaches a demo that isn't
pinned to that account. Events for unknown accounts are dropped and counted. Stripe,
Calendly, Zendesk and Salesforce Flows register a URL per demo. (V6)

### 15.7 Vendor presets (the gating ladder)

1. **Templates first: yes.** A preset is a template. It adds ordinary files and `.env`
   **names** to the demo, plus L3-style action presets that stay **off** until their
   secrets are filled and the probe passes. The files are the demo's own children: the
   owner or the AI edits `vendors/intercom.js` like any other file, so there is no hidden
   configuration (principle 1). Public ids are asked for when the preset is added and are
   written straight into the snippet file, because they are public.
2. **No new block.** None of this is TipTap content.
3. **No new extension.** Profiles and presets live in `extensions/live-demos/lib/vendors/`.

| Preset | Layers | Adds |
|---|---|---|
| HubSpot · Lead form | 1 | `vendors/hubspot-form.js` posting to the Forms endpoint; no `.env` |
| HubSpot · CRM + chat | 1, 2, 3, 4 | Tracking + chat snippet; `.env` names `HUBSPOT_TOKEN`, `HUBSPOT_CLIENT_SECRET`; actions `hubspot.contact.create` (POST `/crm/v3/objects/contacts`), `hubspot.deals.list` (GET, stripped); `sign` `hubspot.identify`; hook → a *HubSpot events* database |
| Intercom · Messenger | 1, 2, 3, 4 | Messenger snippet with `dg.sign`; `.env` `INTERCOM_TOKEN`, `INTERCOM_MESSENGER_SECRET`, `INTERCOM_CLIENT_SECRET`; actions `intercom.contact.create`, `intercom.conversation.create`; hook → *Conversations* database |
| Salesforce · Leads & opportunities | 2, 4, 5 | `.env` `oauth` entry; actions `sf.lead.create` (POST `/services/data/<v>/sobjects/Lead`) and `sf.opps.list`, a **fixed SOQL template** with input in bind slots only, escaped. Page-supplied SOQL would make the gateway a query proxy. Plus a `shared-header` hook with the Flow setup steps in a README note |
| Segment · Calendly · Zendesk · Stripe | as §15.2 | One preset each, in the same shape |

**How the AI uses presets:** one MCP tool, `garden_demo_integrate` (and the same tool in DG
chat), plus *Add integration ▸* in the Live Demo tab's Actions section. The AI may add a
preset, write snippet files and create `.env` **names**. It never reads or writes values:
the tool result says *"Ask the owner to fill `HUBSPOT_TOKEN` in the demo's .env."* (V10).
A new MCP tool needs `mcp:surface:check` and an `ai:drift:check` classification.

### 15.8 Live vs test credentials, for every vendor

This generalises "refuse `sk_live_`" into two layers. (V2)

1. **Key shapes (static, cheap).** Each profile lists live and test key shapes. A live
   shape is refused when an `.env` entry is saved, on every call, and by publish preflight
   in site files. Only Stripe documents its shapes (`sk_live_`, `rk_live_`; `pk_live_` in
   a page is refused too) [24].
2. **The account probe (authoritative).** The profile's `probe` runs when an entry is
   saved, when an action is switched on, and on the first call after 24 h. It writes an
   **account pin** on the entry: `{ vendor, accountId, kind, checkedAt }`. A key that later
   points at a different account clears the pin and probes again, so a test key can't be
   swapped for a production key under the same name.

| Vendor | Probe | Allowed | Refused |
|---|---|---|---|
| Stripe | Key prefix | `*_test_` | `*_live_` |
| HubSpot | account-info `accountType` | `DEVELOPER_TEST`, `SANDBOX` | `STANDARD`; `APP_DEVELOPER` unless listed |
| Salesforce | Instance host partition, then `Organization.IsSandbox` / `OrganizationType` | Sandbox, scratch, Developer Edition | Everything else; the token is revoked |
| Intercom | `GET /me` → workspace id | Listed workspaces | Unknown |
| Segment · Calendly · Zendesk | Workspace / organization / subdomain id | Listed | Unknown |

**The test-accounts list** (Settings → Live Demos → *Test accounts I own*): vendor, account
id and a label, added by the owner and never by AI. An account the probe can't classify
(`unknown`) passes only if it is listed. **Production never passes, even when listed.**

**"Your real tools" without production:** the safe shape is a **test account the owner
sets up to mirror the prospect's** (their pipeline stages, their Messenger colours), or
**the prospect's own sandbox** by consent (§15.4). A prospect's production account is out
of scope, like live payments (§12). V3 asks the owner to confirm this.

### 15.9 Abuse and cost: not a free proxy

| Risk | What stops it |
|---|---|
| Reaching arbitrary URLs through the gateway | The page never supplies a URL: vetted profile host + `URLPattern` + declared inputs; redirects refused; no `generic` profile in v1 (V13) |
| Reading out the vendor account | The response is stripped to a declared shape; only test accounts, so nothing real is behind them; query and search endpoints only through fixed templates |
| Burning vendor API quota (several demos share one test account) | Caps per visitor, per action per day, and **per vendor account per day across all demos**; Firewall rules in front |
| Spam into a test CRM | Caps; every created record tagged `dg_demo=<slug>` where the vendor allows it; cleanup at expiry is V9 |
| Minting identities | `sign` takes its subject from the session only |
| Vendor features billed per use (AI agent resolutions, SMS, paid sends) | Presets never wire them, and profiles leave their endpoints out. DG can't see the vendor's bill, so the caps are the control |
| Forged or replayed webhooks | Verifiers + event-id dedupe |
| A secret leaking through an error | Vendor error bodies never reach the page; the logged copy is scrubbed of the secret |
| Draft hosts | L3's third-party-script rule covers snippets; draft calls count against the same caps and log `draft: true` |
| Copied public ids | Anyone can lift a hub id or `app_id` from a page and call the vendor directly. That bypasses DG, lands in a test account, and Intercom's trusted domains keep the Messenger on `*.notetrellis.com` |

There is a **kill switch per profile** in Settings, beside the global demo kill, and the
n8n alert fires on a vendor's error or limit spike. The Demos overview gets a vendor
column. Cost to DG is one function call per vendor call: no sandbox, no AI spend, and the
$5 wall doesn't move. The test accounts themselves are free (HubSpot developer test
accounts, Intercom development workspaces, Salesforce Developer Edition, Stripe sandboxes).

### 15.10 Where it lands

| Phase | Adds | Estimate |
|---|---|---|
| **L4** (extended) | Typed `.env` entries (`value` only); the profile registry + `stripe`, `hubspot`, `intercom` profiles; the `vendor` kind; account pins + the test-accounts list; all verifiers; the per-app vendor receivers; hook → database; gate `demos:vendors:check` | +2–3 days (L4 becomes 6–8) |
| **L4b — Vendor connections (new)** | `oauth` entries; the Salesforce profile; client credentials; the consent link (PKCE, rotation lock, revoke on production); revocation in the sweep; the preset catalog, *Add integration* and `garden_demo_integrate`; Segment, Calendly and Zendesk profiles | 4–5 days |
| **L5** | The demo assistant may call the demo's **read-only** `vendor` actions as tools (V8) | +0.5 day |
| **L6** | The `sign` action + `dg.sign()`; namespaced persona ids; Intercom JWT and the HubSpot visitor token | +1 day |
| **L7** | Export turns vendor actions into stubs for the client's own server; the README lists `.env` names, profiles, hooks, and the test accounts to hand over or delete | +0.5 day |

A HubSpot + Intercom pitch is possible after L4 + L6. Only Salesforce needs L4b.

**Spike before L4b (half a day, no merge):** (a) whether HubSpot developer test accounts
allow Visitor Identification, which is Professional/Enterprise only; (b) whether a
prospect's sandbox can authorize an ECA that lives in the owner's org, or whether it has
to be packaged or the prospect has to create one; (c) whether Intercom's `/me` tells a
development workspace from a paid one; (d) the exact Developer Edition hostname (the docs
name the `develop` partition but give no example URL).

**Sources** (read 2026-12-08):
[1] [HubSpot: submit data to a form (unauthenticated)](https://developers.hubspot.com/docs/api-reference/legacy/marketing/forms/v3-legacy/submit-data-unauthenticated) ·
[2] [HubSpot: manage apps / test installs](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/manage-apps-in-hubspot) ·
[3] [HubSpot: legacy private apps](https://developers.hubspot.com/docs/api/private-apps) ·
[4] [HubSpot: Visitor Identification](https://developers.hubspot.com/docs/api-reference/conversations-visitor-identification-v3/guide) ·
[5] [HubSpot: validating requests (v3 signature)](https://developers.hubspot.com/docs/apps/developer-platform/build-apps/authentication/request-validation) ·
[6] [HubSpot: account information API](https://developers.hubspot.com/docs/api-reference/latest/account/account-information/guide), [account types](https://developers.hubspot.com/docs/api/account-types) ·
[7] [Intercom: trusted domains](https://www.intercom.com/help/en/articles/4418-list-trusted-domains-you-use-with-your-messenger) ·
[8] [Intercom: set up a workspace](https://developers.intercom.com/docs/build-an-integration/getting-started), [developer FAQs](https://www.intercom.com/help/en/articles/9071694-intercom-developer-faqs) ·
[9] [Intercom: Messenger JWTs](https://www.intercom.com/help/en/articles/10589769-authenticating-users-in-the-messenger-with-json-web-tokens-jwts), [migrating from Identity Verification](https://www.intercom.com/help/en/articles/10807823-migrating-from-identity-verification-to-messenger-security-with-jwts) ·
[10] [Intercom: webhook topics and signatures](https://developers.intercom.com/docs/references/webhooks/webhook-models) ·
[11] [Salesforce: set up OAuth flows for External Client Apps](https://help.salesforce.com/s/articleView?id=sf.external_client_apps_oauth_flow_config.htm&language=en_US) ·
[12] [Salesforce: client credentials flow](https://help.salesforce.com/s/articleView?language=en_US&id=sf.remoteaccess_oauth_client_credentials_flow.htm&type=5) ·
[13] [Salesforce: JWT bearer flow](https://help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_jwt_flow.htm&type=5) ·
[14] [Salesforce: refresh token rotation](https://help.salesforce.com/s/articleView?id=005316711&language=en_US&type=1), [OAuth controls on new apps](https://help.salesforce.com/s/articleView?language=en_US&id=release-notes.rn_security_oauth_controls_new_apps.htm&release=262&type=5) ·
[15] [Salesforce: Flow HTTP Callout](https://help.salesforce.com/s/articleView?id=platform.flow_http_callout_configure.htm&language=en_US&type=5), [Outbound Messaging](https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_om_outboundmessaging.htm) ·
[16] [Salesforce: Developer Edition signup](https://developer.salesforce.com/docs/platform/api-rest/guide/quickstart-dev-org.html) ·
[17] [Salesforce: scratch orgs](https://developer.salesforce.com/docs/platform/sfdx-dev/guide/sfdx-dev-scratch-orgs.html) ·
[18] [Salesforce: My Domain URL formats](https://help.salesforce.com/s/articleView?language=en_US&id=xcloud.domain_name_url_format_changes_enable_enhanced.htm&type=5) ·
[19] [Salesforce: Organization object](https://developer.salesforce.com/docs/atlas.en-us.object_reference.meta/object_reference/sforce_api_objects_organization.htm) ·
[20] [Segment: HTTP API source](https://segment.com/docs/connections/sources/catalog/libraries/server/http-api/) ·
[21] [Segment: source functions](https://segment.com/docs/connections/functions/source-functions/), [Webhooks (Actions)](https://segment.com/docs/connections/destinations/catalog/actions-webhook/) ·
[22] [Calendly: webhook signatures](https://developer.calendly.com/api-docs/overview/webhooks/webhook-signatures) ·
[23] [Zendesk: verifying webhook authenticity](https://developer.zendesk.com/documentation/webhooks/verifying/) ·
[24] [Stripe: API keys](https://docs.stripe.com/keys) ·
[25] [Stripe: webhooks](https://docs.stripe.com/webhooks) ·
Libraries: [oauth4webapi](https://github.com/panva/oauth4webapi), [jose](https://github.com/panva/jose).

### 15.11 Libraries the garden itself adds for §15 (discussed 2026-12-08)

These are **DG's own** dependencies, added through a reviewed PR. They have nothing to do
with the demo dependency list in §16, and the two never mix (D40).

**Rule:** server-only; few or no dependencies; from maintainers with a track record; **no
full vendor SDKs** (`@hubspot/api-client` is 20.5 MB unpacked and `jsforce` 34.5 MB, for a
handful of REST calls, on a build that has already run Vercel's builder out of memory once,
D29); each library added in the phase that first needs it, as a **direct** dependency
(today `jose` 5.10 arrives only through `@modelcontextprotocol/client` and `@vercel/oidc`,
and `standardwebhooks` only through `resend`).

| Need | Choice | Phase |
|---|---|---|
| Intercom JWT; a Salesforce JWT-bearer assertion if ever needed | `jose` (panva, no dependencies) | L6 |
| Salesforce OAuth: PKCE, code exchange, rotating refresh, client credentials | `oauth4webapi` (panva, no dependencies, certified client) | L4b |
| Path matching | WHATWG `URLPattern`, built into Node (confirm the project's Node version) | L4 |
| Stripe checkout and webhooks | REST over `fetch` + `node:crypto`; no `stripe` SDK (V12) | L4 |
| Refusing private addresses | Not needed in v1: no `generic` profile (V13). Later, Node's built-in `net.BlockList` at connect time | After v1 |
| Inputs and response stripping | `zod` (already direct) | L4 |
| HMAC webhook checks (HubSpot, Intercom, Calendly, Zendesk) | `node:crypto`, about 10 lines each, pinned to each vendor's documented example | L4 |
| Svix-format webhooks | Not needed by any first-wave vendor; `standardwebhooks` as a direct dependency only when one is | Later |

V12–V15 in §11 hold the four questions this left open.

## 16. Demo dependencies: a trusted list (decided 2026-12-08)

AI writing a toolchain demo installs npm packages. This section decides which packages it
may use, how a new one gets approved, and how none of it can reach the garden.

### 16.1 Scope and zero crossover (D40)

The list governs **demo packages only**. DG's own dependencies are decided in reviewed PRs
(§15.11), and the two never mix:

- **DG never installs, downloads, imports or runs a demo package.** It reads only metadata:
  npm registry JSON, OSV.dev advisories, and the demo's own `package.json` and lockfile as
  text.
- **Demo packages run only in four places,** none of which holds a garden credential: the
  cloud workspace VM (§14.5), the owner's Mac, the render browser, and the prospect's
  browser on `notetrellis.com` (no DG cookies; Public Suffix List).
- **The cloud workspace can reach only the npm registry.** The sandbox starts
  **deny-by-default** with an allow list of `registry.npmjs.org` [D1]. A package that tries
  to phone home, or to reach DG's hosts, gets no route.
- **Nothing is shared:** no lockfile, no `node_modules`, no package store, no registry
  token. The sandboxes live in their own Vercel project (`dg-sandboxes`, D16). Files coming
  back pass the sync floor, which never accepts `node_modules` (D14).
- **The list and DG's build never read each other.** The seed list is a data file in this
  repo; DG's `package.json` doesn't feed it, and it doesn't feed DG's.
- **L6's build step moves off DG's server.** "esbuild at publish time" would have bundled
  demo packages inside DG. It now runs in the cloud workspace or on the desktop (L6 is
  updated).

### 16.2 How trust works (D41)

- **Trusted by name, not by version.** Approving every version bump would bury the owner in
  requests. Two rules cover what a new version can bring:
  - **Release age:** a version younger than the minimum age is never installed. The
    hijacked releases of 2025 (`chalk`/`debug` in September, the Shai-Hulud worm) were
    caught within hours to days. **7 days** (V17, decided).
  - **Install scripts off.** A package may run `preinstall` / `install` / `postinstall`
    only if its entry says so. In the seed only `esbuild` needs it.
- **Only registry packages.** Git URLs, tarball URLs, `file:` and `link:` specs are refused
  outright and can't be requested.
- **Deny always wins.** Anything OSV.dev has ever flagged as malicious is denied
  automatically.
- **Enforced in three places:**

| Where | Catches | How |
|---|---|---|
| The demo's own pnpm settings | Desktop and cloud installs | DG writes a managed block into the demo's `pnpm-workspace.yaml`: `minimumReleaseAge`, `allowBuilds` (pnpm 11; it replaces `onlyBuiltDependencies`), `trustPolicy: no-downgrade` [D2]. It's an ordinary file in the demo (principle 1), so it travels with the folder |
| Before each cloud command | Phone sessions | DG checks `package.json` before running a command; an untrusted package means the command doesn't run |
| **At publish** | **Every path** | `package.json` and the lockfile sync as garden items. Publish refuses an untrusted direct dependency, or any locked version younger than the release age (from the registry's `time` field). A toolchain demo needs a lockfile to publish |

The publish check is the one that holds: whatever happened on a Mac, nothing reaches a
prospect without passing it. The pnpm settings stop most problems earlier.

### 16.3 Requests from the AI

1. An install or publish refuses: *"`chart.js` isn't on the trusted list. Request it with
   `garden_dependency_request`."*
2. `garden_dependency_request { name, reason, demo }` (grant `garden:demos`): if the
   package meets an auto-accept class (§16.5) it is trusted immediately; otherwise the
   tool answers **pending** and the owner gets an email (at most hourly).
3. **No polling.** Later demo tool results carry a status line, like the sandbox sessions
   (D21): `Dependency requests: chart.js approved · lodash-es pending`.
   `garden_dependency_status` covers "I approved it."
4. A denial returns the owner's reason, so the AI picks an alternative instead of asking
   again.
5. **Only a person approves**, in Admin → Live Demos → Dependencies. No MCP tool, chat tool
   or gateway action can approve or deny, including for the AI's own requests.

**The admin panel shows what the decision needs:** age of the package, weekly downloads,
npm provenance, install scripts, OSV advisories, deprecation, the requesting demo and the
AI's reason. It also **warns when the name is close to a trusted one** (edit distance ≤ 2),
because the real threat is prompt injection: a README telling the AI to request a
look-alike package.

### 16.4 Securing the list (D42)

A compromised list is an open door, so the list is hard to change and changes are hard to
hide.

- **The seed and the built-in deny list live in code**, changed only by a reviewed PR. The
  admin setting holds only additions and denials.
- **One writer.** A single server function changes the list, called only from the admin
  route under `requireRole("owner")` with a fresh sign-in. No API route, MCP tool, chat tool
  or gateway path writes it; the gate scans for other writers.
- **Signed entries.** Each entry is signed with HMAC under a dedicated secret,
  `DEMO_DEPS_SIGNING_KEY`, held in Vercel env and never in the database. Enforcement checks
  the signature. **A database-only compromise can't add trust:** an entry that fails the
  check is ignored, the list **fails closed** to the code seed, and the owner gets an
  email.
- **Visible changes.** Every change (approval, denial, auto-accept, revocation) appends to
  an audit trail kept in the setting (last 500), and the owner gets an email for each
  approval and a daily digest of auto-accepts.
- **Revoking is cheap.** A revoked package blocks the next publish of every demo that uses
  it, and the Demos overview lists those demos. Live releases stay up (they are
  immutable); the owner can unpublish them from that list.
- Stored in the existing `PlatformSetting` (D26): **no new table**.

### 16.5 What the MCP may auto-accept

Three classes, each safe on its own terms. The release-age and install-script rules still
apply to every version they bring.

| Class | Why it's safe | Rule |
|---|---|---|
| **Type declarations: `@types/*`** | No runtime code reaches a page; published by DefinitelyTyped's automation | Auto-accept; install scripts never |
| **A trusted scope** | An npm scope belongs to an organization, so only its members can publish under it. A new package in `@radix-ui/` comes from the same people as the ones already trusted | Auto-accept new packages in the scopes marked ★ below. **Name prefixes are never a class:** anyone can publish `d3-evil` or `react-anything` |
| **The metadata bar** (V18) | Keeps out the young, the obscure and the look-alikes; release age covers hijacked versions of popular ones | **All of:** first published ≥ 2 years ago; ≥ 1 M weekly downloads; latest version has npm provenance; no install scripts; not deprecated; no OSV advisory ever marked malicious and none open at high or critical; not within edit distance 2 of a trusted name |

**Never auto-accepted:** a package with install scripts; one under 90 days old; a
non-registry spec. Auto-accepts are listed in the admin panel with an *Undo* and appear in
the daily digest.

### 16.6 The seed list

Checked against the npm registry on 2026-12-08: all exist, none is deprecated, and only
`esbuild` runs an install script. ★ = the whole scope is trusted (§16.5). Many good
packages lack npm provenance (`clsx`, `date-fns`, `three`, …); that matters only for the
auto-accept bar, not for the seed.

| Category | Packages |
|---|---|
| Build and styling | `vite`, `@vitejs/*`★, `typescript`, `esbuild` (**install script allowed**), `postcss`, `autoprefixer`, `tailwindcss`, `@tailwindcss/*`★, `sass` |
| Frameworks | `react`, `react-dom`, `vue`, `svelte`, `@sveltejs/*`★, `preact`, `solid-js`, `lit`, `alpinejs`, `htmx.org` |
| Routing, state, data | `react-router`, `@tanstack/*`★, `zustand`, `jotai`, `@reduxjs/*`★, `react-redux`, `swr`, `immer` |
| UI kits and primitives | `@radix-ui/*`★, `@headlessui/*`★, `@floating-ui/*`★, `@mui/*`★, `@emotion/*`★, `@mantine/*`★, `antd`, `bootstrap`, `react-bootstrap`, `daisyui`, `cmdk`, `vaul`, `sonner` |
| The shadcn/ui set | `clsx`, `tailwind-merge`, `class-variance-authority`, `tw-animate-css`, `tailwindcss-animate` |
| Icons | `lucide-react`, `@heroicons/*`★, `react-icons`, `@phosphor-icons/*`★, `@tabler/*`★ |
| Forms and validation | `react-hook-form`, `@hookform/*`★, `zod`, `yup`, `valibot`, `react-day-picker` |
| Dates and utilities | `date-fns`, `dayjs`, `luxon`, `lodash-es`, `nanoid`, `uuid`, `papaparse`, `qrcode` |
| Charts | `recharts`, `chart.js`, `react-chartjs-2`, `d3`, `echarts`, `echarts-for-react`, `apexcharts`, `react-apexcharts`, `@nivo/*`★, `@visx/*`★ |
| Motion | `motion`, `framer-motion`, `gsap`, `@react-spring/*`★, `lottie-web`, `canvas-confetti` |
| Maps and 3D | `leaflet`, `react-leaflet`, `maplibre-gl`, `three`, `@react-three/*`★ |
| Content | `marked`, `markdown-it`, `react-markdown`, `remark-gfm`, `dompurify`, `highlight.js`, `prismjs`, `shiki` |
| Layout and interaction | `@dnd-kit/*`★, `embla-carousel-react`, `swiper` |
| Mock data (demos live on these) | `@faker-js/faker`, `msw` |
| i18n | `i18next`, `react-i18next` |
| Vendor client SDKs (§15) | `@stripe/stripe-js`, `@stripe/react-stripe-js`, `@segment/analytics-next`, `@intercom/messenger-js-sdk` |
| Fonts and types | `@fontsource/*`★, `@fontsource-variable/*`★, `@types/*`★ |

**Deliberately not seeded:** server frameworks (demos run no server code, §12), native-binary
packages beyond `esbuild`, and anything needing a registry token.

### 16.7 CDN imports (V16)

A **build-free** demo (the default, D10) has no `npm install`. Its pages load libraries
straight from a public CDN when the prospect's browser opens them:

```html
<script src="https://cdn.jsdelivr.net/npm/chart.js@4.6.3"></script>
<script type="module">import confetti from "https://esm.sh/canvas-confetti@1.9.4";</script>
```

These are dependencies too: npm packages served by jsDelivr, unpkg, esm.sh or cdnjs.
Claude Design artifacts use them constantly. **Decided (V16):** publish preflight maps
those URLs to `name@version` and applies the same list and release age; an untrusted
package blocks with the same request flow. A URL without an exact version follows
"latest", so release age can't be checked: **warn** in v1, block later. Vendor snippets
that aren't npm packages (`js.hs-scripts.com`, the Intercom loader) stay under §15 and
L3's draft-host rule.

**Sources:** [D1] [Vercel Sandbox egress filtering](https://vercel.com/changelog/advanced-egress-firewall-filtering-for-vercel-sandbox) ·
[D2] [pnpm: mitigating supply-chain attacks](https://pnpm.io/supply-chain-security), [pnpm 11.0 (`allowBuilds`, release-age default)](https://pnpm.io/blog/releases/11.0), [settings](https://pnpm.io/10.x/settings) ·
[OSV.dev](https://osv.dev) for advisories and malicious-package records.
