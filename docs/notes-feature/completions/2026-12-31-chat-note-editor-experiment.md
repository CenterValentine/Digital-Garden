---
date: 2026-12-31
branch: experiment/mcp-editor-claude
---

**December 31, 2026** *(branch `experiment/mcp-editor-claude`; no migration)*: **Write in a garden note from inside an AI chat.** `garden_open_editor` opens a note in an editor in the conversation. What the person types saves to the real note by itself, without the assistant.

- Blocks the chat can't edit are sealed: shown by name, and put back exactly on save. Private text arrives as a label only.
- Saves send the changed blocks and the version they were made to. Changes made elsewhere are merged, and a real collision asks.
- A note with a live copy saves through the collaboration server, which needs a redeploy before this can ship.
- New gate `note-editor:check` (in `build`) and three smokes. `mcp:protocol:check`'s listing ceiling went from 73,000 to 74,000 characters for the three tools.

- Added on January 1 and 2 after the first try in ChatGPT: tables, callouts, columns and tabs are written in where they are; headings fold; `[[` links notes; typed addresses become links; the garden's palette; changes made in Thinketh arrive by themselves. Chats that had a note open are listed as its links, for the owner only.
- Two fixes in Thinketh's own editor came with it: a change from elsewhere no longer reopens every folded heading, and a server edit no longer drops a tabs block's border.

Autosave works in ChatGPT. The later changes haven't been seen there, and Claude is untried. Report, open decision and test steps: [MCP-NOTE-EDITOR.md](../work-tracking/MCP-NOTE-EDITOR.md).
