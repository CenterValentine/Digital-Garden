---
date: 2026-12-13
branch: feat/mcp-apps
---

**December 13, 2026** *(branch `feat/mcp-apps`; gates `mcp:apps:check` (32 mutants caught) and `mcp-apps:smoke` (13 caught); MCP-APPS-PLAN §2, P2)* — **The note card.** When an AI tool names one garden item (`garden_read`, `garden_write_note`, `garden_create_folder`, `garden_upload_file`), a chat host that supports MCP Apps now draws a small card — type icon, title, folder trail, "edited …", and an **Open** button — instead of a bare link. The card is an enhancement only: the text link and `structuredContent.openUrl` are unchanged, and the card's own facts ride in `_meta`, so the model reads none of them. A new app-only helper, `garden_item_status`, lets a card that has sat in a chat for days say "in the trash" or show a new title. The View is one inline HTML file with an empty CSP, no network and no `innerHTML`, checked against forged messages and hostile links in real Chromium. Not verified here: that ChatGPT and Claude render it, and the two database queries against real rows (local Postgres was down). Owner smoke on production owed (BACKLOG).
