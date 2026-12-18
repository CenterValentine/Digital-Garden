---
title: Chat provenance — AI-written content links back to the chat that drafted it
status: planned (owner direction 2026-12-18; no code yet; rides the first implementation PR, not its own)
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

MCP Apps already carries the user **from a chat into the garden** (`/open/<id>`, the note card). This is the reverse: **content an AI wrote should carry a strong signal that takes the user back to the chat that drafted it**, so chat and garden feel like one place. Claude and ChatGPT first; Gemini and Copilot on the web; a desktop app where one exists. The signal must **never appear in any shared or published context**, and a CI gate must prove it.

Placement ideas the owner offered: the content toolbar, a floating banner or badge under the title and breadcrumb, or beside some other affordance. The owner leans to the banner, as long as it does not block anything.

## Findings (checked 2026-12-18)

| # | Fact | Source |
|---|---|---|
| F9 | **Claude Desktop opens an existing chat by id**: `claude://claude.ai/chat/{conversation-id}` (also `/project/{id}`, `/new?q=`). macOS, Windows, Linux; launches the app if it is closed. The article does **not** say whether an ordinary `https://claude.ai/chat/<id>` link is routed to the app. | Claude help center, "Open Claude Desktop with a link" (2026-06-30) |
| F10 | **ChatGPT has no documented scheme for a specific conversation.** The web URL is `chatgpt.com/c/<id>`; one community report says the browser's "Open in app" sometimes hands it to the Mac app. Unverified. | OpenAI help center + community thread |
| F11 | **ChatGPT sends an anonymized conversation id on tool calls**: `_meta["openai/session"]`, per the Apps SDK changelog. Its shape and stability are not documented, and community reports say `_meta` is stripped on some paths. It is a **correlation key**, not a URL: it groups notes from one chat but cannot be turned into `chatgpt.com/c/<id>`. | Apps SDK changelog; OpenAI community |
| F12 | **Claude documents no conversation id for MCP servers.** One third-party probe reports a per-conversation `sentry-trace_id` baggage header (unofficial, fragile). Treat as unknown until measured (P4-0). | Cursor forum probe |

**What this means.** Opening the chat is the easy half (F9, F10). The hard half is *knowing which chat*: the server can often tell **which client** wrote a note and sometimes **which conversation** (a grouping key), but it **never learns the URL**. Only two parties can supply the URL: the browser extension (it sees the tab) and the user (they can paste it). The extension cannot see the ChatGPT or Claude **desktop** apps.

## Design

### Three layers, each useful alone

1. **L0 — the stamp (server, free).** When an AI writes or edits a note over MCP, the garden records *who* (client name from `clientInfo`: ChatGPT, Claude, Copilot, Gemini, other), *when*, and the grouping key if the client sends one (hashed, never shown). This alone powers "Written by ChatGPT · Dec 17" on the note, with no URL.
2. **L1 — the URL, learned once per chat (extension).** When the extension sees a garden link in a known chat tab (clicked, or — if the owner allows, C1 — shown in the page), it records `content id → chat URL`. The server then applies that URL to **every note with the same grouping key**, so one click in a chat lights up all that chat's notes. Without a grouping key (Claude, until measured) it links only the note it saw.
3. **L2 — paste fallback.** "Link this chat…" on the chip: paste a chat URL. Validated against the host allowlist below. This is the route for chats that live only in a desktop app.

### Where it shows

- **A chip on the breadcrumb row, right-aligned.** It lives *in the flow* of the header, so it never covers text. The row has free space on its right in normal panes; in a narrow pane the chip collapses to its icon (container query), and if even that cannot fit it drops to its own line under the breadcrumb. It is never absolutely positioned over the document.
- **Two states.** No URL yet: "Written by ChatGPT" (click → "Find the chat": paste, or how the extension learns it). URL known: "Back to ChatGPT chat ↗".
- **Chip menu:** Open chat · Open in browser · Details (opens the **right sidebar** Details view, per the repo rule that supporting views live there) · Clear link.
- **Not on the toolbar.** The toolbar is for tools that apply to every content type (CLAUDE.md); this is provenance for one kind of content, and the toolbar already holds thirteen icons. Revisit only if the owner wants a shortcut for narrow panes (C2).
- **Built born-compliant** for the themes work: role variables only, no `dark:` color utilities, no translucent fills, so THEMES-PLAN Step 3 has nothing to migrate here.

### Opening the chat

| Vendor | Link opened | Notes |
|---|---|---|
| Claude | `claude://claude.ai/chat/<uuid>` in the desktop app (and on a desktop with the app installed); `https://claude.ai/chat/<uuid>` otherwise | F9. The browser asks "Open Claude?" once. |
| ChatGPT | `https://chatgpt.com/c/<id>` | F10. The OS may route it to the app; we do not promise it. |
| Copilot, Gemini | the https URL | web only |

**Allowlist:** known chat hosts and only their *private conversation* paths (`/c/<id>`, `/chat/<uuid>`). **Share URLs are rejected** (`chatgpt.com/share/…`, `claude.ai/share/…`): they are public pages, the opposite of what this link is.

### Storage

A dedicated per-user table, **not** a `ContentNode` column and **not** in the note body. Shape: `ContentChatLink { userId, contentId, vendor, sessionKeyHash?, url?, source (mcp-write | extension-click | extension-seen | manual), firstAt, lastAt }`, bounded to the latest three chats per note per user. Because no existing `select`, `include`, serializer or exporter names this table, **no existing path can pick it up by accident** — a leak needs a deliberate join. Keyed by user, so a collaborator on the same note never sees another person's chat link. **Needs a migration**: handed to the owner as a script, per the repo rule (`prisma/` is owner-protected).

## The leak gate — `pnpm chat-provenance:check`

Planned in MCP-APPS-PLAN §13; this sharpens it. Pattern: `private:content:check`.

1. **Static allowlist.** The table accessor and `lib/domain/chat-provenance/**` may be imported only from an explicit list of files (the owner-only API route, the MCP write seam that stamps, the chip's hook, the extension endpoint). Anything else fails.
2. **Canary through every egress seam.** Create a note with a link whose URL contains a canary string, then run each serializer and assert the canary and the vendor host never appear: published render, `/<path>.md` and `llms.txt`, share/shared payloads, every export converter and the `.dgnote` writer, MCP `garden_read` / search / tree / card `_meta`, WebMCP tools, the AI chat-context builder, the tab-payload cache, embeds, extension-overlay, and the Y.Doc (it is never written into collaboration state).
3. **Host check.** Only allowlisted hosts and paths are accepted; share URLs fail.
4. **Mutation-tested**, committed *before* mutating (repo lesson). Wired into `build` and the quality workflow.

Must run with **no database** (Docker is often down locally): it uses the serializers' pure inputs and fixtures, like the other MCP gates.

## Sprint 79 — plan

| Step | Work | Pts | Needs |
|---|---|---|---|
| **P4-0** | **Spike: what do the clients send?** Behind an env flag, log on `tools/call` the **key names** of `_meta` and of request headers, plus a 6-character hash prefix of any candidate conversation id. Owner opens two separate conversations in each of ChatGPT (web, desktop, mobile) and Claude (web, desktop, mobile). Result decides whether Claude gets a grouping key (L1 reach) or stays "one click per note". | 1 | Owner runs the conversations on production |
| **P4-1** | Table + migration script + L0 stamp on AI writes. **The gate (P4-3) lands in this step**, before anything displays the data. | 3 | Owner runs the migration |
| **P4-2** | The chip: states, menu, collapse behavior, Details view, openers, Clear. | 3 | — |
| **P4-3** | `chat-provenance:check` (above), mutation-tested. | 2 | — |
| **P4-4** | Extension: record on click (the existing §4.2), "link seen" (C1), manual paste (L2). | 3 | Owner reloads the extension |
| **P4-5** *(stretch)* | The other half of P4: native messaging so the extension hands `/open/<id>` links to the desktop app with no browser prompt. | 3 | Owner registers the native host; the Swift helper cannot be tested here |

Order: P4-0 → P4-1 with P4-3 → P4-2 → P4-4 → P4-5. About 15 points.

**Not in this sprint:** P6b (desktop bring-to-front), the capability upgrade, WebMCP `get_selection` and writes, P9, mobile, URL elicitation — all unchanged from MCP-APPS-PLAN.

## Decisions

| # | Decision |
|---|---|
| D23 | **Way B (MCP-APPS-PLAN §5.3) is deferred (owner, 2026-12-18).** The garden will not run a charter on an *outside* AI's request. The reusable part — a garden-side run with checkpoints, status and resume — is considered only as part of **Scribe**, an in-app feature. Way A (`garden_record_phase`) stays the only external route. Trade-off accepted: for outside AIs, a charter checkpoint is an instruction, not something the garden can enforce. |
| D24 | **Reverse the link (owner, 2026-12-18).** AI-written content carries a link back to its chat. Claude and ChatGPT first. The chip on the breadcrumb row is the primary surface; the toolbar is not used. |
| D25 | **Never shared, never published (owner, 2026-12-18).** Enforced by the design (a separate per-user table) and by `chat-provenance:check`. |

**Open — needs the owner's OK before P4-4:**

- **C1 — record a garden link that is *shown* in a chat tab, not only clicked.** This widens D16 guardrail 1 ("recorded only on a click") and is the first time the extension reads a chat page. Recommended: yes, behind its own setting, reading **only** anchors whose address is a garden-origin `/open/<uuid>` on a known chat host, never in an incognito window, and nothing else on the page. Without it, notes the user opens straight from the app, never from the chat, stay unlinked.
- **C2 — a toolbar shortcut for narrow panes.** Recommended: no.

## Smoke (post-production, per the owner's rule for MCP work)

- [ ] Write a note from a ChatGPT chat → the note shows "Written by ChatGPT" on the breadcrumb row.
- [ ] Click the garden link in that chat (browser with the extension) → the chip becomes "Back to ChatGPT chat ↗" and returns to the conversation; a second note from the same chat is linked too.
- [ ] Same for Claude; in Claude Desktop, "Back to chat" opens the desktop app on that conversation.
- [ ] Publish, share and export that note → no trace of the chat anywhere; `garden_read` of it omits it.
- [ ] Click the same link from an incognito window → nothing is recorded.
- [ ] Narrow the pane → the chip collapses and never overlaps the text.
- [ ] Paste a `chatgpt.com/share/…` address into "Link this chat" → refused.
