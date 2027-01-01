---
date: 2026-12-31
branch: experiment/mcp-editor-claude
---

**December 31, 2026** *(branch `experiment/mcp-editor-claude`; no migration; experiment, not merged or deployed)*: **Write in a garden note from inside an AI chat.** `garden_open_editor` opens a note in an editor in the conversation. What the person types saves to the real note by itself, without the assistant.

- Blocks the chat can't edit are sealed: shown by name, and put back exactly on save. Private text arrives as a label only.
- Saves send the changed blocks and the version they were made to. Changes made elsewhere are merged, and a real collision asks.
- A note with a live copy saves through the collaboration server, which needs a redeploy before this can ship.
- New gate `note-editor:check` (in `build`) and three smokes. `mcp:protocol:check`'s listing ceiling went from 73,000 to 74,000 characters for the three tools.

Not yet run inside ChatGPT or Claude. Report, open decision and test steps: [MCP-NOTE-EDITOR.md](../work-tracking/MCP-NOTE-EDITOR.md).
