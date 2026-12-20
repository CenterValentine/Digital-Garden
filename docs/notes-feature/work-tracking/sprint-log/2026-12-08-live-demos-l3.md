---
date: 2026-12-08
order: 1
---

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
