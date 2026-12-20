---
date: 2026-12-03
order: 2
---

## December 3, 2026 — Live Demos L1 (branch `feat/live-demos`)

Plan: `LIVE-DEMOS-PLAN.md`. Platform domain moved to thinketh.is (DNS verified 2026-12-03, `PLATFORM_DOMAIN` switched and redeployed).

### Shipped (local, not pushed)
- `demo` content type + `DemoPayload` / `DemoRelease` / `DemoPreviewToken` / `DemoEvent` (migration `20261205120000_live_demos`)
- + New → Code submenu (Code Snippet, HTML Document, Live Demo…); New Live Demo dialog (blank starter, or point at an existing folder)
- Publish → immutable releases with preflight (secret scan blocks); rollback; unpublish; pause; expiry
- Demo host (`proxy.ts` first branch → `app/demo-host`), draft token hosts, page-view logging
- Viewer (iframe, widths, Draft/Live) + right-sidebar Live Demo tab
- Gate `demos:host:check` (27 checks, mutation-tested)

### Owner smoke (pending)
- [ ] + New → Code → Live Demo… → Blank starter → the draft preview shows the starter page
- [ ] Publish → open the address in a private window → page loads; the sidebar counts the view
- [ ] Add a file containing `sk_live_…` → Publish is blocked and names the file
- [ ] Set expiry to yesterday → the address shows "This preview has ended"; +7 days → it's back
- [ ] Select a demo, press "+" → New Live Demo shows Location "beside the demo" and creates it there, not inside
- [ ] Drag a demo (or a folder holding one) into another demo → refused with "A Live Demo can't go inside another Live Demo"
- [ ] "+" inside a demo → no Person / Group, Reader, AI image or Live Demo…; File Upload is there
- [ ] Duplicate a demo → the copy is a Draft at a new address; the original's live site is unchanged

### Owner-run (prod)
- [ ] `prisma migrate deploy` (migration `20261205120000_live_demos`)
- [ ] Vercel env `LIVE_DEMOS_ORIGIN=notetrellis.com` (Production)
- [ ] notetrellis.com nameservers → `ns1.vercel-dns.com` / `ns2.vercel-dns.com`; apex + www → 308 redirect to thinketh.is; then `*.notetrellis.com` added to the project (agent can add it once the nameservers move)
