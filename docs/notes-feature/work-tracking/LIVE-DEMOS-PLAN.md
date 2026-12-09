---
status: building — **L1 MERGED (PR #340, `586abf1c`, 2026-12-06)**, prod migration applied. P0 done: thinketh.is live, notetrellis.com on Vercel nameservers with apex + www 308 → thinketh.is; `*.notetrellis.com` waits on a green production deploy (blocked 2026-12-06 by the Google-fonts build failure, fixed on `fix/self-hosted-fonts`). **L2a BUILT 2026-12-06** on `feat/live-demos-l2` (9 MCP tools incl. `garden_demo_render`; `mcp:demos:smoke` 36/36). **L2b BUILT** same branch (demos in Finder, server-side). **L2b leftovers + L2c + L2d BUILT 2026-12-08** on `feat/live-demos-l2-finish` (toolchain mode, `garden` CLI + Claude Code plugin, cloud workspaces behind the cost wall) — unsmoked; the workspace switch is default OFF. §14 holds the AI-workflow design decided 2026-12-05/06.
created: 2026-12-02
updated: 2026-12-06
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
| `DemoEvent` 🗄 | L1 (views) → L3 | `id`, `demoId`, `kind` (`view`/`action`), `action?`, `visitorId` (first-party id on the demo subdomain), `ipHash`, `outcome` (`ok`/`denied`/`limited`/`expired`/`error`), `reason?`, `latencyMs`, `costMicros?`, `draft` bool, `at`. 90-day retention |
| `DemoAction` 🗄 | L3 | `demoId`, `alias` (what the SDK calls), `kind` (`db.read`/`db.insert`/`n8n`/`email`/`webhook`/`stripe`/`ai`/`login`), `targetId?` (a resource **inside the demo**, or an explicitly linked one), `config` JSON, `limits` JSON, `enabled`. Created from presets, with no approval step (D2) |
| `EnvPayload` 🗄 | L4 | `contentId`, `ciphertext` (`lib/infrastructure/crypto/encryption.ts`), `names` text[] |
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
| `n8n` | Runs a workflow item inside the demo through a public path beside the signed-in dispatch route; callbacks into the garden off by default |
| `email` | **Resend**, through the same send module the notifications work introduces (`RESEND_API_KEY` / `EMAIL_FROM` already exist in production). The sender display name is per demo; the address is `@notetrellis.com` once that domain is verified in Resend (DKIM/SPF records go into Vercel DNS after P0 step 7). Recipient allowlist (default: the prospect's email domain), per-demo daily cap, a small "demo" footer |
| `sms` | Through n8n (no direct provider in L4) |
| `webhook` (inbound) | `/api/demo-gateway/<slug>/hooks/<name>` → a workflow inside the demo only |
| `stripe` | Test-mode Checkout with the key from the demo's `.env`; **refuses any `sk_live_`/`rk_live_` key** on save and on every call |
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

- [ ] `ContentType "env"` (Code → Environment): encrypted `EnvPayload`, key/value form
      editor (never a Y.Doc), logged reveal, names-only egress predicate + gate
      `pnpm env:secrets:check` (search, AI reads, MCP, AI context, history, export, share,
      `/f/`, duplicate).
- [ ] Actions: `n8n`, `email` (Resend, shared send module), `sms` via n8n, inbound
      `webhook`, `stripe` test mode (live keys refused).
- Smoke: form → n8n → email arrives through Resend; Stripe test checkout completes;
  `garden_read` on the `.env` shows names only; searching a secret value finds nothing.

### L5 — AI in demos 🗄

- [ ] `ai` action + `dg.chat()` widget helper; charter; budgets; `Conversation` columns;
      `isOwnerConversation` predicate at the chat seams; `/api/cron/demo-sweep`.
- Smoke: a chatbot demo answers from its charter; the transcript appears in the demo tab,
  **not** in your chat list or MCP chat search; the budget trips; the sweep deletes a
  backdated transcript.

### L6 — Fake logins, and a build step if L0 found a need

- [ ] `login` action + SDK helpers (§8).
- [ ] esbuild at publish time for multi-file JSX/TSX → static release files.

### L7 — Graduation

- [ ] Move the demo host to its own Vercel project from this repo (trigger: the first
      abuse event or heavy traffic).
- [ ] Export: a demo → a starter repo on GitHub (SDK calls swapped for stubs, README
      listing the gateway actions that need real backends) for client handover. Secured
      hosting on your own servers happens only if the client's deliverables live there.

---

## 10. Gates added

| Gate | Phase | Pins |
|---|---|---|
| `demos:host:check` | L1 | Host allowlist, expiry/pause/kill per request, draft tokens, what never publishes |
| `demos:gateway:check` | L3 (+L5) | Actions file parsing, frozen releases, the order of checks, the inside-the-demo fence (gateway + data ops), strict input, visitor scope, SDK same-origin, draft CSP; later `isOwnerConversation` seams |
| `demos:gateway:smoke` (not in `build`; needs the local DB) | L3 | 66 end-to-end checks through `serveDemoRequest` |
| `private:content:check` (extended) | L3 | The `db.read` egress seam |
| `env:secrets:check` | L4 | Names-only at every egress seam; live Stripe keys refused |
| `containers:check` (existing) | L1 | `demo` classified as a holder |
| `demos:tools:check` (extended) | L2c/L2d | tar round-trip, toolchain settings, build claims, workspace policy, spend-webhook signature, the cron on GET, drafts never start a machine, `garden_demo_run` behind `garden:demos` |
| `demos:guidance:check` | L2c | The Claude Code skill matches `ai-guidance.ts` |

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
| Open | §4 interface details (dialog wording, viewer layout, what the tree shows) — owner refinement |
| Open | Do support items (databases, workflows) appear in the publish preview's "not published" list, or stay silent? |

## 12. Out of scope

Per-demo custom domains · real authentication in demos · live payments · server code that
runs per demo (shape-3 apps graduate to their own deployment) · cross-demo isolation ·
tenant subdomains on thinketh.is.

## 13. Estimates (rough, one developer + agent)

P0 1 day (+ DNS propagation) · L0 1 day · L1 6–8 days · L2 3 days · L3 4–5 days · L4 4–5 days ·
L5 3 days · L6 2–4 days · L7 2–3 days. **P0 + L1 + L2 make pitching possible**: static or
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
5. Vercel Spend Management budget with a **webhook only** → DG switches sandbox starts off.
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
