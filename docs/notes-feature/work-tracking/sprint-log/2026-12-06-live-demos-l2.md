---
date: 2026-12-06
---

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
