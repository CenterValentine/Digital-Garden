---
date: 2026-12-08
order: 2
---

## December 8, 2026 — Live Demos: the rest of L2 (branch `feat/live-demos-l2-finish`)

### Shipped
- Toolchain mode per demo (tab switch + `garden_demo_publish` action `toolchain`); sources never publish; Finder keeps toolchain demos downloaded; "last changed from …" in the tab
- `garden-fp --publish-demo` / `--locate`; `garden` CLI + Digital Garden Claude Code plugin via **Connect Claude Code…**; skill generated from `ai-guidance.ts` (`demos:guidance:check`)
- `garden_demo_run`: per-demo persistent Vercel Sandbox, push/pull sync, publish from the workspace, dev server behind a secret gate for the draft; status line + first-start message
- Cost wall: running sessions in the $5 wall, `/api/cron/demo-workspaces` every 10 min (GET), `/api/live-demos/spend-webhook`; Admin → Live Demos switch (default OFF)
- `demos:tools:check` 50 checks (18/18 mutations caught)

### Owner smoke (pending)
- [ ] Check `SandboxUsage` in production after testing (Claude reads it via `scripts/pg-read.sh`)
- [ ] Vercel → Settings → Spend Management → webhook to `https://<app>/api/live-demos/spend-webhook`; put its secret in `DEMO_SPEND_WEBHOOK_SECRET` (Production) and redeploy
- [ ] Live Demo tab: a demo with a `package.json` build script suggests toolchain mode; turning it on makes Publish refuse the sources
- [ ] Desktop (new build): Connect Claude Code… → `garden status` in a new terminal → Claude Code builds a Vite demo in its Finder folder → `garden publish-demo <id> ./dist` → the address serves it
- [ ] Drag a demo into another demo in Finder → it snaps back (no message expected)
- [ ] Switch on Cloud workspaces → from a phone chat: `npm install`, build with publish, `serve` → the draft shows the dev server; leave it 5+ min → paused; the next run says "resumed"
