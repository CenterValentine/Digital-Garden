# Sprint Backlog

**Prioritized work items for upcoming sprints, organized by epoch.**

**Sprint Execution Protocol**: Before commencing any sprint, always ask the user for input before planning and executing — there may be additions or modifications.

---

## Chat note editor — an older copy in the same chat retires itself (owner idea, 2027-01-01, branch `experiment/mcp-editor-claude`; report `MCP-NOTE-EDITOR.md`) — ⚪ not planned

**Why.** Each time the AI opens a note, the chat app draws another editor and leaves the earlier ones live. One chat can hold several editors on the same note, and nothing says which is current.

**What the person sees**

- When the same note is opened again further down the same chat, the older editor shrinks to one line: **"Open further down ↓"**. Clicking it scrolls to the newer editor.
- Beside it, **"Bring it back here"** reopens the editor where it was, for when the note is needed at that point in the chat.
- Only for the same note in the same chat. A different note, or the same note in another chat, is left alone.

**Rules**

- **Unsaved typing is saved first.** The older copy folds only once the garden confirms the save. If the save fails, the app is offline, a conflict is waiting for an answer, or the person is typing in it, it stays open.
- **"Bring it back here" lasts.** Returning to the chat must not fold it again. A later opening of the note may.
- **If in doubt, stay open.** Two live copies are safe today, because saves are checked against a version and merged. A wrongly folded editor is worse than a spare one.

**How (checked 2027-01-01)**

- **Finding the newer copy:** Claude documents this pattern ([Supersede older widget instances](https://claude.com/docs/connectors/building/mcp-apps/instance-supersession)): the server puts an order key in each tool result, and the copies compare keys over a `BroadcastChannel`. In Claude the channel covers one conversation by default. Include the note id in the channel name.
- **The order key is new work.** `garden_open_editor` returns the same ticket every time for a note, so two openings can't be told apart. Use the server's time, never the moment a copy loads: chat apps load old copies late, as they scroll into view. Results from before this change have no key and never fold.
- **Only loaded copies hear each other.** Claude can unload one that is far out of view. For those, the older copy could ask the garden when it loads or regains focus (`garden_load_editor` already runs then). That needs the chat's identity: ChatGPT sends one, Claude doesn't.
- **Scrolling:** no MCP Apps, ChatGPT or Claude call for it was found in their docs. A probe in headless Chromium worked another way: the older copy messages the newer one, which calls `scrollIntoView()` on itself, and the page scrolls. It needs both copies to share an origin; without `allow-same-origin` nothing moved. Untried in a real chat app. Where no newer copy answers, show the line without the scroll action.
- **Remembering the choice:** the View already keeps unsaved text with the host (`ui/set-view-state`). "Kept open here" can go beside it, where the host supports that.

**Decided (owner, 2027-01-02): the most recent copy is the preferred one, never the oldest.**

- The newest copy stays open. Older ones fold, and "Open further down ↓" always leads to the newest.
- "Bring it back here" opens an older copy as an extra. It doesn't fold the newest or take its place. Both stay current, because an open editor now picks up changes made elsewhere.
- **Possible later, only if someone asks:** a setting for which copy stays open (newest or first). Keep the rule in one function so it could be added. Don't build the setting now.

**Done when**

- [ ] Open a note twice in one chat → the first folds to one line, and clicking it scrolls to the second.
- [ ] Type in the first and open the note again straight away → the typing is in the second.
- [ ] Go offline with unsaved typing in the first → it stays open.
- [ ] Bring it back in place, leave the chat and return → it is still open there.
- [ ] Tried in ChatGPT and in Claude; record which of them scroll.

## Chat note editor — formatting blocks readable in the chat (owner request, 2027-01-02, branch `experiment/mcp-editor-claude`; report `MCP-NOTE-EDITOR.md`) — ⚪ not planned

**Why.** A formatting block the chat editor can't edit is a dashed box with its name and the first 160 characters of its text. The note's own shape is lost there: a card, a quote and a section title all look the same.

**What the person sees.** The block drawn as it reads in Thinketh: its text, its layout and its links, in the person's own palette. It can be moved, copied or deleted as a whole, and "Edit in Thinketh ↗" shows on hover or when it is selected. Its words can't be typed in.

**Already editable, so not part of this:** headings, lists, checklists, quotes, code, tables, callouts, and (2027-01-02) **columns, block columns and tabs**. Inside a column or tab, a block from the lists below is read-only like anywhere else.

**Round 1: blocks that hold writing.** They need the garden's text and a few settings, nothing from the network.

| Block | To draw |
|---|---|
| Pocket (node type `accordion`) | Header at its level, with a triangle that opens and closes it here only |
| Card / Panel | Header, border and background, with the content inside |
| Section Header | The title at its level, with its rule |
| Pull Quote | The quote and who said it |
| List (styled) | Its marker and columns |
| Styled Divider, Spacer | The line, its label, the gap |

**Round 2: blocks made of short fields**, drawn from their settings alone: Table of Contents, Timeline, Process Steps, Feature List, FAQ, Stat Block, Metrics Strip, Stats Table, Skill Badges, Tag Cloud, CTA Banner, Pricing Card, and the text of Testimonial, Person, Project, Post and Bookmark cards without their pictures.

**Needs its own design first**

- **Anything with a picture, sound or video** (Image, Gallery, Hero, Logo Strip, Audio, Video). The View has no network access on purpose, so pictures would have to come through the chat app. Until then: a frame with the caption or alt text.
- **Live blocks** (calendar, habits, stopwatch, summaries, recent posts, note windows, flashcards, drawings, diagrams, form fields). Their content isn't in the note. They stay as boxes.
- **Private text** stays a label with nothing of its content. That is not a gap.

**How**

- Keep the seal. The stored block stays on the server and is swapped back at save, so a drawing that is wrong or out of date can never damage the note. Only what is shown changes.
- `seal.ts` sends a small description beside the reference (`{ heading, text, items, … }`), built by one function per block and run through `stripPrivateContent` first. No HTML from the server is put in the page.
- Content inside a Pocket or Card goes through the same sealing as the rest of the note, shown with editing off.
- Count the description towards `MAX_BLOCK_CHARS`. A block that is too long falls back to today's box. So does a block type with no drawing.
- Gate: each block in Round 1 and 2 has a description, and none contains private text. The browser smoke draws one of each in light and dark.

**Worth asking when it is planned:** Pocket and Card hold ordinary paragraphs, like columns do. Making them editable is about the same work as drawing them read-only.

## Settings a block loses when the server edits its note (found 2027-01-02, same branch) — ⚪ not planned

Thinketh's editor and the server each have a copy of every block's settings. Where the server's copy lacks one, any edit made on the server to that block (an AI's, for instance) drops it. Tabs lost "Show border" this way; that is fixed, and `note-editor:check` compares the two for columns and tabs.

- ⚪ Still missing on the server: Date Input (`displayFormat`, `customFormat`, `showContainer`), Rating and Timestamp (`showContainer`), Daily and Weekly Summary (`templateDateMode`). `image.uploading` is also absent, which is right: it only matters during an upload.
- ⚪ Columns and Block Column disagree on a default: with no stored value, the server says "show border" and the app says not to.
- ⚪ Widen the check to every block, so it can't happen again.

## Settings → AI is unreadable in places once a connection exists (2026-12-29, found by PR #399's census state)

The census test user had no connection, so these were never measured. `settings/ai:scribe-models` measures them now and they sit in the baseline as known debt. All are in `AIFeatureRoutingPage.tsx`, `AIConnectionsPage.tsx` and their cards, and all predate Scribe.

- ⚪ **Dark:** the routing rows' `text-gray-500` is 2.14:1 (about 40 texts). **Light:** the "Gateway" badge is 1.52:1, "Usage" 1.16:1, the gold "Manage connections →" links 2.25:1.
- ⚪ **No accessible names:** 17 buttons and 15 selects (axe `button-name`, `select-name`).
- The fix is the palette roles, then adding both files to `MIGRATED_REGIONS`.

## Themes — the admin chooses the site's design theme (owner idea, 2026-12-27, follows PR #398 `feat/themes-thinketh`; plan `THEMES-PLAN.md`)

Users choose their own look in Settings → Appearance (#398: Classic, or Thinketh with Brass, Sage, Mist, Silver or Ember). This gives the admin the same choice for the whole instance.

- ⚪ **Admin picks the instance look.** One instance-wide setting, `appearance.defaultLook` (a palette id; code default `classic`), declared in `lib/domain/platform-settings/registry.ts` and changed in the admin panel, with an audit-log entry like every platform setting. A missing row reads as the default, so there is no migration and no backfill. It is what anyone sees who has chosen nothing: new accounts and signed-out pages (sign-in, sign-up). A user's own stored choice always wins.
  - Wiring: the root layout reads the setting and gives it to the pre-hydration script, which today inlines the code constant `DEFAULT_PALETTE_ID` (`lib/features/theme/script.ts`). The two account-creation points (`lib/infrastructure/auth/oauth.ts`, `app/api/auth/sign-up/route.ts`) stamp it into the new account's `ui.palette`. **Built 2026-12-30 with a constant:** `newAccountSettings()` and `newAccountLookCookie()` in `lib/features/settings/new-account.ts` stamp `thinketh` today, and `pnpm new-account-look:check` pins every creation site; this setting would replace that one constant. Stamping at creation is what keeps existing users unchanged: a settings save writes every default into the account, so "never chose" and "chose the default" can't be told apart afterward.
  - Gate before the instance default is ever Thinketh: the Thinketh census (palette axis, THEMES-PLAN Step 4) shows nothing that must be fixed. Met 2026-12-30 (0 must-fix, #407), so new accounts already start on Thinketh.
- ⚪ **Maybe: limit which looks users may pick.** The admin narrows the picker to a subset (for example Thinketh only). Not needed for the first version.
- ⚪ **Maybe: lock the look.** One look for everyone, with no picker, for a branded deployment.
- **Open questions for the owner:**
  1. Does "layout" mean only the look (palette and accent), or also layout presets such as panel arrangement and density? This item assumes the look only.
  2. The existing platform-settings API is owner-only (`requireRole("owner")`). Should the admin role be able to change this one?
  3. Should published public pages follow the admin default, or keep their own theme?

## Scribe — PR 2 / PR 3 and deferred items (2026-11-04, branch `feat/scribe`; plan: SCRIBE-PLAN.md)

PR 1 is the migration train (kind, lineage, routing pin, sheet, policy, delegation, reorganize, links). What it deliberately leaves for later, from the plan's §4 and §8:

- [ ] **PR 2 — `propose_landing` + compound card** (P4): row + independently-rejectable context enhancements, one-transaction Apply, freshness read as the license, the plant/bug "create a database" offer via `target.create`.
- [ ] **PR 3 — `/scribe` route** (P8 option C): day-grouped stream, search over `title` + `textCache` (the `search` option already exists on `listConversations`), ledger inspector (the only way to un-decline), session thresholds as settings.
- [ ] **Dictation** (P10): mic + bytes endpoint + STT provider ladder; ElevenLabs Scribe as the second provider.
- [ ] **Directness dry run is a column check, not a full validation.** `scribeDirectnessFor` verifies every named column exists, is writable, and is not a relation; it does not run cell coercion. A value that fails coercion lands as a direct write with the rejection in the text (rows created without that cell) — same as any insert today. Tighten when PR 2's apply path exposes a validator.
- [ ] **Undo for `update_row` landings.** The receipt carries the row id but no previous cells; only inserts are undoable in PR 1. Capture `before` cells in `applyRowUpdates` for a `restoreCells` undo.
- [ ] **Session-boundary divider persistence.** PR 1's "New session · N h idle" line is transient in the sheet; persist it as the new session's first-message metadata (`sessionBoundary`) and render it from the transcript.
- [ ] **Fold-threshold segmentation** (P2): PR 1 segments on idle gap only; add the 40%-of-context trigger when the client can read the post-fold size.
- [ ] **Meeting follow-ups** (owner question 2026-10-17, plan §8): resurfacing from the ledger + a due-today Inbox digest cron; none of it needs a new container.
- [ ] **Launch context is not persisted.** `launchedFrom` (the note/folder Scribe was opened from, P9) rides the request body and the scribe store only; a reloaded session forgets it. Persist it on the conversation (a PATCH-able field or first-message metadata) once PR 3's route needs it.
- [ ] **Escape closes the sheet and the chat control panel together.** Both listen on `keydown`; the sheet should swallow the key when the control panel is open. Small, but it surprises. Same for the composer's "+" tree picker (`ContentTreePicker` listens on `document` in the bubble phase; the rung picker's menu already uses capture + `stopPropagation` — do the same, or give the sheet one "inner surface open" check).
- [ ] **Local smoke blocked by the shared dev DB.** `prisma migrate deploy` fails with P3009 on `20261026120000_research_runs_follows_chunks` (another branch's failed migration). Resolve it (`migrate resolve --rolled-back` or `--applied`, whichever happened) before smoking Scribe locally; per-worktree databases (`PER-WORKTREE-DATABASES.md`) avoid the collision next time.

## MCP Apps — open in the app, note cards, approvals, runs (2026-12-10, plan `MCP-APPS-PLAN.md`, branch `feat/mcp-apps`)

Owner accepted every recommendation 2026-12-10 (D1–D14). Phases in plan §11; P1 and P8 are independent.

- 🟡 **P0 — verify (code side done 2026-12-13):** ✅ `server/discover` answers (2026-07-28) and `initialize` answers (2025-11-25), both list the same tools (`mcp:protocol:check`); ✅ SDK 2.3.1 has **no runtime for `tasks/*`** (wire types only), so Way B would be hand-built and `tasks` is deliberately not advertised; ✅ URL elicitation on the 2026 wire is an `input_required` result (its `requestState` must be integrity-protected; a 2025-era request gets the SDK's compatibility shim). ⚪ Owner / prod: do cards render in ChatGPT (dev mode) and Claude, which clients honour URL elicitation, the Chrome WebMCP origin-trial token.
- 🟡 **P1 — open in the app:** ✅ `/open/<uuid>` launcher; ✅ desktop `native:open-content` (no reload, Finder opens too); ✅ `openUrl` on MCP item results (lists: one `openUrlTemplate`); ✅ `garden open`; ✅ signed-out links keep their id through sign-in (and the `/\host` open redirect closed); ✅ §1.6 preferences: Settings → Links & Desktop (open links in: desktop / browser / ask; where: new tab / current pane / opposite pane), with an (i) on each; "Bring the app to the front" and "Let AI open notes" move to P6, "Remember which chat" is P4. Owner smoke owed (prod): desktop no-reload open, the scheme handoff on `/open/`, `garden open <id>`, changing "open links in" on the settings page.
- 🟡 **P2 — note card** (`ui://garden/note-card.v1.html`) + `garden_item_status` — built and gated 2026-12-13 (`mcp:apps:check`, `mcp-apps:smoke`); owner prod smoke owed: the card renders in ChatGPT and in Claude, **Open** opens the note, a trashed note shows "in the trash".
- 🟡 **P2b — edit review card** (Keep / Revert; deadline = snapshot retention; never wipes later user edits) — built and gated 2026-12-14 on PR #357; owner prod smoke owed: have an AI append to a note, **Revert** it (the note returns to its earlier text), then edit the note yourself after another AI edit and confirm Revert refuses.
- 🟡 **P3 — approvals (built 2026-12-14 on PR #357):** ✅ Redis approval record bound to user + token + the exact rows, `/approve/<id>` with Approve/Decline buttons (a GET never decides), `POST /api/approvals/<id>`, and the `garden_delete_rows` link fallback for clients that cannot ask (ChatGPT); `mcp:approvals:check`. Owner prod smoke owed: in ChatGPT, ask the assistant to delete one of **your own** rows in a database whose "AI deletes rows" is "Ask me" — it should hand you a link; open it signed in (the rows are listed, nothing happens until you click), **Approve**, tell the assistant, and the row goes to the trash (Undo restores it); then try **Decline** on another and confirm nothing is deleted. ⚪ URL elicitation (waits for a client that declares it). ⚪ The capability upgrade (needs the owner's go-ahead — it changes what a token may do).
- 🟡 **P4 — chat provenance, "Back to chat" (Sprint 79, built 2026-12-26 on `feat/chat-provenance`; plan `CHAT-PROVENANCE-PLAN.md`):** ✅ AI-written notes carry a private link back to the chat that wrote them (Codex: a server-built `codex://threads/<id>`, confirmed live on three threads; Claude and ChatGPT: "Written by <app>" with **Switch to <app>** in the desktop app, and "Link this chat…" to paste an address), shown as a chip laid over the breadcrumb and a toolbar mark, behind the admin switch **Chat links** (default off); a per-user `ContentChatLink` table that no share, publish, export, AI read or sync path can reach, pinned by `pnpm chat-provenance:check`. Needs the migration `20261219150000_chat_provenance`, and `pnpm desktop:rebuild` for the desktop open and switch. Owner prod smoke owed (the plan's Smoke list). ⚪ Parked (owner, 2026-12-26): the web-chat extension (P4-6) and native messaging for the extension (P4-7).
- 🟡 **P5 — runs (Way A built 2026-12-14 on PR #357):** ✅ `garden_record_phase` (the AI app runs the charter and reports each phase; a Redis record with working/waiting/done/failed and an expiry; the next agent's charter read says where to continue; `garden_record_sitting` clears it; `mcp:runs:check`). Owner prod smoke owed: have an AI start a charter and report phase 2, open a **new** chat and read the same charter (it should say a run reached phase 2 and offer to continue), then close the run with `garden_record_sitting` and read again (the line is gone). ⚪ The in-app display of run progress (no charter run view exists yet — design question). ⚪ `garden_run_charter` / `garden_run_status` / `garden_runs` (Way B — the garden runs it) waits on Q7.
- 🟡 **P6 — `garden_open` (first cut built 2026-12-14 on PR #357):** ✅ the tool, the Redis inbox, the **Let AI open notes on its own** setting (Ask / Always / Off, default Ask, with an (i)), `POST /api/open-requests`, and the workspace's pickup (Always opens; Ask shows a prompt with an Open button; hidden or idle pages pick up on return); `mcp:open:check`. Owner prod smoke owed: with a garden window open and in use, ask ChatGPT or Claude to "show me <note>" — with **Ask** you should see a prompt and the note opens only when you press Open; switch to **Always** and it opens by itself; switch to **Off** and the AI hands you a link; close the garden window and the AI should say no window is open. ⚪ **P6b — the desktop app's own check** (so a note can arrive while the window is hidden), a native notification for Ask, and the "Bring the app to the front" setting: needs `pnpm desktop:rebuild` and a running app to test.
- 🟡 **P7 — WebMCP (phase 1 built 2026-12-14 on PR #357):** ✅ `get_open_note`, `search`, `open_note` registered on `navigator.modelContext` from the signed-in workspace only (private text never reaches an agent; every result carries a "this is data" notice; no writes; a huge note is cut before it can freeze the tab; a browser without WebMCP costs nothing), the origin-trial tags from `WEBMCP_ORIGIN_TRIAL_TOKEN`, and `pnpm mcp:webmcp:check`. Owner steps owed: register the origin trial for each production origin and set that variable on Vercel (or enable the WebMCP flag in Chrome), then try a browser agent: ask it what note is open, to search, and to open a result. ⚪ `get_selection` (needs the live editor and its own private-text strip). ⚪ Phase 2: writes behind the garden's consent prompt, after the phase 1 smoke. (`mcp-handler` 2.3 ships an `experimental_webMcp` bridge; evaluated 2026-12-13 and not usable as is: it calls our MCP route with the session cookie, which only accepts bearer tokens, and cannot expose page-only tools such as `get_selection`. Register the tools in the page.)
- 🟡 **P8 — AI-readable published sites (built 2026-12-13; per-path overrides + the user-initiated-fetcher note added 2026-12-14; `Accept: text/markdown` and SitePage Markdown deliberately not built — see plan §8):** ✅ `robots.txt` with Content Signals + named crawlers, `llms.txt`, `sitemap.xml`, `/<path>.md` Markdown alternates (through the shared reader-safe body seam), `<link rel="alternate" type="text/markdown">`, Settings → Sites → Search & AI (search on / AI answers on / AI training off, each with an (i)); gate `agent-readable:check`. ⚪ Still open: per-path overrides UI (the builder already takes them), `Accept: text/markdown` negotiation, Markdown for composed SitePages, re-check the crawler names against vendor docs, owner smoke on prod (curl the `.md`, `/llms.txt`, `/robots.txt` on both domains).
- 🟡 **An AI's presence on an open note (first cut built 2026-12-14 on PR #357; plan §10.1):** ✅ an AI chip ("ChatGPT is reading", "Claude edited this 20 s ago") on the note's tab for its owner, recorded in Redis by the MCP wrappers that already find the item, delivered in its own field of the presence poll, `pnpm mcp:presence:check`. Owner prod smoke owed: have an AI read a note you have open (a chip appears within the poll interval and fades two minutes after), then edit it ("is editing"). ⚪ The block being edited, the charter phase and "Back to chat" (later layers). The original ask (owner, 2026-12-10): with a note open, see "ChatGPT is reading" / "Claude edited this 20 s ago" beside the human presence avatars. MCP tools touching an item write a short-TTL Redis entry (client name from the OAuth client or token name); the existing presence route merges it, so no new poll and no Neon writes. Later: the block being edited, Way A's phase, "Back to chat". Open: whether collaborators on a shared note see it (owner-only first).
- ⚪ **P9 — discovery:** server card + verified registry listing, once the spec is final.
- ⚪ **Mobile:** inbound links → `native:open-content`; Android App Links; iOS universal links wait on the paid Apple program (owner enrolls January 2027, D17).
- ⚪ **After Scribe:** `garden_scribe` over MCP, then an A2A card if enterprise platforms matter.

## Garden skill pack — its own sprint (owner, 2026-12-10)

- ⚪ **Design a high-quality Agent Skills pack and its maintenance plan** — a "working with my garden" SKILL.md pack for every skills-capable agent, and *skills as folders* (a folder holding a `SKILL.md` note becomes a skill the garden serves and exports). Owner wants a dedicated sitting to design it; starting material: `desktop/resources/claude-plugin/…/live-demos/SKILL.md`, `lib/domain/ai/charters/import/skill-md.ts`. Pointer in MCP-APPS-PLAN §12.

## n8n for users — garden-gated n8n + automatic sign-in (2026-12-12, plan `N8N-FOR-USERS-PLAN.md` §0) — 🟡 decided, building

- ✅ **Gate + automatic accounts + viewer** built on `feat/n8n-gate` (spike done 2026-12-12). Deploy per `infrastructure/N8N-GATE-SETUP.md` Part 3; owed at deploy: leak crawl as a test member, `/rest/push` origin on the davidvalentine host, `DELETE /rest/api-keys/:id`.
- ⚪ **Still in §0:** desktop on thinketh + in-app Pop out; n8n email through Resend (invite template must read "your workflow editor is ready").
- ⚪ **Then MCP editing of n8n workflows** through each user's own n8n key, with version checks (the canvas save is last-write-wins today).
- ✅ **n8n Flow creation is `member` and above** (`feat/n8n-gate`; was any signed-in user).
- ⚪ **Two-factor or passkeys for garden password accounts** (owner, 2026-12-12). After §0 the garden login is the one lock in front of n8n too; Google accounts already have Google's two-factor.
- ⚪ **Later sprint:** connect a user's own n8n or an official n8n account (§2B); n8n → garden callbacks through OAuth consent (§4).

## Tab switching — after the stuck-skeleton fix (2026-12-09, branch `fix/pane-skeleton-and-scroll`)

- ⚪ **Warm note paint past provider eviction.** Notes stop painting from cache after 5 min because the cached payload becomes the rebuilt collaboration runtime's `initialContent`, and its bootstrap blocks editing when "payload has text, server copy is empty" — a payload older than the runtime can carry text the note has since lost. Make the bootstrap consult the revalidated payload (or the server's stamp) instead of the painted one, then raise the note limit in `maxPaintAgeMs`. Gate: extend `pane:paint:check`'s age pins.
- ⚪ **Mint content ids in the browser; retire `temp-` ids.** The tree's inline create shows a `temp-<ts>-<rand>` placeholder until `POST /api/content` returns the database's UUID, then swaps it in the tree, tab, selection and caches — every miss of that swap has been a bug (`865ab132`, `3b9892f9`, the chat-cache 500s, the temp-pane timeout). With `crypto.randomUUID()` on the client and the create routes accepting a well-formed, unused id, the placeholder IS the real id and there is nothing to swap.

## Logging — a signed-out request isn't a failure (2026-12-08, found on PR #343's CI)

- ⚪ **Quiet the `auth:session:failed` noise for signed-out visitors.** Every publishing-visual CI run logs ~190 `✗ auth:session:failed  session lookup … Authentication required` lines (188 on PR #343's green run, 189 on `main`). The tests are signed out by design; a public page (NavBar or a client component) calls an authenticated API route, and the shared `withSpan({ layer: "auth", name: "session" })` pattern — in **105 routes** — records `requireAuth`'s "Authentication required" as a failed span. It reads like an auth outage and buried the real failure (a cold-compile race) when triaging. Do: (1) find which route the public pages call while signed out and stop calling it when there's no session; (2) make "no session" an expected outcome — the 401 still returned, the span marked `outcome: unauthenticated` at info level instead of `✗ failed` — in one shared helper rather than 105 call sites. Gate: the publishing-visual job's log has no `auth:session:failed` for signed-out page loads.

## Live Demos — after L2a (2026-12-06)

- ✅ **Vercel Sandbox render backend (2026-12-07, `feat/sandbox-render`)** — built: admin switch default OFF, fork-per-render from `dg-render-base`, `SandboxUsage` ledger + $5 wall. Owner: migration + `DEMO_SANDBOX_*` env. Follow-ups: a GET cleanup cron for stray render VMs (each has a 2-min Vercel-side timeout, so low priority); fold snapshot storage (~cents/month) into the ledger if it ever matters.
- ⚪ **Run Browserless on the home server** (`ghcr.io/browserless/chromium`, env `TOKEN`, port 3000) and set `DEMO_RENDER_URL` / `DEMO_RENDER_TOKEN` in Vercel; then verify the HTTP render path end to end (built to the documented `POST /function` API, not yet exercised).
- ⚪ **Vercel build costs:** ignored build step for docs/scripts-only pushes; consider `vercel build` in GitHub Actions + `vercel deploy --prebuilt`; keep on-demand concurrent builds off; Spend Management alert (notify only). Context: a past ~$80 surprise from enhanced builds.
- ✅ **L2 leftovers + L2c + L2d (2026-12-08, `feat/live-demos-l2-finish`)** — toolchain mode, desktop build publishing + Connect Claude Code, cloud workspaces behind the wall. Follow-ups below.
- ⚪ **Finder: say why a demo-into-demo move snapped back.** The server refuses (D24) and the extension puts the folder back silently; File Provider has no message channel, so a Desktop-app notification is the likely route. Only if the silent snap-back confuses.
- ⚪ **Cloud workspace live reload:** the draft proxy is plain HTTP (GET/HEAD), so Vite's HMR websocket doesn't connect — the owner reloads to see changes (D23). Proxy the websocket if reload-on-save isn't enough.
- ⚪ **Workspace output folders beyond the defaults:** `buildCommand` / `outputDir` / `devCommand` are settings with defaults (`npm run build` / `dist` / `npm run dev`) but no UI to change them yet.
- ⚪ DG's own chat gets the same demo operations as chat tools (the functions in `extensions/live-demos/server/ai-files.ts` are surface-neutral).
- ⚪ `garden_demo_upload` for binaries into a demo by path (today: `garden_upload_file` with the demo or a folder in it as parent).

## Live Demos — smoke and setup still owed (2026-12-10)

- ⚪ **Phone + cloud workspaces smoke:** from a phone chat, `garden_demo_render` (then read `SandboxUsage`); switch on Cloud workspaces and run `npm install` → build → serve, idle > 5 minutes → Paused. #343 and #344 carry the lines.
- ⚪ **L3 and L4 smoke:** forms, Leads, limits, `.env`, Stripe, HubSpot, hooks, dependency requests. Production shows no `action` events, `.env` items or dependency decisions. #346 and #347 carry the lines.
- ⚪ **Finder-origin edits and `garden publish-demo`:** no `finder` change event and no release for the Vite demo yet. #342 and #344.
- ⚪ **Merge #349,** then confirm the spend webhook: the secret was added after the last deploy, so it answers 401 until then. Send the 50% and 100% test calls from its checklist.
- ⚪ **Owner infra:** Firewall rule on `/_dg/api/*`, Public Suffix List entry for notetrellis.com, optional `DEMO_RENDER_URL`.
- ⚪ **Rebuild the Mac app from the #345 branch** (or after it merges): `/Applications` holds a `main` build with the earlier icon.

## Live Demos — after L5 (2026-12-09)

- ✅ **L5 AI in demos (2026-12-09, `feat/live-demos-l5`)** — `ai` action, `dg.chat()`, budgets, transcripts, `OWNER_CONVERSATION`, demo-sweep cron. Owner: migration + route + switch.
- ⚪ **Model fallback while streaming** — today the route's primary model only (D51); a fallback needs a reply that hasn't streamed yet, or a non-streaming first token check.
- ⚪ **Per-demo model choice** — an optional `model` in the `ai` action, limited to the owner's priced models.
- ⚪ **Transcripts through the full chat renderer** — today plain bubbles in the Live Demo panel in the right sidebar (D54).
- ⚪ **Tool calls shown in transcripts** — recorded in message metadata, not yet displayed.

## Live Demos — after L4 part 1 + L2e (2026-12-09)

- ✅ **L4 part 1 + L2e (2026-12-09, `feat/live-demos-l4`)** — `.env`, email / workflow / vendor actions, inbound hooks, dependency trust list. Owner: migration + `DEMO_DEPS_SIGNING_KEY`.
- ⚪ **Per-app vendor receivers** (HubSpot, Intercom): webhooks signed per app need an app-registration store and routing to pinned demos (D45). Until then the per-demo URL refuses those verifiers.
- ⚪ **Standard Webhooks verifier** for vendors that use it (only the three profiles' verifiers exist).
- ⚪ **`sms` action kind** — waits for the SMS work in comms.
- ⚪ **Chat dependency tools** — when DG's chat gets demo tools, reuse `requestDependency` (D48).
- ⚪ **yarn / bun lockfile parsers** — toolchain publish refuses them today; add only if a demo needs one.
- ⚪ **Unpinned CDN imports:** warn today; block once the owner wants it.

## Live Demos — L2 onward (2026-12-03, plan `LIVE-DEMOS-PLAN.md`, branch `feat/live-demos`)

- ⚪ **L2 getting code in:** dialog Upload (.zip / folder), Ask AI (chat targeted at the demo), From Claude Code; MCP `garden_sync_folder` + `garden_publish_demo` (`garden:demos` grant) and matching chat tools; source tracking + Check for updates.
- ✅ **L3 gateway (2026-12-08, `feat/live-demos-l3`)** — built on the demo host (`/_dg/…`, D35), actions file frozen per release, `db.read` / `db.insert`, limits, alerts, Demos overview, demo databases, draft CSP, `demos:gateway:check` + `:smoke`. Owner: Firewall rule on `/_dg/api/*`, Public Suffix List. Follow-ups:
  - ⚪ **Actions on resources linked from outside the demo** (an explicit link list in `garden.actions.json`, each confirmed in the tab). Today: inside the demo only.
  - ⚪ **`dg.track` props** are dropped (only the event name is logged); store a small capped JSON if the overview needs them.
  - ⚪ **Reset to seed restores values, not relations** — fine while demo databases are plain-column only.
  - ⚪ **`db.update` / `db.delete` for a visitor's own rows** (e.g. edit a submitted form) — needs a visitor-scope rule like `rows: "visitor"`.
  - ⚪ Creating a `phone` column through `garden_demo_data` create may be refused (phone isn't a proposable type in `applyLinkedSchema`).
- ⚪ **L4 secrets + outbound:** `env` content type (names-only egress gate), n8n, Resend email (shared send module), inbound webhooks, Stripe test mode.
- ⚪ **L5 AI in demos** (budgets via `pricing.ts`; transcripts on `Conversation` + `demoId`/`expiresAt`, daily `demo-sweep` cron). **L6** fake logins, esbuild. **L7** split host project, export to GitHub.
- ⚪ Settings page for Live Demos (read-only origin + verification status, defaults). L1 reads `LIVE_DEMOS_ORIGIN` / `LIVE_DEMOS_DISABLED` from env.
- ⚪ Slug → release cache is per instance (15 s TTL); move to tag invalidation if publish-to-visible lag matters across instances.
- ⚪ **Make Live Demo from this folder** (right-click a folder): the server already supports serving a folder in place (`DemoPayload.siteRootId`); the dialog no longer offers it (owner, 2026-12-05: "+" decides location).
- ⚪ Restore from trash doesn't re-check the demo-nesting rule (an item's old parent may have moved into a demo meanwhile). Rare; check in `trash-content.ts` restore if it bites.
- ⚪ Release storage cleanup: releases are never deleted (rollback history). Add a retention rule (keep last N) and delete orphaned objects with the demo.

## Notes hold content — follow-ups (2026-12-02, branch `feat/note-nesting`; plan: work-tracking/NOTE-NESTING-PLAN.md)

- ✅ Every note holds content; trash works on subtrees; document icons; folder custom icons (see CURRENT-SPRINT).
- ⚪ **Workflows inside a trashed folder or note keep running.** Only the trashed node itself is deactivated; the subtree is now soft-deleted with it, so its workflows should be paused too (and reactivated on restore).
- ⚪ **A rename doesn't recompute descendants' `ContentPath`.** Pre-existing; folders too.
- ⚪ **Studio's source picker offers only folder children.** Notes' children aren't offered as sources.
- ⚪ **A note as a workplace view root.** Views scope to folders only.
- ⚪ **Other types holding content** (a PDF with notes under it): flip its `HOLDING_POLICY` entry, then give its viewer a Contents section.
- ✅ **Finder (File Provider):** layout B (`Title.dgnote` + `Title/` via `<noteId>:contents`); the D1 trigger bumps the old and new parent on any `parentId` change. Shipped on `feat/file-provider-spike`.

## Outbound comms — email now, SMS and abuse alerts later (2026-12-02, branch `feat/outbound-email`, worktree `.claude/worktrees/email`)

Resend is the provider (owner's existing account, NOT the Vercel Marketplace install — it greys out the free plan for an existing Resend team). Sends from `notify.thinketh.is` (owner, 2026-12-03 — DG is moving to thinketh.is). Resend verified the ROOT domains `thinketh.is` and `davidvalentine.org` on 2026-12-03 (Cloudflare auto-configure); a subdomain needs its own verification, so `notify.thinketh.is` must be added in Resend — until then `hello@thinketh.is` works. DG later moves to `thinketh.is` (reputation does not transfer — verify and ramp the new domain beside the old one first). `RESEND_API_KEY` is set on Production only: preview deployments SKIP sends on purpose.

- ⚪ **Failure classification, finer.** `classifySendError` (`lib/infrastructure/email/service.ts`) buckets by Resend code; the unverified-domain case of `validation_error` is already split out by message text (observed 2026-12-03). Revisit once real production failures show other ambiguous codes.
- 🟡 **Delivery log, suppression, webhook** — now in `OUTBOUND-EMAIL-PLAN.md` phase 1 (`EmailDelivery`, `EmailSuppression`, `/api/email/webhook`).
- ⚪ **Abuse alerts to admins — the rest.** The first one (any account's first over-limit hit) ships in `OUTBOUND-EMAIL-PLAN.md`. Still to do, as DB queries over `EmailDelivery`: **bounces and spam complaints from email ONE account triggered** (owner, 2026-12-03 — needs the Resend delivery webhook live and real traffic), rejected-failure spikes from one account, and any accumulation of failures → email the owner. Owner direction: "any sort of culmination of errors could result in an email being sent".
- ⚪ **Read-only until verified.** Unverified password accounts can sign in and look but not create or edit. Owner wants it as a security feature ONCE missed verification email is proven rare (watch `EmailDelivery` for verify sends that never deliver). Today they only lose outbound email.
- ⚪ **More emails, picked but not now** (owner, 2026-12-03): workflow waiting for approval (`workflow.gate`), workflow/Studio run finished, scheduled post live/failed (no posting infrastructure yet), daily/weekly digest of unread notifications, flashcards due today. Rejected: trash-purge warning.
- ⚪ **SMS as a user-facing service.** Channel #2 behind the same seam. Owner expects exploitation: per-sender AND per-recipient limits, country allowlist, daily spend cap, OTP via a managed verify product (Twilio Verify), US 10DLC or toll-free verification. Caps are right here — platform-paid sends, unlike BYOK AI spend.
- ⚪ **Freelance mockups via n8n** may reuse the Resend account, but each client sends from its OWN verified domain.

## File Provider (garden in Finder) — after Phase 2

1b writes and Phase 2 sync merged as #334 (owner smoke passed 2026-12-04). Left:

- ✅ **Token storage** (decision D6, 2026-12-05): the App Group file, no Keychain group (a profile would lapse weekly on the free team).
- ⚪ **Tag sync** (owner decision): mirror Finder tags ↔ garden tags, or leave them per Mac.
- ⚪ **CSV write-back**: a save to a database's `.csv` is a conflict copy today; row/column merge undesigned.
- 🟡 **Phase 3 — into Electron** (on #336 with M1): helper commands + embedding built; owner smoke pending. Was: bundle the `.appex`, register the domain, "My Garden" label check (macOS may show "⟨app⟩ - My Garden"), first-run onboarding that opens the File Providers settings pane, `open-file` → note.
- ⚪ **D: APNs push** (needs the $99 program) — replaces the helper's timer; feed is already trigger-agnostic.
- **Cross-database .csv freshness**: a linked row's title changing in another database does not bump this database (known 1a limit).
- **Bug #331**: OnlyOffice save-back (`app/api/onlyoffice/callback/route.ts`) never stores the edited bytes; only fileSize changes. Separate fix PR.

## Charters hold content — follow-ups (2026-12-02, branch `feat/charter-nesting`, worktree `.claude/worktrees/charter-nesting`)

- ✅ **Charters nest content like folders.** Drop into / create inside / paste into a charter note; children store plainly (`parentId` = charter, primary, no `ownedByNoteId`) so they drag in and out freely. One predicate, `lib/domain/content/charter-container.ts`, read by the drop rules, the create target, the context menu, the move route and the view route. A database dropped in comes out from behind its old host's chip.
- ✅ **Contents section.** Folders and charters show the folder view (list/gallery/kanban/dashboard/canvas) as a collapsible "Contents" section under their notes/body. Folders default open, charters default collapsed; per-item memory (`state/contents-section-store.ts`). A charter's view settings live in its own `FolderPayload` row — no schema change.
- ⚪ **Folder view work** — owner flagged more folder-view changes after this lands.
- ⚪ **Contents count in the section header** — needs the child count without a second fetch (the tree already knows it).
- ⚪ **Resizable Contents section** on a charter (fixed at 45% of the pane today).
- ⚪ **Folder canvas/dashboard parity with the database ones** (seen building the database layouts, 2026-12-02): the folder canvas paints reactflow's white nodes and white zoom controls in dark mode and its edges are a stub (always empty — `ContentLink`s could fill them); the folder dashboard hard-codes a 1200 px width. The database versions (`DataCanvasView`, `DataDashboardView`) already solve all three — port, or share the renderers.
- ✅ **Database View as — layout settings** (2026-12-02): driving column per layout (Group by / Cover / Lines from) and per-view card fields, in the View as panel.
- ⚪ **Canvas edges cover relations within the table only** — cross-table relations have no node to land on.
- ✅ (2026-12-02, `feat/note-nesting`: the client sends `?fresh=1` for 30 s after any tree change or view write, and the GET skips its cache) **Content GET serves a moved / re-viewed item stale for up to 30 s** (found smoking this branch; pre-existing, folders too). `lib/domain/content/content-cache.ts` is a module-level `Map`, and each route handler gets its OWN module instance (separate Turbopack chunks in dev, separate functions on Vercel) — so only the `[id]` route's own PATCH/DELETE can invalidate it; the move and folder-view routes can't (tried: calling `invalidateCachedContent` from them clears a different Map). Visible as: reopen a folder/charter within 30 s of changing its view → old view mode; re-read a moved item → old `parentId`. Fix options: pin the Map on `globalThis` (fixes one process — dev and a Node server — not cross-instance), or a version stamp the GET checks cheaply (`updatedAt` on `ContentNode` + `FolderPayload`).

## Convert a note to another content type (owner idea, 2026-12-02) — ⚪ not planned

From the file tree, convert a note into any other content type (and back). Owner's premise: every other content type is "a note with an additional special payload".

**How far the schema already agrees:** every item already HAS notes — non-note content keeps a `NotePayload` as its notes panel (`ExpandableEditor`). So note → X is: keep the `NotePayload` (it becomes X's notes), create X's payload with defaults, flip `contentType`. Nothing is lost going that way.

**Open questions before planning:**
- **X → note loses X's payload** (a file's bytes, a table's rows, a chat's messages). Keep it dormant on the node so converting back restores it, or refuse/trash with undo? The "silent correctness feels like a bug" rule says the user must be told either way.
- **Which types are sensible targets from a note?** Folder (→ the note's body becomes the folder's notes — overlaps with charters holding content), database (→ "unrefined → structured", principle 2: rows from the note's repeated blocks rather than an empty table), code/HTML (body → source). File/external need input the note doesn't have (bytes, a URL).
- **Collaboration:** a note's body lives in a Y.Doc; converting must write through it, never reseed (CONTENT-LOAD-CASCADE §9.4). A folder's notes are REST-only today.
- **Inbound links** keep working (ids don't change), but wiki-link anchors that assumed a note (`[[Title#heading]]`) need a defined fallback.
- **"Left-hand click"** — read as the left sidebar (file tree) context menu; confirm.

## Column defaults — the rest of the types (2026-12-02, from PR #325 `feat/status-defaults-and-number-icons`)

Every simple value type has a default (PR #325): one `config.defaultValue` + `defaultToday`, resolved by `resolveColumnDefault` in `createRows`. The owner chose "simple types now"; these were deferred:

- ⚪ **Person defaults** — incl. a dynamic "whoever creates the row". The column editor's chip needs a hydrated name (`hydratePersonRefs` in `lib/domain/data/server/queries.ts` could hydrate a synthetic defaults row). "Me" only maps cleanly for `personSource: "user"`; the default `"person"` source needs the creator's People record, which may not exist.
- ⚪ **Note-link and file defaults** — same hydration need (`hydrateContentRefs`). A file default would link one node into every new row.
- ⚪ **Relation defaults** (e.g. "link new rows to Inbox") — relations live in `DataRowLink`, not `DataRow.data`, so `createRows` would also write links (and their symmetric halves).
- ⚪ **A stored user timezone.** "Today" uses the creating browser's day; AI and MCP rows fall back to UTC because no user timezone is stored anywhere.

---

## MCP — charters and schema editing (2026-11-24, plan `MCP-CHARTERS-AND-SCHEMA-PLAN.md`, branch `feat/mcp-charters-schema`, worktree `.claude/worktrees/mcp-charters`)

- ✅ **Step 2 — one column-add planner.** `planColumnAdds` (`lib/domain/data/column-adds.ts`, pure) is the only judge of which columns may be added; chat's `propose_database_columns` calls it. New gate `column:adds:check` (in `build` ⇒ `ci:gates`; mutation-tested 8 ways); `ai:drift:check` gate6 follows the schema to its new file.
- ✅ **Step 3 (add half) — `garden_change_columns`** (2026-12-01). add (description required) / describe / options / move; plan → apply against the schema fingerprint; result re-read from the database. Owner only, behind the new **`garden:write-schema`** grant (D1 as recommended). Adds, descriptions, options and moves apply at once with an inbox notice (D2 as recommended). Describe/option/move judgements in `lib/domain/data/column-edits.ts`, shared with chat's option proposals. `mcp:columns:smoke` 23/23.
- ✅ **Step 4 — charters unmissable over MCP** (2026-12-01). Default `garden_read` = compiled charter opening with a CHARTER banner, in both channels; raw note via `parts: ["source"]`; search/tree flag `CHARTER ·`, `types: ["charter"]`; links resolved once (`lib/domain/ai/charters/references.ts`, chat now uses it too) and phrased per surface; MCP preflight (record and end when no user is present). `mcp:charters:smoke` 24/24.
- ✅ **Step 5 — `garden_record_sitting`** (2026-12-01). One call; counters added server-side under compare-and-set; Qualified derived; a new master or quest needs Write files. D3 as recommended: a charter in reach brings its own ledgers (kept out of the relation walk).
- ✅ **Found on the way — `writeCells` lost concurrent updates** (2026-12-01). It wrote the whole row document back and checked `expect` against an unlocked read; rows are now locked (`FOR UPDATE`, id order) first. Affects every cell write: grid, chat, MCP `expect`.
- ✅ **Rename / delete over MCP — ISOLATED** (owner 2026-12-01). PR #306 merged INTO this branch for its `planColumnChanges`. `garden_rename_columns` / `garden_delete_columns` are separate tools behind their own grant `garden:rename-delete-columns`, each requiring the user's request in their words; `garden_change_columns` has no path to either. Deletes are soft; the side panel lists **Deleted columns** with Restore. No `aiPolicy.schema` — per-column protection replaced it.
- ✅ **Column protection** (owner 2026-12-01). "Protect from AI changes" (`config.protected`) in the column editor; every AI planner refuses rename / delete / move / describe / options on it; cells stay writable; shield in header and panel.
- ✅ **New-quest race** (owner: last, after everything else). `ensureQuest` runs under a transaction-scoped advisory lock per (master, label); the charters smoke's three-way race fails without it, passes with it.
- ⚪ **Option renames over MCP** (`options[].rename`) — not built; rides the rename tool if wanted.
- ⚪ **Rename-impact report** — list notes/charters whose hand-typed `[[Table#Old]]` links a rename breaks (today the result and notice only warn).
- ⚪ **D4 — column authorship** (`DataColumn.draftedBy`, a migration). Not needed yet.

## Garden home — follow-ups (2026-10-31, from `feat/garden-home-polish`)

- ⚪ **Page Down / Page Up / Home / End don't scroll the garden.** The page scrolls inside `#scroller`, and the keydown handler in `public/garden/m44-home.js` only handles the arrow keys and Space. Already the case on production; add the four keys to that handler (Home/End → `goTo(-1)` / `goTo(N-1)`).
- ⚪ **The garden header overlaps at phone widths.** "David Valentine" runs into the nav, which runs off-screen (390 px). `m44-home.css` has no small-screen rules for `.topbar` / `.nav`.
- ⚪ **The generated-file headers are stale.** `m44-home.css`, `m44-markup.ts` and `public/garden/m44-home.js` say "do not hand-edit — re-run `scripts/extract-m44.mjs`", but all three have been hand-edited across several PRs; a re-extract would erase that work. Either retire the extractor (repo copies = source of truth) or port the edits back into the design source.
- ⚪ **`components/personal/field-notes.css` still has a bare `*{margin:0;padding:0}`** that can leak beyond `/blog` (noted in #139). Rescope with `:where(.field-notes) *`, the same zero-specificity pattern as `.personal-home`.

## Database rows — paging and AI delete follow-ups (2026-10-21, from `feat/database-rows-paging-and-ai-delete`)

- ⚪ **Backfill of pre-existing AI rows is owner-only.** Rows inserted before `draftedBy` existed read as the user's, so a table an MCP client filled last week (the "Research Queue" case) still needs the ask. There is no honest automatic backfill; if the owner knows a table was entirely AI-written, a one-line `UPDATE "DataRow" SET "draftedBy" = 'mcp' WHERE "tableId" = …` is the remedy, or set that table's policy to Allowed.
- ⚪ **Asking a 2025-era client would need a stateful session.** `clientCanElicit` is honest about the stateless route; the day the MCP route keeps sessions (M3 OAuth may want one anyway), 2025-era clients that declared `elicitation` at `initialize` get the ask for free.
- ⚪ **Chat `delete_rows` on a mixed set still parks the whole request on the card.** Correct, but the card could pre-tick the assistant's own rows and say "2 of 5 are rows I added" — rides the dedicated reason-first card below.
- ⚪ **Grid: a "jump to row" beyond the loaded pages.** `?row=` and the peek open nothing for a row past the loaded edge (v1 note in the viewer still stands); `ensureRowLoaded` exists now, so wiring the URL path to it is small.
- ⚪ **Sorted views page by offset** (the one accepted offset path) — a concurrent insert can shift a row across the page seam. Acceptable at design scale; revisit if a sorted table ever grows past a few thousand rows.

## Comments & annotations — follow-ups (2026-10-16, from `COMMENTS-ANNOTATIONS-PLAN.md`)

Phases 0–2 built on `feat/comments-annotations`. Remaining, in the plan's order:

- ⚪ **Post-merge:** redeploy Hocuspocus from a tree matching `origin/main` (schema 1.22.0 — an old server DROPS unknown marks on its next sanitize); `prisma migrate deploy` for `20261016120000_add_comment_threads` (owner-run on Neon); owner browser smoke (lines in CURRENT-SPRINT.md).
- ⚪ **Phase 3 — highlights without a thread.** `highlight` mark `{ color }` with the reader's five-color vocabulary moved to `lib/domain/content/mark-palette.ts` (reader imports from there); the swatch row from `MarkPopover` in the toolbelt composer as "Highlight only"; markdown `==text=={.yellow}` (Obsidian's standard + the pandoc brace); listed in the Comments tab under a filter.
- ⚪ **Phase 4 — view-only anchoring.** A view-level collaborator's Hocuspocus connection is read-only; anchor their comments server-side through `/internal/apply` with a new `mark` op that finds the range by text match (`position-anchor.ts`). Until then they reply and leave note-level comments.
- ⚪ **Phase 4 — realtime for replies.** The tab polls every 30 s; a Hocuspocus stateless "comments changed" message would make replies instant.
- ⚪ **Phase 4 — AI + MCP (comment THREADS, not private content; sized 2026-10-18).** Today every AI read seam strips comment marks and no tool lists threads. In order of value per day: (1) `read_comments` tool + `garden://note/{id}/comments` + an opt-in "include comments" on `read_content` (the CriticMarkup text form already exists) — ~½ day; "address the comments" charter line rides on it. (2) `reply_to_comment` / `resolve_comment` — ~½ day, needs an AI authorship marker on `Comment` (owner-run migration). (3) AI-CREATED anchored threads — the anchor is a mark in the Y.Doc and `update_note` only replaces blocks: either rewrite the block with `{==…==}{>>#id<<}` behind a judge (~1½ days, weak models can mangle the block) or the Phase-4 `mark` op in `/internal/apply` that finds a range by text match (~2–3 days + Hocuspocus deploy; the same op anchors view-only collaborators' comments — build this one). (4) Surface: "Assistant" author in cards, resolve-all for AI notes, "Review this note" → charter line — ~1 day. Rule: reads keep stripping by default; threads are included only when asked ("the thread is not the note").
- ⚪ **Mention a People profile that belongs to an account (owner, 2026-10-18 — deferred until collaboration matures).** Today `@` in a comment lists the note's collaborators only (owner + view-grant holders): a mention is a notification, and only an account that can open the note can act on one, so People-extension contacts never appear (the owner typed `@bob` for a People record and got nothing — by design). When accounts and People profiles are linked, the picker should offer the profile (name, avatar) and resolve to the account; a profile with no account stays a plain `@Name` reference with no `mentions` entry and no notification. Depends on the account ↔ People link and on collaboration maturing (grants, presence) — don't build it on today's owner-plus-grantees list.
- ⚪ File-tree unresolved-comment badge; rich comment bodies (links, code).
- ⚪ Mobile: the composer row can sit under the software keyboard on short phones — move it into the Comments drawer when the viewport is shorter than ~500 px.
- ⚪ A note-level thread's row shows the author truncated ("smo…") in the 320 px rail — give the name more room than the timestamp.
- ⚪ **Same note in two panes:** `state/editor-instance-store.ts` keys one editor per content id, so the second pane's editor is not in the registry. The comment plugin now falls back to the wrapper's `data-content-id` (2026-10-17), so orphan styling and thread loading work there; still open: paste hygiene in `clipboard.ts` resolves the view through the registry only, and `removeCommentMarkEverywhere` reaches only registered editors (Y.js covers the rest). Register editors per pane to close both.

## 11 of the 24 `build` gates run in no CI workflow (2026-10-15, found verifying PR #292)

`pnpm build` chains 24 `*:check` / `*:smoke` gates, but **CI runs a hand-picked subset and no workflow runs `pnpm build` itself** — `quality.yml` enumerates its gates by name, and `vercel-build` skips the chain entirely (`prisma generate && build:tokens && next build`). So these 11 fire **only when a human or an agent runs a full local build**:

`ai:diagnostics:check` · `ai:pricing:check` · `blockid:hygiene:check` · `contrast:check` · `data:read:check` · `extensions:check` · `feedback:check` · `handles:check` · `inspector:check` · `polling:check` · `private:content:check`

Several of those guard exactly the silent-failure classes they were written for *because* nothing else catches them: `private:content:check` pins the `stripPrivateContent` egress-seam list (a missed seam leaks commented-out prose to the AI or the public site); `blockid:hygiene:check` protects per-block Y.Doc sub-map identity; `extensions:check` is the reason a new extension's settings page doesn't 404; `handles:check` is the only thing asserting that a stale AI edit anchor refuses instead of rewriting the wrong block.

**Measured 2026-10-15 on `809f74a7`: all 11 pass.** So wiring them up is additive and cheap right now — there is no latent breakage to triage first. It only gets more expensive the longer they drift unenforced, and the count is growing (10 on 2026-10-09, 11 now with `feedback:check`).

Root cause is structural, not neglect: a new gate needs **two** registrations — the `build` chain and a workflow step — and nothing fails if you skip the second. That is the same double-registration shape as the extension registry (`installed.ts` + `manifests.ts`), except that one has `extensions:check` enforcing the pair and this one has nothing.

**✅ RESOLVED 2026-10-15 (`feat/ci-gate-coverage`)** — `quality.yml` gained a `gates` job running `pnpm ci:gates` (`scripts/run-build-gates.ts`), which **derives** the list from the `build` script instead of repeating it, so the two-registration trap is gone: a gate added to `build` is CI-enforced by existing. All 41 gates pass in ~26s, so it runs unfiltered. Mutation-tested ×3 — a failing gate stops the job (exit 1), a reshaped `build` that parses to zero gates fails loudly rather than passing vacuously, and **a brand-new gate added to `build` with no workflow edit was picked up automatically ("Running 42 gates") and failed CI**, which is the actual fix demonstrated. CLAUDE.md's CI-gates section now documents the job and says not to reintroduce a hand-maintained list.

- [ ] Remaining, optional: `ocr:assets` is in the derived set because it sits in the `build` chain, and it *writes* files (asset copy) rather than asserting anything. Harmless and ephemeral in CI, and later gates may depend on the assets existing — but if that dependency is confirmed absent, add it to `SKIP` in `run-build-gates.ts` so the job stays read-only.

## DOCX template renderer — follow-ups (2026-10-12, from `DOCX-TEMPLATE-RENDERER-PLAN.md`)

- ✅ Judge policy decided + built 2026-10-13 (refuse a bad write; positive report).
- ✅ Rerender without an AI call (Template Fields rail + `/rerender`) and the Stage 2 recipe §3 — 2026-10-13.
- ⚪ **Deploy the renderer** (owner-run, after merge): WIF pool + provider for Vercel OIDC, invoker SA, Secret Manager token, `gcloud builds submit --config cloudbuild.docx-renderer.yaml .`, Vercel env (plan §7). Then the production smoke + the templated-vs-markdown token/latency comparison.
- ⚪ Convert the owner's resume template from 17 numbered slots to loops (plan §6.5) — needs the `.docx`.
- ⚪ Values from a note (`valuesFromContentId`: heading → field, bullets → list) — plan §6.4.
- ⚪ PDF preview image (LibreOffice; measured < 1 s per conversion) — step 4, only once the DOCX path is live in prod.
- ⚪ Templates whose tags Word split beyond docxtpl's repair: an "Open in Word and retype the tag" affordance from the error toast.
- ⚪ Own auto-approve toggle for template fills, if sharing "Auto-approve documents" proves confusing (plan §6.3).

## MCP server — prep PR and follow-ups (2026-10-12, from `MCP-DATABASE-REACH-PLAN.md`)
## MCP server — follow-ups (2026-10-13, from `feat/mcp-server`)

- 🟡 **M3 — OAuth for hosted clients** (claude.ai, ChatGPT, Gemini CLI with OAuth): BUILT on `feat/mcp-oauth-discovery` (2026-11-21) — discovery, DCR, consent, PKCE token endpoint; prod migration + production smoke pending. Follow-ups:
  - ⚪ **CIMD** (client-ID metadata documents, the 2026-07-28 spec's preferred registration): needs a hardened fetch of a client-supplied HTTPS URL (no private IPs, size + time caps) before `client_id_metadata_document_supported` is advertised. DCR covers every current client meanwhile.
  - ⚪ **OAuth clients list** on Settings → MCP (the plan §6 table row): registered clients with their tokens, revoke per client. Issued tokens already appear in the token list tagged `oauth`.
  - ⚪ **Sweep stale `McpOAuthClient` rows** (registered, never used) in the notifications maintenance cron.
- ⚪ **M4 — MCP client in chat** (external servers, namespacing, approval gates; MCP-PLAN §4).
- ⚪ Image OCR over MCP: `readImageTextForModel` is client-only; wire the server-side engine so `garden_read` on an image returns recognised text for text-only models (vision models already get the pixels as an `image` block), and page PDFs through `createPDFProcessor`.
- ⚪ Presigned links in MCP reads are 15-minute storage URLs; a long-lived public link would need the public-file-link machinery from #227 (opt-in per file), not a longer presign.
- ⚪ `garden_insert_block` content for columns/tabs (today only stacking containers accept markdown children).
- ⚪ Chat's inline `create_note` should call `createNoteFromMarkdown` (extracted for MCP) so there is one create path.
- ⚪ A token's daily call cap (`dailyCallCap`) is stored but not enforced yet; wire it through the verifier with the context-spend pattern.
- ⚪ Audit view on Settings → MCP (recent calls per token) — needs call logging on the route.

## MCP server — prep PR (2026-10-12, from `MCP-DATABASE-REACH-PLAN.md`)

Prep PR (`feat/mcp-prep`, MERGED 2026-10-13 as #297 — each item stands alone without MCP; plan §6.8):

- ✅ `recordNoteHistory` → `ContentHistory` at every serializer-driven write (write service both routes, run ledger, content PATCH markdown body, source-view toggle), gate `mcp:prep:check`.
- ⚪ **Restore affordance** over `GET /api/content/content/[id]/history`: a "Previous versions" view in the right sidebar (content-driven claim) that reads a snapshot and writes it back through `writeNoteContent`.
- ✅ One search query builder (`lib/domain/content/search-service.ts`); route and `search_content` call it; the tool matches rows now.
- ✅ Chat body search via `listConversations({ query })` over per-message `textCache` — no column, no migration. Revisit with a denormalised column only if the subquery proves slow.
- ✅ MCP read seam registered in `validate-private-content.ts`.
- ✅ `McpToken` model + helpers + `/api/mcp/tokens` routes; migration owner-run (script in the PR body). Settings page = M1.
- ⚪ `AI-AUTHORSHIP-SIGNAL-PLAN.md` build (its own PR; MCP writes carry the stamp from day one).
- ✅ `garden_report_issue`'s dependency, PR #211 (`POST /api/feedback`), merged 2026-10-12; the tool can ship with M1.

Keyboard shortcuts (found 2026-10-12 while moving search off Cmd+/):

- ⚪ `callout.ts` and `cloze-deletion.ts` both bind `Mod-Shift-c`; TipTap resolves by extension order, so one never fires. Decide which keeps it (callout is the older, Obsidian-shaped binding; cloze is a flashcards affordance that could take `Mod-Shift-k` or live on the bubble menu only).

Deletion follow-ups (from `feat/ai-row-deletion-policy`):

- ⚪ Control-panel section under AI context listing every database's AI policy (today only the schema rail sets it).
- ✅ MCP `garden_delete_rows`: `confirm` via elicitation where the client declares it, refusal otherwise (plan §2.8) — shipped in `feat/mcp-server`. **Revised 2026-10-21** (`feat/database-rows-paging-and-ai-delete`): on this stateless route no 2025-era client can be asked at all; rows the assistant inserted (`DataRow.draftedBy`) delete without the ask, the user's are held and named. See the §2.8 revision note.
- ⚪ "Reason" on the approval card: the generic card shows the tool input; a dedicated card for `delete_rows` that leads with the reason and the row titles would read better.

## Note saves take 2.5–5.5 s on production (2026-10-09, found diagnosing 409s)

- ⚪ Vercel logs show content PATCHes of a 33 KB note taking 2.5–5.5 s; most of that is server time. Likely candidates:
  - the solo Y-copy merge (advisory lock + two Y transforms + upsert);
  - the sanitize round-trip;
  - the image and window-reference syncs.

  Per-step span timings are already in the trace logs (`withSpan`), so measure those first. Single-flight saves (PR #295) remove the 409s this caused, but slow saves still delay the "saved" state.

## Database column links — follow-ups (2026-10-09, from `feat/database-column-links`)

- ⚪ Clicking a `[[Jobs#Status]]` link opens the database but does not scroll to or highlight the column. The database viewer should take the `column:` anchor from `state/content-anchor-store.ts`.
- ⚪ Query-mode tables list no columns. Their projection columns are synthesized and have no `DataColumn` id to anchor on.
- ⚪ Folder context capsules summarize notes without the column block. The summarizer reads through `ai-context/source-resolver.ts`, which is not a describer seam yet.

## Collaboration lineage — follow-ups (2026-10-08, from `fix/join-dup-nested-shortcuts`)

The join duplication is fixed at its three sources (`lib/domain/collaboration/lineage.ts`,
`CONTENT-LOAD-CASCADE.md §9.4`). What is deliberately left:

- **Diverged rival copies still union.** When a browser's rival copy and the
  server's each hold blocks the other lacks, `planAlignment` returns
  `"diverged"` and the browser connects as before (the note doubles, nothing is
  lost), logging `collab:lineage_rival`. The cure is a resolution step — offer
  the browser's version through the save-conflict banner ("Keep mine / Take
  theirs") instead of letting the union stand. Watch the log event first: if it
  never fires, this stays parked.
- **Notes already doubled in production** are not repaired by the fix. A
  one-off script could find candidates (snapshotJson whose block list is two
  identical halves) for the owner to review; never auto-dedupe.
- **Solo saves send the whole Y state.** Cheap for ordinary notes; for very
  large ones a diff since the last acknowledged state vector would do (the
  route merges either). Only if save latency or body size shows up.
- **Keepalive flushes over 64 KiB carry no Y copy** (the browser refuses the
  request). The last edits before closing the tab then reach the stored copy
  only through the payload catch-up — the editor's own items for them can meet
  the server's later (a few words doubled). Same diff-since-last-ack idea fixes it.

---

## AI view_screen — follow-ups (2026-10-09, branch `feat/ai-view-screen`; plan `AI-VIEW-SCREEN-PLAN.md`)

- [ ] **Co-browse bound tab (HELD — co-browse postponement, owner 2026-10-06)** — plan D11: when a co-browse session is bound, the panel's `view_screen` captures THAT tab with CDP `Page.captureScreenshot` through a validated `cobrowse-screenshot` handler (never a generic CDP message); works backgrounded, supports an element clip. Supersedes the OCR plan's `read_screen` below.
- [ ] **Gateway tool-result images** — `vercel-gateway` is on the user-part path because tool-result images through the gateway are unverified. Smoke a gateway Claude model with the native shape; promote it in `NATIVE_ADAPTERS` (screen-delivery.ts) and flip the mode table in `view-screen:check` if it holds.
- [ ] **`ai-screenshots/` lifecycle** — screenshots are stored without a ContentNode (D7), so nothing deletes them. Delete with the conversation, or age out after the 7-day URL life.
- [ ] **Images without a content id** — D13 loads uploads through the download route by `data-content-id`; other cross-origin images (external URLs in notes, link-preview thumbnails) still rasterize blank and are reported in `notes`. A server-side image proxy would close it.
- [ ] **Full-page / element captures** — v1 is the visible area only.

## OCR paste — follow-ups (2026-10-06, branch `feat/ocr-paste`; plan `OCR-PASTE-PLAN.md`)

Merged in PR #291 (2026-10-09, `0967297d`). Remaining:

- [ ] **Co-browse `read_screen` (POSTPONED 2026-10-06, owner; superseded in design by `view_screen` D11 above — the picture, with OCR still callable on it)** — waits on a prerequisite feature the owner named; not built in this run because that feature was not. Design in the plan D5: a `co_browse_act` action that screenshots the BOUND tab via `Page.captureScreenshot` on the debugger session (not `captureVisibleTab`), OCRs it app-side after the bridge returns, answers as `untrustedWebContent`. Extension 5.5.0. Smoke on a backgrounded bound tab.
- [ ] **Safari ⇧⌘V** — record whether Safari fires a paste event for the chord (smoke item). If not, the context-menu item is the Safari path; do not add a second chord.
- [ ] **`ai` OCR engine** behind an `editor.ocrEngine` setting — the user's vision connection as the second `OcrEngine` member (precedent: the flashcards media route); needs a vision-capability check and client-side downscale for the 4.5 MB body limit.
- [x] **Mentioned images seen by vision models** — done as `view_image` (AI-VIEW-SCREEN-PLAN D14): a vision model is pointed at it for any mentioned, bound or listed image and sees the file on demand. Attaching up front instead stays possible if one call proves too slow.
- [x] **Pasted / attached images for text-only models** — done as AI-VIEW-SCREEN-PLAN D18 (read on attach, hover badge, labelled OCR block with an extraction profile).
- [ ] **External-URL images for the AI** — `read_content` lists them, but `read_image_text` takes a content id only (a cross-origin fetch usually cannot read the pixels). A server-side fetch-and-hand-off would close it.
- Also deferred in the plan §4: full-page co-browse strips, OCR as an automatic read-ladder rung, multimodal tool output, self-hosting the language pack.

## Split Pane Placement — behaviour as a setting (2026-10-02, from `feat/open-into-opposite-pane`)

Where content opened from the file tree lands in a split workspace is a
preference, and some of it is already built. The **seam exists and is
covered**; what is missing is the control that reaches it.

**Already shipped on that branch** — nothing below needs re-deriving:

- `settings.ui.openDestination` in the Zod schema, with `"fill"` in
  `DEFAULT_SETTINGS` (`lib/features/settings/validation.ts`). It sits under
  `ui` on purpose: `saveToBackend` sends `ui` wholesale and `setUISettings`
  already patches it, so registrations 3 and 4 of the four-registration rule
  are satisfied by construction and the "saves, then silently reverts" trap
  cannot apply.
- `resolveOpenDestinationPane(layoutMode, activePaneId, isPaneEmpty, mode)`
  in `state/content-store.ts` takes the mode and honours all three values.
- The tree's open path reads the preference through the real store, so the
  default is exercised end-to-end rather than hardcoded.
- All three modes are pinned in `pnpm workspace:pane-placement:smoke`,
  including the two nothing can select yet — an unreachable branch rots
  before the control that exposes it lands, and then the settings PR gets
  blamed for behaviour it did not write.

**What is left: the UI only.**

- A control in the appearance/workspace settings area with the three values:
  - **Beside your work** (`fill`, default) — the opposite pane first, then any
    empty pane, then back to the opposite. In a quad this fills the room
    before stacking.
  - **Always opposite** (`opposite`) — never spreads into the other panes.
  - **In the active pane** (`active`) — how this behaved before the rule, for
    anyone who wants it back.
- Write through `setUISettings({ openDestination })`; do NOT add a new setter
  or a new `saveToBackend` line.
- Settings-page conventions apply: `"use client"`, Glass-0 `SettingSection`
  cards, sonner toast on save.
- Copy should say what each does to the pane you are reading in, since that is
  the thing the default protects.

**Worth deciding at the same time:** a tree click is a *preview* open, so a
second one replaces the first in the destination pane rather than stacking.
That is pinned as current behaviour, not asserted as correct. If "accumulate
while browsing beside my work" is wanted, it is a `pin: true` on that call
path and probably belongs to the same control.

---
## Wiki-link views — follow-ups (2026-10-03, plan `WIKILINK-VIEWS-PLAN.md`)

- [ ] **Hocuspocus redeploy** after `feat/wikilink-views` merges (schema 1.20.0, `wikiLink.view`).
- [ ] **Card preview for non-note targets** — folders, databases and files show the type word as the excerpt; a per-type summary (row count, file size, child count) is the nicety.
- [ ] **Window → link drops `targetViewId` / `targetRowId`** (database windows); re-windowing picks the default view. Revisit with DATABASE Phase 2.
- [ ] **"Send to…" destination picker** — `Send to New Note` creates beside the host; a `ContentTreePicker` flavor could offer a folder. Not built: the sibling placement is the structurally sound default.
- [ ] **Typed input rule for the braced form** — typing `[[Title]]{#id}` by hand goes through the bare rule; the brace stays as text. Paste-as-markdown handles it.
- [ ] **Hover chooser on touch** — no hover on touch devices; the context menu "Display as" is the reachable copy today.

## One tree-browse menu — proposed (2026-10-02, owner; PR #277 context)

`ContentTreePicker` (pane "+", Note Window retarget, databases rail, shortcut target) is the canonical tree-browse surface: opens at the file tree's perspective, recent destinations, header-styled scope row, the tree's row tones (deep gold = active, light gold = open elsewhere, grey = selected). The owner wants the OTHER file-tree-shaped menus united into it; PR #277 only gave them the "current" tone.

- [ ] **AI target-folder pickers → `ContentTreePicker`** — `components/content/ai/TargetFolderChip.tsx` and `OutputTargetChip.tsx` ("Somewhere else…") each flatten the tree endpoint into their own folder list. Both are containers-only picks: `eligibleTypes` folders + `quickCreate` off (or `pickCreatesInside` for "new folder here"). Keep their chip-specific footers (mismatch warning, relative options).
- [ ] **Move → Folder search → `ContentTreePicker` search mode** — `components/content/context-menu/FolderSearchFlyout.tsx` is a typeable folder search with recents (`folder-move-store`). The picker's search + a `recents` prop cover it; the flyout positioning (submenu math) is the part to keep.
- [ ] **Folder assistant candidates** — `FolderAssistantDialog.tsx` lists candidate folders to confirm; tone only (no browse).
- [ ] **Flashcard deck tree / People panel** — their own trees for their own data; align tones, do not migrate.
- [ ] Once migrated, `folder-move-store` recents and `create-destination-store` recents should become one "recent folders" source with a `kind` (moved into / created into).
- [ ] **Four private copies of the UUID regex** (`relation-cells.ts`, `linked-schema.ts`, `resolve.ts`, `read-format.ts`) could adopt `isUuid` from `lib/domain/content/uuid.ts`. (The single-tab workplace routes' guard — the other half of this item — shipped after PR #277.)
- [ ] **The remembered workspace is per-browser** (found with the cold-load fix, 2026-10-04) — "where you were last" is `localStorage["workspace-active-id"]`, so a new device, a cleared profile or a private window still opens Main. A server-side last-active-workspace would fix it, but it is the one "active view" R3 says never syncs, so it needs a decision before it is built (and a column or a user-settings key — migration/four-registrations).
- [ ] **Picker polish to revisit only if reported** — the Active pill's folder name truncates hard at the picker's 300px (`MENU_WIDTH`; widening ~20px is one constant); `deriveDestinations` ignores `createdAt` ties; `jumpToDestination` forgets a folder absent at Root without telling the user.

---

## File-tree order — remaining ties (2026-10-05, from `fix/smooth-delete`)

The order audit fixed the causes that moved rows between refreshes (anchored drops, owner-scoped moves, one total comparator, stale refreshes dropped, new rows shown where they land). What's left can't reorder rows on its own any more — `compareSiblings` makes every order deterministic — but a few writes still pick a position that may not be the one the user expects:

- [ ] **Duplicate lands tied with its original** (`duplicate/route.ts` copies `displayOrder`), so the copy sits above or below the original by title, then id. Placing it directly after the original needs a renumber, like the move route does.
- [ ] **Restore from trash keeps the old `displayOrder`**; siblings renumbered since then can put it beside different neighbours. Restore could re-anchor after its old previous sibling if that still exists.
- [ ] **People mounts keep their own order space** (`/api/people/mounts`, still index-based); a content row and a mount row can't be anchored to each other — anchors skip mount rows.
- [x] **Re-parenting without a position landed mid-list** — Folder assistant (with Undo restoring position) and Studio outputs now place deliberately (2026-10-06, `sibling-slot.ts`); bookmark dedupe, the third writer, was removed the same day.
- [ ] **Spring-opened tabs add back/forward history entries.** Resting a drag on a tab activates it through `activateContentTab`, and releasing switches back the same way; `MainPanelNavigation` records each change, so a drag through tabs leaves entries behind. Suppressing history for spring switches needs a flag the navigation recorder honours (`use-spring-tabs.ts`).
- [ ] **A move out of a note saved over REST could trash the image.** Live collaborative saves never trash media, but a note saved through the REST path (only when live collaboration is unavailable) runs `syncImageReferences` with clean-up on: if the source note saves before the receiving note has saved its `image-ref` link, the moved image has no live link at that moment and is soft-deleted (recoverable from the trash). A short grace period before trashing, or a hint from the client that the media moved, would close it.
- [ ] **Media deleted from a live note's text is never cleaned up.** Collaborative saves keep links exact but never trash (`trashOrphans: false` — a cut-then-paste across one save would trash the image in between), so an image deleted from a live note's text stays as content in its folder's referenced items. A deferred clean-up — trash referenced media with no live link after a grace period (a cron beside `app/api/cron/`), or on the note's next REST save — would close it. Deliberately not done in `fix/smooth-delete`.
- [ ] **Main-panel List/Gallery views don't apply a folder's kept sort.** They read stored order (manual mode), so an item that arrives in a sorted folder after its last sort shows sorted in the tree but at the top there until the folder is sorted again. Fix: have the folder-children endpoint return the folder's `treeSort` with nested flags, and order by `applyKeptSort` there too.
- [ ] **Creates that store displayOrder 0 still tie with the first row** — uploads are fixed (2026-10-06); still on 0: AI documents/images/speech (`lib/domain/ai/documents.ts`, `image/generate-and-store.ts`, `speech/generate-and-store.ts`), workflows (`extensions/workflows/server/documents.ts`, `dispatch.ts`), reader library/shelf, flashcards media, data promotion. Each needs only `claimSiblingSlot` (top for user-facing outputs, bottom for appended records) in its create transaction.
- [ ] **The inline-create placeholder can be wiped** by a refresh that starts while the name is being typed (the stale-response guard brackets moves and deletes only; a create would need an end that runs on submit, cancel AND unmount — a missed end drops every later refresh).

## File-tree shortcuts — decided (2026-10-05, from `fix/smooth-delete`)

- [x] **Opening through a shortcut in a view raised the out-of-view warning.** Owner: "count view from a shortcut as in scope for any check related to the view targeting." Built on the same branch — `viewReachRoots` in the open guard's view-scope check; locked-workspace overlap checks unchanged.

## E-reader — proposed (2026-09-29, plan `EREADER-PLAN.md`)

+ → Reader → [Scriptures, Books]. One reader shell (foliate-js for EPUB/PDF, a corpus renderer for scriptures), one annotation store keyed by Readium Locators, and a library of book-source adapters (OPDS, Gutendex, Open Library, upload). Books are file nodes in a user-chosen library folder. Blocked on owner answers to the plan's §10.

- [x] **R0 Read an uploaded book** (built 2026-09-29; migration staged) — `createMenuItems` extension field, `extensions/reader/`, EPUB MIME + DRM gate, foliate-js viewer, `ReadingProgress`.
- [x] **R1 Mark it up** (built 2026-09-29) — `ReaderAnnotation`, selection toolbar, in-reader annotations panel, send to note. *Still open:* `readerLink` TipTap node, right-sidebar tab.
- [x] **R2 Library** (built 2026-09-29; + Wikisource, OAPEN, Google Books, Standard Ebooks preset) — OPDS / Gutendex / Open Library adapters, library dialog, acquire into folder, `BookMeta` + covers.
- [x] **R3 Scriptures in the reader** — built and merged (PR #274): Gospel Library collections, verse links, the shared annotation store.
- [ ] **R4 Bring in the rest** — ~~Kindle clippings + Readwise, Hardcover, Libby link~~ (built 2026-09-29); ~~highlights → database~~ (Claims, 2026-10-21); ~~AI tools / context~~ (2026-10-21); ~~PDF in reader~~ (2026-10-21); flashcards from highlights, speed-reader EPUB still open.
- [ ] **Research (reader)** — V1.0 slice 1 merged (PR #307); **V1.0 + V1.1 built 2026-10-21 on `feat/research-v1` (PR pending)** — see the plan's §10. **Next: V1.2** (Patents, Data, Archives packs; citation inline node + bibliography block). Plan: `work-tracking/RESEARCH-READER-PLAN.md`.
- [ ] **CSP for /content** — foliate-js wants a script-blocking CSP; the reader sanitizer is the interim defence.

## Research reader — V1.3 and beyond (2026-10-01, plan `RESEARCH-READER-PLAN.md`)

The plan covers V1.0–V1.2. Everything below is parked on purpose, with the
reason. Ratings and access notes are in the plan's §5 registry.

**Domain packs**
- [ ] **Physics / Astro / Math:** NASA ADS (token), INSPIRE-HEP, zbMATH Open, OEIS, arXiv physics/math scopes.
- [ ] **Economics & social science:** RePEc harvest (no live API), OSF Preprints (PsyArXiv, SocArXiv…), IPUMS, ICPSR (limited); NBER / SSRN as links.
- [ ] **Education:** ERIC API.
- [ ] **Earth & environment:** NASA Earthdata CMR, NOAA, USGS ScienceBase.
- [ ] **Law (EU / UK / CA):** EUR-Lex (web service + Cellar SPARQL), legislation.gov.uk, National Archives Find Case Law, CanLII (API on request); BAILII as a link.
- [ ] **Biomedicine add-ons:** UMLS (licence agreement), WHO ICTRP.
- [ ] **Patents add-on:** Google Patents Public Datasets (BigQuery, paid per query).
- [ ] **Chemistry:** ChemRxiv.

**Sources and indexes**
- [ ] OpenAIRE Graph (EU funder links; overlaps OpenAlex).
- [ ] BASE (needs server IP registration; mostly covered by CORE + OpenAlex).
- [ ] HAL (French repository).
- [ ] IEEE Xplore API (metadata mostly in OpenAlex; full text needs a subscription).
- [ ] PhilPapers (limited API).
- [ ] Mendeley API (restricted registrations; BibTeX import covers it).
- [ ] scite Smart Citations (API is institutional — revisit if reachable).
- [ ] Consensus API (paid — check fit).

**Full text and parsing**
- [ ] **GROBID**, only if the no-server approach leaves a real gap. It would need a new Java service. Today: reflowed text + S2 reference lists + PDF outline + on-demand AI.
- [ ] **Zotero translation-server**, only if the long tail of sites without `citation_*` tags matters. It would need a new service.
- [ ] Docling (tables), PaperMage.
- [ ] Paid parsers (BYOK): Mathpix (math), Mistral OCR, LlamaParse, Reducto.

**Web search for Ask mode**
- [ ] Kagi, You.com and Linkup connections.
- [ ] Self-host options: Crawl4AI, SearXNG.
- [ ] Provider-managed deep research (OpenAI deep-research models, Gemini Deep Research) as a "delegate" option. Opaque and costly per run, and it cites URLs rather than Works — not the primary path.

**AI ideas considered and not done in V1.0–V1.2 (reconsider here)**
- [ ] **Embeddings + pgvector** for "similar in my library". Revisit if libraries pass ~5k papers. Costs: a migration, re-embedding when the model changes, another model table to keep in sync.
- [ ] **Running our own models** (OpenScholar, SPECTER2, Nougat). Needs GPU hosting; S2 serves recommendations and embeddings.
- [ ] **Python AI sidecars** (PaperQA2, GPT Researcher, STORM). We port their methods instead.
- [ ] **Agent frameworks** (LangGraph, CrewAI). AI SDK v6 + the run harness cover it.
- [ ] **Fine-tuning.**
- [ ] **Consuming third-party MCP servers for research.** Quality varies, many run only locally, results are untyped, and each is a prompt-injection surface. Better as an app-wide "connect your MCP server" power feature.
- [ ] **Digital Garden as an MCP server** (app-wide). Expose the library, highlights and claims to Claude Desktop / ChatGPT / Cursor; mostly reuses the research tools, the real work is OAuth.
- [ ] Listen to a paper summary (TTS) and flashcards from a paper.

**Unification (from the plan's §9 review)**
- [ ] One metadata side row for books and Works (`BookMeta` → `WorkMeta` type `book`) once both are stable.
- [ ] Move scriptures onto the generic hierarchical-corpus interface built for statutes.

**Deferred from the V1.0 + V1.1 build (2026-10-21) — reasons in the plan's §10**
- [ ] **Congress.gov bills** — the API has no keyword search (list by congress/type only); needs a different discovery path (GovInfo search, or bills linked from the Federal Register).
- [ ] **US Code text** — no per-section API; GovInfo USCODE packages are whole titles. USC citations stay typed links.
- [ ] **Stored-PDF text** for "Ask this folder" and AI reads — needs server-side PDF text extraction (pdf.js in Node); today those papers contribute their abstract.
- [ ] **Research notifications** — Ask brief ready, follow has new results: needs notification kinds + renderers (`lib/domain/notifications`); today the Research tab toasts and the follow page shows the count.
- [ ] **Zotero deletions** — an item deleted in Zotero keeps its node here (reported in the sync summary); decide archive vs delete.
- [ ] **OpenReview by id** — `notes?id=` is behind a bot challenge for anonymous callers; pasted OpenReview links open as links.
- [ ] **DBLP** (Anubis bot wall on dblp.org and mirrors) and **OpenCitations** (bare DOIs; OpenAlex covers citations) — skipped.
- [ ] **Follow citations, newest first** — `connectionsOf` takes the source's default order; a date-sorted citing query would catch new citers sooner on heavily cited papers.
- [ ] **Claims passage link** — Claims rows keep Quote + Where + the highlight id; a contentLink cell with an `annotation:` anchor (jump to the highlight) needs a cell-shape change (uuid columns).

**Zotero**
- [ ] Two-way edit sync and annotation write-back. Deliberately not planned: metadata / move / delete conflicts, and Zotero's page-rect anchors vs our text-quote anchors. V1 is one-way sync + create-only "Save to Zotero".

## Scriptures integration — parked (reader moved to `EREADER-PLAN.md`) (2026-09-28, plan `SCRIPTURES-INTEGRATION-PLAN.md`)

LDS standard works as a shared read-only corpus (seeded from the public-domain `bcbooks/scriptures-json` at a pinned SHA), with study living in the user's own notes. Blocked on owner answers to the plan's §9 open questions (shared corpus tables; talk-clipping vs site terms).

- [ ] **P0 Corpus** — shared `Scripture*` tables + migration, pinned seed script cross-checked against `beandog/lds-scriptures`, read API.
- [ ] **P1 Read & cite** — `extensions/scriptures/`, reference parser (evaluate `scripture-guide` first), `scriptureRef` inline node, reader viewer, `ScriptureCitation` index.
- [ ] **P2 Study** — `scriptureQuote` block, "Add study note" into a user-chosen folder (lazy), Citations sidebar tab, scripture search scope.
- [ ] **P3 Mark & memorize** — offset-anchored highlights (`ScriptureAnnotation`), flashcard "Memorize".
- [ ] **P4 Talks & AI** — user-initiated talk clipping (never bundled), footnote → citation parsing, Talks database, AI `read_scripture` grounding tools.

## Iteration run harness — follow-ups (2026-09-27, from `feat/charter-run-harness`; plan `ITERATION-RUN-HARNESS-FIXES-PLAN.md`)

- [ ] **Clean the *Apply for a job* charter note in production.** It holds four identical copies of its content (66 KB TipTap, last modified 2026-09-27 22:19 UTC, after the evaluated run). The parser now collapses the copies and the charter context says so, but the note itself still costs four copies to load in the editor and to sync. Hand-fix: delete three copies in the editor.
- [ ] **Charter-named databases and private content.** `charterReferencedTableIds` reads the charter's wiki-links without running `stripPrivateContent`; a link inside a commented-out run still grants reach. Reach is not disclosure, so this was left as-is — revisit if the private-content seam list wants jurisdiction on it.
- [ ] **Status-column regressions during a rows pass.** The evaluated run moved a Qualified opportunity back to Research Queue on its own judgment. Deliberately not guarded in the harness (D6) — the charter's wording owns pipeline state. If it recurs, the cheapest guard is a capture rule "a status column only moves forward within its group order unless the charter says otherwise".
- [ ] **`durationMs` on turn metadata is server time only.** It sums per-request server durations and excludes client-executed tools (browser reads, `create_docx`); a five-minute turn reports ~72 s. Not wrong, but unlabelled — rename or add `wallClockMs` from the first request's `startedAt` to the last request's finish.
- [ ] **Extension-side chrome detection.** `looksLikeNavigationChrome` runs server-side (P1/P2 material) and on the session-tab result; the extension's own reader could apply it before hydration settles and retry once with a longer settle when the body is chrome.
- [ ] **Run cost levers (plan §10) — remaining.**
  - L1, L2, L3a and L4a are built (#270, #271). L3b was superseded by L2. Round 3 is on `fix/docx-cache-volley`: budget on tool results, DOCX hyperlinks and file-extracted check text, GPT-5.6+ write pricing, gpt-6 cache key, Anthropic breakpoints, and the approval volley.
  - **Verify on the next run:** `cachedInputTokens` climbs inside a request now that the trailing notice is gone. If it still freezes, export `ai:prompt_wire` again.
  - **Prefix diagnostic → per-conversation owner toggle** that writes the divergence summary into the turn's metadata (readable with pg-read), replacing the env var and the Vercel log export. Keep the env var until then (unset).
  - **Search delegation trial:** the OpenAI search backend is built (#273). Run one charter job with Chat controls → Web search set to `gpt-5-search-api`, then compare against `36237eb8` (native: 12 searches, $0.12 in fees). Compare `searchCostUsd` summed from the transcript plus the chat meter, and research quality. The per-search fee question ("search actions incur a tool call cost") is settled by the first OpenAI bill.
  - **Fold backend search cost into the chat meter:** `searchCostUsd` rides the tool result but isn't added to the turn's cost.
  - **DOCX layout render (optional):** a DOCX → PDF tool (OnlyOffice conversion) returning the page count and an image of page one, for a true layout check. Until then the charter hands visual review to the owner.
  - Open decision **D8 (revised):** should charter turns on OpenAI use the app-run search backend instead of native search, so search is refusable, repeat-guarded and budgetable, at the cost of OpenAI's integrated citations?
  - **Model watch:** a weekly routine reporting gaps between new model releases and our catalog, pricing, constraints, adapter and gateway rows to a GitHub Issue. Waits on the owner: provider keys as repo secrets, and Issue versus Wiki.
  - **Cost forecast:** a per-task token and cost estimate before a run or charter turn, with actual next to forecast afterwards.

## Move tab to workplace / workbench — follow-ups (2026-09-21, from `feat/move-tab-to-workspace`)

- [ ] **`service.ts` is unreachable from `tsx` scripts.** The workplaces service imports `generateSlug` from the content barrel, which loads the TipTap server extensions, and `@tiptap/extension-code-block-lowlight`'s CJS build fails default-export interop against the nested code-block package under plain Node. `workspace-tab-move-smoke.ts` therefore covers `membership.ts` only; the `getWorkspace` tabs include + `contentMeta` naming of membership-only ids is typecheck- and browser-covered. Either import `generateSlug` from its own module in `service.ts` or give the barrel a Prisma-free, editor-free slug entry point.
- [ ] **Move into a deeper-layer workbench folder before it exists.** The tab menu fetches each view workplace's root-layer folder list; folders at nesting depth 2–3 are destinations only once materialized (they then come from the store). The selector's scoped-tree fetch (`/api/content/content/tree?viewRootContentId=`) answers every layer in one call if deeper unmaterialized moves are wanted.
- [ ] **Multi-tab move.** The menu moves the right-clicked tab only. A "Move N selected tabs" needs a tab-strip multi-selection that does not exist yet.
- [ ] **Drop panel on the side-panel embed.** `PanelShellClient` mounts `WorkspaceSelector` directly, not through `WorkplacesShellNavigationControls`, so the drag-to-move panel does not exist there. Wrap that mount in `WorkspaceTabDropTarget` if the panel's narrow tab strip wants it.
- [ ] **Undo after moving on to a third workplace.** Undoing a hold-drop (which switched to the target) after the user has since switched to a THIRD workplace moves membership back but cannot rewrite the target's `paneState` blob, which still lists the tab until that workplace next saves; on its next open the blob ∪ membership union resurrects the tab there. Rare inside a 10 s window; a fix needs a server-side blob scrub on `/tabs/move` (like `removeContentFromWorkspaces` does on delete).
- [ ] **Touch has no HTML5 drag.** The drop panel is desktop-only by construction; on touch the context menu's "Move tab to" remains the path. A long-press → sheet variant would need the pointer-event hold pattern from the clear-tabs control.
- [ ] **Extension side-panel closes never reach membership (pre-existing).** `closeWorkspaceTab` (`DELETE /tabs`) has no client caller and ext:* surfaces persist additively, so a close in the panel never removes the R1 row. Not introduced here — the move deletes its source row server-side precisely so it is complete on those surfaces — but traced while wiring this.

## Proposal shape leniency — follow-ups (2026-09-21, from `feat/proposal-shape-leniency`)

- [ ] **Stitch hrefs onto label-only items.** When a proposal's items are bare strings (no url) and the turn's last `co_browse_act collect` returned cards with hrefs, the harness could attach each matching card's href at proposal time — url-tier keys instead of label-tier, dedupe against the capture table possible. The model had the hrefs in prod `fa475acc` and sent strings anyway.
- [ ] **Extend the describe-only rule beyond the run loop.** Gate 7 covers the five run-loop tools. `propose_database_columns` / `propose_linked_databases` / the flashcard proposal tools still carry schema refinements; each should get the same treatment (resolvers + teaching refusals) and join the gate's list.
- [ ] **Step-chain fold attribution.** The chain shows `−N` where context shrank; naming *which* transform folded it (turn / distillation / dedupe / write input) needs the route to stamp per-step fold stats into the segment.

## AI context analytics — direction (owner, 2026-10-20)

Principle: `core/PRODUCT-PRINCIPLES.md` §3 ("AI context is the user's money — make it legible"). Users bring their own keys and pay per token, so the product leans into showing what the AI carries, what it cost and why, and handing the user the levers. Visibility for control, never enforcement. The context window editor (#309) is the worked example; these are the next gaps, cheapest first:

- [ ] **Conversation-header spend line.** `ConversationDetail.spend` (summed persisted cost + unpriced count) already ships in the API; no header consumes it (`COST-METERING-PLAN.md`, deviation 2). Show "this chat: $X · N turns" beside the title.
- [ ] **Per-tool definition cost.** The ledger measures all tool schemas together (`toolDefinitionChars`). Break it out per tool so "turn this tool off" becomes a priced decision, linked from the ledger's Tool definitions row to Settings → AI → Tools.
- [ ] **Cache visibility.** Show cached vs uncached input per turn as a share, not just a count, and turn the ledger's "prefix moves" note into a number (estimated re-bill) when a mark lands early.
- [ ] **Pre-send estimate in the composer.** "Next request ≈ N tokens" next to Send, from the same ledger math, so a big attachment or mention is priced before it is sent.
- [ ] **Named prompt sections.** `promptBreakdown` sizes the dynamic sections; the static instructions remain one lump. Naming each section in `buildSystemPrompt` is a prompt-cache-gated refactor (`prompt-cache:check` pins section order).
- [ ] **Spend over time per connection.** `ConnectionUsageCard` shows totals and a by-model table; add a by-month view and the budget bar's trend so a user sees where their key's money went.

## Context economics — follow-ups (2026-09-18, from `feat/context-economics`)

PR A of `AI-CONTEXT-ECONOMICS-PLAN.md` shipped the fold-on-distillation/turn and the tool-part dedupe. Left deliberately:

- [x] **PR B — pay for a page once, at the source.** Shipped 2026-09-18 on `feat/payload-economics` (stacked on PR A): `supersedeWriteInputs` (addresses kept, payload dropped, failed writes exempt; `propose_item_iteration` only after findings) and `coBrowsePageIdentity` (keyframe on origin+path, not the full URL). Plan §2.
- [ ] **Write-tool bubbles could show an "input folded" badge.** Deliberately not built in PR B — the bubble's default view already leads with the receipt the model keeps (plan §2 B1) — but a badge would make the fold *visible* the way the perception chips are.
- [ ] **Continuations after a reload persist as new rows.** `use-conversation-binding.ts` keys its PATCH-vs-POST decision on refs that a reload resets, so a turn continued after Stop + refresh lands as one row per continuation, each carrying the whole prefix (the evidence thread stored 144 kB of unique parts as 577 kB) and the turn's full `usage` — the session cost estimate counts such a turn once per row. Fix at write time in `appendMessage` (update the latest assistant row when the incoming parts share its leading `toolCallId` sequence), or carry the row's uuid into the continuation so the route's `isUuid` branch extends it; the latter touches the approval-resume path and needs a prod resume smoke. Plan §3.
- [ ] **Compaction / summarisation as the fallback layer** under the folds — sized only after PR B, against a clean transcript.
- [x] **Context window editor — "What the model sees" (owner idea 2026-10-15; plan `CONTEXT-WINDOW-EDITOR-PLAN.md`, mock linked there). MERGED 2026-10-20 as PR #309 (`00cf6377`); prod smoke lines still unticked in the PR body. Built 2026-10-16 on `feat/context-window-editor` (plan §11 PR 1 + PR 2 in one slice; PR 3 suggestions shipped as ledger chips). Left: prod smoke; sidebar-chat control-panel mount only code-reviewed, not smoked; a mobile drawer mount.** User marks (remove a part, drop an exchange, "the model reads from here") stored in `ConversationMessage.metadata`, applied first in the context-diet chain as stubs, rendered with the existing fold chips, summed in a context ledger (system prompt · tools · attachments · history) with measured per-turn reads. Consent-first; no auto-folds, no caps. Three PR slices in the plan; two owner questions open (§12).
- [ ] **`scripts/pg-read.sh` dies silently when `DATABASE_URL_READONLY` is absent** — `set -e` kills it on the failing `grep` before its own "not set" message prints, and it resolves `.env.local` relative to the script's checkout, so a worktree copy of the script needs the worktree's `.env.local` to carry the variable (this worktree's is commented out). Print the message before the grep can fail.

## Tool summoner — follow-ups (2026-09-17, from `feat/ai-tool-summoner`)

The branch shipped P0-P4 of `AI-TOOL-SUMMONER-PLAN.md`. These were specified in it and deliberately not built.

- [x] **Measurement harness** — `pnpm tools:prefix:measure`, reading a development-only `GET /api/dev/tool-prefix`. Shipped 2026-09-17. Stubbing the heavy modules was tried and rejected: `insert_block`'s description is generated from the block registry, populated by `registerBlock()` at import time of each TipTap block extension, so a stubbed run measures the largest tool as a fraction of itself. Breaking the require-cycles so plain `tsx` can load the graph remains open, and would also unblock unit tests over tool definitions.
- [ ] **`repaired` badge on the collapsed tool chip** when `record_item_result` inferred a status. The `statusNote` is already in the tool result (visible on expand); the badge is disclosure at a glance, per "a silently applied correction reads as a bug".
- [ ] **Predictive activation named in the run ledger** phase line, so the user can see *why* a tool was available without a summon chip.
- [ ] **Advertised-tool tokens in the turn accumulator**, so the prefix cost is reported per turn rather than inferred.
- [ ] *Known ceiling, may be unfixable:* a **name repair cannot surface in the UI**. `repairToolCall` rewrites the call before a tool part exists, so there is no stream hook — the chip shows the corrected name with no trace of the correction. Server-side `tools:name_repaired` logging may be the honest limit.
- [ ] **Watch for off-task tool calls.** Tool absence used to keep a run focused; a menu gives that up. Mitigated by leading with the active mode's families, but this is the one place the change could plausibly regress behaviour.

## `pg` pool silently falls back to production Neon (2026-09-17)

Found while debugging a local dev failure, unrelated to the branch it surfaced on. `.env.local` carries the Vercel/Neon integration's libpq variables (`PGHOST`, `PGPASSWORD`, `PGDATABASE`, all pointing at Neon), and `lib/database/client.ts:156` builds its pool as `new Pool({ connectionString: databaseUrl })` with no explicit host — while `databaseUrl` has a `|| ""` fallback. `node-postgres` reads `PG*` as defaults, so an unset, empty or unparseable `DATABASE_URL` does not fail: it connects to **production**.

- [ ] Throw on an empty/unparseable `DATABASE_URL` instead of defaulting, or pass an explicit host and `ssl: false` when `LOCAL_POSTGRES=1`. `scripts/check-db-target.ts` already guards the *declared* target; this is the same guard missing one layer down, at the pool.

## Charter detach is per-device — needs a migration to follow the conversation (2026-09-18)

**Requires a schema change.** `prisma/` is owner-protected, so this ships as a reviewable migration handoff (canonical SQL via `prisma migrate diff` + create-and-commit steps), not an agent-run `migrate dev`.

Shipped in PR #249: dismissing the charter chip in a chat bound to that charter now actually detaches — the chip stays hidden AND the server stops binding it (`charterDetached` on the request body, honored where `boundCharterId` resolves). The dismissal persists per chat in `localStorage`, keyed `dg:charter-detached:conv:<id>` / `:content:<id>`, matching where the output target already lives.

That makes it **per device**. The same conversation opened on another machine re-binds the charter, because the decision lives in the browser rather than on the conversation. Owner accepted this for now (2026-09-18) with the fix tracked here.

- [ ] Add a nullable `charterDetached Boolean?` (or a broader `charterBinding` enum, if a third state ever appears) to `Conversation` — it sits beside `activeContextId` / `targetFolderId`, which are the same shape of per-conversation preference.
- [ ] Chat route reads it when resolving `boundCharterId`, so the detach holds for a conversation regardless of which device opens it.
- [ ] Engine writes it through the conversation API instead of `localStorage`; keep reading the old key once as a migration path so an existing dismissal is not silently undone on first load.
- [ ] Transient chats (no `conversationId`) have no row to write to — they keep the `localStorage` path, which is correct: there is no conversation for the preference to belong to yet.

Worth pairing with any other `Conversation` column that comes up, rather than spending a migration on one boolean.

## Duplicate relation columns in production (cleanup, 2026-09-13)

From the first linked-schema run, before PR #234's reciprocal refusal shipped. The fix prevents recurrence but cannot remove what exists.

- [ ] Delete the second `Experience` column on **Claims and metrics** (`7c3565e1`) — the table has a forward and a backlink with the same name.
- [ ] Delete **`Claims and metrics 2`** on **Experiences** (`79477f2d`) — the collision-suffixed backlink of the duplicate pair.
- [ ] Confirm the surviving pair still links both ways before deleting either.
- *2026-09-14:* the Career Evidence Library was loaded (235 rows, 1,025 links) writing ONLY the canonical pair `Experiences.Claims and metrics ↔ Claims.Experience (backlink)`; the duplicate pair holds zero links, so both deletions above are now safe.

## Database CSV import + per-table export button (2026-09-12, from the career-evidence migration brainstorm)

Export already ships — `exportDatabaseCsv` (`lib/domain/data/server/export.ts`) writes a CSV of the default view plus a `.meta.json` sidecar — but only through **vault export** (`bulk-export.ts`); there is no per-table "Export CSV" affordance. Import is a **reserved shape with nothing behind it**: `lib/domain/data/import.ts` returns `NOT_IMPLEMENTED` and has zero consumers. Surfaced because moving a 28-item markdown ledger into the four-table Career Evidence Library had no file-based route at all.

- [ ] **Per-table Export CSV** in the database toolbar/context menu, reusing `exportDatabaseCsv` (the sidecar already reserves the round-trip shape). *2026-09-13:* the vault export now also writes a `.schema.md` sidecar per database (`lib/domain/data/schema-markdown.ts`), and the markdown/plaintext note exports carry accordion / card-panel headers and statsTable rows instead of flattening them.
- [ ] **CSV/TSV import** behind `inferColumnsFromSamples` — header→column mapping card, type inference with confidence, select-vocabulary proposals from distinct values, provenance stamped in `DataPayload.source`. Relations import by target-row title (the same resolution `insert_rows` uses).
- [ ] **Markdown-table → rows** as a thin variant of the same importer (paste or pick a note; each table row becomes a DataRow) — the cheapest bridge from an existing note to a database that needs no AI turn.

## Unrefined → structured — feature soil (2026-09-12, from the career-evidence migration brainstorm)

Principle: `core/PRODUCT-PRINCIPLES.md` §2. Each item below serves the general note ↔ database loop, not the one ledger that surfaced it.

- [ ] **Paste rows into a database.** Paste a TSV / CSV / markdown-table block (or plain lines) into the grid → a mapping strip (source column → table column, type coercion, select labels resolved or proposed) → rows appended. The cheapest bridge from a spreadsheet, a chat answer, or another note into a table; shares its mapping/coercion core with the CSV importer above.
- [ ] **Send block to database (context-menu action) — the table picker is the heart of it.** Right-click a block (accordion, heading section, list, table row) → *Send to database…* → picker with recent tables, search, and a *New table from this block* option → a proposal card pre-filled from the block, with the block's `blockId` recorded on the row (contentLink or provenance) so the row points back at its source. The picker should be the reusable tree-browse picker (`NoteWindowPicker` lineage), scoped to `data` nodes. Benefits: promotion without a chat turn; provenance for free; a natural home for the vocabulary pre-scan; the same picker later serves "send selection", "send chat output", and "send row to another table".
- [ ] **`source: "document-sections"` for `propose_item_iteration`** — enumerate the bound note's accordions / headings / list items / dated entries as items keyed by `blockId` (a `"block"` keyTier, stronger than URL). Makes note → rows an approved, resumable run. Pairs with a vocabulary pre-scan step (one `propose_column_options` card up front) so per-item option collisions don't stall the run.
- [ ] **`read_content_chunk(contentId, index)`** — chunk reads for any owned note, not only the bound one (the chunker exists; it just needs a content id instead of `loadNote()`). Defuses the 2,000-char mention cap for tools and lets satellites come from a second note.
- [ ] **Mention pill character-count tooltip.** The `@mention` pill's `title` (`makeMentionPill`, `ChatInput.tsx`) should show the note's length and what the capsule will inject: e.g. `28,103 chars — first 2,000 injected`. Needs the count on the suggestion payload (`/api/content/content?search=` → add `charCount` from `searchText`, and the data/row suggest route) or a lazy fetch on hover. Small; intended to ship in the same session as the brainstorm if time allows.
- [ ] **Model-aware mention budget** — replace the flat `slice(0, 2000)` (`app/api/ai/chat/route.ts`) with a budget derived from the model's `contextWindow` + cost tier (`PROVIDER_CATALOG`), a global default in `settings.ai` (compact / standard / full or an explicit number), a per-model override, and a per-turn chip override ("Full text"). Budget in tokens, allocated across mentions rather than per note; outline-first when truncating (headings + accordion `headerText`s via `outline-extractor.ts`); and *say* it's truncated (`showing 2,000 of 28,103 — read_content_chunk to continue`).
- [ ] **Note character limit at the 1M-token equivalent.** Hard cap so a single note can never exceed ~1M tokens (≈ 3.5–4M characters; pick the constant from the catalog's largest context window and document the tokens-per-char assumption). Enforce in the editor — `CharacterCount` is already loaded in both extension sets; check TipTap's built-in `limit` option first — so typing/pasting past the cap is refused, with a sonner toast each time the user tries. Also enforce server-side on the note write path (REST + `write-note-content.ts`) so imports and scripts can't exceed it either. Prevention, not truncation: never drop content silently.
- [x] **Accordion markdown codec** — *Shipped 2026-09-26* (`feat/accordion-markdown-codec`). Accordions were falling to the **Tier-3 opaque fence** (not the Tier-2 HTML div the original note assumed): six attrs plus a blockId with no markdown form. They now serialize as `<details data-*>` + `<summary>` with the body as real markdown after a blank line (CommonMark type-6 HTML block), and `reTag` folds marked's output back into `div[data-block-type="accordion"]`. Nested accordions resolve innermost-first; a newline in the header declines to the fence. The gate asserts pretty, nested, and the decline; mutation-tested. Guide §5a records the tempered-regex lesson.
- [ ] **Deliberate-gap semantics for cells** (raw). A row can be "incomplete on purpose" (the source was never captured) vs "not yet processed". Today only conventions distinguish them (placeholder rows, `Readiness: Needs detail`, `Evidence strength: Needs verification`, column descriptions saying blanks may be deliberate). Consider a first-class marker — a per-cell *unknown* sentinel or a table-level "gaps are deliberate" description the schema digest surfaces — so DG's AI neither fills gaps with invention nor treats them as work to redo.
- [ ] **Flashcards → database schema (cleanup, very raw).** Flashcards carry their own Prisma models (`FlashcardDeck`, `Flashcard`, `FlashcardReviewAttempt`) beside the general `DataPayload` / `DataColumn` / `DataRow` schema that arrived later. Explore reducing flashcards to a *database with a review runtime*: a deck = a table with a locked system column set (front/back/media/FSRS state), the player and scheduler read rows, and `propose_cards_from_media` becomes an instance of note → rows. Data II already proved the Database → deck direction (PR #195). Owner intends to expand this later; record only the basis for now.

## Loader hardening after the career-evidence migration (2026-09-14)

The owner-run loader (`scripts/import-career-evidence.ts`) surfaced two things worth fixing in the product paths that share its helpers:

- [ ] **`createRows` runs every insert inside one interactive transaction.** 99 rows over the Neon pooler crossed Prisma's 5 s default ceiling and rolled back. `insert_rows` caps at 25 so it is unlikely to hit this today, but a slow pooler moment could; either chunk inside `createRows`, raise the transaction timeout for that call, or batch-insert with `createMany` + a second query for ids.
- [ ] **Library-style index tables upsert on the primary text column with no uniqueness guarantee.** Two ledger sections collapsed to the same title once trailing punctuation was trimmed; only the dry run caught it. Consider a dedupe warning in `insert_rows` when `dedupeBy` is the primary column and the batch itself contains duplicates.
- [ ] **`Evidence strength`-style columns need their levels defined in the column description.** Two models given the same mapping read "Documented" differently (artifact exists vs. appears in a supplied document). The schema digest already carries descriptions to the model; a one-line definition per level is the cheapest guard.


## Right-sized database reads — follow-ups (2026-09-15, after the build)

From `AI-BULK-ROW-READING-PLAN.md` §8; each is small and independent.
- **Iteration card: per-line release controls.** The standing-context block lists the reads pinned for the run; a *release* (fold now) and *index only* control per line needs a way to change the applied lifetime after the fact — a tool-part annotation the fold reads. Today the block is informational.
- **Charter-declared tables on the card, with sizes.** The card shows a generic line for tables the charter declares (`Reference tables`); sizing them pre-approval needs a small route (`GET …/standing-context?charterId=`) that returns tier + row count + estimate per declared table.
- **Grid virtual "AI digest" column.** Hidden until a view shows it — but views have no column-visibility mechanism yet (`ColumnPref.hidden` is declared, not wired). Digests render on the row page/peek with a stale badge for now.
- **`expand` (one-hop subgraph reads) and keyset cursor on sorted queries** — plan §6 (PR 2). Measured: nesting is the cheapest whole-graph encoding (22.7k vs 37.9k tokens for the evidence library).
- **Standing context tier "index with digests" needs the table opted in** — the schema-rail switch is per table; a charter that declares digests on a table with digests off falls back to the index tier silently. Surface it on the iteration card once sizes are fetched.

## SQL passthrough for AI database reads — considering, not planned (2026-09-14)

A tool that takes a SQL string from the model and runs it verbatim against the database, returning raw rows. Attractive because one flexible tool would cover every read shape (filter, join, group-by, subgraph). Parked while `query_database` gains `search`/`rowIds`/`groupBy`/`expand` through the one filter compiler (`AI-BULK-ROW-READING-PLAN.md`), which covers the same ground with the safeguards below intact. Revisit only if a read shape appears that the compiler cannot express.

Risks recorded at the time:
- **Jurisdiction cannot be enforced.** Every read tool passes through `resolveJurisdiction`, so the model reaches only databases mentioned in the chat (or charter-linked). A SQL string can name any table id; guaranteeing a query touches only permitted rows means parsing and rewriting SQL — a project of its own.
- **The model must know the storage layer.** Cells are keyed by opaque column keys, selects store option ids, links live in `DataRowLink`. The physical schema would have to ride along in context on every call — more tokens than the reads it saves.
- **A read-only role reduces, not removes, the risk.** It stops writes but not expensive queries, cross-user reads through any table the role can see, or timing probes against the pooler.
- **The teaching refusals vanish.** "No column named X — columns are …" is what makes weak models converge; a SQL error is not a lesson.
- **Drift.** Column keys and option ids change under the model; a saved query in a charter would rot silently.

Ad-hoc SQL keeps its proper home: a human at a terminal with the read-only role (`scripts/pg-read.sh`).

## Referenced content: which relationships are actually FIXED? (review, 2026-09-13)

Owner's rule (2026-09-13): **only referenced content that has a FIXED relationship with its parent should be unmovable** — everything else must be draggable out.

Verified for chat outputs: they are movable. `POST /content/move` detaches a reference on an explicit folder drop (`ownedByNoteId = null`) or a root drop, and the tree's re-nesting fallback only re-homes references whose owner is an `image-ref` / `audio-ref` embed. A chat-created note or database is not embedded, so it detaches permanently.

- [ ] **Audit every producer of `role: "referenced"` against the rule** — diagram/media embeds (genuinely fixed while the embed exists), flashcard media folders, promoted data rows (`contentId` on `DataRow` is unique and load-bearing), quest/run ledgers, chat outputs (free). Write down which are fixed and why.
- [ ] **Make the fixed ones say so** rather than silently snapping back. Today an embedded reference dragged to a folder re-nests on the next tree fetch; the move route already returns `stillReferencedBy` for exactly this, so the affordance exists — check it is actually surfaced everywhere it should be.
- [ ] **Consider a tree affordance** distinguishing "nested but free" from "nested because something points at it", so the difference is visible before the drag rather than after.

## AI relational database reach — MERGED 2026-09-12 (**PR #231**, merge commit `0114a80a`)

Plan: [AI-RELATIONAL-DATABASE-REACH-PLAN.md](AI-RELATIONAL-DATABASE-REACH-PLAN.md). Built as one release train; see §3 for the commit table and what the build changed about the plan.

- [x] **Let the assistant see the graph** — digest names relation targets, lookup paths and rollup functions; limit-scoping prompt rule; relational-database prompt block; `ai:drift:check` gate 6 pins the column vocabulary (mutation-tested three ways).
- [x] **One consent for a linked schema** — `propose_linked_databases`, `POST /api/content/data/batch` in one transaction, `LinkedDatabasesProposalCard` leading with the edges.
- [x] **Fill the links** — relation cells in `insert_rows` / `update_row`, addressed by target row title or id.
- [ ] **Production smoke** (PR #231 and PR #234 bodies each carry a 10-item list): replay the recorded request; bad-target rollback; relation + rollup onto an existing table; populate from the ledger note; refusal paths (unresolvable title, backlink write, captureTo relation).
- [ ] **Annotate feature-request note `3cc169ea`** with what shipped and which layer each of its five gaps lived in, so the document that started this reflects the outcome.
- [ ] **Migrate the four prod tables** from that session (text `Claim IDs` / `Source IDs` / `Experience ID` columns → real relations). Owner action in the grid, or a one-off script.
- [ ] **`note-sections` enumeration source** for `propose_item_iteration` — the governed route for migrating notes too long to attach. Unscheduled.

## Public file links — follow-ups (2026-09-11, after PR #227 `feat/shareable-image-links`)

The `/f/<token>` capability link (FilePayload.publicToken → 302 to a presigned URL) now exists; these are the other places that still emit the session-only `/api/content/content/<id>/download?stream=true` path and should be switched to it.

- [ ] **Published notes with uploaded images are likely broken for visitors.** `components/public/TipTapContent.tsx` renders image nodes with their stored `src`, which is the owner-only download route; an anonymous visitor gets 401/500. Rewrite image `src` at render time via `ensurePublicFileLinks` (server-side, the owner is the page's author). Verify in a private window before and after.
- [ ] **Markdown export emits the private path.** `lib/domain/export/converters/markdown.ts` `case "image"` writes `![alt](src)` with the stored src. Resolve `contentId` → `/f/<token>` (absolute, using the request origin) so exported vaults render images outside the app.
- [ ] **R2 `uploadFile` returns a seven-day presigned URL** (`lib/infrastructure/storage/r2-provider.ts` ~L195) and `POST /api/media/upload` stores that URL directly into hero / gallery block attributes. On R2-backed accounts those block images plausibly expire a week after upload. Unverified in prod — check a hero block older than seven days. Fix direction: media uploads should create a FilePayload (or at least a token-bearing record) and store the `/f/` link, not a presign.
- [ ] **Owner-facing revocation.** Nothing in the UI rotates or clears a file's `publicToken` yet. A "Reset share link" action on the file node (context menu or file viewer) that nulls the token closes the loop; trashing the node already 404s the link.
- [ ] **Copy inside the browser-extension embed.** The share-link prime request rides plain fetch cookies, which the `/embed`-scoped session does not provide; copies there fall back to the absolute private URL. Route the prime through the embed bridge (`X-Embed-Session` / `?_t=`) if embed copy matters.
## Window reference rows — follow-ups (2026-09-11, branch `feat/window-reference-drawer`)

- [ ] **Media-ref freshness gap (latent, pre-existing):** `syncImageReferences` runs only on the REST PATCH and browser-extension paths — the collaboration store hook (`storeCollaborationYDocState`) never calls it, and Y.js-first saves are the primary write path. Embedded media edges (which drive Reference Drawer ownership resolution in the tree route) can therefore go stale for collab-edited notes until some REST-path write lands. The window-ref sync added by this branch DOES hook the store path — extending the media sync the same way needs its own care because it carries ref-count-gated soft-delete (`softDeleteIfOrphaned`), which must not run against a transient/partial snapshot.
- [ ] **Edge backfill:** `window-ref` edges materialize on a note's first save after deploy. Existing notes show no window rows until then. Acceptable lazily; a one-shot backfill script (walk NotePayloads → `syncWindowReferences`) would close it if anyone notices.
- [ ] **Shared projection-row helper:** window rows are the second consumer of the mirror-row contract (path-scoped id + `mirrorOf` + `isShortcutMirror`). If a third appears, extract the contract (id minting, view-only guards) into one module instead of a third parallel implementation.

## Quest master ledger under-counts sitting tokens (2026-09-04, first production quest)

- [x] **FIXED same day (`chore/release-tail`)**: the route now sums the turn's earlier segments (riding the trailing assistant message's `metadata.segments`) into `ctx.priorTurnUsage`; `turnTokensSoFar()` + `estimateRunCostUsd()` stamp turn-cumulative numbers at every checkpoint and at `closeSitting`. Residual caveat: prior segments are priced at the current executed model, so mixed-model turns carry an estimate — which is all the stamp ever claimed.

## Workspace layout: multi-tab last-writer-wins reverts D+D (2026-09-04; owner repro; lands with layout-intent "P4 live fan-in")

**PARTIAL FIX SHIPPED (PR #210, merged 2026-09-04):** the null-base write path now returns `conflict` instead of blind-overwriting (a writer with no compare base never loaded what it overwrites) — the adopt-and-retry loop converges in one round. The remaining items below (writer recency for PRIMED-but-stale writers, URL-re-projection question) still ride the fan-in phase.

**Since then (2026-10-04 review):** two later PRs fixed writers that produce this exact symptom, so the "Writer UNIDENTIFIED" item below may already be closed. Confirm on dev before ticking it. **PR #278** (merged 2026-10-03): concurrent `persistActiveWorkspace` calls shared one `baseUpdatedAt`. The server 409'd all but one, and the 409 branch adopted the stale row in **open** mode, re-applying the old arrangement. That is a revert *with* writes, i.e. a surface racing itself. Now there is one write in flight per workspace, and 409 adoption uses reconcile mode. **PR #282** (merged 2026-10-04): cold-load restore kept another workspace's tabs and fell back to Main. The settling diagnostic is now the tracer, not a DB diff: `localStorage.setItem("dg:trace:workspace", "1")`, drag, wait 30 s, `copy(window.__dgWorkspaceTrace)`. A `restoreContentWorkspace` with no `commit ← <user action>` before it names the writer.

Owner report during the Release-4 smoke: split-pane tab D+D "repeatedly regressed/ignored" on dev; prod unaffected; hard refresh helps. Diagnosed, not fixed (the fix IS the planned live fan-in phase, not a drive-by):

- [x] **FIXED (PR #210):** null-base saves now return `conflict` with the current row instead of blind-overwriting — the adopt-and-retry loop converges in one round. (Original: `saveWorkspaceState` with no `expectedUpdatedAt` did a plain update, letting unprimed clients clobber newer state.)
- [x] **CLOSED 2026-10-04:** the owner verified on dev with the tracer on (PR #211 checklist) that a split-pane drag stays put and no unprompted `restoreContentWorkspace` fires. That is consistent with #278/#282 having removed the writer. Original entry: **Writer UNIDENTIFIED (2026-09-04; two theories eliminated).** Eliminated: multi-tab live writers — owner's only other 3015 tabs were weeks-unviewed across several browser restarts, i.e. lazy-loaded/discarded, running no JS. Surviving single-client hypotheses: (a) **restore-from-URL re-projection** — the URL query is a full layout snapshot (`tabs_top_left=…`) that predates the drag; any cold-load/refresh path honoring the URL tiebreaker re-applies the stale arrangement with NO server write (fits: hard refresh recovers, prod has no HMR-driven re-runs); (b) **active-tab Fast Refresh** re-arming the shell's debounced persist against a stale snapshot or wiping the module-scope `lastAppliedUpdatedAt`/`lastAppliedSnapshotJson` maps (null base → unconditional overwrite); (c) the browser-extension side-panel embed as an invisible second client (unconfirmed). **Settling diagnostic on next repro:** drag once, note the time, then diff `ContentWorkspace.updatedAt`/`paneState` — a revert WITHOUT a new server write convicts (a); with writes, attribute the writer. Fan-in work should also add a writer recency/liveness signal regardless.

## Deferred batch execution for row-driven AI runs (2026-08-29; plan: EXTRACTION-TO-DATABASE-PLAN.md §3.3/§6, decision D4)

Stage-2 lead investigation (research a captured lead, tailor resume/CL) is
being built **live-but-batch-shaped**: the unit of work is `(tableId, rowId,
playbook)` with results stamped back as cell writes — independent,
restartable, order-free. That unit is exactly what vendor batch APIs consume.
Deliberately NOT built now: the repo has **zero deferred-AI infrastructure**
(every model call lives inside a request; the only offline-AI precedent is the
`studio-context-sweep` cron), and the discount halves a weekly number that is
currently small. Build when row volume or model tier makes the number real.

- [ ] **Deferred batch runner.** Submit → poll → reconcile substrate (cron or
  queue) consuming row-work units; results land via the same validate-all
  upsert helper as live capture. Requires direct-vendor BYOK keys — gateway
  routing does not broker batch jobs.
- [ ] **Model the discounts in `pricing.ts`** — batch/flex tiers are
  explicitly listed as unmodeled today (pricing.ts header); the turn
  accumulator prices per-request and would misprice batch results without a
  tier flag.

**Savings survey (list prices as of 2026-08; re-verify before building):**

| Vendor | Offering | Discount | Turnaround |
|---|---|---|---|
| Anthropic | Message Batches API | **50%** input+output; stacks with prompt caching | most <1h, ≤24h guaranteed |
| OpenAI | Batch API | **50%** | ≤24h window, separate quota pool |
| Google | Gemini batch mode | **50%** | ≤24h |
| Mistral | Batch API | **50%** | ≤24h |
| Groq | Batch processing | **~25%** | ≤24h |
| DeepSeek | No batch API — automatic off-peak windows (UTC 16:30–00:30) | up to **50–75%** off-peak | immediate (just schedule into the window) |
| xAI | No public batch API at time of writing | — | — |

The DeepSeek row matters for a cheap runner: a scheduler that simply *fires
during the off-peak window* gets batch-class savings with the ordinary
synchronous API — potentially the lowest-effort first increment (a cron that
runs queued row-work at night through the existing live path), ahead of any
true async-batch substrate.

## Workspace Workbenches — follow-ups (2026-08-26, branch `feat/workbenches`; plan: WORKBENCHES-PLAN.md)

Built and committed: workbench rows (`parentWorkspaceId` + `dormantAt`), dwell submenu nestable to 3 layers, hide/reorder per layer, lifecycle hooks (archive on delete, purge on hard delete, dormant-clearout cron), tab counts, tri-state tree scope, and the redundant view-root row fix. Remaining:

- [ ] **`vercel.json` cron entry for `/api/cron/dormant-workbenches`** — the route exists and is CRON_SECRET-guarded, but nothing invokes it in production yet, so dormant benches accumulate silently. Daily is the intended cadence (matches `purge-trash`).
- [ ] **Server list endpoint is root-only.** `listWorkbenchFolders` serves layer 1; nested layers derive client-side from the one scoped-tree fetch. Fine while the submenu is the only consumer — if a second surface (mobile, extension panel) ever needs workbenches, it needs a depth parameter rather than a second tree walk.
- [ ] **Dormant sweep is per-row.** `sweepDormantWorkbenches` does a hop-walk per workbench (≤3 point reads each). Correct and cheap at personal-vault scale; if a tenant ever holds hundreds of benches, batch the ancestor resolution.
- [ ] **`membershipContentIds` union for tab counts** is computed client-side per row. If the count ever needs to appear somewhere without the full workspace payload, push it into `ContentWorkspaceResponse` as a scalar.

## Co-browse bind-first + navigation awareness — follow-ups (2026-08-18, after the co-browse performance PR)
## Database content type — follow-ups (2026-08-26, branch `feat/data-content-type`; plan: DATABASE-CONTENT-TYPE-PLAN.md)

- [ ] **AI decision-survey card (owner-requested 2026-08-28).** When a chat
  request is ambiguous between surfaces (note body vs row cells; which of
  two databases; rename vs duplicate), the model should present a
  Claude-style choice card the user clicks, not free-text guessing. Today
  the row-page grounding carries prompt-level "ask, name both options"
  guidance; the real affordance is a small tool (`ask_user_choice`) +
  chat-card UI + harness handling of the selection as the next user turn.
  Generalizes the flashcard proposal-card and update_row confirm patterns.
- [ ] **Drag-a-row-into-the-tree promotion trigger (Phase 5 deferral).** The
  plan lists tree drag-in among the deliberate promotion triggers (role
  "primary", parentId = drop target). Deferred from the Phase 5 pass: the
  file tree is react-arborist, whose drag-and-drop is internal react-dnd —
  accepting an external HTML5 drag from the data grid means bridging the
  grid into arborist's DnD context, real surgery on a shared surface. The
  same outcome already composes from two working primitives (Open as page →
  move the node in the tree; rows are freely movable, plan O11 resolution),
  so the trigger is sugar. Build when the tree next gets DnD attention.
- [ ] **Table-grant → promoted-row-page access fallback (multi-user).** B3
  verification (2026-08-26) confirmed ViewGrant is flat, so no folder-grant
  leak exists — but a TABLE grantee can read a row's cells via the data
  routes while its promoted page 404s (per-node resolution, fails closed).
  When multi-user matters: teach `/api/content/content/[id]` the
  `promotedFromRow → resolveDataRowAccess` fallback (additive-only union).

- [ ] **(Parked — keep-forever is the decision) Stale column links.** Owner
  raised a cron sweep for links of soft-deleted relation columns, then asked
  the better question: is keeping them even bloaty? It is not — a
  `DataRowLink` is ~100–150 bytes with indexes, hydration filters by LIVE
  column ids so stale links are never scanned per request, and hard-deleting
  a database cascades everything anyway. Keeping them forever costs
  kilobytes and buys UNBOUNDED column undo (the `Restrict` FK, plan V1-2,
  restores a column with all relationships intact at any distance). Decision
  2026-08-26: no cron; revisit only if a real vault ever measures otherwise.
  If one is ever built: links first (Restrict demands the order), then the
  column, then vacuum orphaned cell keys; dry-run mode; `app/api/cron/`
  pattern.

## Co-browse bind-first + navigation awareness — follow-ups (2026-08-18, after `feat/cobrowse-bind-first`)

Surfaced while building bind-first topology / `documentChanged` / primary-scroller enumeration; not blocking:
- **Same-site vs same-page bind heuristic.** `startSession` binds the user's tab for any same-site url (host modulo `www.`). If smoke shows the model passing a same-site url for a genuinely different task ("now search X" while the user sits on an unrelated page of the same site), consider a `bindPolicy` hint or a path-distance rule — but only with evidence; the current rule deliberately favors the user's page state.
- **Scroll a NAMED container.** `scroll`/`collect` pick the primary scroller heuristically (window vs dominant inner pane). A `role`/`name` target on `scroll` ("scroll the container holding this element", via `DOM.scrollIntoViewIfNeeded` on the last collected item) would make virtualized side-lists that don't dominate the viewport enumerable too. Add when a real page needs it.
- **Harness-enforced item itinerary.** Per-item runs now freeze the enumerated list by observed `href` at the prompt level; the ledger already tiers url > label. If drift persists, have `propose_item_iteration` reject/flag "next" items whose keys aren't in the approved set (code guarantee over prompt).
- **`documentChanged` for OOPIF-hosted lists.** `docId` is the TOP frame's loaderId; a results list living inside an embedded ATS iframe (Greenhouse/Lever) navigates the child frame only. Extend `currentDocId` to include child-session loaderIds when Slice-4 targets show it matters.
- **Pre-existing:** the engine had been dropping `scroll`'s `atBottom` (lived in `res.data`); now forwarded. Audit other act ops for the same `res.data`-vs-`res` shape assumption.

## Layout intent/projection — follow-ups (2026-08-16, after P1–P3 on `feat/layout-intent-projection`; spec: LAYOUT-INTENT-PROJECTION-PLAN.md)

- **F2 sync affordance** — workspace-bar dropdown of per-device layout records (<30d, data already in `ContentWorkspaceResponse.layoutRecords`), radio to pick the lead layout overriding the R5 chain; expiry falls back to default.
- **F1 Main-workspace-only "adopt into new workspace"** — snapshot current tab layout into a new workspace (quick name + icon; reuse the workspace-create dialog).
- **P4 client tab events** — call `POST/DELETE …/tabs` from open/close actions directly (today R1 truth rides the legacy PATCH dual-write); then live membership fan-in (presence-poll channel is the natural carrier).
- **P6 settings split** — device / universal / universal-with-override buckets (spec §7).
- **Legacy cleanup (expand-contract "contract")** — once all clients write records: stop applying/writing `layoutMode`/`activePaneId`/`paneState` blob, then drop the columns with a migration.
- **Right-sidebar <960px auto-collapse** — fold into projection when next touched (lowest priority; writes only device-local state).
## Nested-editor event-routing examination (2026-08-14, after Note Window; owner-requested)

Systematic study of focus/selection/drag/keyboard/IME routing through **stacked ProseMirror editors** at depth ≥2: the `stopEvent` allowlist in `node-view-factory.ts`, `.block-note-window-mount` boundaries, BubbleMenu/suggestion-plugin scoping (which editor's slash menu / wiki-link autocomplete fires when nested?), and the `noteWindowDepth`/`noteWindowAncestorTargetIds` plumbing. **Plus the window-CustomEvent addressing audit**: the 2026-08-15 mermaid-multiplication regression proved window-level events with no editor addressing fan out to every mounted MarkdownEditor. `create-diagram-block`, `embed-diagram-create`, and `block-attrs-change` are fixed (editor in detail + listener guard); still unaddressed and needing the same treatment or an explicit single-instance argument: `editor-image-upload`, `editor-open-ai-image`, `insert-ai-image`, `insert-ai-audio`, `scroll-to-heading`. Goal: a safe plan for reducing bugs when editors get nested. **Prerequisite before ever relaxing the Note Window depth cap (currently: depth 1-2 collapsed→snapshot, depth ≥3 chip) or making nested windows editable.** Context: the Note Window v1 deliberately keeps nested windows read-only/never-runtime-acquiring precisely because two-editors-deep event routing is where embedded-editor bugs breed.

(The diagram-header rename desync — excalidraw/mermaid titles never PATCHing the real file — was a backlog candidate here but got fixed in-scope with the Note Window work, 2026-08-14.)

---

## Collab write path — Slices 2–4 + the server-side edit executor (2026-08-12, after `feat/collab-write-path`; plan: AI-COLLAB-WRITE-PATH-PLAN.md)

- **Slice 2 — `firstOpenedInEditorAt`** (migration + backfill). Slice 1 uses the `CollaborationDocument` row as the "does another copy exist" discriminator. It is a leaky proxy: the client creates an IndexedDB cache unconditionally on open, so a note first opened while Hocuspocus was unreachable has a cache but no row, and an AI write to it takes the payload path and can still be masked. The stamp is set inside the existing `POST /api/collaboration/state` (no new request), backfilled from notes that already have a row.
- **Slice 3 — advisory lock** closing the check-then-write race. The AI reads the discriminator, then a user opens the note before the write lands, and the fresh bootstrap masks it. A Postgres advisory lock keyed on contentId, taken by both the bootstrap fetch hook and `writeNoteContent`, makes the two orderings the only outcomes. Must be `try`-flavoured with fall-through, DB-scoped, and **never held across the Hocuspocus HTTP call** — this is the only change in the plan that could stop a document from opening.
- **Slice 4 — `readNote` → `tiptapToMarkdown`.** The AI read path returns flattened plain text (no headings, no structure) while `replace` mode asks the model for a faithful full document. Measure the context-cost delta against the diet budget before shipping.
- **Wake slept clients on OTHER devices via a presence-heartbeat hint.** Wake-on-write
  (shipped 2026-08-13) covers the tab that caused the write. A second browser or device
  holding the same document open-but-slept still shows stale text, and — checked, not
  assumed — returning to that tab does **not** fix it: the visibility handler re-promotes
  only when `browserSessionTopology === "multiSession"` or `remoteCollaborationTopology
  === "remotePresent"` ([runtime.ts:2165-2173](../../../lib/domain/collaboration/runtime.ts)),
  so a solo user's second device stays local-only and keeps its IndexedDB copy. Only a
  reload (fresh bootstrap re-fetches canonical state) or a promotion converges it. That
  gate is correct for the cost design — it just predates server-side writes being possible
  at all.
  **Design:** the presence heartbeat already runs on a dormant cadence while slept, so it
  is an existing client↔server channel that costs nothing extra. Return the document's
  server-side version on the heartbeat response (`CollaborationDocument.updatedAt` is
  sufficient and already stored); the client records that value whenever it is
  connected/synced (by definition up to date), and if a heartbeat while slept reports a
  NEWER value, it promotes itself with the existing `"remote-write"` reason. No new
  transport, no keepalive sockets, no change to sleep thresholds; convergence latency is
  one dormant heartbeat interval.
  **Rejected alternative:** a server→client push channel to disconnected clients — that is
  precisely what sleep exists to avoid.
- **Convert the four remaining edit tools to client execution.** `apply_diff` was
  converted 2026-08-12 after a smoke run showed it announcing success before the client
  attempted the edit (payload + write receipt returned from the server `execute`), so a
  failed edit produced "Done …" in the transcript and an "Updated note X" chip over an
  untouched document. `replace_document`, `insert_block`, `update_block` and
  `insert_image` still have that shape. Pattern to follow: drop the server `execute`,
  handle the call in the engine's `onToolCall` via `editExecutorRef`, return the
  orchestrator's real `EditResult`, and emit a receipt only after the edit lands.
- **A server-side executor for the existing edit ops (the "(ii)" decision).** Targeted editing already exists client-side — `apply_diff`, `update_block`, `insert_block`, `list_document_blocks`, chunked reads — but is gated to the chat's rooted document (`editableContentId = contentId && !isChatContent && !openWorkflowTitle`, chat route ~line 991). So a sidebar chat on a note gets precise edits while a **full-page chat, i.e. the playbook flow, gets only `updateNote`**. Giving those ops a server-side executor is what makes modification (not just addition) affordable on any document: `replace` costs O(document) tokens per edit in both directions. Two real design questions first: what an AI edit should look like when it arrives as a *remote* Y update rather than a local one (the orchestrator's animation and editor lock assume it causes the change), and how the orchestrator's application semantics separate from its UI entanglement. Slice 1's `append` overlaps a future server-executed `insert_block` — absorb or deprecate it, never a third path.

## Context diet — follow-ups (2026-08-09, after PR #156 Sprints 7–8; measurements in the `ai-reliability-fix-plan` memo)

Owner direction: generalize beyond the shipped named-param stripping — review real sessions to find the NEXT bloat class, especially **non-informative fluff in the HTML/content itself**. Hard boundary from the elision analysis (see `read-elision-rejected` memory): every cut must be *provably absence-safe* — structural chrome and opaque tokens, never evidence the analysis might judge. Fuzzy/heuristic removal of content text stays banned.

- [ ] **Learn-and-heal session audits.** Script the decomposition harness used in the 2026-08-08 analysis (chars by part type, resend curve, consecutive-snapshot repetition ratio) so it runs over recent co-browse conversations on demand. Each audit's findings graduate into concrete diet rules — this loop is what caught tracking params; it should catch whatever is next.
- [ ] **Maintained tracking-param ruleset.** Replace the hand-named `TRACKING_PARAMS` sets (app `co-browse-tools.ts` + extension `snapshot.js` — keep them as fallback) with a vendored community ruleset (ClearURLs rules DB or AdGuard's tracking-params list) per the repo's prefer-maintained-standards rule. Skip value-length/entropy stripping for any URL the model may navigate to — presigned/filter URLs carry functional long values.
- [ ] **HTML/content fluff pass.** Audit what still reaches the model after the existing filters (AX-tree interactable+orientation allowlist, readability extraction, overlay/embed-frame exclusion, delta snapshots): candidates are cookie/consent banner subtrees, skip-links, icon-only elements with verbose accessible names, repeated per-card action labels ("Dismiss job", "Save"), `banner`/`contentinfo` boilerplate in reads, and page-read text outside the readability main region. Measure first (via the audit script), cut only what classifies as chrome by ROLE/STRUCTURE — not by content similarity.
- [ ] **Canonical-URL surfacing.** Extension reports `<link rel="canonical">` alongside the address-bar URL — clean ledger keys and dedup on tracking-heavy sites (LinkedIn job pages canonicalize to bare `/jobs/view/ID`). Display/dedup hint only; never substitute it for the navigation URL (pagination canonicals lie).

## Folder Context Capsule — follow-ups (2026-08-06, branch `feat/ai-context-capsule`; plan: FOLDER-CONTEXT-CAPSULE-PLAN.md)

- [ ] **Recent-activity projection in the capsule** — "what changed lately" derived from `updatedAt` columns; zero LLM cost; valuable "what the user is up to" context. Deferred by owner decision.
- [ ] **Glossary section** — promote when the AI demonstrably fumbles folder-local vocabulary (acronyms, entity names). Interim home: `directives` prose.
- [ ] **Conventions/patterns section** — "a well-formed item here has sections X/Y/Z"; promote when creation-tasks need it. Interim home: `directives`.
- [ ] **`search_folder` probe tool** — scoped full-text search within a subtree (needle-shaped queries; cheaper than walking). Global `searchNotes` is the interim fallback.
- [ ] **Latency-class warning in Feature Routing UI** — flag when a slow reasoning model is routed to a background-frequency route (`studio-metadata`, `ai-context-enhanced`). The gate's stale-serve ladder already prevents hangs; this is advisory.
- [ ] **Contract migration: drop `contextOptOut`** — the expand/contract second half (sweep B4). After one release on `contextMode`, remove the boolean column + `explicitMode` transition logic.
- [ ] **Settings relocation** — `autoContextMode`/`dailyCallCap` storage keys live under `settings.studio.*` and the UI under `/settings/extensions/studio`, while the engine is core domain now (D2 identifier stability). Relocate keys + surface when worth a settings migration.
- [ ] **File-tree context-menu quick-set** for context modes (rail is the only surface today).
- [ ] **Dev-DB reproducibility** — local dev Postgres predates the baseline squash and carries push-drift (`SearchConnection`/`SitePage`/StudioContextSpend FK) + stale `_prisma_migrations` rows; a `migrate reset` on a day dev data doesn't matter restores `migrate dev`. (The capsule migration was applied via `db execute` + `resolve` for this reason; its recorded checksum predates the final file — cosmetic, dev-only.)
- [ ] **Anthropic template curation** — `claude-haiku-4-5` added (build gate requires suggestions ∈ template); the remaining entries (sonnet-4, sonnet-3-5, opus-4, retired haiku-3-5) are dated — refresh via the catalog-freshness pass.
- [ ] **Cross-folder `relations` section** — edges like "Banks draws evidence from Experience"; revisit if root roll-ups prove insufficient.

---

## Per-item iteration + co-browse — follow-ups (2026-08-05, after the per-item-playbook-checkpoints PR)

Surfaced during the reliability sweep; not blocking the PR:
- **Restart-vs-recover by idempotency.** Co-browse session recovery re-attaches to the same tab (preserves in-progress state, e.g. a half-filled application). For URL-addressable/idempotent work (read iteration) a fresh re-open is simpler + safer; for stateful work (forms) re-attach is essential. Refinement: remember the last URL + whether an uncommitted action was in flight, and pick restart vs recover accordingly.
- **Round-2 playbook chaining.** The URL-linked roll-up now *enables* "take the qualified set → run a resume-tailoring playbook over those exact pages" via the pasted-URLs enumeration source. New feature, not yet built.
- **Broader NotePayload↔Y.Doc seam.** `updateNote` now reseeds the collab Y.Doc after a NotePayload write; audit other server write paths (imports, migrations, other tools) for the same "edit invisible in an open collab note" gap.
- **PWA → extension co-browse handoff** (carried from Phase 2b) — co-browse is unavailable in the installed PWA (no side panel); a handoff to a browser tab is a nice-to-have.

## AI Block Authoring — follow-ups (2026-08-03, after the insert_block feature wraps)

The `insert_block` tool (Phases 0–2, branch `feat/ai-block-authoring`) lets the AI **create** rich editor/publishing blocks — leaf blocks plus containers (columns/tabs/accordion/cardPanel/listContainer) with nested content. Surfaced during smoke-testing; pick up **after** the current AI-blocks work ships:

- [x] **AI block EDITING (`update_block`) — SHIPPED (Phase 3, branch `feat/ai-block-editing`, 2026-08-04).** The AI can now list a note's blocks (`list_document_blocks`), edit an existing block's attrs in place (`update_block(blockId, attrs)`, applied via the orchestrator's `setNodeMarkup` at the block's position), and insert between blocks (`afterBlockId`). Remaining edge: `update_block` patches **attributes** only — it can't add/remove a container's children or rename a non-registered `tabPanel` wrapper.
- [~] **List-item sub-shape hints — PARTIALLY addressed (Phase 3).** `insert_block`/`update_block` now surface each attr's Zod `.describe()` inline (including item shapes like `featureList.items {icon,title,description}`), which fixed the "undefined" titles for the common blocks. Remaining: an on-demand `get_block_schema` tool for deeper shape disclosure on more exotic/nested blocks.
- [ ] **Phase 2b — prose children in containers.** Allow paragraph/heading (with text) as container children — currently only registered blocks can be children, so "a card with a paragraph of prose" isn't expressible. (Custom tab labels — **DONE in Phase 3**: tab children take a `label`.)

---

## Registry-authoritative model population → PROMOTED to AI 3.5 (2026-07-25)

**Now the AI 3.5 milestone — in progress** (`AI-ROADMAP.md`). The catalog-drift safety net shipped (see `guides/ai/MODEL-CATALOG-FRESHNESS.md`): fetch reconciliation flags/freezes provider-retired models, danger affordances surface them, routing skips them, and a `MODEL_RETIRED` chat error points at re-fetch. AI 3.5 stops pre-installing model lists entirely:

- **Auto-populate on install.** When a user adds a provider connection (with a valid key), auto-fetch its model list from the registry instead of relying on the template's seed `defaultModels`. Templates would then carry only provider metadata (endpoint, adapter kind, key hint) — no hardcoded model ids to go stale. Bootstrapping edge cases to handle: fetch failure at create time (fall back to seed + prompt manual fetch), and providers without a model-list API (keep manual entry + the permanent warning).
- **Monthly model-category cron (STAYS BACKLOGGED — owner "we can back log that").** Provider `/models` payloads don't reliably classify models by category (realtime / audio / image / reasoning / …). Categories are inferred at runtime today via `inferCapabilities` (id patterns, `lib/domain/ai/features/capabilities.ts`). A monthly cron maintaining an authoritative category map is an enhancement over that inference — build only if runtime inference proves too brittle (new provider naming patterns slip through). NOT part of the 3.5 build.

## Chat surface UX → FOLDED into ~AI 3.8 chat control panel (2026-07-25)

**Both items are now the ~AI 3.8 milestone** (`AI-ROADMAP.md`, "right before T6"): the control-panel sprint absorbs the rail-crowding item; a fix sprint in the same milestone handles the expand-loses-settings item. Detail retained here for reference. These are **pre-existing** issues (not caused by AI 3.4 model routing) noticed while smoke-testing it.

- **Expand-to-full-view drops inherited chat settings.** Expanding a sidebar side-chat to the full-page viewer loses the target-folder and context chips (e.g. sidebar shows an inherited "AI Playbook Tests" folder target; the expanded view shows "No target"). Root cause: `ChatPanel` and `ChatViewer` each hold their **own** `targetFolder`/`activeContextId` state seeded from **different** sources — the sidebar derives an *inherited* target from ambient open-content context (`targetInherited`), while the full-page viewer seeds from `initialTargetLocation` / a `/api/conversations/:id` fetch and never re-derives the inherited value. The **model pin and output-target DO carry** (both keyed by the shared `dg:*:conv:${conversationId}` localStorage key). Fix: make target-folder + context single-sourced across the two surfaces (server-persist the inherited target on selection, or have the viewer re-derive it), so expand is loss-less. Touches `components/content/ai/ChatPanel.tsx`, `components/content/viewer/ChatViewer.tsx` (both `targetFolder`/`targetInherited`), and `handleOpenInPage`.
- **Side-chat delete is undiscoverable + tab rail crowding.** The only delete path for a side-chat tab is the right-click action menu (`SidebarChatTabs.tsx` — the visible tab `X` is "Unpin from this content", hover-gated, not delete). Users can't find how to delete a side-chat. Partial mitigation already shipped (2026-07-25): the footer control rail scrolls horizontally instead of clipping (`ChatInput.tsx`), and the tab strip already has `overflow-x-auto`. **Enhancement wanted:** condense the tab strip + footer control rail (model picker, target/output/pin chips, expand) into a denser, less cluttered layout, and surface an always-discoverable delete affordance for side-chats (visible close `X` or a kebab menu), not right-click-only.

---

## Approval cards → rich, previewable (needsApproval overhaul) (2026-07-31)

**Future overhaul — not now.** Today's `needsApproval` HITL cards render the
thing-being-approved as flat text/JSON blocks. Overhaul so an approval **previews
what it's approving** with content-type-appropriate affordances, so the user can
tell *from presentation* what the action is and what it will produce:

- **Rich-text / TipTap preview** when the payload is note content — render the
  proposed TipTap (as it will look), not raw markdown/JSON.
- **File-attachment affordance** for generated files — clicking the attachment
  chip opens a preview (mirror the composer's attachment chip).
- **Structured field previews** — e.g. a research-plan card showing objective /
  sources / budget / target / ledger as organized, scannable fields (not a JSON
  dump); a form-fill checkpoint showing the filled fields.
- **Principle:** steer away from flat blocks of text; the approval should be
  self-explanatory and let the user preview results readily before deciding.

Surfaced while scoping **Agentic Browsing Phase 1** (its research-plan card
reuses `needsApproval`). The same overhaul benefits `createNote`,
`phase_checkpoint`, and the future co-browsing action checkpoints
(`AGENTIC-BROWSING-PLAN.md` Phases 3–5), so it's a shared-surface investment.

**Shipped so far (2026-08-01, from the Phase 1 smoke test):** the generic
approval renderer now **humanizes field labels** (camelCase → "Spaced Label",
`ChatMessage.tsx`). Still pending here: per-field **tooltips** (thread each
tool's zod `.describe()` text to the client so a value's meaning is hoverable)
and the richer per-tool previews above.

---

## AI model handling (surfaced during Browser Reach B2, 2026-07-21 — AI-core, do after browser core)

- [x] **AI v3.2.2 prompt-cache foundation** — stable OpenAI cache keys,
  provider-neutral read/write/hit-rate traces, and cross-run Active Playbook
  prefix ordering built on `codex/ai-v3.2.2-prompt-cache-foundation`; see
  `AI-V3.2.2-PROMPT-CACHING-PLAN.md`.
- [ ] **Prompt-cache policy graduation** — review measured reuse cadence before
  enabling paid writes: Anthropic 5m first / selective 1h, Google explicit only
  for large recurring corpora, GPT-5.6 explicit breakpoints after the OpenAI
  adapter exposes the current options contract. Do not add keep-warm requests.
- [ ] **Model-catalog "not found" false-availability** — the model picker marks a model available whenever a Connection advertises its id, but the provider can still 404 it on use (observed: `claude-haiku-3-5` → "Model 'anthropic/claude-haiku-3-5' not found", routed through the AI Gateway connection). `isModelAvailable` (`components/content/ai/MakeAndModelPicker.tsx`) trusts the connection's claimed model list; needs validation against what the provider/gateway actually serves, or a use-time fallback.
- [ ] **Don't default to / allow selecting an unavailable model** — `useModelSelection` (`components/content/ai/ModelPicker.tsx:149`) falls back to a hardcoded `claude-sonnet-3-5` that may have no key; resolve an *available* default instead. Keep unavailable models greyed for discoverability but make them non-selectable (hard-disable), per owner.
- [ ] **Gate `web_search` by model capability, not provider** — chat route (~L534) attaches `search_web` whenever the provider is a native-search vendor; models like Claude 3 Haiku don't support it and Anthropic 400s (`web_search_20250305 ... does not match expected tags`). Attach only for models that support the server tool.

---

## Browser Reach B2 followups (surfaced 2026-07-21, PR #123)

Panel workspace + page-aware chat + Quick access + chat-about-page shipped. Deferred by design:

- [x] ~~Composer auto-focus on "Ask AI about this page"~~ — **SHIPPED (PR #123)**: `ChatInput` focuses itself (caret at end) on mount when it opens with content in the panel embed (`isPanelEmbedSurface()`), scoped so it never steals focus from the app editor.
- [ ] **Page nodes land at tree root** — `createExtensionContentPickerItem(type:"external")` creates the page's external node with `parentId: null` (root). Consider a dedicated "Web pages" (or per-domain) folder so "Ask AI about this page" doesn't accumulate nodes at the tree root. Dedup already prevents duplicates per URL.
- [x] ~~On-demand reader injection for capture~~ — **SHIPPED (PR #123)**: `src/reader` bundles a UI-free `dg-extract-content` responder to `dist/reader.js`; the panel host injects it via `chrome.scripting` when a tab has no overlay, then retries. Only fires when the overlay is absent (no double-listener). ⚠ verify `chrome.scripting.executeScript` works from the side panel at runtime.
- [ ] **Re-verify fresh-tab / stale-tab capture end-to-end** — confirm page-context attach works on a tab that predates the extension load (the reader-injection path) and on a freshly-loaded tab. Panel auto-recovery self-heals the panel context; this verifies the capture half.

---

## AI v3 Core Followups (2026-07-18, branch `worktree-ai-v3-core`, PR #114)

S1–S6 built and MERGED (PR #114 / `9f15281`); Anthropic + OpenAI flagship runs passed. **AI v3.1 (R1–R6) is BUILT but UNMERGED — 18 commits on `worktree-ai-v3-core` ahead of main, no PR opened yet.** Status below reflects 3.1 delivery; the memory-bank / JIT-retrieval / validated-compaction thread is deferred to AI V4 (design captured in `AI-V3.1-PLAN.md`'s final section).

- [x] **Mid-run document review disruption** — BUILT 3.1 R1 (`d84b710`): artifact cards open in a split pane during active runs; peek overlay descoped. *Smoke pending.*
- [x] **Note-card right-click "Open in pane"** — BUILT 3.1 R1 (`d84b710`): portaled menu on every artifact card, both chat surfaces. *Smoke pending.*
- [ ] **[→ 3.2 T2] Markdown ↔ TipTap source-view toggle** in the editor toolbar (owner request) — view/edit a note's markdown source alongside rich text.
- [x] **Model-selection stickiness** — BUILT 3.1 R3 (`6cd7d2d`): persisted last-explicit-pick; chain = conversation stamp > last pick > settings. Root cause included a dead `claude-sonnet-3-5` fallback. *Smoke pending.*
- [x] **File-tree live refresh** — BUILT 3.1 R2 (`d84e945`): refresh dispatches on tool-output arrival mid-stream, not at turn end. *Smoke pending.*
- [x] **Canvas live-refresh after AI `update_workflow`** — BUILT 3.1 R2 (`d84e945`): builder listens for `dg:workflow-refresh`; clean canvas reloads, dirty canvas gets a non-destructive banner. *Smoke pending.*
- [ ] **[→ 3.2 T4] Resumable-stream store (live re-attach)** — no-lost-work already ships (server `consumeStream` + idempotent persistence); live re-attach to an in-flight stream needs Redis-class infra (Upstash via Vercel Marketplace, or Redis on the Coolify homeserver).
- [~] **[→ 3.2 T3] S4c playbook progressive-disclosure registry** — P1–P4 + P5-mark BUILT (branch `feature/ai-v3.2-t3-playbooks`, gates green, smoke-tested; not yet merged/PR'd). See `AI-V3.2-T3-PLAYBOOKS-PLAN.md` and the new "AI v3.2 T3 followups" section below for what's deferred.
- [ ] **[→ 3.2 T1] HARDEN the markdown ↔ TipTap translation layer (owner directive 2026-07-20 — "I don't like this patching approach")** — markdown content will keep arriving (AI tools, imports, pastes, publishing), so translation correctness must be a hardened, tested seam rather than a series of repair scripts. Scope when taken up: ONE canonical translation entry point (server + client parity), round-trip test coverage (markdown → TipTap → markdown) over the real node/mark set, explicit failure behavior instead of a silent paragraph fallback, and collab-aware repair semantics (Y.doc is authoritative for collab notes — payload rewrites are invisible/divergent). `scripts/regen-degraded-notes.ts` (R6) is the SALVAGE tool for already-degraded content and should be folded in as the backfill arm of that work, not extended piecemeal.
- [~] **Regen sweep for pre-fix degraded notes** — TOOL BUILT 3.1 R6 (`af4dca6`, `pnpm notes:regen`). Dry run: 57 payloads → 4 degraded + 3 collab-skipped. **1 of 4 applied** (Resume, verified). Remaining: 3 non-collab notes unapplied by choice; the 3 collab-live notes need the hardening work above, not a patch.
- [ ] **[→ 3.2 T5] Conversation title strategy for quick URL chats** — page title vs first-message summary (deferred S3-time call).
- [x] **Context-discipline near-term set** — BUILT 3.1 R5 (`4d1687a`): tokens-per-phase meter + ledger stamps, extraction subagent (`tool-result-extraction` route), cache-aware prompt ordering. **Validated compaction split to R5b → deferred to V4** (no history compaction exists to validate — net-new hot-path work). JIT retrieval stays with V4 memory. *Smoke pending — extraction needs the feature routed.*
- [x] **Kimi/Moonshot + DeepSeek catch-up** — BUILT 3.1 R4 (`1241291`): BYOK templates + DeepSeek adapter, gateway parity verified. Kimi native search proved unwirable via AI SDK (builtin_function) → both ship straight-faced searchless. *Smoke pending — needs BYOK keys.*
- [ ] **[→ 3.2 T6] Acquisition explainer session** for the owner (umbrella post-V3 queue).

Completed en route (recorded here so nobody re-plans them): approval-card per-tool previews (486544c), citation-split bubble coalescing (65ae4e7), new-chat auto-targeting + move-follows (0a31ca0), connection-editor instant persistence + fieldset grammar (6fd3dcb/1ea57ee/88b1341).
- **Universal web search for non-native providers (2026-07-21)** — modular app-executed `search_web` backend (Tavily default + Brave; swappable via APP_SEARCH_PROVIDER; add a backend = one file + one registry line) attaches for "dumb models" (DeepSeek, Kimi, Mistral, Groq, local) that lack native search; big four keep native. Dissolves R4's straight-faced non-attachment. Needs TAVILY_API_KEY (or BRAVE_SEARCH_API_KEY) in env. Followups: settings-UI backend picker + per-connection key (today: env-driven); SearXNG/Serper backends (interface ready).

---

## AI v3.2 T3 Followups (2026-07-22, branch `feature/ai-v3.2-t3-playbooks`, worktree `ai-v32-t3`)

P1–P4 (parser, registry, `/playbook` picker, progressive-disclosure injection) + P5-mark (hand-author "Mark as Playbook") BUILT, gates green, not yet merged. Deferred by the plan's own sequencing (`AI-V3.2-T3-PLAYBOOKS-PLAN.md` §5):

- [x] **Run Ledger titles remain searchable at scale** — BUILT 2026-07-23 as a precaution: filenames now follow `Run Ledger — <whole-run summary> · <deterministic word pair>`. The checkpoint can supply a subject-and-anticipated-deliverables title, with summary fallback; conversation identity keeps the suffix stable across phases. Legacy exact-title ledgers are adopted and renamed on their next write.
- [x] **AI writes declare their effective destination in-chat** — BUILT 2026-07-23 after owner request: content-writing tools attach a shared receipt resolved from the persisted node, and chat renders a clickable emerald affordance with the write action plus effective folder/referenced owner. Covers run-ledger checkpoint writes as well as notes, sidecar notes, editor edits, DOCX, generated media, workflows, cached web pages, and created folders; older saved note payloads retain their legacy card.
- [x] **Phase checkpoint remains actionable after reload** — FIXED 2026-07-23 after owner smoke: persistence used a stale React `messages` closure for assistant parts even though the AI SDK `onFinish` supplied the final message, saving `phase_checkpoint` as `input-streaming` without an approval ID. Initial saves and continuation PATCHes now use fresh assistant parts; reload seeds the persisted signature baseline; and complete legacy checkpoint inputs are restored to `approval-requested` with a deterministic ID so already-affected conversations recover.
- [x] **First prompt survives referenced-chat materialization** — FIXED 2026-07-23 after owner smoke: transient auto-promotion stored only a boolean send marker while the prompt remained in draft state keyed to the rooted content. Creating the referenced chat changed that key; hydration of the new conversation's empty draft could clear the prompt before the resend effect ran, and tab refresh unnecessarily gated the rebind. Promotion now snapshots and seeds the exact prompt under the destination conversation key, restores it before sending if needed, and activates the new conversation immediately while tab refresh runs independently.
- [x] **Output-target preset survives side-chat rebinding** — FIXED 2026-07-23 after owner smoke: the sidebar intentionally stays mounted across conversation switches, but `useConversationEngine` only read localStorage during its first mount. A selected target could therefore disappear after reopen/switch (or another chat's target could leak), while the compact icon hid the active value. Key changes now hydrate the destination conversation, transient→bound promotion migrates the current selection, unrelated chats reset safely, the labeled chip exposes the active preset, and build/CI covers the state-transition contract with `output-targets:check`.
- [x] **Explicit attachment recognition for pasted/unsectioned playbooks** — FIXED 2026-07-23 after owner smoke + retest: literal SKILL.md stored in ordinary TipTap paragraphs previously parsed as `0 phases`, so the route silently omitted the attached context and the model searched by topic. Markdown-like headings/frontmatter now parse into phases, unsectioned content becomes one implicit phase, empty attachments stay explicitly identified, and a resolved attachment removes `search_playbooks` for that turn. Retest then showed a correctly injected Active Playbook could still lose to rooted-note context in DeepSeek because the selection existed only in the system prompt/composer. Sent user turns now persist and render a `data-playbook` pill, while the server binds the validated playbook identity directly to the latest user request and treats rooted content as optional input. Covered by the build/CI `playbooks:check` gate.
- [~] **SKILL.md import adapter (P5-import)** — BACKEND BUILT (2026-07-22): `lib/domain/ai/playbooks/import/` (pure `SkillImportAdapter` interface + `skillMdAdapter` frontmatter/body parser + `IMPORT_ADAPTERS`/`detectAdapter`/`importPlaybook` registry) + `POST /api/content/playbooks/import` (parse → create marked playbook note; tsx-validated incl. quoted values, thematic-break-in-body, null on non-SKILL input). **Remaining: a UI affordance** to call it (paste box / .md upload — e.g. an "Import Skill" entry near the file-tree import flow). Backlog adapters (fabric, mcp-prompt) are append-only additions to `IMPORT_ADAPTERS`.
- [ ] **Backlog import adapters** (same interface, do NOT build ad hoc — batch with the next major AI version): fabric patterns (trivial, pure markdown), MCP prompt templates (ties to the MCP epic), Claude Code commands/CLAUDE.md, OpenAI GPTs (weakest fit, likely never).
- [ ] **Upgrade `renderPlaybookSection` to the T2 lossless serializer** once AI v3.2 T2 (PR #125, `lib/domain/content/markdown-serialize.ts`) merges — the local renderer (`lib/domain/ai/playbooks/render.ts`) preserves `[[wiki-links]]` correctly but not full markdown fidelity (bold/italic/tables render minimally). Not a correctness bug, just a fidelity upgrade once the dependency exists.
- [ ] **"Unmark as Playbook"** — the context-menu action only marks; no UI path to clear `metadata.playbook` yet. Low priority (metadata edit via any generic note-metadata surface works today).
- [ ] **Full authenticated browser smoke test** — automated verification was pure-logic + live-route-boot only (no auth fixture in this repo; documented gap — same one blocking 5 stubbed dark-mode e2e tests). Owner should manually verify: mark a note → `/playbook` attach → token meter shows only the active phase → checkpoint approval advances the phase → a `[[reference]]` gets traced via `read_note` → a sub-playbook reference is tagged in the manifest.
- [ ] **[T4] Resource governance** (see `guides/ai/AGENTIC-RESOURCE-DISCIPLINE.md` §4 state table) — enforced token/step budgets (decrement + stop), sub-agent isolation for sub-playbooks (isolate context, return conclusion + artifact pointer), per-run compaction, self-critique/no-progress loop guards, difficulty-based effort allocation. Each is its own subsystem; deliberately kept out of T3 to protect the gate.
- [ ] **Phase checkpoint stuck "running…" after leaving and returning to a chat** (owner-reported 2026-07-23) — the approval card doesn't resolve/re-render correctly on a chat re-open while a `phase_checkpoint` was mid-flight. Not yet root-caused; explicitly backlogged by the owner over a credit-budget concern, not fixed in this pass.

---

## Browser Reach B3-B — settle-then-associate + viewership (SHIPPED, PR #131, 2026-07-25)

Merged via PR #131 (2026-07-25) and smoke-tested (settings card, browser-history capture, filter). Follow-on shipped in the same PR: Recents now interleaves notes/files + browser history under a **3-state cycling filter** (All / Notes & files / Browser history), replacing the earlier two-section Show/Hide toggle.

Shipped:
- **Capture policy** (`lib/domain/browser-extension/capture-policy.ts`) — pure `shouldCapturePage()` shared safety gate: blocks non-web schemes, browser-internal (Web Store), Digital Garden's own origins, mailboxes/auth/password-managers, and a user denylist. Applied at record time (extension) and display time (panel).
- **Phase B — settle-then-associate** (`PanelShellClient`): a page that holds steady 5s while a note is open auto-links to it, gated by the killswitch + policy + panel visibility + a per-session dedup (so a manual unlink isn't re-linked). The Phase A link icon reflects/undoes it.
- **Phase C — viewership → Recents**: the background records a capped, deduped page-history ring buffer to `chrome.storage.local` (record-time guards: navHistory on, not DG-origin, not denylisted). `RecentsPanel` gains a panel-only browser-history section behind a "Show/Hide history" filter (default shown in panel, absent in the app); clicking re-opens the URL in a new tab. Also fixed a dormant background bug: the catch-all `sendResponse` sat above `get-recent-viewed-tabs`/`send-note-to-tabs`, making both unreachable.
- **Settings** — a "Capture & privacy" card in the browser-bookmarks extension settings page (killswitch, nav-history toggle, denylist editor, clear-history), stored in `chrome.storage` via the app↔extension bridge.

**Storage note**: browsing history lives in `chrome.storage` (never the server), so today it's panel-only and its controls sit with the extension settings. The schema guardrail that forced this has since been **lifted** (2026-07-25); owner scheduled the server-side unification as the FIRST task of B6 hardening (see followups).

Followups:
- [ ] **[B6 — first task, before other hardening] Server-side `PageView` → unify Recents across app + panel.** A server-persisted, opt-in page-view log gives the *standalone app's* Recents the same browser-history source the panel has today (plus cross-device sync). When it lands, apply the SAME mixed-list + 3-state cycling filter to the main-app Recents and **delete the `isPanelEmbedSurface()` isolation branch in `components/content/RecentsPanel.tsx`** — the app/panel fork collapses into one code path, and the panel's bridge-fetch (`requestPageHistory` + `page-history` message) becomes a normal authed API read. This is a net *removal* of access-code. Guardrail now lifted; still run the `MIGRATION-BASELINE-SQUASH.md` reconciliation and pick the app-side filter default (spec: browser-history OFF by default in the app, shown by default in the panel).
- [ ] Refresh panel browser-history on visibility change (today it loads once per panel mount). Likely subsumed by the API-read above once history is server-side.
- [ ] "a browser extension setting allows this default to be ON" — the killswitch default is a fixed OFF; a chrome.storage/popup override to flip the *default* is not yet wired.

---

## Browser Reach B5 followups (2026-07-25, branch `feat/browser-reach-b5-acquisition`)

B5 (acquisition providers) shipped in that PR: P2 sw-fetch + P3 session-tab as remote providers, client-orchestrated P1→P2→P3 ladder, server builds the trusted envelope, "Read full content" on external-link nodes (with a press-and-hold quick-pick to force a provider), working in both the main app (page-bridge) and the side panel (panel-host channel). Two panel dialog-stacking fixes bundled.

- [x] ~~**AI browser-acquisition tool (client-side, conditionally registered).**~~ — SHIPPED as **Agentic Browsing Phase 0** (2026-07-29), then hardened + grown into a research agent (Phase 1) and a deterministic reader + launcher (Phase 2a). The first client-executed chat tool: `browserExtensionAvailable` flag per turn → conditional registration → no server `execute` → `onToolCall` runs `acquireUrlWithFallback` → `addToolResult`; declines with a CTA when absent. Renamed `read_page_in_browser` → `read_page_headless_or_browser`. Full spec + followups now live in `AGENTIC-BROWSING-PLAN.md` (see the Agentic Browsing followups section below).
- [ ] Clearer quick-pick labels: "Browser session" → "Signed-in fetch" (P2), "Background tab" → "Signed-in tab" (P3) — the current labels don't convey the cookies-vs-JS distinction.
- [ ] Cache acquired content onto the external node's payload so "Read full content" doesn't re-fetch each view (today `hydrateExternalPayload` caches garden-side, but the viewer re-fetches per open).
- [ ] Quick-pick menu positioning in a short panel — the non-portaled dropdown may clip near the bottom; portal + flip if it surfaces.

---

## Agentic Browsing Followups (2026-08-01, branch `feat/agentic-browsing`)

Phase 0 + hardening + Phase 1 (research loop) + Phase 2a (launcher + one deterministic reader) shipped; full spec + phase roadmap in `AGENTIC-BROWSING-PLAN.md`. Deferred by owner during the build:

- [ ] **[after Phase 2b] Layer #2 — in-chat read-mode toggle.** A composer control that biases the reader's default; per owner it **defaults to opening the browser** (visible tab) rather than a headless fetch, for the interactive scraping experience. Sits on top of the deterministic reader (the code still owns the ladder; the toggle only moves the default entry rung). Deferred until the ladder is proven through Phase 2b.
- [ ] **[after Phase 2b] Layer #3 — live per-phase step display.** The read chip is action-expressive *after the fact* (it reads the result's `via`/`escalationNote`), but a tool call is atomic, so the intermediate rungs (headless → background → visible) are invisible *while they run*. Layer #3 threads a progress channel through the acquire ladder so the chip shows the current rung as it happens — **build shared with Phase 2b's navigation-step UI** (same "what is the agent doing right now" surface). This is the "show what phase it's in when it's in that phase, or when the first phase fails" ask.
- [ ] **LinkedIn-grade extraction validation on a fair target.** Phase 0 hardening's settle-then-extract + main-landmark tier is confirmed live, but the original test target (LinkedIn job pages) is pathological (anti-automation + auth SPA never renders into a backgrounded tab). Validate rich extraction against a fair target (Greenhouse / Lever / news / Reddit) before the read-tool PR.
- [ ] **[nice-to-have] PWA → extension co-browse handoff.** Co-browse is trust-gated to the extension's side-panel embed (`isPanelEmbedSurface`), which a standalone **PWA window doesn't have** (no side panel; not part of the browser tab strip; `chrome.debugger` drives browser tabs, not a PWA window). So co-browse is correctly UNAVAILABLE in the PWA and fails safe (the `co_browse_*` / `read_current_page` tools simply don't register — `coBrowseAvailable:false`). A future nicety: when the user asks to co-browse from the PWA, **hand off** to the browser — open/focus a regular browser window with the extension side panel and carry the conversation over. Owner: nice to have, not necessary now (co-browsing arguably belongs in the browser context anyway).
- [ ] **`web_search_preview` + gpt-4 silent-hang model-gating.** The OpenAI `web_search_preview` tool isn't supported on `gpt-4` and hangs the turn silently (surfaced during Phase 1 smoke testing; worked around by switching to GPT-4o). Gate the tool off for unsupported models with a clear signal instead of a hang.
- Rich, previewable approval cards (the research-plan card + future co-browsing checkpoints) are tracked in the **needsApproval overhaul** item above — a shared HITL-surface investment, not agentic-browsing-specific.

---

## Extension Workflows Followups (2026-07-16, branch `feature/workflows-extension`, PR #111)

Phases 0–4 built (see `EXTENSION-WORKFLOWS-PLAN.md`); P0–P2 smoke-passed live; n8n spoke merged in mid-build (browser dispatch of n8n workflows is live). Deferred by design:

- [ ] **Richer n8n run step view** — n8n run input carries no `graph`, so `RunGraphSteps` renders nothing (graceful). A per-engine step renderer (n8n node names from callbacks) is now unblocked, still deferred.
- [ ] **Chooser pre-flight "not pushed" badge for n8n workflows** — read `metadata.webhookPath` (n8n spoke now in-tree); today the dispatch toast surfaces the clean ENGINE_ERROR instead.
- [ ] **Per-user extension-disabled parity in bearer routes** — extension enable/disable state is client-side only; the chooser's empty state covers today. Revisit if server-side per-user extension settings land.
- [ ] **Bottom-sheet chooser <768px** — N/A for the Chrome toolbar popup (desktop-only surface); mobile runs through the app's WorkflowsPanel. Recorded so nobody re-plans it.
- [ ] **System notifications channel** — deliberately dropped in design (no `notifications` permission); revisit only on user demand.

---

## Folder Studio Followups (2026-07-16, branch `worktree-folder-studio`)

Phases 0–7 of `FOLDER-STUDIO-PLAN.md` shipped; deferred by design during the build:

- [ ] **Option A — Studio as a folder view** (plan Phase 8 first half) — second mount of the existing StudioTab surfaces inside `FolderViewContainer`; registry-driven, no new logic. Deferred to land the working feature first; revisit Option C ("expand" tab) with usage evidence.
- [ ] **Browser smoke + Playwright activation** — all studio surfaces are auth-gated; blocked on the shared e2e auth fixture (same blocker as workflows/flashcards specs). Manual smoke checklist in the PR body.
- [ ] **Image sources vision pass** (plan Phase 2 item) — images currently resolve empty ("NO TEXT" flag flows honestly); wire a vision-model description pass + decide the `enableOCR` fallback flip.
- [ ] **Custom report variants from ChatContext presets** — the variant-resolver contract supports it (`variants` as async resolver); wire `ChatContext` list → report tile flyout.
- [ ] **Infographic diffusion mode** — the `image` variant of the infographic tool fails gracefully today; wire through `lib/domain/ai/image/` when prioritized.
- [ ] **Per-conversation source-selection overrides** — v1 persists selection per (owner, folder) in `StudioSourceSelection`; the plan's original shape was per-conversation via `ConversationAssociation`. Add an override layer if folder-level proves too coarse.
- [ ] **Study plan → daily notes** — plan wanted the FSRS study plan written into daily notes; v1 creates a folder note. Needs periodic-notes resolve integration.
- [ ] **Wiki-links in generated artifacts render as literal `[[Title]]` text** — `markdownToTiptap` doesn't produce wikiLink nodes; add a post-conversion pass (or extend the converter) so generated Sources sections are real links.
- [ ] **Schema drift debt (shared Neon dev DB)** — `AgenticMetadata`, `StudioSourceSelection`, `StudioGenerationRun` were created via targeted SQL because `prisma db push` wanted to drop another worktree's `ServiceToken` table; the auto-context V1 columns (`AgenticMetadata.contextDirty` + `summaryHash` + index) were added the same way. Before prod deploy: create proper migrations (`migrate dev --create-only`) and reconcile drift per `DATABASE-CHANGE-CHECKLIST.md`.
- [x] ~~Auto-context: per-user daily spend ceiling~~ — SHIPPED 2026-07-16: `StudioContextSpend` (owner, UTC day, generationCalls) + `studio.dailyCallCap` setting (default 200, slider in Studio settings). Engine gate stack pre-checks and stops drains mid-way (`budgetExhausted`/`budgetStopped`); explicit right-click refresh 409s with a clear message; manual per-node Generate deliberately uncounted. Soft ceiling (concurrent drains may overshoot one per-run cap).
- [ ] **Auto-context: budget surfacing in UI** — the ceiling is enforced + logged; consider a "budget used today" readout in Studio settings and a `budget-exhausted` variant of the aiContextStatus banner.
- [x] ~~Auto-context: incremental roll-up patching (mechanism D)~~ — SHIPPED in V1.1 as anchored patching, used only when single-delta is PROVEN via hash substitution (see context-refresh.ts).
- [ ] **Auto-context: dirty hooks for duplicate + upload finalize** — duplicate and file-upload finalize create children without flagging the parent's roll-up; on-access staleness (uncovered-node discovery) papers over it, but the bits should be set at the source like create/move/delete.
- [x] ~~Auto-context: per-folder opt-out~~ — SHIPPED broader in V1.1 as per-NODE `contextOptOut` (toolbar eye toggle + Context panel checkbox); folders shield their subtree.
- [ ] **Auto-context: SourcePicker opted-out badge** — SourceRow already carries `optedOut` (hard-excluded from defaults + assembly); the picker should render a small privacy badge so users see why a row can't be included.
- [ ] **Auto-context: settle window configurability** — fixed at 10 min (SETTLE_MINUTES). Expose in Studio settings only if real usage wants it.

## References-as-children Followups (2026-07-16)

- [ ] **Folder main-panel views still list note-owned references** — ~~ListView/Grid/Kanban query by parentId + `includeReferencedContent`~~ **CORRECTED 2026-08-18:** they do NOT query by that flag, and never did. `buildContentListUrl` (folder-views/content-query.ts) emits only `parentId`/`personId`/`peopleGroupId`/`type`, and `GET /api/content/content` has no `role` key in its where-clause, so folder views list referenced content unconditionally. The symptom is real; the cause is the *absence* of a role filter. Fix = add a `role` param to `buildContentListUrl` + a matching where-clause key. Note the tree no longer shares this problem (see Reference Drawer below).
- [ ] **Drop `FolderPayload.includeReferencedContent`** (2026-08-18) — verified inert: threaded through 6 components + 9 API handlers, nothing filters on it. Gallery/Kanban/Dashboard/Canvas never destructure it; ListView uses it only as a `useEffect` dep. Only writer of `true` is `flashcards/media-folder.ts:61`, whose comment describes unimplemented behaviour. Removal is 2 commits: (1) API field reads/writes + types, (2) schema `DROP COLUMN` **atomically** with all 7 create-time defaults, or `prisma generate` breaks. Needs an owner-run forward migration.
- [ ] **Drag-attached references don't parentId-cascade with the note** — the move route's reference cascade follows the ContentLink embed graph; a reference attached by drag (not embedded) keeps its old storage parentId when the note moves folders. Display is correct (ownedByNoteId), but storage home drifts. Extend the cascade to also cover `ownedByNoteId`-children.
- [ ] **Reference ordering under a note** — displayOrder is folder-scoped, so sibling references under a note sort by their folder order; fine for small counts, revisit if per-note ordering matters.
- [x] ~~**Referenced-content visual treatment under notes**~~ — SHIPPED 2026-08-18 as the **Reference Drawer**: the tree API partitions referenced children out of `children` into `references`, and a count chip on the parent row reveals them in a washed, rail-marked block indented a half-step. Replaced BOTH visibility toggles (tree-wide `showReferencedContent` store + per-folder menu entry) and the "N referenced items hidden" hint. Chip state keys off `refs:<parentId>` in `expandedIds`, so it inherits localStorage persistence + workspace snapshots. Design record: `Reference Drawer` artifact.
- [ ] **Reference Drawer: pinned references** — pin an individual attachment so it renders as a normal sibling even while the block is collapsed. This is the real answer to "keep important referenced content on hand"; the block handles the rest.
- [ ] **Reference Drawer: cross-device expansion** — chip state persists to localStorage only. If "remembered universally" should mean across devices, it needs to ride the workspace record the way layout intent does.
- [ ] **Reference Drawer: root-level references** — a reference with no resolvable owner AND no parent has no row to host a chip, so it still renders as an ordinary root row. Deliberate (hiding it would orphan it); revisit if it shows up in practice.
- [ ] **Reference Drawer: drop index inside an open block** — references are appended to `children` when expanded, so a drop at the end of a folder computes an index past them. No corruption, but ordering can surprise. Consider clamping drop indices to the primary-children range.
- [ ] **Status dot: `scheduled` state** — the new three-state dot covers live / withdrawn / silent. `PublishState.scheduled` has a good claim to its own dot and is a one-line addition on the same `publicItems` select.
- [ ] **Auto-context banner on Studio tab** — v1 surfaces the once-per-session unconfigured banner via the Context tab GET only; the Studio tab's compose/runs 409 toasts cover explicit actions. Consider a shared status probe if users miss it.
- [ ] **Audio overview TTS voice override** — Studio inherits the global AI speech voice by design (inherit-with-override pattern); add the per-studio override field only if requested.
- [ ] **Two-host audio + video overview** — postponed per plan Non-goals (Gemini multi-speaker TTS is the gap-filler candidate); video tile ships as a stub.
- [ ] **Mobile bottom-nav chat routing** — decision of record (Phase 3): the bottom-nav AI icon keeps opening the GLOBAL chat; folder-scoped chat is reached via the Studio tab's button. Revisit only with usage evidence.

---

## Workflows Foundation Followups (2026-07-12, branch `feature/workflows-foundation`)

Deferred by design from Plan 1 (see `WORKFLOWS-FOUNDATION-PLAN.md` session logs):

- [x] ~~Soak: real BYOK AI + approve-path DOCX artifact~~ — **verified live by user 2026-07-12** ("Unknown application dossier.docx" produced end-to-end). Residual soak lesson folded into Plan 2 S5: URL-only dispatch vs JS-rendered job boards yields empty research; gate framing must adapt (no "0% fit" scored card on empty data).
- [x] ~~Trigger nodes for Trellis~~ — **SHIPPED 2026-07-13**: `execution: "trigger"` class, exactly-one-entry validation, 8 types. WIRED: Manual (Run form), Page Capture (URL-pattern routing in the capture route), Called (sub-workflows). STUBBED FIRING (nodes+config real, automatic firing deferred): Content Event, Schedule, Periodic Note, Calendar Event, Inbox/Activity Event (targets real notification kinds). Remaining trigger-firing work below.
- [ ] **Trigger firing wiring (the deferred half)** — automatic dispatch when a source event occurs. Per type: **Schedule** → `app/api/cron/` scan of schedule-triggered workflows (has cron infra). **Periodic Note** → hook `periodic-notes/resolve` post-create. **Content Event** → ContentNode create/update lifecycle hook. **Calendar Event** → calendar poll + lead-time queue. **Inbox/Activity Event** → hook `publishEvent()` to find + dispatch workflows whose `trigger-activity-event.kind` matches (events feature still maturing — wire when stable). Each finds matching workflow nodes and calls `dispatchWorkflowFromContent`. Loop-guard needed for activity triggers (workflow.* kinds already excluded from the targetable list).
- [ ] **edit-content node (user-requested 2026-07-13)** — a step that edits an existing note's TipTap JSON (distinct from store-content which creates). Position strategies: append/prepend (easy), under-heading (Nth or by-text), after/replace-regex-match, after-keyword. **Idempotency is the hazard**: support a "managed region" mode (invisible marker pair, like periodic-summary blocks / the `<!-- tag:... -->` format) that the node REPLACES on re-run instead of appending — makes note-editing re-runnable and reversible. Operate structurally on the doc tree, never string-splice.
- [ ] **"Open in chat" gate action** — conversation seeded from run output per AI-chat conventions; server side already accepts `conversationId` in the resume payload and links it. This is the doctor-the-resume loop's missing UI half.
- [ ] **Inbox → run detail deep link** — notification renderers have no click-through; needs a navigate-to-extension-view affordance (open Workflows panel + select run).
- [ ] **Dedicated `workflow-research` feature id** — AI steps currently reuse the "chat" feature's routing; add a registry entry if workflow AI should have its own model choice/fallbacks.
- [ ] **Plan 3 (n8n spoke) — demoted by the 2026-07-12 builder pivot**: PAT auth, HTTP callback transport, `n8n-nodes-digital-garden`, engines settings panel. Only if the external-integration long tail outgrows the builder's `http-request` node. SUL licensing gate documented in the plan's licensing appendix.
- [ ] **Run-state reconciliation sweeper** — engine-vs-table status drift safety net (cron comparing engineRunId state for stale `running` runs); the step-section try/catch pattern covers the known path, a sweeper covers unknown ones.
- [ ] **Workflows Playwright specs** — stub per repo convention; blocked on the shared e2e auth fixture.
- [ ] **`WorkflowRunEvent` retention/pruning** — not needed at current scale; revisit with usage.

---

## Connections / Notifications / DM Followups (2026-07-10)

Deferred by design from the connections-inbox feature (branch `worktree-connections-inbox`); the architecture has explicit seams for each:

- [ ] **SSE/pub-sub transport upgrade** — replace `createPollingTransport()` (`lib/features/notifications/transport.ts`) when real-time latency matters; callers depend only on the `NotificationTransport` interface. Needs a pub/sub backing (Redis/Upstash) or the Cloud Run service — serverless SSE alone still polls the DB server-side.
- [ ] **Partial unique index on `NotificationRecipient(userId, collapseKey)`** — closes the coalescing race (two concurrent DM sends can create two unread rows). Needs raw SQL migration (`WHERE readAt IS NULL AND archivedAt IS NULL`); harmless dupes at current scale.
- [ ] **Signup-time invite resolver** — invites to not-yet-registered emails never resolve today; on account creation, match `ConnectionInvite.inviteeIdentifier` and backfill `inviteeUserId` + publish the notification.
- [ ] **Activate inbox Playwright stubs** (`tests/e2e/inbox/inbox.spec.ts`) — blocked on the e2e auth fixture; `scripts/seed-smoke-users.ts` mints session tokens and is the building block.
- [ ] **Shared-folder sharing events** — the original motivation for the event-log architecture: new kinds (`share.grant`, `share.revoke`) + `ViewGrant` integration, gated on connections via `areConnected()`.
- [ ] **Email digest channel** — daily unread-summary email via the existing cron pattern + per-kind preferences already in settings.
- [ ] **`Person.linkedUserId`** — link People-extension contacts to connected accounts (auto-materialize a Person card on connection accept).
- [ ] **Migration-chain repair (pre-existing)** — `prisma migrate dev` fails shadow-DB replay at `20260608120000_backfill_tenancy_drift_columns` (P3006: `TenantHost` table missing). Unrelated to this feature; `migrate deploy` unaffected. Worth a `migrate resolve`/baseline pass.

---

## Settings Reorg Followups (2026-07-10, branch `feat/settings-reorg`)

The settings surface was reorganized (grouped sidebar IA, extension settings consolidated under `/settings/extensions/[id]`, Preferences dissolved into Appearance + Editor & Files, hybrid instant/explicit save via `components/settings/ui/` primitives). Deferred items:

- [ ] **Orphaned settings schema cleanup** — `settings.files`, `settings.search`, `settings.editor`, and `settings.ui.panelLayout` exist in the backend blob but the wired sources of truth are `upload-settings-store`, `search-store`, nothing, and `panel-store` respectively. Either migrate those stores into the blob (cross-device sync) or prune the dead schema sections. The reorg deliberately kept reads/writes on the wired paths.
- [ ] **Auth fixture for settings visual coverage** — `tests/e2e/dark-mode/settings-routes.spec.ts` has skipped light+dark screenshot specs for all 19 settings routes; they activate once `tests/e2e/_fixtures/auth.ts` lands.
- [ ] **Glass-button retirement in AI sub-pages** — `AIConnectionsPage`, `AIFeatureRoutingPage`, and `ConnectionUsageCard` still import `@/components/ui/glass/button` (~20 buttons; deliberately not blind-swapped). Migrate to `@/components/client/ui/button` with per-button variant review.
- [ ] **Settings search** — a `Command`-based filter box in the settings sidebar (stretch goal from the reorg plan, skipped).
- [ ] **Pre-existing Playwright failures (not from the reorg)** — signed-out home spec has a strict-mode violation (3 "Sign in" links match one locator); habit-tracker and daily-summary block snapshots are date-dependent and drift with the current month. Both fail on `main` too.

---

## Context-Menu Unification (2026-06-01)

Three menu surfaces in the publishing UI were restyled in Phase 19 to visually match the file-tree ContextMenu and the People panel header — establishing one consistent affordance pattern across the IDE. The work was cosmetic-only; the underlying components are still three separate implementations:

- **`components/content/context-menu/ContextMenu.tsx`** — file-tree's right-click menu. Tightly coupled to `useContextMenuStore` (global, single-instance). Action-provider pattern with `ContextMenuSection[]`.
- **`extensions/publishing/components/view-mode/PublishingPathContextMenu.tsx`** — custom positioned menu via `createPortal`. Local state for dialogs.
- **`extensions/publishing/components/sidebar/PublishItemMenu.tsx`** — Radix `DropdownMenu` with classNames overridden to match.

Followups:
- [ ] **Extract a shared `MenuPrimitive`** that all three can use — same button/item/divider/section-label classes in one place. Today, if file-tree's visual style changes, the publishing menus drift.
- [ ] **Decide whether `useContextMenuStore` should generalize** to support transient menus from any source (3-dot dropdowns, popovers), or whether Radix-based dropdowns remain the right tool for click-anchored menus while `ContextMenu` stays for right-click. Probably the latter — they have different positioning semantics.

### Preserved "premium" 3-dot styling

Phases 16-17 originally shipped a different styling for `PublishItemMenu` — gold-tinted text on a deep-glass surface, more design-system "premium" feel than the current file-tree match. The user liked it but chose consistency for now. The pattern is documented here for potential future adoption as the *new* platform-wide context-menu look:

- Container: `rounded-xl border border-amber-200/15 bg-zinc-900/95 shadow-2xl`
- Item: `text-amber-100/85 hover:bg-white/5 hover:text-amber-50`
- Destructive: `text-rose-400 hover:bg-rose-500/10`
- Icon: `opacity-65`

If the design system later moves toward a more distinctive (less generic-shadcn) look for menus, recover this from the git history at commit `d5578cf` and apply it as the new shared primitive.

---

## Publishing Card Slice C (deferred from 2026-06-01 multi-tenancy work)

Three more 3-dot menu actions on the right-sidebar publishing card. Slice A (breadcrumb + relative time) and Slice B (Copy URL, Edit metadata, Move path, Archive, Delete) shipped in PR #50. Slice C remaining:

- [ ] **Move to a different site** — adds a tenant picker to the move flow. Only visible when the user owns >1 tenant. Backend already supports it via `PATCH /api/publishing/items/[id]` accepting a `tenantId` field (would need to add this field if not present yet — currently only accepts `pathId`). UX consideration: paths are tenant-scoped, so changing the tenant requires also re-picking a path. Probably a two-step flow: pick site → pick path within that site.

- [ ] **Schedule expire (auto-unpublish at a future date)** — datetime picker that sets a `publishedUntil` (or similar). Requires:
  - New nullable column on `PublicItem`: `publishedUntil DateTime?`
  - The scheduled-publish cron extended to also check `publishedUntil < now` and transition published → unpublished
  - UI: show the expire date on the card if set, with a "cancel expire" affordance

- [ ] **Cancel scheduled publish** — visible only when `scheduledFor` is set. One-click clears the schedule. Tiny addition once the menu has somewhere to put it; current Slice B menu doesn't conditionally show items based on item state, so this needs a small refactor to support conditional menu items.

Total estimated effort: ~150 lines + 1 schema field + cron extension.

---

## Speed Reader Followups (from worktree `worktree-speed-reader`, 2026-06-01)

The Speed Reader extension shipped as a disabled-by-default global extension with RSVP playback over notes, PDFs, OCR'd images, and external articles. Followup work:

- [ ] **Adaptive AI reading speed** — observe per-user reading behavior (pause frequency, step-backs, longest dwell positions) and use an AI model to adapt WPM dynamically based on text complexity (lexical density, sentence length, technical-term ratio). Goals: slow down on dense paragraphs without user intervention; speed up on filler. Considerations: privacy-preserving (local inference where possible vs. cloud model fan-out), opt-in only, must surface why it's adjusting (a subtle "AI: dense passage, –15%" affordance). Likely depends on a small classifier fed by the chunk's preceding paragraph; could pilot with a cached embeddings-based readability score before going model-driven. Track effect on comprehension via retention prompts at session end.
- [ ] **Sticky session resume** — persist current `position` per `contentId` in localStorage so closing/reopening the dialog resumes where you left off.
- [ ] **Keyboard speed-trim shortcuts** — `[` and `]` to bump WPM ±25 without mousing to the slider.
- [ ] **Comprehension prompts at session end** — optional 1-question recall on the final chunk's paragraph, scored locally, feeds the adaptive model in the first bullet.

---

## Dev Infra Followups

- [x] **Local Postgres (Docker) for development** — Shipped 2026-06-03 in PR `chore/local-postgres-dev`. Deliverables: `docker-compose.yml` (Postgres 16-alpine), `.env.docker.example` template, `scripts/check-db-target.ts` safety guard, `pnpm db:local:up/down/reset` + `pnpm db:target` scripts, `docs/notes-feature/guides/database/LOCAL-POSTGRES.md`. Verified workflow: `pnpm db:local:up → migrate deploy → db push → db:seed → pnpm dev` boots in <2s. Neon connection preserved as opt-in fallback.

### Migration history drift (surfaced by local-postgres setup, 2026-06-03)

Verifying the local-postgres workflow exposed that several merged features applied schema changes via `prisma db push` against Neon without backfilling proper migration files. `prisma migrate deploy` alone produces a DB missing ~30 tables that the running app expects. The local-postgres workflow documents `npx prisma db push` as the interim catch-up step.

**Template for each backfill**: `prisma/migrations/20260530150000_baseline_ai_chat_tables/migration.sql` (PR #48, AI Chat tables). Idempotent `CREATE TABLE IF NOT EXISTS` + `DO` blocks for enums/constraints. After each backfill migration merges, every existing Neon environment (prod, prod-mirror dev, live preview branches) must run `npx prisma migrate resolve --applied <name>` once.

- [ ] **Backfill: Tenancy schema (PR #47, Phases 5-12)** — Tables: `Tenant`, `TenantHost`. New columns on `User`: `canClaimCustomHosts`, `primaryTenantId`. Plus related indexes and FKs. **Smallest of the four; freshest in team memory; recommended first.**
- [ ] **Backfill: Publishing system schema** — Tables: `PublicItem`, `PublicItemRevision`, `PublicPath`, `PublicPathRedirect`, `PreviewToken`, `Series`, plus 14 payload tables (`BlogPostPayload`, `CaseStudyPayload`, `ChatPayload`, `DataPayload`, `ExternalPayload`, `FolderPayload`, `HopePayload`, `MediaItemPayload`, `PagePayload`, `ProfileSectionPayload`, `ProjectPayload`, `VisualizationPayload`, `WorkflowPayload`, `BookmarkPayload`). **Largest of the four; may warrant splitting into payload-tables and routing-tables sub-PRs.**
- [ ] **Backfill: Browser extension schema** — Tables: `BrowserExtensionToken`, `BrowserExtensionInstall`, `BookmarkSyncConnection`, `BookmarkSyncConnectionInstall`, `BookmarkSyncLink`. Relatively isolated surface.
- [ ] **Backfill: Web resources schema** — Tables: `WebResource`, `WebResourceContentLink`, `WebResourceViewState`. Smallest after tenancy.

Once all four land, the `npx prisma db push` step can be deleted from the LOCAL-POSTGRES.md quick-start and the workflow becomes `migrate deploy → db:seed` only.

---

## AI Chat Revamp Followups (from PR #49, 2026-05-31)

PR #49 polish wave shipped on `feature/ai-chat-revamp` and was merged via `abaad12`. Two known issues remain:

- [ ] **Sticky chat drafts don't survive tab switches** — current implementation lands the draft via `useState` lazy init reading localStorage, but in user testing the draft is blank after navigating to another chat and back. Suspected interaction with `ChatPanel`'s `key={activeId}` remount + localStorage write timing. Needs deeper investigation of the mount/persist ordering inside `useConversationEngine`.
- [ ] **Brief flash between `loading.tsx` and hydrated content** — too short to characterize without instrumentation. Right-sidebar collapse mismatch was fixed in `8293b3e` (loading skeleton no longer paints a 300px right sidebar that collides with the default `isCollapsed: true`), but a residual flash remains. Suspected cause: `MainPanelContent` paints the SSR `initialContent` once, the client store hydrates with empty `selectedContentId`, the empty branch renders for one frame, then the URL→store effect re-selects the content. Needs a DevTools paint capture before changing render paths — that area is race-prone and already absorbed multiple stabilization commits.

---

## Dark Mode Followups (from 2026-05-13 epoch completion)

**Dark Mode** epoch shipped on branch `feature/dark-mode` (see [STATUS.md](../STATUS.md) entry). Followups carved out for future sprints:

- [ ] **Production deploy** unblocks slash-command collab edge case — server schema already supports `ExcalidrawBlock`/`MermaidBlock`; only the client-side registration needs to propagate
- [ ] **Smarter unsupportedBlock sanitization** — differentiate "client doesn't render this node type" from "truly unknown node type"; the former should be a graceful degradation, not a destructive rewrite. User flagged this during slash-command debugging
- [ ] **Auth fixture for Playwright** — `tests/e2e/_fixtures/auth.ts` should sign in a seeded test user via `/api/auth/sign-in`, capture session cookie as `storageState`. Unblocks 5 stubbed authenticated dark-mode tests in `tests/e2e/dark-mode/authenticated-routes.spec.ts`
- [ ] **Fill in Playwright stub coverage** — 10 stub specs across `tests/e2e/{auth,editor,file-tree,content,search,extensions}/` document scope but are `test.skip()`'d. Each has a top-level docstring explaining what to cover
- [ ] **`ProfileMenu` dark mode polish** — signed-in nav dropdown still has 11 hardcoded light classes; defer until user flags
- [ ] **Embed iframe parity verification** — original motivator of the epoch (overlay-iframe seam). Verify visually with a real production browser-extension overlay once deployed

---

## Epoch 8: Editor Stabilization (Sprints 35-36) ✅ COMPLETE

**Goal**: Fix all known editor bugs, establish rules, implement focus guardrails.
**Detailed plan**: [epoch-8-editor-stabilization.md](epochs/epoch-8-editor-stabilization.md)

### Sprint 35: TipTap Rules Doc + Input Rule Bug Fixes ✅
- [x] Create TIPTAP-EDITOR-RULES.md (focus rules, input priorities, autocomplete conventions)
- [x] Tag/heading conflict: `#` triggers tag autocomplete instead of heading
- [x] `## ` triggers tag autocomplete, sometimes fails to convert to H2
- [x] `##` shows persistent tag autocomplete after continued typing
- [x] Tag autocomplete: 2-second delay, space breaks autocomplete
- [x] Slash command: only on first character of empty line
- [x] Header escape: backspace on empty header → `#` chain
- [x] `# ` (H1 with space) must never trigger tag autocomplete

### Sprint 36: Table Rebuild + Link Fix + Cleanup + Focus Guardrails ✅
- [x] **Table rebuild**: remove ALL CSS + logic, rebuild from TipTap docs (user approves before moving on)
- [x] URL/link escape: cursor adjacent to link must not inherit formatting; lightweight URL dialog
- [x] `>` blockquote: only affects current line, never child content
- [x] Header in paragraph with `hardBreak`: only convert text before hardBreak
- [x] Remove old console.log/console.warn from editor code
- [x] Implement focus guardrails per approved rules doc

---

## Epoch 9: Editor Enhancements (Sprint 37 complete; Sprints 38-42 deferred to Epoch 11)

**Goal**: Full-featured content editor with images, embeds, templates, snapshots, rich interactions.
**Detailed plan**: [epoch-9-editor-enhancements.md](epochs/epoch-9-editor-enhancements.md)

> **Note**: Epoch 10 (AI TipTap) was injected after Sprint 37, taking sprint slots 38-42.
> Remaining Epoch 9 sprints (URL embeds, drag/reorder, templates, snapshots, context menu)
> are deferred to Epoch 11.

### Sprint 37: Images in TipTap + Referenced Content Lifecycle ✅
- [x] Enable `@tiptap/extension-image` with custom EditorImage/ServerImage extensions
- [x] Image upload via slash command + bubble menu
- [x] Image paste → FilePayload REFERENCED content in same folder
- [x] Image URL paste → inline image with source tracking
- [x] Image resize (drag handles + bubble menu size presets)
- [x] Move API: REFERENCED content follows parent on move
- [x] Delete REFERENCED content when removed from document (orphan detection on save)
- [ ] **Deferred:** Image caption (custom figure/figcaption node) → Epoch 11
- [ ] **Deferred:** Image export to markdown (`![alt](src)`) → Epoch 11
- [ ] **Deferred:** Lazy loading → Epoch 11

#### Known Bugs (backlogged from Sprint 37)
- [ ] **Image bubble menu: viewport positioning** — When a large image is selected and its top is above the viewport, the menu isn't visible. Adding Floating UI `options` (`flip`, `shift`) caused cross-contamination with the table bubble menu. Needs investigation into why `options` prop disrupts other BubbleMenu instances.
- [ ] **Image bubble menu: stale size indicator** — When clicking between two images of different sizes, the S/M/L buttons briefly show the prior image's size before updating. `editor.getAttributes("image")` lags behind the selection change.

### Remaining Epoch 9 Sprints → Deferred to Epoch 11

The following sprints were originally 38-42 in Epoch 9 but are deferred to Epoch 11 now that Epoch 10 (AI TipTap) has taken those sprint slots:

- [ ] URL/OG Embeds + YouTube + Bubble Menu enhancements
- [ ] Gated Autofocus + Outline + Drag/Reorder
- [ ] Templates / Forced Content Structure
- [ ] Snapshots / Document History
- [ ] Editor Context Menu + Syntax Highlighting + Drawing

---

## Epoch 10: AI TipTap (Sprints 38-42) — Injected Before Remaining Epoch 9

**Goal**: Deep AI integration into the editor experience.
**Detailed plan**: [epoch-10-ai-tiptap.md](epochs/epoch-10-ai-tiptap.md)

> **Renumbering**: Original backlog had Epoch 10 as Sprints 43-47.
> It was injected after Sprint 37, renumbered to Sprints 38-42.

### Sprint 38: Providers + BYOK Persistence + Rich Bot Responses ✅
- [x] 4 new AI providers: Google Gemini, xAI Grok, Mistral, Groq (6 total)
- [x] BYOK key persistence: encrypted DB storage, CRUD API, verify endpoint
- [x] AIKeyManager settings UI: per-provider key input, masked display, verify button
- [x] ChatMessage rich markdown rendering: react-markdown + remark-gfm + lowlight syntax highlighting
- [x] Code blocks with copy button, tables, lists, blockquotes, inline formatting

### Sprint 39: AI Text-Editing Tools — Client-Side Architecture ✅
- [x] 8 agentic tools: read_first_chunk, read_next_chunk, read_previous_chunk, apply_diff, replace_document, plan, ask_user, finish_with_summary
- [x] Client-side editing architecture: tools return structured payloads, frontend applies to live TipTap editor
- [x] Editor instance Zustand store: shares TipTap editor between editor component and chat panel
- [x] ProseMirror text search utility: finds exact text positions in document for AI edits
- [x] AI edit orchestrator: 4-phase animation (cursor arrival → selection → content insertion → settle)
- [x] Editor lock with 30s timeout failsafe, queued execution, abort on navigation
- [x] Dual insertion strategy: char-by-char typing for inline text, parsed node-by-node for structured content
- [x] Fixed `markdownToTiptap` — added `marked` for proper markdown → HTML → TipTap JSON pipeline
- [x] Dev-only debug toggle in chat tool call bubbles (raw response viewer)
- [x] "AI is editing..." indicator in chat panel

### Sprint 40: AI Edit Highlighting + AI Image Insert ✅
- [x] `aiHighlight` ProseMirror Mark: `inclusive: false`, `source` attr, indigo CSS tint
- [x] Orchestrator auto-marks all AI-inserted content (text + structured)
- [x] `insert_image` tool (9th editor tool): image from URL with `source: "ai-generated"`
- [x] AI badge on ImageBubbleMenu for AI-generated images
- [x] "Show AI Content Highlights" toggle in AI settings
- [x] CSS class toggle: `.ai-highlight-hidden` hides marks without removing from document
- [x] Fixed selection highlight regression (deferred lock to Phase 3)

### Sprint 41: Chat Content Outlines ✅
- [x] Chat outline extractor: UIMessage[] → ChatOutlineEntry[] (compact + expanded modes)
- [x] ChatOutlinePanel: role-based SVG icons (user/assistant/tool), granularity toggle
- [x] Outline tab registered for `chat` content type in tool registry
- [x] Real-time outline sync: ChatViewer → outline store (updates as messages stream)
- [x] Click-to-scroll with gold flash animation via `scroll-to-chat-message` CustomEvent
- [x] Expanded mode: dot-and-indent sub-items for headers, lists, images in assistant responses

### Sprint 42: AI Image Generation ✅
- [x] 8-provider image generation (OpenAI DALL·E 3/GPT Image 1, Google Imagen 3, DeepAI, fal.ai FLUX, Together AI, Fireworks, RunwayML, Artbreeder)
- [x] `generate_image` chat tool: LLM calls providers, auto-uploads to storage, creates referenced FilePayload
- [x] GeneratedImageCard component: image preview, AI badge, prompt display, provider info
- [x] "Insert into document" button: `insert-ai-image` CustomEvent → MarkdownEditor at cursor
- [x] Drag-and-drop: chat images draggable to TipTap editor via `application/x-dg-ai-image`
- [x] `/api/ai/image` standalone endpoint for direct generation + storage upload
- [x] Image provider catalog with model metadata (sizes, quality/style support)
- [x] Works in both ChatPanel and ChatViewer

---

## Epoch 11: Editor Enhancements (Remaining Epoch 9 — Unscheduled)

**Goal**: Complete the editor enhancements deferred from Epoch 9.

- [ ] URL/OG Embeds + YouTube + Bubble Menu (text color, highlight, subscript, superscript, strikethrough, alignment)
- [ ] Outline click → autofocus with CSS flash animation
- [ ] Notion-style drag/reorder: blocks, list items
- [ ] Template builder UI in settings + apply on new/existing notes
- [ ] Snapshots / Document History (diff-based or full snapshot, 30-day retention)
- [ ] Editor context menu, enhanced syntax highlighting, Excalidraw drawing

---

## Epoch 12: Main Panel Tabs + Split Workspace

**Goal**: Introduce tabbed main-panel content first, then build split workspace on the same pane-aware state model.
**Detailed plan**: [epoch-12-main-panel-tabs-and-split-workspace.md](epochs/epoch-12-main-panel-tabs-and-split-workspace.md)

### Sprint 50: Tab Foundation
- [x] Pane-aware workspace state (`panes`, `tabs`, `activePaneId`, `openContentIds`)
- [x] Main-panel tabs with activate/reuse/close behavior
- [x] URL reflects active content and open tabs
- [x] Delete closes matching tabs
- [x] Preview-tab reuse until explicit pin/focus
- [x] Tree distinguishes active content from open content
- [x] Sidebar active tab restored per content
- [ ] Build + smoke gate on port `3001`

### Sprint 51: Sidebar Isolation + Workspace Preservation
- [x] Scope outline state by content/view
- [x] Scope editor instance / AI editing state by content/view
- [x] Scope navigation history by pane
- [x] Restore sidebar state without bleed between tabs
- [x] Preserve workspace restoration when leaving content and returning

### Sprint 52: Dual-Pane Split
- [x] Render dual-pane split on the same workspace model
- [x] Focused pane drives shared sidebar state
- [x] Maintain save and tree-highlight correctness across both panes
- [x] Manual smoke on port `3001`

### Sprint 53: Quad Split
- [x] Expand to four-corner layout
- [x] Keep pane activation and shared-sidebar behavior deterministic
- [x] Pass final stability gate under rapid pane/tab switching

### Sprint 54: Tab Drag + Adaptive Pane Reshaping
- [x] Drag tabs between existing panes
- [x] When only one pane is visible, drag tabs into standardized viewport targets to create vertical, horizontal, or quad splits
- [x] Collapse the workspace to the simplest valid layout when panes are emptied by tab moves
- [x] Treat explicit drag-and-drop as the source of truth for tab placement, separate from toolbar-driven layout memory
- [ ] Manual smoke on port `3001`

---

## Sprint 48: UI Polish + Bug Fixes

**Goal**: Address visual regressions, interaction polish, and minor bugs observed in the live app post-Sprint 55.

### Items
- [ ] **1. Calendar widget missing** — Left panel header previously had a calendar widget; it is no longer showing. Restore it.
- [ ] **2. Logo missing (non-mobile)** — Logo (gold ring) appears on mobile but not on desktop. Fix so it renders consistently.
- [ ] **3. Double scrollbar in file tree** — Two scroll planes appear when the file tree expands past the viewport. Only one scroll container should exist; it must cover all expanded content without clipping.
- [ ] **4. Block Properties auto-load** — Selecting a block should automatically load its Properties in the right sidebar. The ⋯ menu should allow selecting a non-focused block to edit its properties without leaving current focus. (Verify already implemented; fix if not.)
- [ ] **5. Inline file rename from header** — Clicking the document title displayed as the content header should make it editable inline. Saving updates the filename in the file tree in real time, optimistically (no flash).
- [ ] **6. File click error ("folder is...")** — Frequent bug: clicking any file shows an error mentioning a folder. Diagnose and fix. (User message was cut off — investigate error in console/network.)
- [ ] **7. Settings hover white-on-white** — Hovering over settings items shows white text on white background. Fix contrast.
- [ ] **8. Neon purple buttons → glass style** — Any buttons/UI elements styled with neon purple (e.g. "Save External Link Settings") should be restyled to match the glass node design system.
- [ ] **9. Block container hover transition** — Add a subtle CSS transition on block containers so hovering feels more polished.
- [ ] **10. Root placeholder selectable** — The "root" entry in the file tree should be selectable/clickable like any other tree item.

---

## Sprint 56: UI Polish + Bug Fixes (Continued)

**Goal**: Resolve remaining bugs from Sprint 49/55 that could not be fixed before context limit.

### Items
- [ ] **1. Folder double-click not expanding** — `node.open()`/`node.close()` + `node.select()` attempted but react-arborist is still not reliably expanding. Root cause: `node.open()` may not exist on the `NodeApi` — need to verify the exact API surface on the installed version, or handle via `onToggle` callback. Also check whether `e.stopPropagation()` is preventing the tree's internal click handler from running `select` (which triggers `onSelect` / navigation).
- [ ] **2. Scrollbar still visible in content panel** — Overflow is being set to `overflow-hidden` on the wrapper but FolderViewer (and potentially other viewers) have internal `overflow-auto` that are escaping. Check the full ancestor chain: `MainPanel → MainPanelContent → isNonNoteContent wrapper → content div → FolderViewer` — ensure every level in the chain has `overflow-hidden` or `min-h-0` as appropriate. The scrollbar appears most visibly when a folder is open.
- [ ] **3. "Failed to load content" on new note creation** — After creating a new note, the main panel shows "Failed to load content / Failed to fetch content". The temp-ID guard in MainPanelContent was added but the error persists. Likely the GET `/api/content/content/[id]` is firing before the real ID is swapped in — check console logs for the actual status code and response body to confirm root cause.
- [ ] **4. Tabs block: keyboard tab walking does not iterate** — First ArrowDown from a paragraph above a tabs block correctly focuses Tab 1 and sets `data-keyboard-tab-mode="tab"`. Second ArrowDown does NOT step to Tab 2; instead the editor scroll takes over and subsequent arrows scroll the note. Suspect that focus on the `.block-tab-btn` is being stolen between keystrokes (ProseMirror `updateState` / DOM observer after the `activeTab` attr dispatch may refocus the editor DOM), so the global capture listener's `if (!mode) return` check short-circuits because the mode attribute was cleared by the `focusout` handler when PM re-grabbed focus. Fixes attempted (did not work): (a) removed `requestAnimationFrame` wrapper around `button.focus()` in `focusTabSurfaceButton` — made focus sync. Still fails. Investigate: is `focusout` firing during the second keystroke? Is the capture listener even running? Add a breakpoint/log in `handleDocumentKeyDown` to confirm whether it reaches `handleKeyboardTabSurfaceNavigation` on the second press. Alternative architecture: move the entire tab-walking state machine into a ProseMirror plugin with its own plugin state (not DOM attributes), and handle the arrow keys via a `handleKeyDown` prop that checks plugin state rather than relying on DOM focus. See `lib/domain/editor/extensions/blocks/tabs.ts:459` and `lib/domain/editor/extensions/block-boundary-insert.ts:292`.
- [ ] **6. People tree: contacts not reorderable within a group** — `PeoplePersonRow` sets `draggable` and fires `onDragStart` with `kind: "person"`, but the drop targets (`onDrop`) only exist on `PeopleGroupRow` — dragging a person onto a group reassigns their `primaryGroupId` (via `/api/people/move`), it does not change display order within the same group. The `Person` model has no `displayOrder` column. To support within-group reordering: add `displayOrder Int` to the `Person` schema, expose it in the tree API sort, and add a reorder endpoint (or extend `/api/people/move` with `displayOrder` patching). Also need drop-indicator UI between person rows (not just on groups). See `components/content/people/PeoplePanel.tsx:1220` (`PeoplePersonRow`) and `app/api/people/move/route.ts`.
- [ ] **5. Accordion block: arrow navigation scrolls to top** — Pressing Up/Down through a list of accordion blocks causes the main panel scroll container to jump to the top of the page. `moveCursorToAdjacentParagraphAroundBlock` in `lib/domain/blocks/node-view-factory.ts:140` dispatches a selection change, and ProseMirror's `selectionToDOM` then places the cursor via the browser Selection API, which triggers an uncontrolled scroll. Fix attempted (did not work): added `findScrollContainer` helper to save/restore `scrollTop` on the nearest `overflow-y: auto` ancestor around the `view.dispatch()` call. Still jumps. Investigate: (a) is the scroll happening BEFORE the save (i.e., does another layer dispatch first?), (b) is there an additional scroll event from `focusEditorView` itself, (c) try restoring via `requestAnimationFrame` instead of synchronously, (d) walk the ancestor chain and save scroll on ALL scrollable ancestors not just the nearest, (e) consider using `view.dispatch(tr, { scrollIntoView: false })` or setting the selection WITHOUT scrollIntoView flag. Also check whether the accordion nodeview's `selectNode`/`deselectNode` is triggering focus/scroll.

---

## Epoch 13: People + Collaboration (Starts Sprint 58)

**Goal**: Add a People system with safe file-tree representations, person mentions, and Hocuspocus-backed collaboration.
**Detailed plan**: [epoch-13-people-and-collaboration.md](epochs/epoch-13-people-and-collaboration.md)

### Sprint 58: Foundations
- [ ] Work from `/Users/davidvalentine/Documents/Digital-Garden/.worktrees/epoch-13-people-collab`
- [ ] Rename file-tree creation menu wording from `New` to `Add`
- [ ] Add People schema foundations: default `People` group, group/subgroup, person, mount, mention planning
- [ ] Keep group/subgroup as People-domain mount nodes rendered folder-like; do not add `ContentType.group`
- [ ] Add server-side People tree policy scaffolding for create/move/duplicate/delete/mount APIs
- [ ] Add collaboration access planning for owner, signed-in `view`/`edit`, and public `/share` view-only paths

### Sprint 59: People View + Mount UX
- [ ] Build People view with canonical group/subgroup tree
- [ ] Build person detail surface with person-scoped content
- [ ] Add `Add -> Person/Group` searchable mount flow in file-tree context menu and `+` menu
- [ ] Add conflict detection for already-mounted people/groups/subgroups

### Sprint 60: Tree Policy Hardening
- [ ] Enforce exactly-one file-tree representation per person/group/subgroup
- [ ] Implement confirmed remount transactions for conflicting group/subgroup mounts
- [ ] Implement controlled-content reassignment inside People mirrored areas
- [ ] Implement warning + preference when moving controlled content out to normal folder jurisdiction

### Sprint 61: Person Mentions
- [ ] Add `@person` TipTap extension and autocomplete
- [ ] Sync mentions to normalized storage
- [ ] Clicking an `@person` opens the person and focuses their file-tree mount if present

### Sprint 62: Hocuspocus Collaboration
- [ ] Add same-repo Hocuspocus service and Yjs persistence
- [ ] Support owner `/content` collaboration access
- [ ] Support signed-in collaborator `/content` access with `view` and `edit`
- [ ] Prevent legacy autosave from racing collaboration persistence

### Sprint 63: Share + Media Prototype
- [ ] Add public `/share` view-only access for non-users
- [ ] Preserve expected signed-in `view`/`edit` access when entering through `/share`
- [ ] Prototype small P2P WebRTC rooms only after Hocuspocus stability gates pass

## Epoch 14: Saved Content Workspaces

**Goal**: Persist named tab/pane workspaces with expiration cleanup.
**Detailed plan**: [epoch-14-saved-content-workspaces.md](epochs/epoch-14-saved-content-workspaces.md)
**2026-10-08:** the claims / borrow / share half of this epoch was removed by owner decision — views and shortcuts govern what a workplace shows, nothing gates what it opens ([WORKPLACE-RESTRICTIONS-REMOVAL-PLAN.md](WORKPLACE-RESTRICTIONS-REMOVAL-PLAN.md)). The claim items below are withdrawn, not pending.

### Sprint 65: Workspace Persistence
- [ ] DB-backed `ContentWorkspace` model
- [ ] Main Workspace fallback for unassigned/catchall tabs
- [ ] Workspace selector and settings popup in the main-panel navigation chrome
- [ ] Per-workspace tab/pane layout persistence and restoration
- [ ] Tab context menu action to move tabs across workspaces
- [ ] Workspace expiration archive flow
- [ ] Build + smoke gate on port `3014`

---

## Future Epochs (Unplanned)

**Detailed stubs**: [future-epochs.md](epochs/future-epochs.md)

### Collaboration & Sharing
- Real-time editing (TipTap collaboration), content sharing, security review required
- Mentions, annotations, commenting layers
- Session validation for AI features, editor session limits

### UI Revisions
- Default themes + custom user themes, editor styling, font/color customization

### YouTube Playlists & Summarizing (much later)
- Playlist support, AI video summarization, transcript indexing

---

## Deferred Items (Icebox)

### From Sprint 28 Backlog (Epoch 5-6)
- [ ] Table view component for folders (3 pts)
- [ ] Timeline view component for folders (5 pts)
- [ ] View preference persistence (2 pts)
- [ ] View switcher UI with keyboard shortcuts (2 pts)

### Payload Stubs
- [ ] ExcalidrawPayload schema + stub viewer
- [ ] MermaidPayload schema + stub viewer (includes Mermaid in TipTap — deferred from earlier work)
- [ ] CanvasPayload schema + stub viewer
- [ ] WhiteboardPayload schema + stub viewer
- [ ] Dedicated PdfPayload with annotations

### From Epoch 7 (AI — partially shipped, rest deferred)
- [ ] Speech-to-text / text-to-speech
- [ ] RAG / embeddings / semantic search
- [ ] Chat history search

### Settings Improvements
- [ ] **Settings: back arrow navigation** — Add a back arrow at the top of the Settings page to navigate back to the content IDE. Should return to the last viewed note (or once tabs exist, restore the full workspace state). (2 pts)
- [ ] **Storage Settings: show existing providers** — The Providers tab should list all currently configured storage providers (with status, type, default indicator) and allow editing/removing them. Currently only shows "+ Add Provider" with no visibility into what's already configured. (3 pts)

### Refactoring / Tech Debt
- [ ] **People panel drag-and-drop: consolidate with file tree** — The People panel reimplements drag logic (insert indicators, edge-zone detection, drop-into-group vs drop-beside) that mirrors the file tree. Extract the shared logic into a reusable hook or utility (`useSortableDragDrop` or similar) so both trees use the same implementation. Currently in `components/content/people/PeoplePanel.tsx` (`PeopleGroupRow`) and `components/content/FileTree.tsx`. (3 pts)

### Bug Fixes
- [ ] **Desktop logo missing in content layout** — The Digital Garden tree logo inside the gold medallion (NotesNavBar → NotesLogo → CompactLogo) renders on mobile and the home page but is invisible on desktop in the content layout. The gold medallion ring appears but the animated SVG tree inside is blank. Likely a `useLogoAnimation` issue where SVG paths stay at `opacity: 0` if the draw animation fails silently on desktop. (2 pts)

### Performance & UX
- [ ] Folder view performance tuning for large folders
- [ ] Virtualization for grid and kanban views
- [ ] Empty state designs for all views
- [ ] Folder sorting and filtering UI
- [ ] Custom kanban columns

### Mobile & PWA
- [ ] Mobile-responsive layout
- [ ] Touch gesture support
- [ ] Offline mode with service workers

### Integrations
- [ ] Google Drive sync
- [ ] GitHub repository sync
- [ ] Notion import/export

### MCP Apps follow-ups (2026-12-18)
- [ ] **Chat provenance — compare what ChatGPT and Claude send, on production.** Turn the probe on (`CHAT_PROVENANCE_PROBE=1`) after the P4 merge, run two conversations in each app, and settle whether either sends a chat id the server can build a link from (CHAT-PROVENANCE-PLAN P4-0 comparisons b, c, d). Until then they get "Written by <app>" plus Switch, and a pasted address. Remove the probe once answered.
- [ ] **The #357 note card showed "timed out" in the ChatGPT/Codex desktop app every time (7 of 7).** Cause found 2026-12-26: the card's `ui/initialize` sent `clientInfo` where the typed contract requires `appInfo`, so the host's five-second initialization timer expired. Fixed on `fix/note-card-initialize`; **owner prod smoke owed after deploy:** ask ChatGPT or Codex to read a note, and the card draws instead of timing out (then tick this; the host log, `~/Library/Logs/com.openai.codex/<date>/`, should show no `MCP app initialization timed out`). Claude's own card was not part of this, and is worth a look at the same smoke.
- [ ] **In-app display of run progress** — show Way A phase reports ("ChatGPT · phase 3 of 5") inside the garden. The data already exists (`garden_record_phase`, Redis, 2 h / 30 min TTL); the open design question is where it lives (a right-sidebar view, or the AI-presence chip). Reused later if Scribe adopts a garden-side run. (MCP-APPS-PLAN §5.2, §10.1)
- [ ] **Way B — the garden runs a charter for an outside AI** — deferred by the owner 2026-12-18 (D23); revisit only as part of Scribe, an in-app feature. (MCP-APPS-PLAN §5.3)

---

## Estimation Reference

**Story Points**:
- 1 pt: Simple task (<2 hours)
- 2 pts: Small task (2-4 hours)
- 3 pts: Medium task (4-8 hours)
- 5 pts: Large task (1-2 days)
- 8 pts: Very large task (2-3 days)
- 13 pts: Epic (needs breakdown)

**Velocity Target**: 18-22 points/sprint (2-week sprints)

---

**Last Updated**: Mar 12, 2026
**Next Review**: Sprint 41 kickoff
