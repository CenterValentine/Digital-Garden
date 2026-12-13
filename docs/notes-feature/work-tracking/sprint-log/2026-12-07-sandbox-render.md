---
date: 2026-12-07
---

## December 7, 2026 — Sandbox rendering + "a website is a Live Demo" (branch `feat/sandbox-render`)

### Shipped
- `garden_demo_render` Vercel Sandbox backend behind Admin → Live Demos (default OFF); fork per render; `SandboxUsage` ledger; $5/month wall with 50%/90%/daily alerts
- `PlatformSetting` (instance-wide switches, registry in `lib/domain/platform-settings/`) + migration `20261207120000_sandbox_render`
- Routing: `DEMO_ROUTING_RULE` in server instructions + tool descriptions; live result notice on web pages written outside a demo (reaches clients with a stale tool list)
- `demos:tools:check` 36 checks; `demos:sandbox:smoke` (live, real Vercel) 10/10; `mcp:demos:smoke` 39/39

### Owner smoke (pending)
- [ ] Apply the migration in production
- [ ] Set `DEMO_SANDBOX_TOKEN` / `DEMO_SANDBOX_TEAM_ID` / `DEMO_SANDBOX_PROJECT_ID` (dg-sandboxes) in Vercel, redeploy, switch it on in Admin → Live Demos, render a demo from a phone chat
- [ ] Refresh the ChatGPT connector, then ask it to mock up a website → it uses garden_demo_create
