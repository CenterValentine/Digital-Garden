---
title: Chat provenance — AI-written content links back to the chat that drafted it
status: planned (owner direction 2026-12-18, revised the same day to desktop-first; no code yet; rides the first implementation PR, not its own)
created: 2026-12-18
sprint: 79
branch: feat/chat-provenance (worktree .claude/worktrees/chat-provenance, off main 24aa7cba)
related:
  - MCP-APPS-PLAN.md (§4.2 "Back to the chat" and D16 — this plan reverses and extends them; §5.3 Way B, deferred here)
  - THEMES-PLAN.md (the chip is built born-compliant: no `dark:` colors, no translucent fills)
  - guides/editor/PRIVATE-CONTENT.md (the leak-gate pattern: one predicate, every egress seam pinned)
  - core/PRODUCT-PRINCIPLES.md (existing structure first; AI context is the user's money)
---

# Chat provenance

## What the owner asked (2026-12-18)

MCP Apps already carries the user **from a chat into the garden** (`/open/<id>`, the note card). This is the reverse: **content an AI wrote should carry a strong signal that takes the user back to the chat that drafted it**, so chat and garden feel like one place. The signal must **never appear in any shared or published context**, and a CI gate must prove it.

**Where it matters (owner, same day): most use lands in the desktop apps** — Claude Desktop and the ChatGPT desktop app (which now also hosts Codex) — not in a browser tab. The plan is therefore desktop-first; the browser extension serves web chats only.

## Findings (checked 2026-12-18)

| # | Fact | Source |
|---|---|---|
| F9 | **Claude Desktop opens an existing chat by id**: `claude://claude.ai/chat/{conversation-id}` (also `/project/{id}`, `/new?q=`). Launches the app if closed. Whether an ordinary `https://claude.ai/chat/<id>` link is routed to the app is not stated. | Claude help center, "Open Claude Desktop with a link" (2026-06-30) |
| F10 | **ChatGPT has no documented scheme for one conversation.** Web URL `chatgpt.com/c/<id>`; app handoff is one unverified community report. | OpenAI help center, community |
| F11 | **ChatGPT sends an anonymized conversation id on tool calls**, `_meta["openai/session"]` (Apps SDK changelog). Shape and stability undocumented. A grouping key, **not** a URL. | Apps SDK changelog |
| F12 | **Claude documents no conversation id for MCP servers.** A third-party probe reports a per-conversation `sentry-trace_id` baggage header (unofficial, fragile). Unknown until measured. | Cursor forum probe |
| F13 | **Codex has an official thread link**: `codex://threads/<thread-id>`; the ChatGPT desktop app keeps the `codex://` scheme. The app has **"Copy chat deep link"** (⌘⌥L on macOS). The docs do not say whether the copied link carries the same id. | OpenAI Codex app commands page |
| F14 | **Codex sends turn metadata on every MCP tool call**: `_meta["x-codex-turn-metadata"]` (openai/codex PR #15190, merged 2026-03-19). The PR text names the session id and turn id; the exact JSON fields, and whether the session id is the thread id the link needs, are **not** stated. | openai/codex PR #15190 |
| F15 | **Claude Desktop cannot copy a chat link** (an open feature request asks for "Copy link to session"); the web Share link is a **public snapshot**. Claude Code's `claude-cli://` links start new sessions only and cannot open an existing one. | claudeissues.com request; Claude Code deep-links doc |
| F16 | **ChatGPT desktop: Share → Copy link is a public share link**, greyed out inside Projects. A July 2026 community report says the unified app opens into the Codex workspace. | Third-party guide; OpenAI community |
| F17 | **Asking the AI for its chat URL is not a source** (owner's question, 2026-12-18). Chat models are not handed their own conversation id or address, so they either decline or **invent a well-formed one** that opens nothing (Claude Desktop falls back to the recent-chats list on a bad id, F9). Not documented by either vendor; P4-0 tests it once per app. | Reasoning from F11/F12 (the ids reach the *server*, not the model); to be measured |

## What this means, app by app

| App | Back to the **same** chat? | How the garden learns which chat |
|---|---|---|
| **Codex** (ChatGPT desktop app) | **Yes** — `codex://threads/<id>` | **The server can build it itself.** Codex sends its ids on every tool call (F14): no click, no extension. To verify in P4-0: that the id in the metadata is the one the link wants. Fallback: ⌘⌥L, then paste into the chip. |
| **Claude Desktop** (chat) | Possible — `claude://claude.ai/chat/<uuid>` | **Unknown.** No documented id (F12), and Desktop cannot copy a link (F15). P4-0 decides. Until then: label plus "Switch to Claude". |
| **ChatGPT chat** (desktop) | Not reliably | Grouping key only (F11). The app's copy-link is a **public share URL** (F16): refuse it. Label, grouping, and "Switch to ChatGPT". |
| **Any web chat** | Yes | The browser extension records the click (web only). |

Honest summary: **Codex is solved in principle; Claude Desktop and ChatGPT chat depend on what the clients actually send**, which only P4-0 can tell us. The plan degrades gracefully instead of promising a link it cannot build.

## Design

### Layers, in order of friction

1. **L0 — the stamp (server, free).** On an AI write over MCP, record *who* (client from `clientInfo`), *when*, and **every id the client sent**: Codex's thread id, ChatGPT's session key (hashed), Claude's if the spike finds one. This alone powers "Written by Codex · Dec 17".
2. **L1 — the server builds the link.** When the client sends a thread id the vendor documents a link for (Codex today), the garden builds `codex://threads/<id>` at write time. No clicks, no extension, works in the desktop app.
3. **L2 — assisted paste.** The chip's "Link this chat…" reads the clipboard on click and pre-fills if it holds an allowed address. For Codex: ⌘⌥L in the app, then click the chip. Validated against the allowlist below.
4. **L3 — the extension (web chats only).** Records a click on a garden link from a known chat tab, as MCP-APPS-PLAN §4.2 designed. The earlier idea of also recording links merely *shown* on a page (C1) is **dropped**: it would widen the privacy guardrail to serve a case that is no longer the main one.
5. **Never from the model's own answer.** Write tools do not take a chat URL from the AI (F17): an invented address would pass every format check. Ids come from the client's request metadata (L0/L1) or from the user (L2), never from what the model says.
6. **Floor — "Switch to <app>" (owner, 2026-12-18).** With no link, the chip still **brings the chat app to the front and changes nothing inside it**: the user lands wherever they left off, which in most cases is this chat. It claims nothing about *which* chat, so it cannot be wrong; the chip shows when the note was written to help them find it. Built as a desktop-app bridge message (`native:activate-app`) mapped to **hard-coded bundle ids** and run as `open -b <id>` (macOS: a running app is activated without being sent a URL, a closed one is launched). Checked on the owner's Mac: Claude `com.anthropic.claudefordesktop`; the ChatGPT app that hosts Codex `com.openai.codex` (declares only `codex://`); ChatGPT Classic `com.openai.chat`. A browser tab cannot activate an app without navigating it through a URL scheme, so in a browser the button is hidden unless P4-0(e) shows a bare scheme only brings the app forward. **Rejected: a "Continue in <app>" fallback that opens a new seeded chat.** It is not the original chat, it adds to the user's history, and the owner does not want a fallback that is not solid.

### Where it shows

- **A chip laid over the right end of the breadcrumb row** (owner chose the plain overlay, 2026-12-18; D30). Absolutely positioned inside the row, so the row never changes height and nothing reflows; the path keeps the whole row and fades out beneath the chip. **Compact by the pane's own width** (container queries, so each split pane decides for itself, with the rule that the chip never takes more than about half the row): whole above 880px; at 880px and below it drops "Written by" and the time; at 560px and below it is the mark, the arrow and the menu. Mockup: [mockups/chat-provenance-header.html](mockups/chat-provenance-header.html).
- **Three states:** *"Back to Codex thread ↗"* (link known); *"Written by Claude · Dec 17, 2:14 pm · Switch to Claude"* (no link); *"Written by ChatGPT · Switch to ChatGPT"* (grouping only; "Link this chat…" is in the menu).
- **Chip menu (as built):** Open in <app> (only when the server holds a private conversation address, so a note with no address never shows a button that cannot vouch for where it lands) · Details (opens the **right sidebar**, Context tab, "Written by" sub-tab) · Clear link. "Open in browser" was dropped: the allowlisted web forms (`claude.ai`, `chatgpt.com`) open in a new tab from the same "Open in <app>" item.
- **Also on the toolbar — a vendor mark that opens a popover** (owner kept it, 2026-12-19; D31). The quiet, always-in-the-same-place way in: one 28px mark at the right end of the title row, and a popover with the room the chip lacks (drafted-by line, date and "desktop app", the primary action, Link this chat…, Details, Clear link). The popover and the chip's menu are **one component** (`ChatProvenanceMenu`), so the two cannot drift. Mockup: the "Also on the toolbar" section. **Built as a conditional button in `ContentToolbar`, not as a `TOOL_REGISTRY` entry:** the registry filters by content type only (`queryTools({ surface, contentType })`), and this button must exist only when the open note has a stored chat link, so it follows the existing "View Flashcards" button (`visibleSourceFlashcardCount > 0`), which is the file's precedent for data-dependent buttons. It also has to count in the toolbar's "render nothing" test so a note with only this button still gets a toolbar. Same visibility rule as the chip (stored link **and** the admin switch on, never in a shared or published view).
- **Born-compliant** for the themes work: role variables only, no `dark:` color utilities, no translucent fills.
- **Overlap rules** (owner chose the overlay, 2026-12-18; visuals in the mockup's "Deep paths" section):
  - **What the overlay costs, and the owner accepted it.** The chip covers the end of a long path. The path fades out under it (a CSS mask keyed to the chip's *measured* width, never a guess), so text never collides with the chip, but the text under it is not readable. The current item is also the title directly above, so what is mostly hidden is the parent folders nearest the end. If it bites in real use, the cheap fix is to fold one more folder whenever more than a few dozen pixels would sit under the chip.
  - **The chip takes no part in the breadcrumb's folding.** `ContentPathBreadcrumb` keeps its existing algorithm (fold middle folders into `…` while the *path alone* overflows). The only changes are a `position: relative` wrapper around the nav, the chip slot, and the mask. Chip size is CSS only, so there is no JS layout decision and no new `tsx` gate for it.
  - **Mounted once, in the shared breadcrumb.** The breadcrumb is rendered by both the note editor and `DataTableViewer` (a different layout, with an action cluster on its right), so the chip is a slot of `ContentPathBreadcrumb`, not code in either viewer. Content with no breadcrumb (reader, folder views, files) gets no chip in v1; its Details view in the right sidebar is enough.
  - **Menus.** The chip menu portals to `body` like the breadcrumb's `…` menu (`useAnchoredMenu`); opening either closes the other, Esc closes, focus returns to the trigger. Tab order follows the DOM: crumbs, then the chip.
  - **No layout shift.** The chip is out of flow, so it can never move the row. Its data does NOT arrive with the note: it comes from its own owner-only endpoint (`GET /api/chat-provenance/[contentId]`), because the content API is an egress seam the gate keeps clear of the link. So the chip appears a moment after the note and only fades in (160ms, none with reduced motion); the answer is cached in memory for 30 seconds and refreshed when the window regains focus. The slot's `margin-top` lives on the slot, not the nav: the slot is a size-containment boundary, and layout containment stops a child's margin collapsing out through it.
  - **Target size.** 24px tall, every segment at least 24px wide (WCAG 2.2 AA target size), including the mark-only form. Visible text shortens; the accessible name never does ("Written by Claude, Dec 17 at 2:14 pm").
  - **Collaborator avatars** hang from the tab strip, above the title (`TabPresenceDiscs`), so they never reach this row. The AI-presence disc ("an AI is in this note now") and this chip ("an AI wrote this") must use the same vendor names and marks.

### Opening the chat

| Vendor | Link | Notes |
|---|---|---|
| Codex | `codex://threads/<id>` | F13 |
| Claude | `claude://claude.ai/chat/<uuid>`; `https://claude.ai/chat/<uuid>` if no app | F9 |
| ChatGPT, Copilot, Gemini | the https chat URL | web |

The desktop app opens these through an **allowlisted external-open** (a new entry per scheme) and activates apps through its own bridge message with hard-coded bundle ids (today the bridge only forwards `http(s):` and `mailto:`); both need `pnpm desktop:rebuild`. In a browser the user sees the standard "open this app?" prompt once.

**Allowlist:** known hosts and only *private conversation* paths, plus the two app schemes above with a UUID. **Share URLs are rejected** (`chatgpt.com/share/…`, `claude.ai/share/…`): public pages, the opposite of this link.

### Storage

A dedicated per-user table, **not** a `ContentNode` column and **not** in the note body: `ContentChatLink { id, userId, contentId, vendor, chatKey, url?, clientName?, source (mcp-write | paste | extension), firstAt, lastAt }`, the latest three chats per item per user. One row per (user, item, vendor, chat): `chatKey` is a hash of vendor + the chat id the client sent (`""` when it sent none, so every id-less write by a vendor on an item is one row); the raw id is never stored, only the link built from it, and only where the vendor documents one and the client sent the id. A server-built link is `source = mcp-write` too (the stamp and the link are one write). Cascades on user and item deletion, so no row outlives its note. No existing `select`, `include`, serializer or exporter names it, so **a leak needs a deliberate join**. Keyed by user, so a collaborator never sees another person's link. **Needs a migration**: handed to the owner as a script (`prisma/` is owner-protected).

## The leak gate — `pnpm chat-provenance:check`

Planned in MCP-APPS-PLAN §13; sharpened here. Pattern: `private:content:check`.

1. **Static allowlist.** The table accessor and `lib/domain/chat-provenance/**` may be imported only from an explicit list of files (the owner-only API route, the MCP write seam, the chip and toolbar button's one hook and shared menu component, the extension endpoint). The toolbar button (D31) gets its data from that same owner-only hook, so a collaborator opening the same note gets no row and therefore no button; the gate lists `ContentToolbar` among the files that may render it and fails if any file outside the list imports the hook.
2. **Reachability and a canary, instead of a canary through every serializer (built).** The original idea assumed the link would sit on the note, so a serializer could be handed it. It sits in a separate table that no serializer is given, so a canary passed through a serializer would pass vacuously and prove nothing. What can go wrong is that something *hands it over*, and the gate pins that directly:
   - **Reachability (C).** From every egress seam (published pages, `.md`, `llms.txt`, sitemap, embeds, live demos, share links, every export and download, the `.dgnote`/Finder feed, AI chat and AI context, WebMCP, the browser extension, MCP reads, search, the content API and its caches, the Y.Doc server, the logger: 28 entries) no chain of imports, static or dynamic, may reach the module or the two files that hold it (`app/api/mcp/route.ts`, `lib/domain/mcp/server.ts`). The failure prints the chain. Each seam entry must match a file, so a renamed folder cannot quietly shrink coverage. Blind spot: a computed `import(...)`.
   - **Module rules (D).** Only `contentChatLink` is touched, no raw SQL or transactions, every query names `userId` (so a collaborator on the same note reads and changes nothing), nothing reads an error's `message`, `stack` or `cause`, and a logger call may carry only `layer`, `event`, `summary` and a prepared `attrs`.
   - **The writer against a canary (E).** `stampWith` is a pure function over an injected client. The gate runs it against a recording fake with a canary link: one table, user-keyed queries, the link only in the row that holds it, no raw chat id stored, and an outcome with no trace of the link when the database throws an error whose message contains it.
   - **No table walkers (F).** Nothing may enumerate every Prisma model or the table list (backup, bulk export, introspection): it would sweep the link in. `prisma/` is scanned too; the one existing script that lists table names is allowlisted with its reason.
   - **The reader and its surfaces (G, built in P4-2).** The reader joined the same rules rather than getting its own. (G1) The address allowlist runs the same accept/refuse fixtures through BOTH copies of the predicate (web and the desktop package's copy) and fails if they ever disagree, including share links, ports, queries, credentials, extra segments and non-UUID ids. (G2) The wording the surfaces show is pinned: leads with the newest chat, drops an address that fails the allowlist, never shortens the spoken name. (G3) Exactly one file may call `listChatLinks` / `clearChatLinks`: the owner-only endpoint, which must call `requireAuth()`, key by `session.user.id`, check the `chatProvenance.show` switch BEFORE it reads, and answer `Cache-Control: private, no-store`. (G4) Browser code reaches only the module's pure view/URL files; every `-pure` file avoids server imports; the browser store never persists (browser storage is shared across accounts) and sign-out clears it. (G5) The desktop shell runs `classifyChatUrl()` before it hands an address to the OS, opens the canonical address the allowlist returned, and `web:open-external-url` stays web + mail only.
   - **The UI is a reachability target too.** The chip's folder and the reader endpoint are targets in (C), so no egress seam can import its way to the chip either. The three files that mount it (`ContentPathBreadcrumb`, `ContentToolbar`, `ContextTab`) are on the importer list, each with its reason.
3. **Host and path check.** Only allowlisted forms are accepted; share URLs fail.
4. **Mutation-tested**, committed *before* mutating. Wired into `build` and the quality workflow. Runs with **no database**, like the other MCP gates.

### What the gate found

Writing the canary test turned up a flaw in the P4-1 code. A Prisma validation error's message embeds the arguments of the failing call (checked against the real client: 885 characters, canary included), and the logger writes `error.message`. P4-1 passed the raw error to `logger.warn`, so a failed stamp, for example after the generated client drifted from the schema, would have written the chat link into the logs. A database-level error (`P2003`) does not carry it, so only the validation path was affected. Fixed: the writer returns an outcome holding the error's class name and Prisma code and nothing else, and the gate forbids reading a message in the module. The same pass also made the prune's `deleteMany` user-scoped like every other query. Prisma's own query log (`db:query`) records only the operation, table and parameter count, never values, so that path was already clean.

## Sprint 79 — plan

| Step | Work | Pts | Needs |
|---|---|---|---|
| **P4-0** | **Spike: what do the clients really send?** Behind an env flag, log on `tools/call` the **key names** of `_meta` and request headers, plus a 6-character hash prefix of any candidate id. Owner runs two conversations in each: Codex, Claude Desktop, ChatGPT desktop, and each on the web. **Three comparisons to settle:** (a) Codex's metadata id vs what ⌘⌥L copies; (b) ChatGPT's `openai/session` vs the id in the same chat's web URL (equal, or hashed?); (c) any Claude id at all; (d) ask each model in a fresh chat for "this conversation's URL" and compare with the real one, to prove (or rule out) a model-supplied link; (e) with an app already on a chat, does opening a bare `claude://` or `codex://` just bring it forward? (If yes, a browser can offer "Switch" too.) | 1 | Owner runs the conversations on production |
| **P4-1** | Table + migration script + L0 stamp (+ L1 link for Codex, which came free: the same write). The gate skeleton lands here, **before** anything displays the data. **Built (2026-12-19):** `lib/domain/chat-provenance/` (identity, request context, store), the route reads the identity off a clone of the body, `noteChatProvenance` beside `notePresence` for every successful *editing* tool, `pnpm chat-provenance:check` (isolation allowlists + identity fixtures, mutation-tested six ways, in `build`). Owner applied the schema + migration (`ff6003fc`). **Verified live (2026-12-19):** a third, brand-new Codex thread wrote one note through the local server and produced exactly one `ContentChatLink` row: vendor `codex`, a 32-character `chatKey`, `url` matching `codex://threads/<uuid>`, `source = mcp-write`, `clientName` = the token's default name ("MCP token"). The stored key equals `sha256("codex:" + threadId)[:32]` and the stored link equals `codex://threads/<threadId>` for the thread id in Codex's own record of that thread, and it is a different thread from the first two. Not yet exercised live: a second write from the same chat (should update `lastAt`, not add a row) and the keep-3-per-item prune. | 3 | Built and verified for Codex |
| **P4-2** | The chip and the toolbar button, sharing one menu component: states, menu, collapse, Details view, openers, Clear; the desktop app's external-open allowlist. | 4 | `pnpm desktop:rebuild` |
| **P4-3** | `chat-provenance:check`, mutation-tested. **Built (2026-12-19):** the full gate (below), 12 mutations caught, no workflow edit needed (`ci:gates` derives its list from `build`; the gate is #13 of 88 and runs on every PR). It found a real flaw in P4-1, now fixed: a failed stamp would have logged the chat link (see "What the gate found"). Items 1, 2 and 4 are built; item 3 (host and path check) waits for the validator that P4-4 adds. | 2 | Built |
| **P4-4** | L1 server-built link (Codex) + L2 assisted paste. | 2 | P4-0 result |
| **P4-5** | "Switch to <app>": bridge message, bundle-id allowlist, chip button (desktop app only). | 1 | `pnpm desktop:rebuild` |
| **P4-6** *(stretch)* | L3 extension: record a click from a web chat. | 3 | Owner reloads the extension |
| **P4-7** *(stretch)* | The other half of P4: native messaging so the extension hands `/open/<id>` links to the desktop app. | 3 | Owner registers the native host |

**P4-0 probe — built (2026-12-19), waiting on the owner's conversations.** Off unless `CHAT_PROVENANCE_PROBE=1` (local `.env.local`, or a Vercel env var for production). When on, every JSON-RPC request to `/api/mcp` emits one `mcp:probe` log line: method, tool *name*, client name/version, the key paths and value kinds of `params._meta` and of the non-boring request headers, and a 6-character sha256 prefix of any id-looking value. It never records tool arguments (note bodies), any raw id, or the `Authorization`, cookie and client-address headers (not even by name). Code: `lib/domain/mcp/chat-provenance-probe-pure.ts` (pure) and `chat-provenance-probe.ts` (logs, works on a clone of the body, swallows its own errors), called from `app/api/mcp/route.ts`. `npx tsx scripts/chat-provenance-probe-smoke.ts` plants canaries (note body, bearer, cookie, IP, raw ids) and was mutation-tested (raw id logged, arguments read, Authorization listed: each fails). Read the lines in the dev terminal (or `pnpm trace:view`), or in Vercel runtime logs filtered on `mcp:probe`. **Temporary:** delete the probe, its call in the route, and the smoke when P4-1 lands and the real stamp reads the fields the spike settled.

**P4-0 results so far (owner ran Codex locally against `pnpm dev -wt`, 2026-12-19).**

- **Codex (a) — confirmed for two threads.** On every `tools/call`, Codex sends `params._meta` with `threadId`, `sessionId`, `windowId`, `callId`, `itemId`, and `x-codex-turn-metadata` (a **JSON string** holding `session_id`, `thread_id`, `turn_id`, `workspace_kind`, `ui_locale`, `thread_source`). `threadId`, `sessionId` and both ids inside the JSON are the **same value** (in Codex a session is a thread), and its sha256 prefix equals that of the id in the link ⌘⌥L copies (`codex://threads/<id>`). So the server can build the exact link itself, with no asking and no pasting. Stable across all five calls of thread 1 (`garden_list_tree`, `garden_write_note` ×2, `garden_read` ×2) and all seven of thread 2 (which also used `garden_search` and `garden_open`); **a new thread gets a different id** and each id matches its own ⌘⌥L link. `turn_id` is one value for the turn; `callId` and `itemId` change on every call (`itemId` is shared by calls issued together).
- **Not a chat id:** `windowId` (it was **different** in the two threads, so it is not "the app window" as assumed and not a safe grouping key either way), `callId`, `itemId`, `turn_id`, `progressToken`.
- **Where it is not:** `initialize`, `tools/list`, `resources/*` carry no id; no tool-call header carries one (the id is in `_meta`, not headers).
- **For L1:** read `_meta.threadId`, fall back to `x-codex-turn-metadata.thread_id`, accept it only if it looks like a UUID, and **never** use `windowId`, `callId` or `itemId`. The mapped link is `codex://threads/<id>`.
- **(d) — Codex: the model answered correctly, and not by guessing.** Asked in thread 2, it returned exactly the real thread id. Its last calls show it did not recall it: it used Codex's own built-in `mcp__codex_app__read_thread` tool to check a candidate id before answering. So a Codex model can look up and verify its own thread; this does **not** generalise (Claude and ChatGPT are not known to give the model any such tool; that is still to be tested), and it does not change the design: the server-built link needs no model at all.
- **Still open:** (e) what a bare `codex://` or `claude://` does when the app is already on a chat, and (b)–(c) for ChatGPT and Claude, which cannot reach localhost, so they wait for the probe to ship (production env flag).
- **Also seen:** the model's `garden_open` call returns the link Codex shows as "Open both notes in Digital Garden" plus a "Web preview" card; the note card (#357) still timed out in thread 2.
- **Side finding, not provenance:** Codex timed out rendering the #357 MCP note card (`ui://garden/note-card.v1.html`): the three `resources/read` calls returned 200 and the card declares no network access, so the failure is after delivery, in the host handshake. Not caused by localhost. Logged for the #357 follow-ups.

Order: P4-0 → P4-1 with P4-3 → P4-2 → P4-4 → P4-5. About 13 committed points, 6 stretch.

**Not in this sprint:** P6b (desktop bring-to-front), the capability upgrade, WebMCP `get_selection` and writes, P9, mobile, URL elicitation, Claude Code session links.

## Decisions

| # | Decision |
|---|---|
| D23 | **Way B (MCP-APPS-PLAN §5.3) is deferred (owner, 2026-12-18).** The garden will not run a charter on an *outside* AI's request. The reusable part (a garden-side run with checkpoints, status, resume) is considered only inside **Scribe**, an in-app feature. Way A (`garden_record_phase`) stays the only external route. Trade-off accepted: for outside AIs a charter checkpoint is an instruction, not something the garden can enforce. |
| D24 | **Reverse the link (owner, 2026-12-18).** AI-written content links back to its chat. The chip on the breadcrumb row is the primary surface; the toolbar button added later is the secondary one (D31). |
| D25 | **Never shared, never published (owner, 2026-12-18).** Enforced by the design (a separate per-user table) and by `chat-provenance:check`. |
| D26 | **Desktop-first (owner, 2026-12-18).** Most use is in the Claude and ChatGPT/Codex desktop apps. The server-built link and assisted paste come first; the browser extension serves web chats only; the "link shown on a page" recording (old C1) is dropped. |
| D27 | **No fallback that pretends to be the chat (owner, 2026-12-18).** The exact link is a convenience, used only when the client supplied a real id. The floor is **Switch to <app>**: bring the app forward, touch nothing inside it, claim nothing. A "Continue in <app>" new-chat fallback is rejected. |
| D28 | **Silent launch behind an admin switch (owner, 2026-12-18).** The chip ships dark: one instance-wide `PlatformSetting` boolean in the admin panel (`lib/domain/platform-settings/registry.ts`, rendered by `PlatformSettingSwitch`, same kind as the Live Demos switches), **default off** (a missing row reads as the default, no migration). The switch gates only what is *shown and opened* (chip, openers, `Switch to <app>`); the server keeps **stamping** which chat wrote a note while it is off, so notes written before launch already have their link. The leak gate holds with the switch on or off. Visual options A/B/C and the narrow-pane behaviour are in [mockups/chat-provenance-header.html](mockups/chat-provenance-header.html) (open it in a browser). | Owner, 2026-12-18 |
| D29 | **The banner (option B) is rejected** (owner, 2026-12-18). It added a full row to every AI-written note. The chip on the breadcrumb row (option A) is the design; the toolbar popover (option C) was kept, see D31. | Owner, 2026-12-18 |
| D30 | **The chip is laid over the breadcrumb (owner, 2026-12-18).** The plain overlay (O1), with compact forms by the pane's own width. Chosen over the in-row chip (needed a joint layout decision with the breadcrumb) and over compact-at-rest/open-on-hover (O2). Recommendation was O2; the owner chose the stronger permanent signal and accepts that a long path fades out under the chip. | Owner, 2026-12-18 |
| D31 | **The toolbar popover (option C) is kept, alongside the chip (owner, 2026-12-19).** The owner had not noticed it among the mockups and liked it. Both ship: the chip is the signal you see, the toolbar mark is the tool you reach for, and they share one menu component. This reverses the earlier "not on the toolbar" position (D24, and the C2 recommendation of no). Placed as a conditional `ContentToolbar` button, not a registry tool (see "Where it shows"). The two vendor marks sit in the same header band, which is deliberate for now and is judged in smoke (below); if it reads as redundant, the cheap change is to show the toolbar mark only when the chip is in its mark-only form. | Owner, 2026-12-19 |

**Open — for the owner:**

- **C2 — a toolbar shortcut: resolved** (owner, 2026-12-19; D31). Yes, kept, as a popover, always alongside the chip.
- **C3 — a "Continue in <app>" fallback: withdrawn** (owner, 2026-12-18; D27). Replaced by "Switch to <app>".
- **C4 — in the row or over the breadcrumb: resolved** (owner, 2026-12-18; D30). Overlay (O1), compact in small views. O2 (compact at rest, opens on hover) and the in-row ladder were mocked and not chosen.

## Smoke (post-production, per the owner's rule for MCP work)

- [ ] **Codex:** write a note from a Codex thread → the chip reads "Back to Codex thread ↗" with no click, and it opens that thread.
- [ ] **Claude Desktop:** write a note → the chip shows what P4-0 allows (link, or "Written by Claude · Switch to Claude"); "Switch to Claude" brings the app forward and leaves the open chat exactly as it was.
- [ ] **ChatGPT desktop:** write a note → "Written by ChatGPT · Switch to ChatGPT"; pasting a `chatgpt.com/share/…` address into "Link this chat" is refused.
- [ ] Copy a Codex deep link (⌘⌥L), click "Link this chat…" → the chip links and opens the thread.
- [ ] Publish, share and export the note → no trace of the chat anywhere; `garden_read` of it omits it.
- [ ] **Toolbar mark (D31):** on an AI-written note the vendor mark sits at the right end of the title row; click it → a popover with who drafted it, when, and the same actions as the chip's menu; opening the chip's menu closes the popover and the reverse. A note with no recorded chat shows neither the chip nor the mark; with the admin switch off, neither shows.
- [ ] **Chip and mark together:** judge whether two vendor marks in the same header band read as redundant. If they do, the change is to show the toolbar mark only when the chip is in its mark-only form (D31).
- [ ] A collaborator opens the same note → no chip, no toolbar mark.
- [ ] Narrow the pane → the chip drops its words, then becomes the mark only; a deep path fades out beneath it (the accepted cost, D30: the faded crumbs are not clickable, so judge whether it hides anything you needed).
- [ ] **Details (P4-2):** chip menu → Details (or the toolbar popover's Details) → the right sidebar opens on Context → "Written by", with one card per chat (app, where Open goes, connection, first/last written). Pick another sub-tab → it stays there; the "Written by" icon only exists on a note a chat wrote.
- [ ] **Clear:** Clear link on the chip (or on a Details card) → the chip and the toolbar mark disappear at once and stay gone after a reload; the note itself is untouched.
- [ ] **Admin switch (D28):** Admin → Chat links off → no chip, no mark, no "Written by" tab on any note, and `GET /api/chat-provenance/<id>` answers `enabled:false` with no links; write a note from Codex while it is off, turn it on → that note already has its chip (the server kept stamping). An open tab remembers "off" for five minutes to avoid a pointless request per note, so reload to see it at once.
- [ ] **Keyboard:** Tab to the chip's ⌄ → Enter opens the menu with focus on its first item; Escape closes it. Same for the toolbar mark's popover.
- [ ] **Dark theme:** the chip, its menu and the toolbar popover are legible (the breadcrumb text itself keeps the known `#7A9A9A` contrast problem; that is the themes work, not this).
- [ ] **A database:** open a database (data table) that an AI created → the chip sits over its breadcrumb row too, and the row's action cluster is unmoved.
- [ ] **Sign out, sign in as someone else** in the same browser → no chip or mark appears on any note until that account's own answer arrives (the store is in memory only and cleared on sign-out).
- [ ] **Desktop app (after `pnpm desktop:rebuild`):** "Back to Codex thread" opens the thread in the Codex app. A normal `codex://…` link typed into a note still does NOT launch anything (the shell's `web:open-external-url` stays web + mail only).
- [ ] **Leak spot-check:** open the published page, a share link and an export of an AI-written note in another browser or a private window → no chip, no mark, and nothing about a chat in the page source or the export.
