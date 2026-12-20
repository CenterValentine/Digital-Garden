---
date: 2026-12-09
order: 1
---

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
