---
sprint: 55
epoch: 12 (Main Panel Tabs + Split Workspace)
duration: multi-session
branch: epoch-12/sprint-55-wire-blocks
status: complete
last_updated: 2026-12-09
---

# Current Sprint Addendum

## December 9, 2026 — Live Demos L5: AI in demos (branch `feat/live-demos-l5`)

### Shipped
- `ai` action (charter note inside the demo, read-only tools, per-demo daily budget) + `dg.chat()` in the SDK (streaming)
- The reply on the owner's Live Demo Assistant route; tools run through the gateway's runner (V8: `db.read` + vendor GET)
- Budgets: worst-case reservation under a per-owner lock, actual cost after; per-demo + global daily caps; resting reply
- Transcripts as demo-owned `Conversation`s (30 days), read/delete in the Live Demo panel in the right sidebar (never in the file tree); `OWNER_CONVERSATION` at every owner chat query
- Formatted replies: `/_dg/format.js` (marked + DOMPurify, same origin) behind `dg.chat(…, { into })` / `dg.format()`; the page builds its own chat UI (gate `demos:format:check`)
- The draft's *No build yet* page gives one copyable line (`garden locate --path` → cd → install → build → `garden publish-demo`)
- `/api/cron/demo-sweep` (transcripts, 90-day log events, draft tokens); Admin → Live Demos switch, budget and today's spend
- Gate `demos:gateway:check` +9 checks (12/12 mutations); smoke `demos:gateway:smoke` 115/115 (25 for L5, mock model)

### Smoke (production, after deploy)
- [ ] With the switch OFF, a demo's chat answers "resting"; turned on with a route set, it answers from its charter note
- [ ] Private (commented-out) text in the charter is never repeated by the assistant
- [ ] The transcript appears in the Live Demo panel in the right sidebar, **not** in the file tree, your chat list, chat search or MCP `garden_chats_search`
- [ ] Set the demo's `dailyBudgetUsd` to 0.05 and chat until it rests; Admin → Live Demos shows today's spend
- [ ] An assistant with a `db.read` tool answers from the demo's database
- [ ] Next morning: the demo-sweep cron ran (Vercel → Cron Jobs)

## December 9, 2026 — Stuck tab skeleton + scroll memory (branch `fix/pane-skeleton-and-scroll`)

### Shipped
- Render-time warm paint gates on `contentTypeFor`, never the stale `warmAppliedFor` marker — the stuck-skeleton bug (`lib/domain/content/pane-paint.ts`)
- Gate `pane:paint:check` (in `build`): exhaustive model check over the real cache, repro + third-tab scenarios, cache-age pins, source pins; mutation-tested ×2
- Scroll memory waits for the editor to hold THIS note (`ready`), stops recording synchronously on change, restores for up to 5 s (reader input wins), callback ref for late-mounting regions
- Cache age per type: non-note 30 min, notes 5 min (coupled to runtime idle eviction)
- `by-content` drops non-UUID ids; chat cache never stores `temp-` ids; temp-id panes give up after 15 s with Close tab

### Owner smoke (local, passed 2026-12-09)
- [x] A → B → A, type in B until saved, A → B → A — A loads every time
- [x] Scroll partway down a long note, switch away and back (quickly, and again after 6+ min) — same spot
- [x] Open a folder or database, leave it 10 min, come back — opens instantly (no skeleton) — run at 7 min

## December 10, 2026 — Live Demos production smoke, first pass

- Passing: tab editing, Open demo, Admin sandbox switch, ChatGPT creating a demo, toolchain-mode suggestion, Format, the Finder behaviours of #342, Desktop reinstall from `main`. PR checklists #340–#347 updated (24 lines ticked).
- Not demoed: phone-chat render and cloud workspaces (`SandboxUsage` 0 rows, `liveDemos.sandboxWorkspace` off).
- No production trace yet: L3 forms / Leads / limits, L4 `.env` / Stripe / HubSpot / hooks / dependencies, Finder-origin edits, `garden publish-demo`.
- Setup owed: merge #349 (its deploy carries `DEMO_SPEND_WEBHOOK_SECRET`), Firewall rule, Public Suffix List, rebuild the Mac app from #345's branch. Details in BACKLOG ("smoke and setup still owed").

## December 9, 2026 — Live Demos L4 part 1 + L2e: secrets, outbound actions, dependency trust (branch `feat/live-demos-l4`)

### Shipped
- `.env` content type: encrypted `EnvPayload`, form editor, logged reveal, names-only egress (gate `env:secrets:check`)
- Outbound actions `email` / `workflow` / `vendor` (Stripe, HubSpot, Intercom test accounts); kill switches; created-record bulk delete (gate `demos:vendors:check`)
- Inbound hooks `/_dg/hooks/<name>` with signature checks, replay + event-id dedupe, hook → database
- Dependency trust list: signed list failing closed to a code seed, one writer, Admin → Live Demos → Dependencies, MCP request/status tools, publish + cloud-command checks, registry-only cloud workspaces (gate `demos:deps:check`, smoke `demos:deps:smoke` 26/26)

### Smoke (production, after deploy)
- [ ] Create a `.env` in a demo with a Resend-style test value → `garden_read` on it shows names only; searching the value finds nothing
- [ ] Form → `workflow` action → `email` action → the email arrives (category `demo`)
- [ ] Stripe test checkout from a demo completes; a live key is refused on save
- [ ] HubSpot developer test account: a form creates a contact and the response carries only the declared fields; a `STANDARD` token is refused
- [ ] A Stripe webhook to `/_dg/hooks/<name>` lands as a row in the demo's database; a replayed copy doesn't
- [ ] Ask the AI to add `chart.js` → the request appears in Admin → Live Demos → Dependencies → approve → the next tool result says so → publish passes
- [ ] Request a look-alike name (e.g. `reactt`) → flagged in the panel
- [ ] Write a list row straight into the database → it is ignored and the owner is emailed
- [ ] A package version published yesterday is refused at publish

## December 8, 2026 — Live Demos L3: gateway, demo databases (branch `feat/live-demos-l3`)

### Shipped
- Gateway on the demo host (`/_dg/sdk.js`, `/_dg/api/<alias>`, `/_dg/track`); `garden.actions.json` frozen per release; per-action switches
- `db.read` (all / shared view / visitor's own) + `db.insert` (strict input, visitor-stamped rows); private text stripped
- Limits, `DemoEvent` per call, owner email on 429s / error spikes, Demos overview in the extension settings
- Demo databases: `garden_demo_data` + the tab's Demo data section (create / clear / save-seed / reset / delete, inside-the-demo only)
- Draft CSP blocks third-party scripts; per-demo switch; `garden:demos-run` grant for `garden_demo_run`
- Gate `demos:gateway:check` (22 checks, 23/23 mutations) + smoke `demos:gateway:smoke` (66/66 local)

### Smoke (production, after deploy)
- [ ] Ask an AI to add a lead form backed by a "Leads" database inside a demo → the database appears under the demo; publish; submit the form from a private window → a row lands in Leads
- [ ] A list on the page renders from a saved view (`dg.call("<read action>")`)
- [ ] Submit the form 11 times in a minute → the 11th is refused (429) and shows in Settings → Extensions → Live Demos
- [ ] Switch the insert action off in the Live Demo tab → the form gets 403; back on → works
- [ ] Paste a HubSpot tracking tag into a draft → blocked (console CSP error); switch "Load third-party scripts in drafts" on → loads
- [ ] Demo data: Save as seed → add a row → Reset → the extra row is gone
- [ ] Ask the MCP to clear a database that is NOT in a demo → refused
- [ ] Reconnect a connector with "Run demo commands" → `garden_demo_run` works; without it → refused naming the grant

## December 8, 2026 — Live Demos: the rest of L2 (branch `feat/live-demos-l2-finish`)

### Shipped
- Toolchain mode per demo (tab switch + `garden_demo_publish` action `toolchain`); sources never publish; Finder keeps toolchain demos downloaded; "last changed from …" in the tab
- `garden-fp --publish-demo` / `--locate`; `garden` CLI + Digital Garden Claude Code plugin via **Connect Claude Code…**; skill generated from `ai-guidance.ts` (`demos:guidance:check`)
- `garden_demo_run`: per-demo persistent Vercel Sandbox, push/pull sync, publish from the workspace, dev server behind a secret gate for the draft; status line + first-start message
- Cost wall: running sessions in the $5 wall, `/api/cron/demo-workspaces` every 10 min (GET), `/api/live-demos/spend-webhook`; Admin → Live Demos switch (default OFF)
- `demos:tools:check` 50 checks (18/18 mutations caught)

### Owner smoke (pending)
- [ ] Check `SandboxUsage` in production after testing (Claude reads it via `scripts/pg-read.sh`)
- [ ] Vercel → Settings → Spend Management → webhook to `https://<app>/api/live-demos/spend-webhook`; put its secret in `DEMO_SPEND_WEBHOOK_SECRET` (Production) and redeploy
- [ ] Live Demo tab: a demo with a `package.json` build script suggests toolchain mode; turning it on makes Publish refuse the sources
- [ ] Desktop (new build): Connect Claude Code… → `garden status` in a new terminal → Claude Code builds a Vite demo in its Finder folder → `garden publish-demo <id> ./dist` → the address serves it
- [ ] Drag a demo into another demo in Finder → it snaps back (no message expected)
- [ ] Switch on Cloud workspaces → from a phone chat: `npm install`, build with publish, `serve` → the draft shows the dev server; leave it 5+ min → paused; the next run says "resumed"

## December 7, 2026 — Sandbox rendering + "a website is a Live Demo" (branch `feat/sandbox-render`)

### Shipped
- `garden_demo_render` Vercel Sandbox backend behind Admin → Live Demos (default OFF); fork per render; `SandboxUsage` ledger; $5/month wall with 50%/90%/daily alerts
- `PlatformSetting` (instance-wide switches, registry in `lib/domain/platform-settings/`) + migration `20261207120000_sandbox_render`
- Routing: `DEMO_ROUTING_RULE` in server instructions + tool descriptions; live result notice on web pages written outside a demo (reaches clients with a stale tool list)
- `demos:tools:check` 36 checks; `demos:sandbox:smoke` (live, real Vercel) 10/10; `mcp:demos:smoke` 39/39

### Owner smoke (pending)
- [ ] Apply the migration in production
- [ ] Set `DEMO_SANDBOX_TOKEN` / `DEMO_SANDBOX_TEAM_ID` / `DEMO_SANDBOX_PROJECT_ID` (dg-sandboxes) in Vercel, redeploy, switch it on in Admin → Live Demos, render a demo from a phone chat
- [ ] Refresh the ChatGPT connector, then ask it to mock up a website → it uses garden_demo_create

## December 6, 2026 — Live Demos L2a: AI builds demos over MCP (branch `feat/live-demos-l2`)

### Shipped
- Nine `garden_demo_*` MCP tools (files, read, search, edit, write, delete, create, publish, render) behind the new `garden:demos` grant
- One-source AI guidance (server instructions + per-result block), desktop wording gated on Finder sync
- MCP route runs inside `withRouteTrace` (span-using services no longer throw)
- Gate `demos:tools:check`; `mcp:demos:smoke` 36/36

### Owner smoke (pending)
- [ ] Settings → MCP: mint a token with **Live Demos**; connect Claude (Desktop or claude.ai)
- [ ] Ask Claude to "create a Live Demo for a coffee shop landing page" → a draft appears in the tree with index.html and styles.css
- [ ] Ask it to change the headline → it reads, patches (not rewrites) index.html, then renders the draft and describes what it sees
- [ ] Ask it to add a script with a deliberate error → its render reports the error; it fixes it
- [ ] Ask it to publish → it gives you the address (after the notetrellis wildcard is live)
- [ ] A token WITHOUT Live Demos can list and read a demo but is refused writing, with the grant named

### L2b — demos in Finder (same branch)
- [ ] My Garden in Finder: a Live Demo shows as a folder; its index.html / styles.css open in any editor
- [ ] Edit styles.css in VS Code → the demo's draft shows the change; the file is still a code item in DG (opens in the code editor)
- [ ] Create a new app.js in the demo's Finder folder → it appears in DG as a code item; drop a PNG in → it's a file
- [ ] `npm install` something inside a demo folder → node_modules shows as "not synced" and stays on the Mac
- [ ] Add a .dgignore with `dist/` → a dist folder stays on the Mac; `!node_modules` in it changes nothing
- [ ] Drag one demo folder into another in Finder → refused; note what the extension shows

### Owner decisions
- [ ] Production rendering backend (`DEMO_RENDER_CDP_URL`): home-server browserless, `@sparticuz/chromium` in a function, or a hosted service

## December 3, 2026 — DG sends email

Branch `feat/outbound-email` (worktree `.claude/worktrees/email`, DB `dg_email`). Plan: [OUTBOUND-EMAIL-PLAN.md](OUTBOUND-EMAIL-PLAN.md). Migration `20261203120000_outbound_email`; no TipTap change → no Hocuspocus redeploy.

### Shipped
- ✅ Email seam (Resend): categories, suppression, delivery log, webhook, unsubscribe, React Email layout.
- ✅ Account mail 1–5: verify, password reset (new — none existed), new-device sign-in, app connected, role changed / deleted; admin test send + resend verification.
- ✅ Owner alerts 18–21: new user, failed job, feedback (not owners'), first rate-limit trip.
- ✅ Notification emails 7–10, 13 via `publishEvent`; invitations to non-users (6) + attach on verification.

### Found
- ⚠ All four Vercel crons 405 on GET and have never run in prod. Not changed here — enabling them starts the trash purge (run `scripts/trash-subtree-backfill.ts` dry run first).

### Owner smoke (pending — domains verified 2026-12-03; add `notify.thinketh.is` in Resend and set `EMAIL_FROM` to it first)
See the checklist at the end of OUTBOUND-EMAIL-PLAN.md.

### Owner-run after deploy (prod)
- `npx prisma migrate deploy` (adds 4 tables, 4 enums, `User.emailVerifiedAt`; backfills Google users as verified).
- Resend → Webhooks → `https://www.davidvalentine.org/api/email/webhook` (email.delivered, email.bounced, email.complained) → `RESEND_WEBHOOK_SECRET` on Production.

## December 3, 2026 — Live Demos L1 (branch `feat/live-demos`)

Plan: `LIVE-DEMOS-PLAN.md`. Platform domain moved to thinketh.is (DNS verified 2026-12-03, `PLATFORM_DOMAIN` switched and redeployed).

### Shipped (local, not pushed)
- `demo` content type + `DemoPayload` / `DemoRelease` / `DemoPreviewToken` / `DemoEvent` (migration `20261205120000_live_demos`)
- + New → Code submenu (Code Snippet, HTML Document, Live Demo…); New Live Demo dialog (blank starter, or point at an existing folder)
- Publish → immutable releases with preflight (secret scan blocks); rollback; unpublish; pause; expiry
- Demo host (`proxy.ts` first branch → `app/demo-host`), draft token hosts, page-view logging
- Viewer (iframe, widths, Draft/Live) + right-sidebar Live Demo tab
- Gate `demos:host:check` (27 checks, mutation-tested)

### Owner smoke (pending)
- [ ] + New → Code → Live Demo… → Blank starter → the draft preview shows the starter page
- [ ] Publish → open the address in a private window → page loads; the sidebar counts the view
- [ ] Add a file containing `sk_live_…` → Publish is blocked and names the file
- [ ] Set expiry to yesterday → the address shows "This preview has ended"; +7 days → it's back
- [ ] Select a demo, press "+" → New Live Demo shows Location "beside the demo" and creates it there, not inside
- [ ] Drag a demo (or a folder holding one) into another demo → refused with "A Live Demo can't go inside another Live Demo"
- [ ] "+" inside a demo → no Person / Group, Reader, AI image or Live Demo…; File Upload is there
- [ ] Duplicate a demo → the copy is a Draft at a new address; the original's live site is unchanged

### Owner-run (prod)
- [ ] `prisma migrate deploy` (migration `20261205120000_live_demos`)
- [ ] Vercel env `LIVE_DEMOS_ORIGIN=notetrellis.com` (Production)
- [ ] notetrellis.com nameservers → `ns1.vercel-dns.com` / `ns2.vercel-dns.com`; apex + www → 308 redirect to thinketh.is; then `*.notetrellis.com` added to the project (agent can add it once the nameservers move)

## December 2, 2026 (night) — Every note holds content; the trash works again

Branch `feat/note-nesting` (worktree `.claude/worktrees/note-nesting`). Plan + every finding: [NOTE-NESTING-PLAN.md](NOTE-NESTING-PLAN.md). No migration, no TipTap change → no Hocuspocus redeploy.

### Shipped
- **Trash works on subtrees.** Delete stamps the item and everything inside it with one instant; restore brings back exactly that; purge removes the subtree in one statement, rows before blobs. The nightly purge had failed since ~Jan (prod: 463 rows past the window) on the parent→child FK, deleting file blobs before the failing row delete.
- **Every note holds content** (`lib/domain/content/containers.ts`): drop, "+ New", paste, Add inside, move, uploads, MCP and AI tools. A note holding nothing yet nests a drop after a 600 ms hover (arming fill); the preview is always where the item lands.
- A note's **Contents** section shows once it holds something (collapsed). **Duplicate** asks: only the item, or with everything inside.
- AI: every note read lists what the note holds (live, no model call); the context refresh reaches notes' children; charter quest artifacts home inside the charter.
- **Icons:** folders take custom icons (view icons carried over); documents never do, and each kind (Word, Excel, PowerPoint, PDF, Markdown, text, code…) has its own glyph and tint.
- #327 follow-ups: Add › document inside a charter no longer 400s; moved / re-viewed items no longer re-read stale for 30 s.

### Owner smoke (pending)
- [ ] Select a note, press "+" → New note: it lands inside the selected note. Select a PDF, press "+": it lands beside the PDF (in its folder).
- [ ] Drag a note slowly onto the middle of a note that holds nothing: a line shows beside, the row fills, then highlights; release → nested. Release before the fill completes → placed beside.
- [ ] Drag onto a note that already holds items, or onto a folder: it highlights at once. Drag onto a file's middle: only a line, never a highlight; it lands beside.
- [ ] Open a note that holds items: a collapsed "Contents" bar under the body; a note holding nothing shows no bar. Drop the first item into a note while it's open → the bar appears.
- [ ] Right-click a note → Add → Word document: created inside the note.
- [ ] Duplicate a note that holds items → the dialog defaults to "Only this item"; both choices do what they say.
- [ ] Delete a note that holds items → the dialog says how many go with it; Settings → Trash shows one entry "with N items inside"; Restore → all of it back, nested.
- [ ] Search for a word in a child of a trashed note → not found; restore → found.
- [ ] Right-click a folder → Change Icon works; a gallery/kanban folder keeps its old icon (after the backfill); switching its view no longer changes the icon.
- [ ] A Word file, an Excel file, a PowerPoint, a PDF and a note side by side: five different icons; no Change Icon on the documents.
- [ ] Ask the chat about a note that holds items ("what's under this note?"): it lists them without opening each.
- [ ] Change a note's Contents view to Kanban, reopen within 30 s → Kanban (not the old view).

### Owner-run after deploy (prod)
1. `DATABASE_URL=… npx tsx scripts/trash-subtree-backfill.ts`: read the dry run. **It lists what the next nightly purge will permanently delete** (~463 trashed items plus everything under them); restore anything you want first, then `--apply`.
2. `DATABASE_URL=… npx tsx scripts/backfill-folder-view-icons.ts` → `--apply`.

## December 5, 2026 — The Finder helper for the Desktop app (on #336)

Three commits on `feat/desktop-m1` (PR #336, Desktop M1). Details: `FILE-PROVIDER-PLAN.md` Phase 3.

### Shipped (on the PR)
- ✅ Shipping IDs `is.thinketh.garden` / `.FileProvider` / App Group `NL5KNKV4FU.is.thinketh.garden`; token in the App Group (Keychain code removed).
- ✅ Helper commands Electron execs: `--configure`, `--register-domain`, `--resolve`, `--status`, `--signal`, `--remove-domain`, pollers.
- ✅ Debug builds = `is.thinketh.garden.dev` dev host; Release (embedded) = shipping IDs at version 0.

### Owner (pending)
- ⚪ #336 smoke: install to /Applications, sign in, switch My Garden on in System Settings, note the sidebar label, open a `.dgnote`, Remove My Garden.
- ⚪ After 2026-12-11: confirm a build with no provisioning profile still loads after a week.
- ⚪ Decide: tag sync between Finder and the garden.

## December 4, 2026 — The garden in Finder, writable (File Provider 1b + Phase 2)

Merged as PR #334. Details: `FILE-PROVIDER-PLAN.md` (1b finished, Phase 2 built).

### Shipped (local)
- ✅ Shared move / rename / trash / store-file services; the web routes and Finder use the same rules.
- ✅ Finder writes: rename, move, trash ↔ Put Back, delete, create, saves, large files (presigned); owner smoke 7/7 on the first set.
- ✅ Three-way block-level `.dgnote` merge (live-document-safe), keep-both on conflict; `sync:merge:check`.
- ✅ Helper (adaptive poll, Redis-only peek), web tree self-refresh, Keep Downloaded.
- ✅ Keychain token — dropped 2026-12-05 (decision D6): the token stays in the App Group file.

- ✅ Owner smoke: read-only 15/15, writes 7/7, combined writes + Phase 2 PASS (2026-12-04).

### Owner (pending)
- ✅ After merge (2026-12-04): Secret Manager `digital-garden-redis-url` → Hocuspocus redeploy (revision 00016-czf) → prod `prisma migrate deploy` (both sync migrations; 1981 sync rows, 47 triggers).
- ✅ Xcode re-sign-in no longer needed (Keychain dropped).

## December 2, 2026 (night) — The garden in Finder (File Provider 0 → 1a)

Branch `feat/file-provider-spike` (unpushed). Plan: `FILE-PROVIDER-PLAN.md`; server design: `FILE-PROVIDER-SYNC-API.md`.

### Shipped (local)
- ✅ Phase 0 spike: placeholders, eviction, CRUD, remote change, offline retry, keep-both conflicts, `.dgnote` UTI/Open With/Quick Look.
- ✅ Layout B spike (notes that hold content): pair follow, clash rule, trash/drag-out recovery, cycles, tags, offline; owner Finder checks 4/4.
- ✅ 1a read API: trigger cursor + purge log, Redis counter, `garden:sync`, change feed, downloads, `sync:check` gate, trigger smoke.

### Owner (pending)
- ✅ Migration 2 `20261202130000_content_sync_row_links` committed (`9d692ff0`); 22/22 trigger cases, drift clean.
- ✅ Secret Manager secret `digital-garden-redis-url` created (2026-12-04).
- ✅ Production `prisma migrate deploy` for both migrations (2026-12-04).

### Next
- ✅ Read-first: extension on the real API ("Digital Garden (dev)"): browse + download read-only; exact sizes in the feed.
- ⚪ 1b writes (create/upload/rename/move/trash ↔ Put Back, cycles, `:contents` translation, delete-rule setting).
- ⚪ Separate bug PR: OnlyOffice save-back never uploads the edited bytes — filed as **#331**.

## December 2, 2026 — Charters hold content

Branch `feat/charter-nesting` (worktree `.claude/worktrees/charter-nesting`). No migration, no TipTap change.

### Shipped
- Drop / create / paste inside a charter note; children are ordinary primary content (`parentId` = charter), free to drag in and out.
- Collapsible "Contents" section (the folder view) under a folder's notes (default open) and a charter's body (default collapsed), remembered per item.
- Set View on a charter's context menu; the charter's view lives in its own `FolderPayload`.

### Owner smoke (pending)
- [ ] Right-click a charter → Add → Note: the note appears nested under the charter.
- [ ] Drag a note onto the middle of a charter row: it highlights and the note nests; drag it back to a folder: it leaves.
- [ ] Open a charter: a collapsed "Contents" bar under the body; open it → children in list view; switch to Kanban → persists on reload.
- [ ] Open a folder: notes bar on top, Contents open below; collapse Contents → the notes take the panel.
- [ ] Unmark a charter that holds items: the items stay under it and can be dragged out.
- [ ] Kanban: each card is one even surface — no darker box behind the title; an empty note shows no blank line.
- [ ] With a folder open in any view, rename / move / delete one of its items from the tree: the view updates within a few seconds, without flashing "Loading".
- [ ] Open a database: one "View as" button at the right of the view tabs; click it → the same icon strip folders use.
- [ ] Pick Kanban on a table with a Status column → a "Kanban" tab opens grouped by status; drag a card to another column → the cell changes in Grid.
- [ ] Pick Kanban again from Grid → it reopens the same Kanban tab (no second one); your Grid view is unchanged.
- [ ] Pick Dashboard → one tile per row with its fields; drag and resize a tile, reload → it stays put.
- [ ] Pick Canvas → one node per row; drag a node, reload → it stays; a relation to rows of the same table draws as a labelled arrow.
- [ ] View as on a Kanban: the panel shows Group by (only Status/Select/Checkbox columns, with their types) and Card fields; tick fields → cards show exactly those, drag to reorder; Automatic resets.
- [ ] Gallery shows Cover (File/URL columns); Dashboard shows Tile fields; Canvas shows Lines from (its relation columns).
- [ ] Option order in the column editor = Kanban column order; the dashed "No ‹column›" row places the no-value column; hide/unhide a Kanban column from its header.

## December 2, 2026 (evening) — Database AI summaries follow the schema

Branch `feat/database-summaries-follow-schema` (worktree `.claude/worktrees/db-summary-hash`).

### Shipped
- `computeSourceHash` hashes a database's schema inputs (`schemaSemantics`), so schema edits make its stored AI summary stale instead of being cleared as over-marked.
- Legacy hashes re-baselined without spend unless a column changed after generation.
- New gate `data:summary-hash:check` (in `build`).
- Owner-run `scripts/mark-stale-database-summaries.ts` for summaries the bug already left behind.

### Deploy
- Vercel only. No migration. No Hocuspocus redeploy.
- Then, once, against production (owner): dry run, review the list, `--apply`.

## December 2, 2026 (later) — The assistant knows what new rows start with

Branch `feat/defaults-reach-the-assistant` (worktree `.claude/worktrees/defaults-followup`). Follow-up to PR #325.

### Shipped
- The AI schema digest (chat and MCP) names each column's default; #325 had put it only in the schema export.
- `insert_rows` / `garden_insert_rows` report the defaults that filled left-out columns, read back from the database; rejected cells are described truthfully.
- MCP insert receipt in `structuredContent` as well as text (Claude Code shows only the structured channel).
- BACKLOG: deferred defaults (person, note link, file, relation, stored timezone).

### Deploy
- Vercel only. No migration. No Hocuspocus redeploy.

## December 2, 2026 — Database polish: starting values, a Canceled state, format-aware marks

**PR #325 merged `03ee93eb`; Vercel deployed.** Branch `feat/status-defaults-and-number-icons` (worktree removed).

### Shipped
- Every simple value type chooses what new rows start with — text, long text, number, date (a fixed date, or **Today**/**Now** resolved on the creator's device), URL, email, phone, plus status, select and lists (`config.defaultValue` / `defaultToday`; checkbox keeps `defaultChecked`). One resolver, `resolveColumnDefault`, stamped in `createRows` and re-encoded there. New status columns start at their first To-do option. Person, note-link, file and relation defaults deferred.
- Fourth status group, **Canceled** (closed without finishing); one `STATUS_GROUPS` list replaces seven hand-copied unions.
- Number columns show `$ € £ … ¤` / `%` as their mark (header, schema rail, hidden-columns list) through one `columnGlyph()`.
- Fix: "+ New option" from a cell applies instead of erroring; pasting several new values into a free-form list no longer erases all but the last.
- Database notices clear themselves (7s; 12s with Undo; paused while hovered or focused).

### Deploy
- Vercel only. No migration (column config is JSON). No Hocuspocus redeploy.

## December 1, 2026 — MCP: charters and schema editing

Branch `feat/mcp-charters-schema` (worktree `.claude/worktrees/mcp-charters`). Plan: `MCP-CHARTERS-AND-SCHEMA-PLAN.md`.

### Shipped
- `garden_change_columns` — add / describe / options / move, plan → apply with `expectSchema`, read-back outcomes; `garden:write-schema` grant (Settings → MCP shows "Change columns").
- Charters over MCP: compiled default read with banner (both channels), `parts: ["source"]`, `CHARTER ·` in search and tree, `types: ["charter"]`, MCP-phrased manifest + preflight; chat's manifest resolves through the same resolver.
- `garden_record_sitting`; a charter in reach brings its own ledgers.
- `writeCells` row lock (lost-update fix); grid select-all, row numbers, URL links open.
- PR #306 merged into this branch. Renames and deletes over MCP are ISOLATED tools (`garden_rename_columns`, `garden_delete_columns`) with their own grant and the user's request required; deleted columns restore from the side panel.
- Column protection ("Protect from AI changes"); new-quest race closed with an advisory lock.
- Sort and filter from the column header: hover ⌄ (and right-click) → Sort ascending / descending / Remove sort / Filter by this column…; header arrow and filter marks; a table with no view gets its first view on the first header sort or filter. The Sort and Filter bar is unchanged.

### Deploy
- Vercel only. No migration. No Hocuspocus redeploy.
- Existing MCP tokens lack `garden:write-schema`: mint a new token or reconnect through OAuth consent to use column editing.

### Smoke (owner, production)
- [ ] From Claude Code, `garden_read` a charter with no `parts` → the visible result opens with the CHARTER banner and the compiled phases
- [ ] `garden_search` for a word in a charter's title → the hit reads `CHARTER · "<title>"`
- [ ] `garden_read` a charter with `parts: ["source"]` → the raw note and its `updatedAt`
- [ ] An existing token calls `garden_change_columns` → refusal names `garden:write-schema`
- [ ] New token: `plan` adding a column that already exists → `already_present`, nothing written
- [ ] Rename a column in the grid between `plan` and `apply` → apply refused with a fresh plan; nothing written
- [ ] "Add Salary after Company" → plan, apply → Salary sits after Company; inbox notice arrives
- [ ] A charter whose manifest marks a column missing → ask the client to add it → `garden_read` the charter again resolves it
- [ ] `garden_record_sitting` on an existing quest → Sittings +1, Items added, master ledger shows the same numbers
- [ ] Grid: header checkbox selects all loaded rows; row numbers show at rest; clicking a URL cell's text opens the link
- [ ] A token with only "Change columns" calls `garden_rename_columns` → refusal names `garden:rename-delete-columns`
- [ ] "Rename Stage to Pipeline" from a client → plan, apply → renamed; the inbox notice quotes the request and warns about hand-typed links
- [ ] "Delete the Notes column" → plan, apply → gone; side panel → Deleted columns → Restore brings it back with its values
- [ ] Protect a column in its editor → shield appears; ask a client to rename, delete, move or re-describe it → refused, naming the protection; its cells still accept writes
- [ ] Two clients record the first sitting of the same new quest at once → one quest row, one quest ledger
- [ ] Hover a column header → ⌄ appears; Sort descending → rows reorder, an ↓ shows on the header, the Sort bar reads 1
- [ ] Right-click another header → Sort ascending → it becomes sort 1, the first column's arrow reads 2
- [ ] ⌄ → Filter by this column… → the Filter panel opens with that column chosen; Apply → a filter mark shows on the header
- [ ] A brand-new table (no view) → header sort → a "View 1" appears and the rows sort

## November 21, 2026 — Hosted apps can find the garden's sign-in (MCP OAuth)

Branch `feat/mcp-oauth-discovery`. The 401 from `/api/mcp` pointed hosted clients at `/.well-known/oauth-protected-resource`, which 307'd to `/` through the public catch-all; behind it there was no issuer at all.

### Shipped
- RFC 9728 protected-resource metadata (bare + `/api/mcp` suffixed) and RFC 8414 issuer metadata, anonymous 200 JSON on the request's public origin; `proxy.ts` passes `/.well-known/oauth-*` through.
- Dynamic client registration, consent at `/oauth/authorize` (the Settings → MCP grant form, extracted to `components/settings/mcp/McpGrantFields.tsx`), PKCE token endpoint minting an `McpToken` (`issuedVia: "oauth"`).
- `pnpm mcp:oauth:check` (build ⇒ CI) + `--live <url>`; `pnpm mcp:oauth:smoke` (full flow + PAT still works).

### Migration (owner-run, before deploy)
- `20261121120000_mcp_oauth` — two new tables (`McpOAuthClient`, `McpOAuthCode`); additive.

### Smoke (owner, production, after the migration)
- `pnpm mcp:oauth:check -- --live https://davidvalentine.org` green.
- claude.ai custom connector → consent → tools listed; Codex PAT still connects.

## October 21, 2026 — Every row shows up, and the assistant can take back what it wrote

**Tree**: worktree `.claude/worktrees/db-rows`, branch `feat/database-rows-paging-and-ai-delete` (off `origin/main` at `00cf6377`)
**Plan**: `MCP-DATABASE-REACH-PLAN.md` §2.8 revision note (2026-10-21)
**Status**: typecheck / lint 149 (0 errors, none new) / `data:delete-policy:check` (section C new) / `mcp:surface:check` (6 new checks) green; migration `20261021180000_data_row_drafted_by` applied to the local dev DB, **prod deploy owner-run after merge**; `pnpm mcp:rows:smoke` 24/24 against a dev server; headless grid smoke green

### Shipped
- **Row paging in the grid.** The table route pages at 100 and always said so (`total`, `nextCursor`), but no client ever asked for page two: a 333-row production table read as "100 rows". The grid now shows `100 of 333 rows`, fetches the next page as you near the bottom, and offers **Load more** under the board, list and gallery layouts; a reload (undo, view switch) keeps however many rows you had; **New row** loads up to the row it just made. Sorted views, which had no continuation at all, page by offset (`RowPageCursor.offset`, the one accepted offset path). `garden_query_rows` follows the same cursor in both orders.
- **Row authorship.** `DataRow.draftedBy / draftedByRef / draftedAt`, stamped by chat `insert_rows` (conversation) and MCP `garden_insert_rows` (token); `lib/domain/data/authorship.ts` is the rule, `server/authorship.ts` the one query.
- **"Ask me" asks only about the user's rows.** Chat: `needsApproval` is false when every row is AI-drafted (inbox notice instead). MCP: the assistant's own rows go at once; a mixed set asks when the client declared elicitation and otherwise holds the user's rows, naming them; a user-only set on a client that cannot ask is refused with the remedy.
- **The MCP reads what the client declared** (`clientCanElicit`): the request envelope on the 2026 era, `initialize` on the 2025 era — which this stateless route never sees, so the ChatGPT wall was every 2025-era client's wall. The dead `era === "legacy"` branch is gone; the two gates now forbid it.

### Migration (owner-run, before deploy)
- `20261021180000_data_row_drafted_by` — additive: three nullable columns on `DataRow`. Deploys ahead of code safely.

### Smoke (owner, production, after the migration)
- [ ] **Smoke paging:** open the Job Opportunities Library → header reads `100 of 333 rows` → scroll to the bottom → rows keep loading until the header reads `333 rows` and no Load more footer remains.
- [ ] **Smoke paging-sorted:** sort a view by a column → scroll to the bottom → the rest loads in that order.
- [ ] **Smoke paging-new-row:** on the full table click New row → the new last row is visible and editable.
- [ ] **Smoke ai-delete-own:** from ChatGPT (or any MCP client), insert two rows with `garden_insert_rows`, then delete them → deleted without a prompt; an inbox notice names them.
- [ ] **Smoke ai-delete-held:** ask the same client to delete one of those plus a hand-written row → the AI row goes, the result names the held row and the remedy.
- [ ] **Smoke ai-delete-chat:** in the in-app chat, `insert_rows` two rows then ask to delete them → no approval card, inbox notice posted; ask to delete a hand-written row → the card appears.

## October 15, 2026 — Research in the reader, slice 1: find, resolve, save (`+ → Reader → Research`)

**Tree**: worktree `.claude/worktrees/reader`, branch `claude/inspiring-franklin-2g7h8l` (merged with `origin/main` at `809f74a7`)
**Plan**: `work-tracking/RESEARCH-READER-PLAN.md` (V1.0–V1.2; V1.3+ in BACKLOG)
**Status**: typecheck / lint 149 (0 errors) / `research:check` 20 / `research:matrix:check` / `reader:check` 20 / `extensions:check` green; `pnpm research:live:smoke` 9/9 live; migration `20261015120000_research_works` applied locally, **prod deploy owner-run after merge**; PR pending

### Shipped
- `lib/domain/research/` — Work model, identifiers, faces, adapter contract, 4 adapters (OpenAlex, Semantic Scholar, Crossref, Unpaywall), merge, federation; `server/` context (keys, quotas, guarded fetch), cache, service, save.
- Routes `/api/reader/research/{search,resolve,save}`; Find tab + right-sidebar Work view in `extensions/reader/components/research/`; `research-store`.
- Gates `research:check`, `research:matrix:check` (both in `build`); manual `research:live:smoke`.

### Smoke (pending — signed-in dev stack after the migration)
- `+ → Reader → Research` on a folder → search "statin muscle symptoms" → results stream; source strip shows OpenAlex / Crossref answered; select a card → Work view in the right sidebar.
- Paste `10.1371/journal.pmed.0020124` → one result, **Read here** → Add → a PDF file node lands in that folder with `WorkMeta` (`copyPolicy = stored`).
- Paste `arXiv:1706.03762` → resolves (needs `SEMANTIC_SCHOLAR_API_KEY` set, or a lucky anonymous slot).
- Paste `410 U.S. 113` → "Add as link" → an external node with `resourceType: research`, type `case`.
- Set `RESEARCH_CONTACT_EMAIL` and re-run `pnpm research:live:smoke` → Unpaywall check runs.

## October 16, 2026 — Comments & annotations (Phases 0–2)

**Tree**: worktree `.claude/worktrees/comments`, branch `feat/comments-annotations` (off `origin/main` at `a73a0bdf`, rebased onto `6b79bcbc`)
**Plan**: `work-tracking/COMMENTS-ANNOTATIONS-PLAN.md` (all §11 defaults adopted by the owner 2026-10-15)
**Status**: typecheck / lint 150 (0 errors, none new) / `comments:check` (new; 7 mutants killed across two runs) / `markdown:blocks:check` / `collab:schema:check` / `private:content:check` / `right-sidebar:default:check` / `extensions:check` green; migration applied to the per-worktree DB `dg_comments`; headless two-user smoke green (API 29 checks, Playwright UI 24 checks); **owner browser smoke pending; Hocuspocus redeploy owed after merge.**

### Shipped

- **Phase 0 — the mark and its seams.** `comment` mark `{threadId}` (`excludes: ""`, `inclusive: false`, faithful server twin, schema 1.22.0); CriticMarkup `{==passage==}{>>#id<<}` via turndown rule + codec reTag (nesting, marked's entity escaping, decline cases); `stripCommentMarks` after `stripPrivateContent` at the 8 markdown/HTML seams, never inside `tiptapToMarkdown`; gold-accent CSS with decoration state classes and the public-page net; `pnpm comments:check` in `build` + `quality.yml`; collab fixture; the collab-schema gate now resolves ALL_CAPS constant names (`privateText` was invisible to it).
- **Phase 1 — threads in the text and in the rail.** `CommentThread` + `Comment` (+ migration), service on the collaboration access ladder, four routes, 60/h budget; toolbelt Comment button + ⌘⌥M + context menu, composer row with a provisional mapped decoration, optimistic mark with rollback; decoration plugin (active / hover / resolved / orphan / pending) reading the comments store; `hover-card.ts` extracted from the wiki-link hover (both consume it); `ThreadCard` ×3 modes, `CommentComposer`, `CommentsTab` (document order via live marks, filters, note-level composer, orphans + Re-anchor); rail tab + badge; `revealRightSidebarTab`; paste hygiene.
- **Smoke-found fixes.** Pin survives the decoration swap under the pointer; no anchoring before the collaborative editor binds; duplicate-id 409 (error code, not class); tippy arrow hidden; accessible Resolve labels.
- **Phase 2 — people and links.** Four notification kinds published from the service (actor never notified; mentions filtered to collaborators; collapsed per thread), one inbox renderer with deep links; `@` collaborator picker; `comment:` link anchor lister (`[[Note#`), anchor consumed by the plugin, `?content=…&anchor=…`; duplicate strips anchors.
- **Only the text toolbelt shows on a text selection (owner, 2026-10-17: after posting a comment the image + table bubble menus appeared, then kept appearing on selections).** TipTap's React BubbleMenu re-sends its options through `tr.setMeta("bubbleMenu", {type:"updateOptions"})`, which every BubbleMenuView on the editor receives — so when the text menu's `shouldShow` changed identity (a `useCallback` dep on the composer state), the image and table menus adopted it. `textToolbeltShouldShow` is now module-level and never replaced; an open row (link editor, composer) closes when the selection collapses rather than forcing the menu to stay. Reproduced and re-verified headlessly (after posting: no menus; on a selection: only the text menu); the smoke asserts both.
- **Hover is a rest, not a glance (owner): the card appears after a one-second hold (was 350 ms).**
- **Showing a card refetches its thread (owner, 2026-10-17: a reply made in one window was missing from the other's card).** Replies and resolves reach another window only by fetch; the hover and pinned cards now call the quiet, throttled refetch on show and re-render from the store when it lands.
- **State styles reach the painted element (owner, 2026-10-17: resolved/orphaned passages stayed gold; "the underlining is persisting"; the active ring stacked a second fill).** ProseMirror renders an inline decoration as its own span NESTED INSIDE the mark's span (`<span class="comment-mark"><span class="comment-mark--resolved">`), so the state class never sat on the element that paints. The outer mark is now styled through `:has()` on the inner state span. Found by driving the owner's real Chrome against the worktree stack; the smoke asserts a resolved passage's computed fill and underline are gone.
- **Orphan marks are cleaned up.** A mark whose thread the server does not have renders quiet at once and is removed after a 60 s grace — only after a fresh fetch at removal time still omits it, only in an editable editor. Verified on the owner's own orphan (the thread they deleted before the delete-removes-mark fix): quiet on reload, gone a minute later, text intact. The owner's "card only on the first hover" was this orphan: no thread → no card, and the nesting bug kept it gold. In a real Chrome run on a fresh comment, hover → leave → hover shows the card every time.
- **Deleting a thread removes its mark everywhere (owner, 2026-10-17: deleted from the pinned card, the gold passage stayed).** Only the tab's delete removed the mark. `removeCommentMarkEverywhere` now runs on any thread deletion (card or tab, or the last comment going) across every registered editable editor; Y.js carries it on. The editor wrapper carries `data-content-id`, so the second pane of the same note — invisible to the one-editor-per-note registry — still resolves its note for orphan styling and thread loading (the two-panes backlog item is half closed by this). Smoke deletes from the card and asserts the mark is gone.
- **Threads load as soon as a note shows comment marks (owner, 2026-10-17: a fresh page load, a hover, no card).** Nothing fetched a note's threads until the Comments tab opened, so the hover card had nothing to read (the smoke had created the thread in the same session, which hid it). The decoration plugin now requests the threads quietly whenever the document carries a `comment` mark; a hover before that lands shows a loading card and re-renders when the threads arrive. Smoke opens a fresh page and asserts the card.
- **Hover is CSS, never a decoration (owner, 2026-10-17: "the card appears once, then hovering stops working" + "inconsistent highlight strength").** The hover state was written to the store and drawn as a decoration; ProseMirror redrew the span under the pointer, the browser fired `mouseout` from the detached node, and the card hid itself. Now `:hover` styles the mark, only a PINNED card touches the store, the hover card ignores mouse-out from detached nodes, and posting a comment no longer leaves the thread "active" (the strong ring the owner read as a stuck hover). Smoke asserts hover → leave → hover again.
- **Responsive toolbelt (owner, 2026-10-17: the row overflowed a split pane).** The selection menu now fits the EDITOR's width (ResizeObserver on the ProseMirror box, capped by the viewport), folding by priority instead of wrapping: the three heading buttons → one **H** button that opens H1/H2/H3 as a second row; then Save as Template / Snippet → a **⋯** row (icon + label); then Format Painter; then Copy / Paste / Read aloud; on the narrowest phones the H button itself. Bold…Private, Link and Comment never fold. Width is modelled from a slot count (every button is the same size), so a future button is accounted for automatically. Verified at 1440 / 900 / 700 (full row), 560 (H + ⋯) and 430 (primary + ⋯) px.
- **A Reply affordance in the sidebar (owner, 2026-10-18: "add an affordance in the right sidebar that can autofocus to a particular comment").** Every row in the Comments tab carries Reply — an icon beside Resolve on a collapsed row, a button beside Resolve on an open one — that opens the row and puts the caret in its reply box. The editor card's "Open in sidebar" does the same, so arriving from the passage lands in the reply box. One store request (`composerFocusRequest`, a nonce like `openRequest`) carries it; the composer gained `focusNonce` next to `autoFocus`. The owner's report that the tab's controls were unusable did not reproduce headlessly (real mouse click, remount counter, `elementFromPoint`); the affordance makes replying independent of hitting the box. Smoke: 14 checks (card route, icon on a collapsed row, button on an open row, a second request on the same thread, Collapse still collapses).

- **Private content looks commented out, not marked up (owner, 2026-10-18: "do away with the `%%`… reconsider the whole design… keeping the backend untouched").** CSS only (`app/globals.css`): an inline run is a soft pill of the comment ink, cloned across wraps, with ONE eye-off glyph (the toolbelt's Private icon); segments split by bold or a link join into one pill; a block is a quiet card with a left rail and a small "Private" corner caption. `--private-ink` (an RGB triple) and `--private-tint` retint everything for dark. Mark, node, `stripPrivateContent` and codecs untouched; typing `%%…%%` still works. Guide updated.

### Smoke (owner, on the real stack — two browsers, two users)

- Select text → Comment → type → Enter: the passage turns gold in BOTH browsers; the thread appears in the other browser's Comments tab without a refresh.
- Hover the passage → compact card; click → pinned card; reply → appears in the other browser within the 30 s poll; Esc closes.
- Pinned card → Open in sidebar → the caret is in that thread's reply box; in the tab, the Reply icon on another (collapsed) row opens it with the caret in its box; Collapse closes it and it stays closed.
- Resolve from the tab → the passage goes quiet in both; "Resolved" filter shows it; Reopen restores.
- Delete the thread → the mark is gone in both browsers.
- ⌘Z right after commenting → the tab lists it under "Original text removed"; select text → Re-anchor → gold again.
- `@` in a composer lists the other collaborator; pick → post → their bell shows `comment.mention`; clicking it opens the note with the card pinned on the passage.
- Source view shows `{==…==}{>>#…<<}` and round-trips; the public page shows plain text; an AI read of the note shows no span; paste the passage into another note → no mark there; duplicate the note → no marks in the copy.
- Phone: toolbelt composer below the selection; tap a passage → the Comments drawer opens on the thread.
- Private content look: select text → Private → a muted pill with one eye-off glyph and no `%%`; type `%%aside%%` → the same pill; `/private` → a card with a rail and a "Private" corner caption; light and dark both read.

## October 12, 2026 — The AI fills your own Word template (`fill_docx_template` + the docx-renderer service)

**Tree**: worktree `.claude/worktrees/docx-template`, branch `feat/docx-template-renderer` (off `origin/main` at `dc44cef9`)
**Plan**: `work-tracking/DOCX-TEMPLATE-RENDERER-PLAN.md`
**Status**: typecheck / lint 151 (0 errors, none new) / `ai:drift:check` (74 tools) / run-harness / proposal shape / output-target / context-diet green; `server/docx-renderer/scripts/smoke.py` 40/40; `pnpm docx:renderer:smoke` green; **renderer not deployed** (owner-run, plan §7); browser smoke pending.

### Shipped

- **`server/docx-renderer/`** — FastAPI + docxtpl 0.20.2 (sandboxed Jinja). `/inspect` derives the contract from the AST (body + headers + footers; `rich`, `required`, nested sections; `template_syntax` errors name the paragraph). `/render` fills, reads the text back, reports `unresolved` / `missing` / `unused`, refuses a stale checksum. `cloudbuild.docx-renderer.yaml`: separate Cloud Run service, us-west1, min 0, concurrency 1, IAM-gated.
- **`lib/domain/ai/docx-templates/`** — renderer client (Vercel OIDC → WIF → impersonated ID token; shared-token second factor), template record on `storageMetadata.custom.docxTemplate` (no schema change; re-inspects after an overwrite), `judge.ts` (`requiredGaps` to the list item; **policy TODO(owner)**).
- **Tools** `read_docx_template` / `fill_docx_template` — explicit, never a reinterpretation of `create_docx`; same auto-approve setting and overwrite rule; charter output directives + placement as `create_docx`; compact results.
- **`storeDocxDocument`** — one storage path for finished `.docx` bytes; `createDocxDocument` delegates.
- **Marking** — tree context-menu toggle on `.docx` rows (`isDocxTemplate` on the tree payload), `/api/content/docx-templates`, Settings → Templates "Document Templates" card with per-field notes; approval card previews the values.
- **2026-10-13 refinement (charter prompt):** judge policy decided and built (refuse tag / unknown key with nearest-field hint / empty required slot; positive report); `provenance` verified before render; `docxFill` on the output + **Template Fields** right-sidebar rail + `POST /api/content/docx-templates/rerender` (no model turn, same id); charter wiring (`CHARTER_TURN_TOOLS`, `CHARTER_TAIL_EXTRA`, `deliverables: ["template"]`, prompt line, recipe §3); viewer refresh after in-place overwrite; `docx:templates:check` gate (build + `ai-drift.yml`, 8/8 mutants killed); telemetry event `docx_templates:fill`.

### Smoke (pending — dev stack with `DOCX_RENDERER_URL=http://localhost:8081`)

- Chat with a charter whose Materials phase names the template and cites claim rows: `fill_docx_template` is called with `provenance` → the result reports `provenance: { verified: n }`; a deliberately wrong row id → refusal "cited source rows do not exist".
- Open the filled `.docx` → the right sidebar offers **Template Fields** → edit one bullet → **Re-render document** → toast with the report, the viewer shows the new text, the node id is unchanged (Materials cell still resolves). Clear a required field → Re-render → refusal lists the path, file unchanged.
- From chat, "update it" → `overwriteContentId` → the open viewer refreshes without reopening.

- Upload `server/docx-renderer/fixtures/resume-template.docx` → right-click → Mark as Document Template → toast "5 fields, 3 repeating sections"; the Settings → Templates card lists it; expanding shows the fields; a note saved on `summary` appears in `read_docx_template`'s contract.
- Upload `resume-template-malformed.docx` → Mark → error toast names the paragraph ("Near: {{ summary").
- Chat: "Fill my resume template with …" → `read_docx_template` then `fill_docx_template` → approval card shows the values with empties as "—" → Approve → the `.docx` opens; "update it" → `overwriteContentId` → same node id.
- Unmark from the tree → the Settings card no longer lists it; `read_docx_template` lists none.
## October 13, 2026 — The garden is an MCP server (`/api/mcp`, 17 tools + 2 aliases, 5 resources, 2 prompts, Settings → MCP)

**Tree**: worktree `.claude/worktrees/mcp-server`, branch `feat/mcp-server` (off `origin/main` at `a7b89ad2`)
**Plan**: `work-tracking/MCP-DATABASE-REACH-PLAN.md` (M1 + M2 in one PR; M3 OAuth, M4 in-chat client and the authorship signal stay out)
**Status**: typecheck / lint 151 (0 errors, none new) / `mcp:surface:check` (NEW) / `mcp:prep:check` / `private:content:check` / `ai:drift:check` / `data:delete-policy:check` green; `pnpm mcp:smoke` (real MCP client, reads + writes) OK against a local server; no schema change.

### Shipped

- **Transport + auth**: `app/api/mcp/route.ts` (`mcp-handler` 2.x + `@modelcontextprotocol/server` 2.x — stateless Streamable HTTP, serves the 2026-07-28 protocol and 2025-era clients), `withMcpAuth` → `verifyMcpBearer` → `validateMcpToken` (one verifier). `proxy.ts` already passed `/api/*`; no change.
- **Scope**: `lib/domain/mcp/jurisdiction.ts` — roots (empty = whole garden), subtree membership from one owner-wide (id, parent, type) read, databases reachable by relation via `relationReachableTableIds`, then the owner's own `resolveDataTableAccess`.
- **Tools** (`lib/domain/mcp/tools/*`): read.ts (search over the shared builder, tree, type-dispatched read), data.ts (query with chat's filter compiler + index tier + token cap paging; insert/update through `applyRowInserts` / `applyRowUpdates`, now exported from `data-tools.ts`; delete under `aiPolicy.delete` with `inputRequired` elicitation on 2026-era clients and `elicitInput` on 2025-era ones), files.ts (notes through `createNoteFromMarkdown` + `writeNoteContent` with the shrink guard ON; code; uploads with base64 or server-fetched `sourceUrl`; folders via `findOrCreateFolder`; blocks through the exported catalog + `buildBlockNode`), context.ts (`getMetadataForNode` read, `applyGeneratedSections` write), chats.ts (scoped search, transcript, diagnostics via `readTurnDiagnostics`), issues.ts (#211 pipeline).
- **Resources** `garden://note|file|database|database/view|row` with the ingest budget; **prompts** `charter` (compiled via `parseCharter` + `renderCharterSection`) and `report-garden-issue`.
- **Settings → MCP** (`components/settings/McpSettingsPage.tsx`): tokens with capabilities, reach picker (folders + databases from the tree), all-chats, expiry; client snippets; revoke/purge. Sidebar badge "Soon" → "New".
- **Files without a cookie** (`lib/domain/mcp/media.ts`): the app's `/api/content/content/{id}/download` links need the user's session, which no MCP client has. Every such link in a note read or `garden://note` resource is rewritten to a 15-minute presigned storage URL (`generateDownloadUrl`); a file read carries the same URL; an image file read attaches the pixels as an MCP `image` block (≤ 4 MB); `garden_read` `parts: ["images"]` attaches a note's images (≤ 6, ≤ 6 MB); `garden://file/{id}` serves a binary as a `blob`. The ChatGPT `fetch` alias stays text-only.
- **Serializer**: zeed-dom's `xmlns="http://www.w3.org/1999/xhtml"` is stripped from server-side HTML-tier output in `markdown-serialize.ts`, so an empty paragraph reads `<p></p>` on Node as in the browser (`markdown:blocks:check` + `markdown:smoke` green).
- **Context writes report real outcomes** (found in the owner's smoke: Claude Code wrote a Page Notes summary, got `changed: true`, and the signals section had been silently discarded). `garden_update_ai_context` now returns `dropped: [{section, reason}]` in both channels — unknown keys, user-owned sections (`role-strategy`, `directives`), and `signals` when the node does not resolve to Enhanced mode — and its description lists the writable keys (the old one suggested a `howToUse` key that was never stored). `garden_read`'s context part shows the one-liner (`MetadataView` gains `oneLiner`) and the resolved mode. Three new `mcp:surface:check` checks, mutation-tested.
- **Notes vs AI context — two named slots.** The owner asked an agent to summarise a database into its notes and got an AI-context write instead: `garden_write_note` refused anything but a note (the same `["note"]` filter chat's `update_note` once had), so the context tool was the only one that could write anything about a table. Now `garden_write_note` takes any owned item (a database, folder, file or chat id writes its "Add notes" panel; result carries `slot: "notesPanel"`), a non-note read shows `## Notes` filled or empty beside the AI context, and the server instructions + both descriptions state the default: a summary the user asks for goes in the notes; context is written when they say "context" or a read reports it stale, otherwise offered; ask when the request names both. Three more surface checks, mutation-tested.
- **The compare-and-set uses the content stamp.** Found by the agent in the owner's smoke: a replace through the live document returned an `updatedAt` nine days old, because a collaborative save stamps only `NotePayload` and never `ContentNode.updatedAt` — so a second writer's `expectUpdatedAt` would have passed. `lib/domain/content/content-updated-at.ts` (`contentUpdatedAt`: the latest of the node row and every payload row; max, not a switch, since a database's notes panel is a NotePayload beside its DataPayload) now feeds every read, search hit, the write's compare and the write's result. Two more surface checks, mutation-tested; the smoke proves a stale stamp is refused and the current one accepted.
- **Sleeping tabs wake on an outside write; a merge is reported, never dialogued.** Both of the owner's MCP writes today landed in the live document and the open tabs showed the old text until a refresh: sleep mode disconnects an idle editor on purpose, the in-app chat fires its wake event in the browser after its own writes, and an outside write has no browser side. The presence poll the tab strip already runs (paused while hidden or idle — it never keeps Neon awake on its own) now carries the server document's stamp per note (`app/api/collaboration/presence/route.ts`); a detached document that sees it move past what it last saw wakes through `wakeForRemoteWrite` (first stamp = baseline; connected documents never woken; only Y.js stores move the stamp, so a payload-only write cannot wake a tab into overwriting it). Resolution stays the CRDT merge. When a sync merged this tab's own unsynced edits with remote changes (remote updates counted while detached and dirty), `remoteWriteMergedAt` is set and the editor says so for 12 s, pointing at the note's history. Gate `pnpm remote-write:wake:check` (build + quality.yml), seven mutants killed.
- **A tab that opens behind the server catches up.** The owner's second MCP append landed (95 blocks, same lineage) and a solo tab kept showing 94 through every refresh; a second browser fixed it by accident (its arrival woke the tab through remote presence). Three gaps: (1) `planLocalCatchUp` kept a same-lineage copy whenever the union would double the note, even when the server already showed everything the copy did — now adopt / adopt-and-reapply when one side only adds, keep only when both hold blocks the other lacks (two new lineage-gate cases); (2) the wake baseline came from the first poll, so a tab that opened behind never learned it — the state route returns the stored document's stamp, catch-up and seed record it as the baseline, and a failed or kept catch-up marks itself incomplete so the first poll stamp wakes it; (3) the decision was invisible server-side — the state route is traced and logs what it served, a kept copy logs at warn, and the client beacon forwards `collab:*` warnings. Eight more wake-gate checks, mutation-tested.
- **The rail shows a database's AI context.** `ContextTab`'s content-type list left out `data` although the engine, the source resolver and the MCP writer all handle databases, so the summary above had no place to appear in the app. One entry added (`components/content/ai-context/ContextTab.tsx`).
- **Extractions**: `lib/domain/content/backlinks.ts` (route now imports it), `lib/domain/content/create-note.ts`; `getInsertBlockCatalog` / `buildBlockNode` / `findBlocksInDoc` exported from editor-tools.
- **Gate** `pnpm mcp:surface:check`: flat schemas with descriptions, annotations on every tool, capability check on every write, delete destructive + policy + elicitation, one write path, one read seam, bearer auth. **Smoke** `pnpm mcp:smoke` (+ `SMOKE_WRITE=1`), token mint helper for dev.

### Smoke (pending in the browser) — plus the 4 lines carried from #296 / #297

- Settings → MCP: mint a token with Read + Write rows, pick one folder as reach → it lists with that reach; copy the Claude Code snippet; revoke → "Revoked"; Remove.
- Claude Code: `claude mcp add --transport http garden <origin>/api/mcp --header "Authorization: Bearer …"` → `/mcp` shows digital-garden with 19 tools; ask "what databases do I have" → `garden_search` lists them.
- A token scoped to one folder → `garden_read` on a note outside it is refused with the reach message.
- `garden_delete_rows` on an "Ask me" table from Claude Code → a confirmation prompt appears; decline → nothing deleted.
- Claude Code: read a note that holds an image → the markdown's image link is an `https://` storage URL (no `/api/content/`), and `parts: ["images"]` makes the model describe the picture.
- Wake-on-write: open a note, leave the tab idle until the status shows it asleep (or hide it for a minute), ask Claude Code to append a line → on returning to the tab the line appears within ten seconds, no refresh. Variant: type a line in the note while offline (DevTools), have the agent append meanwhile, go online → both lines present and the sky-blue "Merged with a change made outside this tab" notice shows briefly.
- Claude Code: "write a summary of the Page Notes database into its notes" → the summary appears in the database's "Add notes" panel in the app, and the reply offers to update the AI context too.
- Claude Code: "summarise the Page Notes database into its AI context" on a Standard-mode table → the agent reports that signals were not stored and why; the right rail's Context tab on that database shows the summary; a read back shows the one-liner.

## October 12, 2026 — The ground under the MCP server (conversion backup, one search builder, chat body search, MCP tokens, read seam, Cmd+Shift+F)

**Tree**: worktree `.claude/worktrees/mcp-prep`, branch `feat/mcp-prep` (off `origin/main` at `dc44cef9`)
**Plan**: `work-tracking/MCP-DATABASE-REACH-PLAN.md` §6.8 (prep PR)
**Status**: typecheck / lint 151 (0 errors, none new) / `mcp:prep:check` (NEW) / `private:content:check` / `ai:drift:check` green; **schema change** (`McpToken`) → migration owner-run; browser smoke pending.

### Shipped

- **Conversion backup.** `lib/domain/content/note-history-envelope.ts` (pure: envelope, empty-doc rule, prune floor) + `note-history.ts` (`recordNoteHistory`, never throws, keeps snapshots for ONE DAY — swept on every record, no cron — with a 20-per-note cap inside the day, `listNoteHistory`). Recorded in `writeNoteContent` on both routes (payload: before the upsert; collaboration: from the live document's `before`), in `upsertRunLedger` before its full replace, in the content PATCH when a `markdown` body replaces the note, and from `applySourceMode` via `POST /api/content/content/[id]/history` (only the `source-view` source is accepted there). `GET` lists snapshots for a restore affordance (not built).
- **One search query builder.** `buildSearchWhere` + `ALL_SEARCH_FIELDS` + `SEARCH_ORDER` (pure) and `resolveTagScope` + `searchContentNodes` (server). `/api/content/search` and `search_content` both call it; the tool gained html/code/file text and database-row matches.
- **Chat body search.** `listConversations({ query })` matches title OR any non-hidden message's `textCache`; route param `q`.
- **`McpToken`** (schema) + `lib/domain/mcp/capabilities.ts` (pure vocabulary, `garden:read` always present) + `tokens.ts` (hash, create, validate, list, revoke, delete) + `GET/POST /api/mcp/tokens`, `DELETE /api/mcp/tokens/[id]`.
- **MCP read seam** `lib/domain/mcp/read.ts` → `renderNoteForMcp`, in the private-content SEAMS list.
- **Cmd+Shift+F opens search**; Cmd+/ stays the editor's comment-out toggle. Hints updated on the search panel and both sidebar buttons.
- **Gate `pnpm mcp:prep:check`** in `build` and `quality.yml`.

### Migration (owner-run, before deploy)

See the PR body: `20261012210000_mcp_token`.

### Smoke (pending) — plus the 13 lines carried from PR #296

- Source view: open a note → toggle source → edit markdown → apply → `GET /api/content/content/<id>/history` lists one snapshot with `source: "source-view"` whose `tiptapJson` is the pre-edit doc.
- Chat `update_note` append on a closed note → a `write-note-content` snapshot appears; on a note open in a collaborative editor → same, with `route: "collaboration"`.
- Search panel: a term that appears only in a database row surfaces the table; the same term in the chat tool `search_content` surfaces the same table.
- `GET /api/conversations?q=<word in a message>` returns that chat; a word only in a hidden (superseded) message does not.
- `POST /api/mcp/tokens {capabilities:["garden:write-rows"]}` → token shown once, prefix `dgmcp_`, capabilities include `garden:read`; `DELETE` revokes; an unknown capability is a 400 naming it.
- Cmd+Shift+F opens and closes search from anywhere; Cmd+/ inside a note toggles private content and does not open search.

## October 12, 2026 — The assistant can delete rows, with the owner's consent (`delete_rows` + per-database AI policy)

**Tree**: worktree `.claude/worktrees/ai-delete`, branch `feat/ai-row-deletion-policy` (off `origin/main` at `f60971ab`)
**Plan**: `work-tracking/MCP-DATABASE-REACH-PLAN.md` §2.8 (the in-app half; the MCP tool rides the MCP PR and uses elicitation)
**Status**: typecheck / lint 151 (0 errors, none new) / `data:delete-policy:check` (NEW) / `ai:drift:check` / `data:read:check` green; **schema change** (`DataPayload.aiPolicy`) → migration owner-run; browser smoke pending.

### Shipped

- **`delete_rows`** (`lib/domain/ai/tools/data-tools.ts`): ≤25 rows by handle, `reason` required; all-or-nothing on reference resolution; soft delete through `softDeleteRows`, so the grid's Undo is the inverse. Registered in `DATA_TOOL_IDS`, settings metadata, the summon menu and the prompt's database block.
- **Consent is the table's, not the model's.** `needsApproval` reads the table's policy: `confirm` (default) parks the loop on the approval card the user answers; `allow` deletes and posts an `ai.notify` inbox notice with the undo hint (published as the `ai` actor so the user receives it); `deny` refuses and names the setting. No `confirmedByUser` flag — the gate asserts it never appears in the tool.
- **`DataPayload.aiPolicy`** Json bag, `lib/domain/data/ai-policy.ts` (tolerant `readAiPolicy`, strict `parseAiPolicyPatch`, `mergeAiPolicy`), `DataTable.aiPolicy` filled by `loadTable`, table PATCH accepts `aiPolicy`, schema rail "AI deletes rows" selector (Ask me / Allowed / Never) with a hint line.
- **Gate `pnpm data:delete-policy:check`**: pure-module rules (default is confirm, exact matching, strict patch, merge keeps nothing unknown) and source-scan wiring (tool exists, asks through `needsApproval`, deletes through the service, registered everywhere, rail and route wired). In `build` and `ai-drift.yml`.
- **Plans**: `MCP-DATABASE-REACH-PLAN.md` and `AI-AUTHORSHIP-SIGNAL-PLAN.md`.

### Migration (owner-run, before deploy)

```sql
-- AlterTable
ALTER TABLE "DataPayload" ADD COLUMN     "aiPolicy" JSONB NOT NULL DEFAULT '{}';
```

### Smoke (pending)

- Open a database → schema rail shows "AI deletes rows: Ask me" → in a chat on that database, ask to delete one named row → an approval card appears naming the row and the reason → Approve → the row is gone and Undo restores it.
- Set "Never" → the same request is refused and the reply names the rail setting.
- Set "Allowed" → the row is deleted without a card and an inbox notice appears with the undo hint.
- Ask to delete "all the rows" → the model asks which rows, or refuses, rather than calling the tool.
## October 4, 2026 — In-app feedback; the AI 3.x line closes; CLAUDE.md matches the build (PR #211)

**Tree**: worktree `.claude/worktrees/t6-closeout`, branch `docs/t6-acquisition-closeout` (Sep 4; merged with `origin/main` at `45d697ba`)
**Status**: typecheck / lint 151 (0 errors, none new) / `feedback:check` (new, in `build`, mutation-tested ×9 across templates, labels, flags, role filter, extras and screenshot helpers) green; every CLAUDE.md path checked to exist. No migration, no schema or TipTap change → no Hocuspocus redeploy. Owner browser smoke pending.

### Shipped

- **In-app feedback form** (`components/client/feedback/FeedbackDialog.tsx`, mounted in `NotesNavBar`): opened by the profile menu's Send Feedback (→ Feature) and Report an Issue (→ Bug), and by `/Report an Issue`. It reaches GitHub through `POST /api/feedback` with `GITHUB_FEEDBACK_TOKEN`, or opens GitHub's prefilled new-issue page without it. Templates and labels live in `lib/domain/feedback/issue-templates.ts`, and the server recomposes from structured input, so it applies only allowlisted labels.
- **Labels row:** Bug / Enhancement flags first, then areas, then **More labels** (live repo list, role-filtered: `FEEDBACK_TRIAGE_ONLY_LABELS` for owner/admin only). Hovering any chip shows the GitHub description.
- **Screenshots:** paste or drop into any field. The image uploads (re-encoded under 4 MB if needed) into the root `Feedback attachments` folder through `upload/simple`, gets a `/f/<token>` link via `share-links`, and lands as `![name](url)`. The only new route is `POST /api/feedback/attachments-folder`. A local origin is flagged because GitHub can't fetch it.
- `ACQUISITION-QUICK-REFERENCE.md` (T6, slim), re-verified against main. It now names both `search_web` paths: native by default, or the user's search connection per chat (#273). §9.1 has two open checks, not one.
- URL field guide in `STAGE2-CHARTER-RECIPE.md` §5; AI-ROADMAP marks T6 closed-as-slimmed and the 3.x line complete.
- CLAUDE.md: false statements fixed (lint ratchet, build chain, `strict: false`, local-Docker setup, extension list, CI list). Added: no unit-test runner, single-gate/single-spec commands, the workspace tracer. Copied inventories (Playwright, API routes, directory tree, Apr 2026 lessons) replaced with pointers. `AGENTS.md` → symlink.
- BACKLOG: the D+D "writer unidentified" item is probably closed by #278/#282; it stays open pending an owner check on dev.

## October 9, 2026 — The assistant can take a screenshot and see it (`view_screen`)

**Tree**: worktree `.claude/worktrees/ai-screenshot`, branch `feat/ai-view-screen` (off `origin/main` at `a1f608ee`)
**Plan**: `work-tracking/AI-VIEW-SCREEN-PLAN.md` (D1–D11)
**Status**: phases 1–2 built; typecheck / lint / `view-screen:check` (NEW) / `context:diet:check` G9 / `private:content:check` pixel seam / `ai:drift:check` green; 22/22 mutants killed; extension 5.5.0; no schema or TipTap change. Phase 3 (co-browse bound tab) HELD.

### Shipped
- **One tool, the surface decides:** side panel → the active web page (`capture-visible-tab`, id-matched, refuses the app tab and browser pages); the app → the open pane or whole window (`modern-screenshot`, lazy).
- **Private text stays private:** `[data-private]` and a `%%`-holding source view are left out of the image; the model is told.
- **Delivery:** `deliverScreenCaptures` after `convertToModelMessages` — image inside the tool result for Anthropic / OpenAI, a labelled image part for every other adapter (keyed on the connection's adapter, not the vendor).
- **History:** an earlier turn's screenshot folds whatever its length; the current turn keeps every image (no cache flush).
- **Vision models only**, checked against the connection's own model row.
- **A cached note copy catches up with a newer stored note on open (D17)** — the production stale-viewer report: an AI payload write to a note with no server Y copy was invisible in the viewer, and the next keystroke would have saved the old copy over it.
- **Pasted images reach text-only models as OCR text (D18)** — read on attach, a hover badge on the chip, a labelled block with an extraction profile (confidence band, rebuilt-table and look-alike caveats); the composer's vision test now matches the server's.
- **Offline banners clear on reconnect (D19)** — a socket that never closed (DevTools offline, captive portal) left the runtime waiting for a sync event the provider never re-sends; a brief "Reconnected" notice now confirms recovery.
- **`view_image`** (owner smoke follow-up): a vision model sees an image FILE itself; hints point at it; a result naming a tool advertises it (the loop fix).

### Smoke checklist (owner, production after deploy — plan §6)
- [ ] Side panel, Claude / GPT / Gemini: "look at this page" → thumbnail chip; the reply describes visual things not in the page text.
- [ ] Side panel on the app tab → refused, pointed to the app's chat. On `chrome://extensions` → honest "can't capture".
- [ ] App chat: "look at my screen" → pane thumbnail; "all my panes" / "just the file tree" / "the whole window" → that area only; a collapsed sidebar → refused.
- [ ] App chat, an image file open → the image is in the thumbnail and the model describes it.
- [ ] With an image file open, "don't look at the image, take a screenshot of my screen" (GPT-4o) → `view_screen`, chip "Looked at the app: …", not `view_image`.
- [ ] A scrolled chat/note → the capture shows the scrolled view; "screenshot just this file" beside a chat → the file's pane; a first message with an @mention → title reads "@name".
- [ ] **Stale note fix (D17):** reopen "New Resume Guidance" / "New Resume Layout and Format" → the AI's revision shows once; edit a line → saves cleanly, revision intact.
- [ ] **Pasted images, text-only model (D18):** chip badge Reading… → Text with a hover explaining the model gets the extracted text; Send waits; the reply uses the text and hedges on a rebuilt table.
- [ ] **Offline → online (D19):** DevTools offline, type, back online → the offline / connecting banners clear and "Reconnected — your changes are synced" shows briefly.
- [ ] "Look at the bookcove image" → one `view_image` call, thumbnail chip, a description — no loop; a text-only model → `read_image_text`.
- [ ] Commented-out text (rich view and source view) → not in the thumbnail; the model doesn't quote it.
- [ ] Text-only model → no `view_screen`; next turn after a screenshot → folded stub, no image resent.
- [ ] Extension not reloaded → "update/reload the extension", no hang.

## October 8, 2026 — A collaborator joining no longer duplicates a note; nested shortcuts show in workbenches

**Tree**: worktree `.claude/worktrees/join-dup`, branch `fix/join-dup-nested-shortcuts` (off `origin/main` at `3f966a0c`)
**Status**: typecheck / lint 151 (0 errors, none new) / `collab:lineage:check` (new; in `build`, preflight and the collaboration-hardening workflow; mutation-tested 15 ways) / `shortcut-mirror:check` (nested-in-a-view cases; mutation-tested 3 ways) / `pnpm build` green; no schema, TipTap or extension change; **Hocuspocus redeploy required after merge** (`documents.ts` load path).

### Shipped
- **Loads catch up on the stored lineage** (`lineage.ts` `catchUpStoredCopy`): a payload newer than the mirror stamp is applied onto the stored Y.Doc as a diff — never a fresh seed — under a per-document advisory lock, and the stamp is written as of the payload's `updatedAt` (left unchanged: opening is not editing). Two loads a moment apart (canonical fetch + Hocuspocus) used to mint two rival copies.
- **Solo saves carry their Y copy** (`SaveMeta.collaborationUpdate`, `noteSaveBody`): merged into the stored copy before the payload is written (`mergeSoloCollaborationCopy`), payload stamped only when merged; a rival copy is refused; over-size copies are left out (never fail the save).
- **Rival copies in a browser align before the first connect** (`alignLineageBeforeFirstConnect`): adopt when the server's copy already shows everything, adopt-and-re-apply when the browser's only adds, otherwise connect as before and log `collab:lineage_rival`.
- **Nested shortcuts in a workbench**: `outOfScopeShortcutTargets` follows shortcuts inside carried folders (cycle-safe); carried targets inside other carried folders travel inside them.

### Smoke checklist (owner)
- [ ] **Join after solo editing:** account A opens a note alone and types two new lines, waits ~3 s; account B (or a second browser profile) opens the same note → both see the note once, the two new lines once.
- [ ] **Join, then edit live:** with A and B both on the note, each types a line → each line appears once on both sides; reload both → still once.
- [ ] **Metadata bump:** mark a note as a charter (or run an AI quest on it), then open it in a second browser → content once.
- [ ] **Window editing:** edit a note through a Note Window alone, then open the target note in a second browser → content once.
- [ ] **Already-doubled notes stay doubled:** the fix prevents new duplication; a note that was doubled before needs its extra copy deleted by hand (once).
- [ ] **Nested shortcut in a workbench:** in a workbench rooted at folder V, a shortcut to out-of-view folder A whose contents include a shortcut to out-of-view folder B → expand the outer shortcut, then the nested one → B's items show.
- [ ] **Nested back to a parent:** a shortcut to B, and inside B a shortcut to B's parent A → expanding either shows its folder's items, none missing or repeated.
- [ ] **Tab menu, closed:** right-click a tab → the tab's title with a copy icon (tooltip "Copy link"), then "Move tab to ›" and "Duplicate tab to ›" — no list of workplaces until asked.
- [ ] **Half-second rest:** rest on "Move tab to" → nothing for a moment, then the workplace picker opens beside the menu (flipped left near the right edge); a click opens it at once; resting on another row closes it.
- [ ] **Folding:** a workplace with workbenches folds out on click; the current workplace shows "current" and only its workbenches can be picked.
- [ ] **Move:** pick another workplace → the tab leaves this one; switching there shows it.
- [ ] **Duplicate:** "Duplicate tab to" → another workplace → the tab stays here and also appears there.
- [ ] **Picker Recent / Open:** open the pane "+" → Recent, then Open → each row shows files on the first line (most recently viewed first, long names capped, extras running off the edge) and the folder on the second; clicking a file reveals it in the tree; the "+" still creates in the folder.
- [ ] **Close without activating:** split panes, focus the right one, then press the x on an inactive tab in the LEFT pane → the tab closes, the right pane stays focused and the right sidebar doesn't change.
- [ ] **Tab full name:** rest on a truncated tab → after about a second its full name appears below it; move to the next tab → its name shows at once; move away → it closes; renaming or dragging a tab shows none.
- [ ] **Tab presence both ways:** open one note in two windows (or a window and the side panel) → each shows the other's disc on that tab; collapse or drag a sidebar in either → the disc stays on its tab.
- [ ] **Workbenches instant:** on production, load the app, wait a few seconds, open the workspace menu and rest on a view workspace → its workbench folders appear at once, no loading state.
- [ ] **Pill balance:** inside a workbench, the pill shows the workspace shortened first and more of the workbench name.
- [ ] **Toolbar spacing:** in a narrow (split) pane the toolbar shows no scrollbar under its icons and still scrolls sideways; the title sits close under the toolbar (note, JSON and file views alike).
- [ ] **Quad titles:** switch to Quad Split → each note's title is smaller with less padding; back to Vertical Split → full size again; renaming a title in quad keeps the small size.
- [ ] **Quad toolbar:** in Quad Split, a note's toolbar icons sit to the right of its title (no toolbar row above); a narrow pane scrolls them sideways; every tool still works; a file or folder in quad keeps its toolbar row; Vertical Split puts the row back.
- [ ] **After merge:** redeploy Hocuspocus from a tree matching `origin/main`; `/readyz` five times with `uptimeMs` climbing.

## October 8, 2026 — Open anything from any workplace (claims, borrow/share, view exceptions removed)

Branch `refactor/remove-workplace-claims` · plan [WORKPLACE-RESTRICTIONS-REMOVAL-PLAN.md](WORKPLACE-RESTRICTIONS-REMOVAL-PLAN.md) (§R = regression guards). Owner decision: views and shortcuts govern what a workplace shows; nothing gates what it opens, and the user is never asked to borrow or share.

**Owner smoke (plan §2) — passed 2026-10-08:**
1. In a non-Main workplace, click any file in the tree → the tab appears at once, no dialog.
2. In a view workplace, open a wiki-link / search hit / daily-summary row pointing OUTSIDE the view root → it opens as a tab; the tree still shows only the view root.
3. Workspace settings → View tab → no "View Exceptions"; "Enable as View" describes tree scoping only.
4. Right-click a tab → "Move tab to" works; no "Share permanently" section.
5. Settings → Extensions → Workplaces → two cards, no "Claimed Content".
6. Select a daily summary block → Properties shows no "Auto-borrow Duration"; clicking a row opens the file.
7. Set a workplace to expire within 15 minutes → the approaching-expiry dialog still appears; at expiry the workplace archives.
8. Duplicate / Disassemble dialogs mention layouts and tabs only.
9. Reload with `?workspace=<id>&content=<an open tab>` → that tab is the active one (works in Main too).

**Post-merge (owner):** Vercel deploy live → run the drop migration (handoff script in the PR) → Hocuspocus redeploy from a tree matching `origin/main`, `/readyz` ×5.

## October 8, 2026 — Right sidebar opens on your last panel; one-line titles (rides the OCR release)

**Tree**: worktree `.claude/worktrees/ocr-ui`, branch `feat/ocr-paste-ui` (off `feat/ocr-paste`, `origin/main` merged in) — fast-forward `feat/ocr-paste` onto it.

### Smoke checklist (owner)
- [ ] **Last panel:** pick a sidebar tab (e.g. Context or AI Chat) on one note, then open a note you've never touched → it opens on that same tab; a note where you chose a different tab keeps its own.
- [ ] **Not offered:** remember Outline, then open a file (no Outline tab) → it falls back to its first tab.
- [ ] **One-line titles:** a long title ends in "…" (single, split and quad); hovering shows the full name; on a phone it still swipes.
- [ ] **Quad breadcrumb:** in Quad Split the breadcrumb runs the full width under the title + toolbar line, names not cut to a fixed width.

## October 6, 2026 — Paste an image as its text; the assistant reads images (OCR)

**Tree**: worktree `.claude/worktrees/ocr-paste`, branch `feat/ocr-paste` (off `main` at `45d697ba`), not pushed. Plan: `OCR-PASTE-PLAN.md`.
**Status**: full `pnpm build` green — typecheck / lint 151 (0 errors, none new) / new `ocr:blocks:check` (17 fixtures, 13 mutants killed, in `quality.yml`) / `ai:drift:check` / `private:content:check` (+1 seam; extended gates 5 mutants killed). Headless-Chromium runtime smoke under the `/embed` CSP passed (control with a `blob:` worker blocked, as designed). No schema, TipTap or extension change → no Hocuspocus redeploy. Owner browser smoke pending.

### Shipped
- **Shared OCR engine** (`lib/features/ocr/`): lazy, one worker per page, 120 s idle termination, self-hosted worker + core (`public/ocr/`), pinned language pack. The speed reader uses it.
- **Editor**: ⇧⌘V pastes an image's text only; image context menu *Extract text from image* / *Replace image with text*. Same ⇧⌘V branch in the flashcards editor.
- **AI**: `read_content` lists a note's images (it dropped them before); new client-executed `read_image_text` reads one on the device.
- **Fix — wrong-pane inserts**: editor context-menu Cut / Paste / Paste as Markdown / Insert Template / Insert Snippet act on the right-clicked editor (they used the first registered one); `/template` and `/snippet` open only the invoking editor's picker and insert there (they opened in every pane).
- **Postponed (owner)**: co-browse `read_screen` → backlog.

### Smoke checklist (owner)
The ten lines in `OCR-PASTE-PLAN.md` §3 — ⇧⌘V vs ⌘V, both image actions (and one-step undo), the split-pane paste, a bulleted-list screenshot, the Network tab on first use and after 2 min idle, the AI question in the main chat and in the side panel, and Safari ⇧⌘V.

## October 5, 2026 — The file tree stops flashing; deleting is instant; rows keep their order; view shortcuts show their folder and act on it safely (PR #284, merged `c48218d3`)

**Tree**: worktree `.claude/worktrees/smooth-delete`, branch `fix/smooth-delete` (off `origin/main` at `49b94490`)
**Status**: typecheck / lint 151 (0 errors, none new) / `tree:smooth:check` 231 (new, in the quality workflow) / `shortcut-mirror:check` (out-of-view cases, row actions, view reach) / tree + workspace gates / `pnpm build` green; no schema or TipTap change; **browser-extension change** (bookmark dedupe removed — `pnpm extension:build`, reload at chrome://extensions); **Hocuspocus redeploy required** (collaborative saves now refresh media links); run `scripts/backfill-media-links.ts --apply` once per environment. Owner browser smoke pending.

### Shipped
- **Skeleton = a scope's first load only** (`tree-refresh.ts`): every refresh of a tree already on screen is quiet — covers create, duplicate, links, uploads, folder view, the header refresh and all `dg:tree-refresh` dispatchers. Stale-scope responses are dropped.
- **Optimistic delete** (`tree-remove.ts`): rows go at once, tabs close, selection pruned, quiet reconcile; failures restored in place.
- **Delete dialog opens at once**: the Google Drive check runs behind it, file rows only; a Drive copy is deleted only if the dialog showed the choice.
- **Rows keep the order the user set** (`sibling-order.ts`): drops are anchors placed by one function on server and client; the move route is owner-scoped; one total comparator (id tiebreak) everywhere; refreshes that predate a local edit are dropped; new rows are shown where the server puts them (inline create asks for the top).
- **Shortcuts in a view show their folder**: the tree API returns out-of-view shortcut targets beside the tree (`shortcut-targets.ts`); the mirror indexes them; a drop onto such a shortcut appears in its contents at once.
- **A shortcut's rows are draggable**: dragging one moves the real item it stands for — reorder a shortcut's contents, drag them out, or drop new ones in among them. Window-reference rows stay undraggable.
- **Inside a shortcut, Delete removes the shortcut; reference actions reach the original** (owner rule): open, open in pane, copy, download, AI context and table→deck act on the original (`contentIdOfRowId`); Delete — menu or ⌥D — removes the shortcut the row is seen through, never the original (`deleteTargetsOfRowIds`, applied in `handleDelete`), labelled `Remove Shortcut “<name>”` and announced with Undo; a window row deletes nothing. Other edits stay off projection rows (⌥R included).
- **What a view's shortcuts show is in the view** (owner rule): the open guard's view-scope check counts the view root's subtree AND whatever shortcuts inside the view reach — their targets' subtrees, along chains of shortcuts (`viewReachRoots`). Locked-workspace overlap checks are unchanged.
- **Drags stick** (owner report: "sometimes dragging doesn't stick"): the drop rules finally run (`disableDrop`/`disableDrag` — react-arborist never read the old `canDrop`); a drop over the middle of a note or file lands beside it, above/below by the pointer's half, with a line preview; placement is one locked transaction and drags are sent in order, so quick successive moves can't undo each other; renumbering touches only changed rows and never `updatedAt`; paste and Move to folder place by anchor; folder views use the tree's order; window rows can't be dragged.
- **Every arriving row lands deliberately** (`slotForArrival` + `sibling-slot.ts`, under the same per-list lock): uploads at the top in the order picked, referenced content appended; the Folder assistant at the top in order, with Undo restoring the old place; Studio outputs newest-first.
- **Sort menu** (beside + in the tree header): **Float folders**, **Float nested**, **Name** (A–Z ↔ Z–A), **Stop sorting** — for the ONE folder the tree targets (the same one + adds to); nothing nested touched. **A folder remembers its sort and stays sorted** (arrivals and renames take their place; a drag inside it turns the sort off, with a toast); the header icon shows the kept sort's glyph in light gold. The vault's top level sorts once. Undo on every sort. Both header buttons' tooltips name the target.
- **Referenced-items chip**: its above/below arrow shows only while the referenced items are on screen (and, as before, only on a row that also has sub-items to place them against).
- **A shortcut can keep its own sort, view-only**: selecting a shortcut (or a row in one) makes the sort menu sort that shortcut's view — kept in user settings, never written to its folder; without one, a shortcut follows its folder's order. Rows inside a shortcut now target the shortcut for "+" and sort (they fell to the top level).
- **Referenced content in a note's text**: shown with a ¶ badge (filed items keep the link badge), kept with its note — dropping it onto another note is refused with "still embedded in …"; filed content (chats, AI documents) still moves between notes. Collaborative saves now keep the text links current (links only, never trashing); `scripts/backfill-media-links.ts` catches up existing notes.
- **Opened through a shortcut, the tree keeps pointing at the shortcut**: selection, reveal and the gold tones follow the row that stands for the open content — the shortcut (or row inside one) you opened it from, else its own row, else a shortcut leading to it (`tree-stand-in.ts`).
- **An image pasted into a note joins its referenced content at once** (`in-text-media.ts`): the note editor reports what its text gains and loses (paste, drop, /image, AI images, delete, cut, undo) and the tree shows it immediately, by the tree API's own placement rules; each edit holds until the tree's data agrees, so nothing flashes back; a fresh upload's row is fetched at once and the tree reconciles after the save window. Media filed with a note (`filedWithNote`) is never moved by text.
- **Folders spring open as you drag over them** (`spring-open.ts`): rest a drag on a collapsed row's middle for half a second and it opens; nested rows open in turn and stay open while you drag inside them. A row the drag opened closes when the pointer moves above it, leaves the tree, or the drag ends — not when the pointer passes below it, which would pull the rows under the pointer up. A drop in the tree keeps open what holds it (the rest close after the drop); a cancelled drag closes them all. Works for tree rows, other surfaces' drags and OS files.
- **The referenced-content chip's placement control** is now a list with its start or end marked, not an up-down arrow (it reads as placement, not sorting); **a folder's sort covers its referenced content** on the client too.
- **Creates and renames from the main panel and Note Windows reach the tree at once**: the "+" picker's creates show a placeholder row exactly where they land, resolved to the real row (no full refetch); a window rename updates the tree before the save and reverts if it fails; renames reach rows shown through shortcuts.
- **Drops into folders and shortcuts seen inside a shortcut land in the real folder**: a folder inside a shortcut used to take the drop and then fail (the mirror id was sent); a shortcut inside a shortcut refused drops and opened onto nothing. Both now forward to the real folder, and a nested shortcut opens onto its folder's contents.
- **Note Windows show in the tree at once** (window rows follow the editor, like images), and **renaming a windowed note renames its window row**.
- **Drag content between notes in different panes, and into a tab by hovering it**: an image (or text, or a block) dragged from one note lands in the other and leaves the source; Option/Alt copies. Resting a drag on a tab shows the tab's hover look, then opens it; releasing switches the source pane back. Moves no longer swap an image's `src` for its public link.
- **Press and hold refresh for a hard reload**: a click on the tree's refresh button stays quiet; holding it (600 ms, any pointer) reloads the tree from scratch — the skeleton flashes, the tree remounts, the in-text overlay is dropped.
- **Bookmark dedupe removed**: no Dedupe control in the capture popup or options, no rule action; every saved bookmark is its own new row. Quick-save still updates an existing Chrome bookmark for the same page.
- **Moves wait out a slow database** (locked transactions get 15 s to start, 30 s to run, not Prisma's 5 s), and **a shortcut can't trick a folder into itself**: drops are checked by real ids, so dragging a folder a shortcut shows into its own sub-folder is refused before release.

### Smoke checklist (owner)
1. Scroll the tree well down, delete a file (⌥D → confirm) → it vanishes instantly, no flash, scroll stays.
2. Duplicate a file, create a note, add an external link → no flash; the tree stays where it was.
3. Switch workspace → the skeleton shows once while that workspace's tree loads (expected — it's a different tree); then duplicate something there → no flash.
4. With Google connected, ⌥D a Drive-linked file → the dialog opens immediately; the Drive checkbox appears a moment later.
5. In a note that has attached images (its reference chip shows a count), drag one of its sub-notes below another → reload → it stays exactly where you dropped it.
6. Open a reference block that's set to show at the start, then drag a sub-note to the very top → it moves (before, this was silently ignored).
7. Create a new note inline in a folder of alphabetically-named notes → after naming it, it stays at the top instead of jumping to its alphabetical spot.
8. Drag a row, then immediately delete another → neither the dragged row nor the rest of the folder reshuffles when the tree settles.
9. In the Career Hunt view, expand "Career Development & Resources" → its ten items appear (they live under Career Pathways, outside the view).
10. Drag a note from the view onto that shortcut (or between two of its mirrored items) → it appears inside the shortcut at once, at the spot you dropped it, and stays there after a reload; it no longer vanishes.
11. Inside that expanded shortcut, drag its last item to the top → it moves there at once and is still there after a reload; open Career Pathways → the same order there.
12. Drag one of the shortcut's items out into a folder of the view → it leaves the shortcut and appears in that folder at once.
13. Try to drag a window-reference row (a note's windowed item in its drawer) → refused, as before.
14. Right-click a row inside the expanded shortcut → Open, Open In Pane, Copy and Download work on the real item (Copy, then paste into a note → a link to the original); Rename, Add, Move and Set View are not offered or greyed.
15. Same menu → the delete entry reads `Remove Shortcut “Career Development & Resources”` → click it → the shortcut disappears, a toast says the original is untouched → open Career Pathways → its ten items are all still there.
16. Click Undo on that toast → the shortcut is back where it was.
17. Select a row inside the shortcut and press ⌥D → the shortcut is removed (same toast), never the item; press ⌥R on such a row → nothing happens.
18. In a view workspace, for a shortcut whose target lies outside the view (e.g. a new view rooted at a folder with a shortcut to a folder outside it), open an item inside that shortcut → it opens; no "outside this view" dialog.
19. In that view, open an item from a folder that no shortcut in the view points to → the "outside this view" dialog still appears.
20. In a folder of notes, drag a note over the MIDDLE of another note → a line appears on that note's top or bottom edge (following the pointer); release → the dragged note lands there. No bounce, no "Cannot move content into a non-folder item".
21. Drag a note over the middle of a folder → the folder highlights; release → the note goes inside it.
22. Drag a referenced CHAT (filed under a note — link badge) over the middle of another note → that note highlights; release → it becomes one of that note's referenced items.
23. In one folder, make two drags within a second of each other → reload → both stayed where you put them.
24. Copy a note, right-click another note → Paste → it lands directly below the clicked note (try it in a folder where you've deleted or uploaded things).
25. Select three items, Move → pick a folder → they land at the top of that folder in the order they were in.
26. Hover a file to see its "modified" time, drag a different file within the same folder, hover the first again → its modified time hasn't changed.
27. Try to drag a note's window row (in its reference drawer) → it doesn't lift.
28. Drop three files onto a folder (or upload them with + → File) → they appear at the top of the folder in the order you picked them.
29. Paste an image into a note → it appears at the END of the note's referenced items as soon as the upload finishes — no reload.
30. File two items with the Folder assistant → they land at the top of the target folder in order; click Undo → each goes back to its old folder AND its old position there.
31. Open the browser extension's capture popup and options (after `pnpm extension:build` + reload) → no Dedupe control; save a page you already bookmarked into a different folder → a NEW bookmark appears at the bottom of that folder and the old one stays where it was.
32. Run a Studio tool (infographic or slide deck) → the new output is first in "Studio outputs".
33. Select a folder, hover the sort icon and the + → their tooltips name that folder; select a file → they name its folder; select nothing → the top level (or the view's name).
34. Open the sort menu → "Sort “…”" with Float folders, Float nested, Name (A–Z); hover each → a tooltip says what it does and that only this level changes.
35. Choose Float folders → the folder's folders move to the top; the header icon becomes a light-gold folder glyph while that folder is selected; select another folder → the plain icon returns; no ring is left on the button.
36. With Float folders on, choose Name → folders on top, each part A–Z, the glyph shows A→Z; choose Name again → Z–A. Reload → still sorted.
37. Upload a file into that folder (and rename an item) → it lands in its sorted place, not at the top.
38. Drag an item to a new spot inside that sorted folder → it stays where you dropped it, a toast says sorting is off for that folder, the header icon is plain again, nothing else moved.
39. Sort it again, choose Stop sorting → nothing moves; the glyph goes away. Sort once more and click Undo on the toast → the previous order and sort come back.
40. Select nothing (vault top level), sort by Name → it sorts once (toast says so); no glyph appears; Name again → Z–A.
41. Collapse a note (one with sub-items too) whose referenced items were open → its chip turns grey and the ⇅ arrow disappears; open the note → the gold chip and arrow return.
42. Check the sort menu, glyph and tooltips in light and dark mode → readable, matching the app's other menus.
43. Drag an item OUT of an expanded shortcut into a folder of your tree → it moves there (and is gone from the shortcut's folder).
44. Put a shortcut inside one of the sub-folders of the folder it points at (A/B/C with a shortcut in C → A); expand it, drag the mirrored B onto the real C → no drop line, nothing is sent (C is inside B).
45. Select a shortcut to a folder → the sort icon's tooltip says "Sort shortcut “…”"; choose Name → the shortcut's contents sort A–Z and the icon shows the A→Z glyph; open the real folder → its order is unchanged.
46. Sort the real folder (e.g. Float folders) with the shortcut NOT sorted → the shortcut shows the new order at once; give the shortcut its own sort → it keeps its own order regardless.
47. Select a row inside the shortcut → "+" and the sort both name the shortcut's targets (no longer "the top level"); press + → the new item lands beside the shortcut, not at the top level.
48. With the shortcut sorted, drag one of its rows to a new spot inside it → a toast says sorting is off for that shortcut; the row lands there and the shortcut shows the folder's own order.
49. Expand a note with an image in its text → that image's badge is ¶, tooltip "In this note's text — it stays with this note"; a chat under the same note has the link badge ("Filed under this note …").
50. Drag that ¶ image onto a different note → nothing moves; a warning says it's still embedded in the first note.
51. In a live-edited note, delete an image from the text, wait a few seconds, reload → its row shows the link badge (no longer in the text) and it is NOT in the trash; paste a new image → after a few seconds and a reload it shows ¶.
52. With the original visible in the tree, click a shortcut to it → the content opens; the SHORTCUT row stays selected and gold; the original's row doesn't light up. Press ⌥D → the shortcut is removed, not the original.
53. Click a row inside an expanded shortcut → it opens; that row stays selected and gold.
54. In a view where the original lives outside: open the content from a tab or search → the shortcut that leads to it is selected and gold (expanding the shortcut if the content sits inside its folder).
55. Open the same content from its OWN row → the original's row takes the selection and gold again.
56. Expand a note's referenced content and paste an image into the note → as the upload finishes, the image appears there with the ¶ badge and the chip count goes up — no refresh; wait 15 s → nothing flickers or moves.
57. Add an image with /image → same as 56.
58. Delete that image from the note (its toolbar's Delete, or Backspace) → it leaves the note's referenced content at once; ⌘Z → it's back at once.
59. Cut an image from one note and paste it into another (both visible in the tree) → it moves to the second note's referenced content at once.
60. Delete an image from a live note and wait 15 s → it shows in its folder's referenced content (kept, not trashed); nothing reappears under the note.
61. Drag a note and rest it on the middle of a collapsed folder for about half a second → the folder opens; rest on a collapsed sub-folder inside it → that opens too.
62. Keep dragging down through the first folder's items, slowly, row by row → it stays open the whole way (and the sub-folder stays open while you're inside it); drag on below the folder → it stays open (nothing jumps under the pointer); drag back up ABOVE the folder → it closes, along with the sub-folder it opened.
63. Spring a folder open, then drag out of the file tree (over the editor) → every folder the drag opened closes; folders you had open before the drag stay open.
64. Spring two folders open and drop inside the inner one → the item lands there and both stay open. Spring one open and press Esc → it closes.
65. Drag slowly along the top or bottom edge of a collapsed folder (the "beside" line shows) → it does NOT open; a drop there lands beside it.
66. Drag a file from Finder over a collapsed folder → it opens after the pause; drag a row over a collapsed shortcut to a folder → it opens and shows the folder's items.
67. Spring a folder open, drag on below it and drop there → the item lands where you dropped it, then the folder closes.
68. Open a folder's referenced content on a row that also has sub-items → the placement control shows a list with its start or end marked (not an up-down arrow); click it → the block moves and the icon swaps.
69. Give a folder with referenced items a kept sort (Name) → its referenced items show in that order too; rename one → it moves to its sorted place at once.
70. Click the tree's refresh button (hover the file count) → it refreshes quietly, no flash. Press and hold it for about half a second → the tree flashes its skeleton and reloads; on release nothing else happens. Open folders and the scroll position come back.
71. Main panel "+" → New note (in a folder, or after an item) → the row appears in the tree at once, in that spot, and stays after the tree settles.
72. In a note, add a Note Window → Choose a note → New note → the new note's row appears in the tree at once.
73. Rename the windowed note from the window's header → the tree shows the new name at once; rename a note shown inside an expanded shortcut → its row there updates too.
74. Expand a shortcut whose folder holds a sub-folder; drag a note onto that sub-folder (inside the shortcut) → it highlights, lands there, no error; open the real folder → the note is in the sub-folder.
75. Expand a shortcut whose folder holds ANOTHER shortcut to a folder; click the nested shortcut → it opens onto its folder's items; drag a note onto it → it lands in that folder and shows inside the nested shortcut at once.
76. Add a Note Window to a note and aim it at another note → the window row appears in the note's referenced content at once (no refresh); remove the window → the row leaves at once.
77. Rename the windowed note from the window's header → its window row in the tree shows the new name at once.
78. Vertical Split with a note in each pane: drag an image from the left note into the right note's text → it lands where dropped and leaves the left note; the tree shows it under the right note. Hold Option/Alt while dragging → it is copied instead.
79. Single pane with two note tabs: drag an image from the open note and rest it on the other tab → after half a second that tab opens; drop into its text → the pane switches back to the note you started in, and the image is gone from it.
80. Drag a line of text from one note onto another note's tab, rest, drop into its text → same: it moves, and the view returns.
81. While dragging, hold over another tab → it takes the hover look at once (tint, darker title, close button) until it opens; drag off it before it opens → the look clears.

## October 4, 2026 — Coming back lands you where you were (workspace cold-load restore) (PR #282, merged `45d697ba`)

**Tree**: branch `fix/workspace-cold-load-restore` (merged 2026-10-04)
**Status**: typecheck / lint 151 (0 errors, none new) / `workspace:pane-placement:smoke` 132 / `workspace:cold-load:smoke` 23 (new, in `build`) / `workspace:tab-move:smoke` / `polling:check` green; no schema, TipTap or extension change → no Hocuspocus redeploy. Owner smoked it: 6/6 checklist lines ticked.

### Shipped
- **Return to the last workspace**: `loadWorkspaces` resolved candidates with `getWorkspace` (falls back to Main), so the persisted last-workspace was dead code. Strict lookups; Main is the last resort.
- **No cross-workspace tab bleed**: open tabs are kept on load only if they belong to the opening workspace (`contentStoreOwnerWorkspaceId`; the URL's `?workspace=` stands in on a cold start). Every pane is rebuilt from the snapshot otherwise. An external `?content=` deep link with no `?workspace=` survives as one tab.
- **Re-run guard** for the write coalescing from #278: a deferred persist re-run no longer writes a different workspace's tabs under the old id.
- **Not done, on purpose**: pruning the `tabs` record (it is the pane-memory and title-cache store).

### Smoke checklist (owner)
1. In a non-Main workspace with tabs open, open a bare `/content` in a new browser tab (or close the app and reopen it from its start URL) → it opens THAT workspace with its own tabs, not Main.
2. Main with tabs open → switch to another workspace from the workspace menu → only that workspace's tabs, in every pane (try a split); wait 5s, reload → unchanged; switch back → Main's tabs are untouched.
3. Paste `/content?content=<a note id>` (no `?workspace=`) → opens in the last workspace as one extra tab beside its own.

## October 4, 2026 — The pane "+" picker follows the user's perspective (PR #277, merged `e49fa0cd`)

**Tree**: branch `feat/pane-picker-tree-perspective` (merged; local branch deleted, remote branch left for the owner)
**Status**: typecheck / eslint (0 errors, no new warnings) green; no migration, no TipTap schema change, no extension change → no Hocuspocus redeploy. Owner smoked it on a dev server through the build and signed it off.

### Shipped
- **`ContentTreePicker` opens where the user is**: expansion seeded from the file tree, focus on the tree's selection else the active content, centred on open.
- **Jump-to pills, pinned under the search box**: **Active** (creates a note right next to the active content), **Recent** (folders last created in), **Open** (folders holding this workspace's open content). New `state/create-destination-store.ts`; destinations also derived from `createdAt`.
- **The tree follows the active content** and a toolbar **"Show in file tree"** tool for every content type — new `state/tree-reveal-store.ts` is the one reveal channel (toolbar, breadcrumb, follow-active). A single click on a folder now selects it (grey) as well as toggling, so "+" and drops target it.
- **Row tones**: deep gold = active in the pane, light gold = open in another tab, grey = selected in the tree.
- **Reader pages no longer 500 the workspace save** (`lib/domain/content/uuid.ts`).
- Backlogged: unify the other tree-browse menus; the single-tab workplace routes' UUID guard (`BACKLOG.md`).

### Decisions worth keeping
- Flyouts beside the picker, gradients, left rails on menu items, and a pinned gold header above the search box were all tried and REJECTED by the owner this round; the picker's Jump-to is an inline pill row.

## October 3, 2026 — Wiki-link views + move to note

**Tree**: worktree `.claude/worktrees/wikilink-views`, branch `feat/wikilink-views` (off `origin/main` at `2d3797f3`)
**Status**: typecheck / lint 151 (0 errors, none new) / markdown:blocks (+15 fixtures, +13 shape assertions) / collab:schema / private:content green; **owner browser smoke pending**. **⚠ Hocuspocus redeploy required post-merge** (schema 1.20.0: `wikiLink.view` attr — an un-redeployed collab server drops it from live documents). Plan: `WIKILINK-VIEWS-PLAN.md`.

### Shipped
- **One link, four displays.** `wikiLink.view` ∈ link (default) / chip / card; the window stays the `noteWindow` block and `applyLinkView` (`lib/domain/editor/link-views.ts`) converts both ways (paragraph split on the way out, paragraph-with-link on the way back). Chip/card are a vanilla-DOM NodeView over renderHTML's own span (`wiki-link-node-view.ts`); card text from `link-preview.ts` (one cache per target, `content-updated` invalidates, private content stripped).
- **Chosen in place.** Hover chooser (`wiki-link-hover.tsx`, tippy + `LinkViewChooser`), the same chooser in the window header ("Display as…"), and a "Display as" submenu in the context menu on links and window headers. Window needs a ContentNode id: title-only links resolve + heal first; heading/anchored/virtual targets say why they can't.
- **Shared underneath.** `wiki-link-attrs.ts` is the one attr spec for both nodes; a `![[Title]]` with no id resolves by title via `resolveWikiLinkTarget` (the click rule). Autosuggest and the window picker untouched.
- **Markdown.** `wiki-link-markdown.ts` grammar + `dgWikiLink`/`dgNoteWindow` turndown rules + `wikiLinkCodec`/`noteWindowCodec` reTags: `[[Title|alias]]{#id .card .no-context label="…" slug=…}`, `![[Title]]{#id block=… height=… .no-border view=… row=…}`. `ServerNoteWindow.renderHTML` symmetric; public safety moved to `publicSafeNoteWindows` in `TipTapContent`.
- ~~Send to New Note~~ — folded into Move to Note (owner, round 7): the picker's "+ New Note" is the one way to make a new note for the selection.
- **Context menu** acts on the clicked editor (`editorForContext`), not the first in the store.
- **Move highlight to note** (`move-selection.ts`, `selection-blocks.ts`, `MoveSelectionPicker.tsx`, `POST /api/content/content/[id]/append`): one item, no submenu, always leaves a link (round 9 — "No link" removed; the point is building content out into other notes). The shared tree picker targets an existing note or creates one in place via "+ New Note" (named from the selection's first heading/line); blocks append to the end of the target (buffer paragraph when non-empty) followed by a `From [[Host]]` provenance stamp, through the live editor or the collab-safe server writer; the selection here becomes a link in the last-used display (`lastUsedLinkView`, localStorage) — whole blocks replaced by one paragraph, no empty block left. **Disabled offline**, and refused at pick time if the connection dropped meanwhile.
- **Chooser polish** (owner rounds 2–5): skeleton tiles instead of icons, slimmer, editable label (same box, scroll inside), window header opens on hover beside its button, window Open is a workspace tab (#278's destination rule).

### Smoke checklist (owner)
1. Type `[[` → pick a note → hover the link → chooser appears; pick Card → excerpt shows; pick Window → block appears, paragraph split around it; in the window header "Display as…" → Link → back to a paragraph.
2. Source view: a paragraph with a link reads `see [[Title]]{#…}`; a window reads `![[Title]]{#… block=…}`; toggle back → identical.
3. Type `![[Some existing note]]` in source view → apply → the window resolves by title and shows the note.
4. Select two paragraphs → right-click → Move highlight to note → "+ New Note" on this note's folder → a note named from the selection's first line is created there with the blocks followed by `From [[This note]]`; the two paragraphs here become one line holding a link; toast Open works.
5. Move highlight to note → pick an OPEN note → the paragraphs appear at its end after a blank line, then the stamp. Repeat on a note that is NOT open → the target shows the blocks and the stamp when opened; the link here uses the display you last chose.
6. Publish a note with a window → published HTML shows "Windowed note: Title" with no ids.
7. Turn the network off (DevTools → Network → Offline) → right-click a selection → "Move highlight to note" is greyed out with "you're offline" on hover.

## September 25, 2026 — Private content (comment out prose)

**Tree**: worktree `.claude/worktrees/private-text`, branch `feat/private-text` (off `origin/main` at `e171048f`)
**Status**: typecheck / lint 151 (0 errors) / collab:schema / markdown:blocks (+6 fixtures, +2 pretty assertions) / private:content:check (new, mutation-tested) / full build green; **owner browser smoke pending**. **⚠ Hocuspocus redeploy required post-merge** (schema 1.18.0: new mark `privateText` + node `privateBlock` — an un-redeployed collab server rewrites them to `unsupportedInline` / `unsupportedBlock`).

### Shipped
- **`privateText` mark + `privateBlock` node** (`lib/domain/editor/extensions/private-content.ts`, Server twins registered in `extensions-server.ts` + `collaboration/extensions.ts`). Cmd+/ `togglePrivate`: in-paragraph selection → mark; bare cursor / cross-block selection → block wrap; inside either → reverse (whole run via `extendEmptyMarkRange`, whole block via `liftTarget`). `%%text%%` markInputRule; `%%` + Enter opens / closes a block; `/private`; EyeOff toolbelt button (`private` tool, order 45).
- **One predicate, explicit at each seam** — `stripPrivateContent` (pure JSON, `lib/domain/content/private-content.ts`): `extractSearchTextFromTipTap` (covers the `searchText` column on every write path + `read_content`), `chunkDocument`, `resolveNote`, `renderCharterSection` / `Plain`, `TipTapContent`. Live-ProseMirror twins `visibleTextOf` / `visibleTextBetween` (`lib/domain/editor/ai/visible-text.ts`) for `buildOutline` previews and ChatPanel's ambiguity context + "document currently reads" dump. NOT in `tiptapToMarkdown` (source view must show it).
- **Lossless markdown**: `privateBlock` codec (`%%` fence, blank-line padded, unanchored reTag) + reTag-only `privateText` codec; `dgPrivateText` / `dgPrivateBlock` turndown rules; code segments excluded from the inline reTag. Export markdown converter emits `%%…%%` / `%%` fences.
- **Gate**: `pnpm private:content:check` — two halves, wired into `build`: `scripts/validate-private-content.ts` (predicate + seam scan, mutation-tested) and `scripts/validate-private-content-editor.ts` (a REAL TipTap editor under jsdom: Cmd+/ both shapes and their reversal, the `%%text%%` input rule via `handleTextInput`, `%%` + Enter open/close incl. the trailing-node reuse, strip ≡ visible text).
- **CSS**: `.ProseMirror .private-text` / `.private-block` (muted, dotted underline / dashed left rule, `%%` chrome via pseudo-elements, dark companions); `.public-prose [data-private] { display: none }` as the belt-and-braces net.

### Also in this release train (same branch, 2026-09-25)
- **Paste into a code block always lands** (owner report: long pastes into a ``` block landed nothing or one line). Root cause: the editor's own `handlePaste` in `MarkdownEditor.tsx` runs before TipTap's code-block-aware handler and, when the text looked like markdown (`#` comments, `-` lines, backticks…), either replaced the literal paste with block nodes a `codeBlock` (`content: text*`) cannot hold ("Always format" on) or offered a toast whose "convert" undid the good paste. Fix: bail out of that handler whenever `$from.parent.type.spec.code` — ProseMirror's default then inserts one text node with every line kept. The context-menu "Paste as Markdown" inserts literal text inside a code block for the same reason.
- **Slash menu uses Lucide icons** instead of 60 mixed emoji/glyphs: `SlashCommand.icon` is now `LucideIcon | string` (string kept for extension authors), all 72 built-in commands + the calendar extension's two mapped to icons, rendered at 18px in the menu's existing gold accent.

### First owner smoke (2026-09-26) — findings + fixes
- **Leak found:** a side chat asked "does this document have the phrase …" and the model quoted a `%%…%%` run. Path: the side chat attaches its bound note as an implicit first mention (`app/api/ai/chat/route.ts`), rendered from the materialized `searchText` column, which predated the strip. **Fix:** derive live via `extractSearchTextFromTipTap` (same rule `read_content` already followed). **Also closed** from the same sweep: `findTextInDoc` (apply_diff could match/edit private text and its match COUNT confirmed existence), charter phase titles (`headingText`), inject-media `blockPreview`, `list_document_blocks`, the browser-extension note read's markdown flavour. Six seams added to `private:content:check`. Left as documented edges: `read_current_page` DOM capture of the app's own page (extension content script), stale AI-derived metadata.
- **Search "toggling" observation:** consistent with the `searchText` column lagging the editor by one collaborative save — the column is written stripped on every save path, so a result that shows right after un-marking disappears on the next save after re-marking. Not a second code path.
- **Side-chat copy-link first click** (separate regression, owner report): the clipboard write ran after an `await`ed ensure-node POST; on the first click that POST creates the node and the click's user activation expires, so the browser refuses the write; the second click's POST is a no-op and squeaks in. Fixed by handing `ClipboardItem` a pending value (write stays inside the gesture) + caching the node id per conversation.
- **Local sign-in outage** during the smoke: the dev server's inherited shell env forced TLS on the localhost Postgres (`Error opening a TLS connection: The server does not support SSL connections`); a restart from a clean shell fixed it. Both dev and collab servers now run detached from this worktree.

### Smoke checklist (owner)
- [ ] Side chat on a note with a `%%…%%` run: ask "does this document contain <the private phrase>" → the model says no / cannot find it.
- [ ] Caret at the end of a `%%…%%` run, type → text stays inside; press → once (caret does not move), type → text is outside.
- [ ] After stepping out, Backspace → the run is uncommented (text kept). Caret just before a run, Delete → same.
- [ ] Caret at the start of the paragraph right after a private block, Backspace → the block is uncommented and the paragraph is NOT pulled into it.
- [ ] Side chat header → copy-link button on the FIRST click → "Chat link copied" toast and the link is on the clipboard.
- [ ] Inside a ``` code block, paste a multi-line snippet containing `#` comment lines and `-` bullets → every line lands verbatim, no toast. Also via right-click → Paste as Markdown.
- [ ] Type `/` → every row shows a line icon (no emoji); `/calendar` rows too.
- [ ] Select words inside a paragraph → Cmd+/ → muted `%%…%%` run; Cmd+/ again with the caret inside → plain text.
- [ ] Caret on a paragraph → Cmd+/ → dashed private block with the "%% private — hidden…" label; Cmd+/ inside → unwrapped.
- [ ] Type `%%secret%%` → converts on the closing `%%`. Type `%%` + Enter → block opens; `%%` + Enter inside → block closes with the caret in a fresh paragraph after it.
- [ ] `/private` and the EyeOff toolbelt button behave like Cmd+/.
- [ ] Source view (markdown toggle) shows `%%secret%%` and the `%%` fence lines; toggling back restores both shapes.
- [ ] AI chat bound to the note: `read_content` / "read the document" never quotes private text; `list_document_outline` shows "(no text)" for a private block.
- [ ] Publish the note → private text and block absent from the public page.
- [ ] Global search for a private-only word finds nothing after the note saves.

## September 21, 2026 — Move tab to workplace / workbench

**Tree**: worktree `.claude/worktrees/move-tab-to-workspace`, branch `feat/move-tab-to-workspace` (PR pending)
**Status**: typecheck / lint / full build green; `pnpm workspace:tab-move:smoke` (new, DB-backed) green; owner browser smoke pending. No migration, no TipTap schema change → no Hocuspocus redeploy.

### Shipped
- **Real tab move** (`POST /api/content/workspaces/[id]/tabs/move`, `moveWorkspaceTab` in `membership.ts`): R1 membership upserted in the target and deleted from the source in one transaction; only the target's `updatedAt` bumps (the source is the mover's active workplace — bumping it would 409 their own next save).
- **Menu** (`WorkplacesTabMenuSection`): "Move tab to" lists top-level workplaces with their workbenches indented, the current workplace's own benches included; unmaterialized root-layer folders are fetched from the workbenches route on open and materialized on click via the new `ensureWorkbench` store action. *(The "Share permanently" section was removed 2026-10-08 with workplace claims.)*
- **Store** (`moveTabToWorkspace`): posts the move with the leaving pane's affinity hint, closes the local tab, replaces the target's list entry from the response, toasts with "Go there". *(Claim carrying removed 2026-10-08.)*
- **Read path**: `getWorkspace` includes membership; `contentMeta` names membership-only ids so the moved tab arrives titled.

### Addendum (2026-09-25) — drag a tab onto the workplaces affordance
- **`WorkspaceTabDropTarget`** wraps `WorkspaceSelector` in the shell nav: a tab dragged over the trigger opens (after 150 ms) a drop-only panel with the same grouped destinations as the context menu (`useTabMoveTargets`, shared). Drop = move, stay put. Hold one row 2 s → bar fills, "Opens here" pill → drop also switches there. Moving rows restarts the hold. Panel closes 300 ms after `dragover` stops reaching trigger or panel.
- **`state/tab-drag-store.ts`** bridges the strip's drag (set/cleared in `MainPanelHeader`, plus `application/x-dg-tab` mime) to targets outside the pane subtree.
- **`moveTabToWorkspace(…, { openTarget })`** activates the target after the move and omits the "Go there" toast action.
- **Files (same panel, `WorkspaceDropTarget`)**: a tree node or multi-selection dragged onto the affordance → "Send … to" panel; drop = `sendContentToWorkspace` → `POST /tabs` per item (now bumps target `updatedAt`, returns the workspace read); the current workplace / active bench are droppable for content (guarded open when active); hold 2 s follows. Tree drags are react-dnd → hover native, drop via `useDrop` (the HTML5 backend forces `dropEffect="none"` elsewhere).

- **Round-1 fix + Undo (2026-09-26)**: bench folder lists prefetch at drag start and seed from a 60 s cache (`usePrefetchTabMoveTargets`) so the panel no longer shifts under the pointer. Every move/send toast carries **Undo** for 10 s: tab move → membership back + reopen in the original pane (or close where followed and switch back); send → `DELETE /tabs` per item (now bumps the revision) or local close. "Go there" is the toast's secondary button.

### Drag-and-drop smoke (owner)
**Undo:** drop a tab on another workplace → toast shows **Undo** and **Go there** → Undo → the tab is back in the same pane, no conflict dialog, and the target no longer lists it → hold-drop (followed) → Undo → tab closes there, you are back in the source with the tab open → send a file → Undo → the target no longer has it → drop a file on the current workplace → Undo → it closes here.
**Shift:** drag a tab over the selector after a page load → the panel opens with every view workplace's folders already listed; nothing moves under the pointer while hovering.
**Files:** drag a file from the tree over the selector → panel opens with "Send … to", the current workplace listed as a droppable row → drop on another workplace → opens there as a tab, you stay, toast "Sent … to X" with "Go there" → hold 2 s → "Opens here" → drop → file opens there AND you land there → drop on the current workplace's row → it just opens here → drag a multi-selection → "Send N items to" → all open in the target → second window on the target → tab appears within the refresh cadence, no conflict dialog.
**Tabs:**
Drag a tab over the workplaces selector → the panel opens beneath it listing other workplaces with benches indented, the current one labelled "current" with only its benches → drag away from both → closes within ~300 ms → release the drag elsewhere → closes → drop on a workplace row quickly → tab closes here, toast with "Go there", you stay → hover a row → thin bar fills across it over 2 s → "Opens here" pill → drop → tab moves AND you land in that workplace, toast without "Go there" → hover a row ~1.5 s then move to another → bar restarts from zero, no pill until 2 s there → drop on a never-opened bench folder → bench materializes and holds the tab → reorder a workplace inside the real dropdown → unaffected → drag a file-tree node over the selector → panel does NOT open → after any drop the pane reshape overlays are gone.

### Smoke script (owner)
Right-click a tab → "Move tab to" lists the other workplaces, each with its workbenches indented; the current workplace shows as "current" with only its benches clickable → pick a sibling workplace → the tab closes here and a toast says "Moved … to X" with "Go there" → Go there → the tab is open in X, titled, in the top-left pane → from a view workplace, move a tab into a subfolder that has NEVER been opened as a bench → the bench materializes (it now appears in the selector's dwell submenu) and holds the tab → from that bench, move the tab back to the parent workplace → with a second browser window sitting on the target workplace, move a tab into it → the tab appears there within the background refresh cadence and neither window shows a conflict dialog → move a tab from a two-pane layout's right pane → it lands per the target's own layout (top-left when the target has no right ordinal) → right-click on a workplace with no other workplaces and no benches → "Create another workplace first."


## August 14, 2026 — Note Window block + clipboard round-trip fixes

**Tree**: main working tree (no branch yet — owner decides branch/PR)
**Status**: All CI gates green (typecheck, lint 149/175, collab:schema, markdown:blocks incl. new HTML-strictness layer, blockid:hygiene [new], extensions); production build verified locally; owner browser smoke pending. **⚠ Hocuspocus redeploy required post-merge** (new `noteWindow` node type — an un-redeployed collab server rewrites it to `unsupportedBlock`).

### Shipped in this arc
- **Note Window block** (`noteWindow`, `/window`, schema 1.15.0): windows any note or sidecar note inline; editable via the pane-identical runtime wiring (new `"note-window"` surfaceKind); presence-gated (shared 10s poller) snapshot mode when the target is live elsewhere; hover-visible refresh / "Sync latest" promote; picker (browse + search + blank-line create-at-top with required name); header rename that renames the actual file; Y.Doc-resident retarget history (copy/paste/duplicate/template-immune); collapsed expand-on-click nesting with depth cap 3 + ancestor-chain cycle guard; windows count as backlinks (+ AI context).
- **BlockIdPasteHygiene** extension (collision-scoped transformPasted re-id, all blockId-bearing types) + unconditional duplicate-route walk + `pnpm blockid:hygiene:check` (wired into build).
- **Bug fix**: mermaid/excalidraw header rename caret loss (title-only fast path via shared `inline-edit.ts` helpers) + blur/Enter commit that PATCHes the real ContentNode title (closes the rename desync).
- **Bug fix**: accordion "▶Title" paste artifact — `contentElement` on accordion/cardPanel/pullQuote parse rules; pullQuote also gained `priority: 51` (was losing its type to StarterKit's blockquote rule on every paste). New norm-free HTML round-trip layer in `validate-markdown-block-safety.ts` pins the class.

### Addendum (same day): ContentTreePicker promotion + pane tab-strip "+"
- Picker promoted to its canonical shared home: `components/content/pickers/ContentTreePicker.tsx` (owner-endorsed pattern). `NoteWindowPicker` is now a thin flavor wrapper (named inline-create rows, "Previously windowed" recents). Config surface: `disabledIds/disabledReason`, `recents/recentsLabel`, `inlineCreateRows`, `holdToCreate`, `eligibleTypes`, `searchPlaceholder`.
- **Pane tab-strip "+"** (`PaneTabAddButton`, mounted in MainPanelHeader after the last tab): click → picker → clicking a row opens that content as a tab in THAT pane; **press-and-hold a row (500ms)** → a blank note titled "Untitled" lands inline at that placement (sibling right after a file via sibling-index move; top of a folder) and opens in the pane — no naming step, user renames via existing affordances.
- Mobile-web-view proofing: hover-revealed Note Window refresh is now always visible under `@media (hover: none)` (hover-reveal is unreachable on touch).
- **🔥 REGRESSION FIX (2026-08-15) — cross-editor window-event leak.** `/mermaid` with N Note Windows mounted inserted a mermaid into EVERY open document (N+1 copies) and created N+1 visualization ContentNodes owned by scattered notes (why "referenced content" looked wrong). Root cause: `create-diagram-block` / `embed-diagram-create` are window-level CustomEvents with NO editor addressing, designed when exactly one MarkdownEditor was ever mounted — every instance (host + each Note Window + each split pane, which likely already had this bug) handled every event. Fix: dispatchers now put their `editor` instance in the event detail; listeners hard-bail unless `detail.editor === editor`. `block-attrs-change` got the same treatment (permissively — unaddressed dispatchers like PropertiesPanel keep broadcast) because blockIds legitimately repeat ACROSS documents (cross-note paste keeps ids), so a blockId-only search can cross-write attrs between two mounted editors. ⚠ Remaining unaddressed window events flagged for the nested-editor examination: `editor-image-upload`, `editor-open-ai-image`, `insert-ai-image`, `insert-ai-audio`, `scroll-to-heading`.
- **Picker create affordance redesign (owner, 2026-08-15):** the per-row "+ New Note" on files wrongly implied "add underneath that content." Now: folders + Root keep the "+ New Note" button ("inside" is their honest semantic); between sibling rows an **insertion gap** appears on hover (emerald line + plus marking the exact slot); clicking creates the note right there. Gaps render only at true sibling boundaries (skipped under an expanded container, where "after" would land below the subtree); faintly visible on touch (`hover:none`).
- **Picker unification + workspace view scope (owner, 2026-08-15):** the Note Window picker and the tab-strip "+" picker are now the EXACT same surface — the Note Window's named-create rows (blank-line required-name flow) were removed in favor of the shared quick-create affordances (folder/scope "+ New Note" + insertion gaps, default title "Untitled"). The **scope row** (root representation) is now a **view switcher**: clicking it lists available workspace views — ordered default-first (the active workspace's view when set, Root otherwise; check mark tracks the current selection) — and selecting one re-fetches the tree scoped via `?workspaceId=` (server resolves `viewRootContentId`). Placement math accounts for scope: top-level rows in a scoped tree parent to the view root, so "create at top of scope" and top-level gaps land inside the view, not at true root. Views come from `useWorkspaceViewOptions()` (workspace store via the core `@/state/workspace-store` re-export seam).
- **Picker interaction refinements (owner feedback on first smoke):** tree starts **fully collapsed**; rows with nested content show a chevron — **single click toggles expansion, double-click picks the container itself** (chosen over hover-to-expand for touch parity); leaf rows pick on single click. **Press-and-hold was tried and REMOVED (2026-08-15)** — its arming hint collided with the click-to-toggle gesture (flash on every folder click). Replaced by an **always-visible "+ New Note" button on every row** (folder → inside at top; file → sibling after) plus a pinned **Root row** (file-tree-style root representation) hosting the same affordance for top-level creation. Quick-created notes get the default title "Untitled"; renaming happens via existing affordances.

- **Height default + persistence (owner, 2026-08-15):** block default height 245. The last height the user sets on any window persists as `editor.noteWindowDefaultHeight` (settings-backed, cross-device) and is applied by both insert paths ("/" command + "+" gutter menu). Recording is transition-only (seeded ref on mount — merely opening a note with a custom-height window never overwrites the default).

### Smoke script (owner)
`/window` in note A → pick note B → type (editable) → open B in a second pane (same tab: both editable) → open B in a second browser tab → window flips to "Live elsewhere" snapshot ≤10s → edit in tab 2, hover-refresh in tab 1 → close tab 2 → editable again → retarget to a folder (sidecar REST; provoke 409 from another tab) → "＋ New note here" lands at top of folder → copy/paste the block → fresh blockId + empty history → duplicate note A → same → publish A → title-only placeholder, no UUID in HTML → window B inside B's windowed view → collapsed → expand = read-only snapshot → cycle → chip → B's links sidebar lists A with "window" badge. **Bug-fix smoke**: type a mermaid title continuously (caret survives) → blur → file tree shows new name; copy accordion (node + native selection) → paste → no stray line; same for cardPanel-with-header and pullQuote-with-attribution. **Picker smoke (both surfaces — tab "+" AND Note Window retarget, now identical)**: picker opens collapsed → single-click a folder toggles it, double-click opens/picks it → click a note → opens/retargets → hover the boundary between two sibling files → emerald insertion gap appears → click → "Untitled" lands in that exact slot → "+ New Note" on a FOLDER row → "Untitled" at top of that folder → "+ New Note" on the SCOPE row → "Untitled" at top of the current scope → **view scope**: click the Root/scope row → list shows [active view first, Root second] when a workspace view is active, [Root first, views after] otherwise → select a view → tree re-fetches filtered to it → create-at-top lands inside the view's root, not true root → rename via tab double-click. **Mobile web view smoke (REQUIRED before PR)**: open on a phone/responsive mode — picker fits viewport + scrolls; tap-to-expand + the per-row "+ New Note" buttons are comfortably tappable; Note Window refresh button visible WITHOUT hover (hover:none rule); tab-strip "+" tappable; rename input usable with software keyboard (warmUpMobileKeyboard).



## May 13, 2026 — Dark Mode Epoch Complete

**Branch**: `feature/dark-mode`
**Status**: Functionally complete; awaiting deploy to address production-version-skew collab edge case (see Followups below)

### Implemented

- **Sprint A — Foundation + Editor Surface**: theme provider + `useResolvedTheme()` hook + FOUC-prevention inline script (`lib/features/theme/`); settings UI in `/settings/preferences`; editor surface retrofit; ProseMirror prose CSS pass (body, headings, blockquote, callouts, wiki-link, block system); Liquid Glass surfaces refactored to CSS variables (auto-swap across all 42 callsites)
- **Sprint B — Long-Tail + Third-Party Viewers**: tables (brand-aligned shale/gold), calendar settings buttons, flashcards (panel + review overlay + flip animation polish + minimized edit affordance), settings pages, AI surfaces, people dialogs, common surfaces, admin pages, viewer chrome (Mermaid/Excalidraw/DiagramsNet toolbars); third-party viewer theme propagation (Mermaid, Excalidraw, DiagramsNet override-beats-global, OnlyOffice); hydration mismatch fix via `suppressHydrationWarning` on `<html>`
- **Sprint C — Cleanup + Test Harness**: signed-out / auth pages retrofitted; Playwright harness scaffolded with operational dark-mode coverage (4 signed-out routes, 8 baseline snapshots) + 10 non-operational stubs (auth, editor, file-tree, content, search, extensions); `tests/e2e/README.md` documents conventions; `DevThemeToggle` removed
- **Side quest**: slash command bug for `ExcalidrawBlock`/`MermaidBlock` — root cause was missing client-side registration; restructured to create-then-insert pattern to avoid collab sync race; verified solo dev workflow

### Decisions Locked During Epoch

- Default theme: `system` (follows OS)
- DiagramsNet per-diagram theme override: persists; reset-to-global preserved as future UX
- `/embed/*` honors user theme (overlay seam in light mode is a separate concern)
- Brand canvas stays at `#465E73` (shale-dark) — text colors tuned for it
- Bubble menus + small floating popovers stay always-dark; full-page dialogs follow theme
- Visual regression: minimal Playwright harness operational + stubs scaffolded for other categories

### Verification

- `pnpm typecheck` passes
- `pnpm collab:schema:check` passes
- `pnpm test:e2e` runs 8 passing + 90 skipped (baselines captured)
- Manual visual review across multiple iterations covered editor, dialogs, sidebars, blocks, flashcards, viewers, calendar settings, auth pages

### Known Followups

- **Production deploy of `feature/dark-mode`** unblocks the slash command bug for collaborating clients (server already had `ExcalidrawBlock`/`MermaidBlock`; production client schema needs to catch up)
- **Sanitization nuance**: user flagged that `unsupportedBlock` rewriting is too aggressive for nodes the server schema knows about — consider differentiating "client doesn't render" from "truly unknown" types post-deploy
- **Authenticated dark-mode tests**: 5 `dark-mode/authenticated-routes.spec.ts` tests are stubbed pending an auth fixture (`tests/e2e/_fixtures/auth.ts`) — should sign in a test user and persist `storageState`
- **Sprint C Playwright stubs**: 10 non-operational stub specs across `auth/`, `editor/`, `file-tree/`, `content/`, `search/`, `extensions/` are placeholders awaiting future sprints
- **`ProfileMenu`** (signed-in nav profile dropdown) still has some hardcoded light styles — not in user's testing flow, defer

### Files Touched (Summary)

- New: `lib/features/theme/{provider.tsx,useResolvedTheme.ts,script.ts,index.ts}`, `lib/domain/editor/extensions/blocks/pending-diagram-creates.ts`, `playwright.config.ts`, `tests/e2e/**` (12 specs + 1 README + 1 fixture)
- Major edits: `app/globals.css` (Liquid Glass CSS vars + phantom semantic vars + dark mode rules for headings/blockquote/callouts/tabs/calendar/etc.), `app/layout.tsx`, `app/page.tsx`, `app/(auth)/sign-{in,up}/page.tsx`, `lib/design/system/surfaces.ts`, `lib/domain/editor/extensions-client.ts` (block registration), `lib/domain/editor/commands/slash-commands.tsx`, `components/content/editor/MarkdownEditor.tsx`, all four third-party viewers + their toolbars, ~30 component-level retrofits across panels/dialogs/headers
- Removed: `components/dev/DevThemeToggle.tsx` and its mount

---

## May 4, 2026 — Browser Overlay + Associated Content Foundation

**Branch**: `codex/habit-tracker-block-prototype`  
**Status**: Implemented, awaiting manual overlay/browser smoke test

### Implemented
- Added canonical-first webpage identity and association persistence with `WebResource`, `WebResourceContentLink`, and `WebResourceViewState`
- Added new trusted-install browser-extension APIs for resource context, associations, content tree picking, note/external overlay editing, and overlay view-state persistence
- Broadened the app-side backlinks affordance into a generalized Links panel for notes and external content
- Added app-hosted extension overlay routes for note TipTap editing and external-link metadata editing
- Added an in-page browser overlay content script with a floating Digital Garden launcher, associated-content surface, quick-add connection surface, content-tree association picker, and saved floating/docked/embedded view restoration

### Verification
- `npx prisma generate` passed
- `pnpm typecheck` passed
- `pnpm build` passed
- Additive SQL for the new web-resource schema was applied without destructive table drops
- Manual overlay behavior, iframe loading on live sites, and Chrome/Vivaldi smoke testing still pending

---

## Apr 30, 2026 — Browser Bookmarks Sync Foundation

**Branch**: `codex/epoch-13-people-collab`  
**Status**: Implemented, awaiting manual Chrome/Vivaldi smoke test

### Implemented
- Added bookmark integration persistence in Prisma for browser extension tokens, bookmark sync connections, and per-node sync links
- Added a versioned browser-bookmarks API surface for capability discovery, token lifecycle, connection CRUD, bootstrap, browser push sync, app pull sync, and reading queue queries
- Expanded external reference payloads so bookmarks can carry normalized/canonical URL data, reading status, domain/favicon metadata, capture and match metadata, and preserve-HTML support
- Added a built-in Digital Garden settings page for browser bookmarks under `/settings/browser-bookmarks`
- Added an in-repo MV3 extension scaffold under `extensions/browser-bookmarks/browser-extension/` with popup, options, capture flow, bookmark observers, sync alarm, session capture, and rules import/export

### Verification
- `npx prisma generate` passed
- `pnpm typecheck` passed
- `pnpm build` passed
- Manual Chrome and Vivaldi smoke testing still pending

---

## Apr 29, 2026 — Stopwatch Block Prototype

**Branch**: `codex/habit-tracker-block-prototype`  
**Status**: Implemented, awaiting manual browser smoke test

### Implemented
- Added a new document-local `stopwatch` block with persisted count-up timing, lap capture, and style variants
- Implemented elapsed-time persistence from saved `startedAt`, `accumulatedMs`, and laps so running stopwatches resume accurately across reloads
- Added a dedicated Stopwatch properties panel for title, variant, accent color, lap visibility, and display toggles
- Registered the block in both client and server TipTap extension sets and added `/stopwatch` to slash commands
- Updated schema versioning and export fallbacks so the stopwatch remains readable in HTML, Markdown, and plain text

### Verification
- `pnpm build` passed
- Manual browser smoke test still pending

---

## Apr 28, 2026 — Habit Tracker Prototype

**Branch**: `codex/habit-tracker-block-prototype`  
**Status**: Implemented, awaiting manual browser smoke test

### Implemented
- Added a new document-local `habitTracker` block with `monthly-grid`, `weekly-grid`, and `streak-cards` presets
- Added inline boolean and count interactions with period navigation and computed stats
- Added a dedicated Habit Tracker properties panel for title, preset, week start, display toggles, and habit list editing
- Registered the block in both client and server TipTap extension sets and added `/habit-tracker` to slash commands
- Updated schema versioning and export fallbacks so the tracker remains readable in HTML, Markdown, and plain text

### Verification
- `pnpm build` passed
- Manual browser smoke test still pending

---

# Sprint 55: Block Wiring + UI Fixes + Auth

## Sprint Goal
Wire all Epoch 11 block extensions into the live editor, fix block interaction bugs, and resolve auth/settings regressions introduced by the SettingsInitializer.

**Status**: Complete ✅

## Success Criteria
- [x] `pnpm build` passes
- [x] All 6 layout/content blocks accessible via slash commands
- [x] All 6 form/input blocks accessible via slash commands
- [x] Block Column insert button works (empty columns only)
- [x] Form blocks insertable from Block Column `+` menu
- [x] Rating block clickable (no RangeError)
- [x] Date format setting in Properties Panel (not in block UI)
- [x] Tabs bar scrolls on overflow
- [x] "Save as Template" toolbar button in content header
- [x] OAuth redirect loop fixed (cookie on response object)
- [x] "Failed to fetch settings" on sign-in page fixed (silent 401)
- [x] Merge conflicts with main resolved (11 files — sidebar architecture)
- [x] Properties tab auto-appears in right sidebar when block selected

## Implemented

### Block Extensions (Sprint 55a)
- Registered all 6 content/layout blocks + 6 form/input blocks in `extensions-client.ts` + `extensions-server.ts`
- Added `/block` family + `/input` family to slash commands
- `block-columns.ts` (new): `blockColumns` + `blockColumn` node pair with:
  - `+` button visible only when column is empty (`data-empty="true"` CSS toggle)
  - Column count sync via `syncColumnCount()` in `update()` hook
  - `buildBlockInsertJson` default case now skips `content` for atom blocks

### Block UI Fixes
- **Rating RangeError**: switched `posAtDOM` → `block-attrs-change` CustomEvent
- **Date Input**: moved format selector from block DOM → Properties Panel (changed `displayFormat` to `z.enum()`)
- **Divider + Date Input**: added `showContainer` toggle in Properties Panel
- **Tabs**: added `overflow-x: auto; scrollbar-width: none` for horizontal scroll on overflow
- **Renamed**: "Date Picker" → "Date Input", "Columns" → "Text Columns", "Block Columns" → "Block Column"

### Right Sidebar — Properties Tab
- `state/right-sidebar-state-store.ts`: added `"properties"` to `RightSidebarTab` union
- `RightSidebar.tsx`: auto-switches to Properties tab on block select; reverts to Backlinks on deselect
- `RightSidebarHeader.tsx`: injects Properties tab entry dynamically when block selected
- `RightSidebarContent.tsx`: renders `<PropertiesPanel />` for `activeTab === "properties"`

### Save as Template
- `lib/domain/tools/registry.ts`: added `save-as-template` tool (surfaces: `["toolbar"]`, contentTypes: `["note"]`)
- `components/content/dialogs/SaveAsTemplateDialog.tsx`: dialog with name, default title, category picker + inline create
- `MainPanelContent.tsx`: wired `handleSaveAsTemplate` → `toolHandlers`
- `ContentToolbar.tsx`: added `BookmarkPlus` to icon map

### Auth Fixes
- `app/api/auth/google/route.ts`: set `oauth_state` cookie on `response.cookies` (not `cookieStore`) — ensures cookie attaches to redirect response
- `app/api/user/settings/route.ts`: broadened auth error check to catch `"Authentication required"` + `includes("auth")`
- `state/settings-store.ts`: added silent 401 return — uses defaults, no error logged (fixes sign-in page flash)

## Merge Conflict Resolution
- 11 files merged with `main` (which had the new `useRightSidebarStateStore` per-content-id tab architecture)
- Block files kept with sprint branch changes
- Sidebar files taken from main then Properties tab re-integrated on top

## Notes
- Block Builder modal approach was pivoted — blocks now use inline insertion + right-panel Properties (per memory)
- `pnpm build` passes as of final commit `ab52261`
