---
date: 2026-12-09
order: 3
---

## December 9, 2026 — Live Demos L4 part 1 + L2e: secrets, outbound actions, dependency trust (branch `feat/live-demos-l4`)

### Shipped
- `.env` content type: encrypted `EnvPayload`, form editor, logged reveal, names-only egress (gate `env:secrets:check`)
- Outbound actions `email` / `workflow` / `vendor` (Stripe, HubSpot, Intercom test accounts); kill switches; created-record bulk delete (gate `demos:vendors:check`)
- Inbound hooks `/_dg/hooks/<name>` with signature checks, replay + event-id dedupe, hook → database
- Dependency trust list: signed list failing closed to a code seed, one writer, Admin → Live Demos → Dependencies, MCP request/status tools, publish + cloud-command checks, registry-only cloud workspaces (gate `demos:deps:check`, smoke `demos:deps:smoke` 26/26)

### Smoke (production, after deploy)
- [ ] Create a `.env` in a demo with a Resend-style test value → `garden_read` on it shows names only; searching the value finds nothing
- [ ] Form → `workflow` action → `email` action → the email arrives (category `demo`)
- [ ] Stripe test checkout from a demo completes; a live key is refused on save
- [ ] HubSpot developer test account: a form creates a contact and the response carries only the declared fields; a `STANDARD` token is refused
- [ ] A Stripe webhook to `/_dg/hooks/<name>` lands as a row in the demo's database; a replayed copy doesn't
- [ ] Ask the AI to add `chart.js` → the request appears in Admin → Live Demos → Dependencies → approve → the next tool result says so → publish passes
- [ ] Request a look-alike name (e.g. `reactt`) → flagged in the panel
- [ ] Write a list row straight into the database → it is ignored and the owner is emailed
- [ ] A package version published yesterday is refused at publish
