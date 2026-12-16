---
date: 2026-12-13
branch: feat/mcp-apps
---

**December 13, 2026** *(branch `feat/mcp-apps`; gate `open-link:check`, mutation-tested; MCP-APPS-PLAN P1)* — **Open in the app.** One link per item, `/open/<uuid>`, hands off to the desktop app (`digitalgarden://open/<id>`) and falls back to the browser workspace, remembering the choice; it reads no query string and reveals nothing. In the desktop app a deep link (or a Finder double-click) now opens the item in the running workspace through `requestOpenContent` when the page is listening (`native:open-content`) instead of reloading; `garden open <id>` does the same from a terminal. MCP results that name one item end with `Open in the garden: <link>` (`structuredContent.openUrl`); search and tree carry one `openUrlTemplate` instead of a link per entry, so lists don't spend the user's context on links. Found on the way: `proxy.ts` sent signed-out visitors to `/sign-in?from=` while the page reads `redirect`, so every deep link lost its item after sign-in; and all four `safeRedirectPath` copies accepted `/\host` (an open redirect) — now one shared check. Still in P1: §1.6 preferences. Owner smoke on production.
