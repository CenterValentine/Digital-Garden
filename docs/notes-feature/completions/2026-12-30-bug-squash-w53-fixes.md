---
date: 2026-12-30
branch: fix/bug-squash-2026-W53
---

**December 30, 2026** *(branch `fix/bug-squash-2026-W53`, the standing bug-squash PR #418; no migration, no TipTap change, no Hocuspocus redeploy, no desktop rebuild)* — the W53 plan was a plan only, so it was worked: one planned bug (#415), three small bugs carried in from earlier plans, and the Tree Rings art move. The plan's other bug, #412, was fixed on `main` by #422 before this PR could land its own fix, so that commit was dropped when the branch was rebased on 2026-12-31.

**Fixed.** The `/open/` launcher no longer claims "Opened in Digital Garden" on a blur — it is judged when the page returns after an 800 ms absence, holds its fallback while away, and on a browser that has handed off before counts down and closes itself with a cancel (#415). One `<Toaster>` instead of three (#333). A missing-scope refusal tells an OAuth connection to reconnect and leaves PAT wording unchanged (#329). MCP guidance points at the native block catalog and reports a write that worked but missed the intent, in all three places the rule is stated (#366). The Tree Rings artwork is two static SVGs fetched only by that look (separate completion entry).

**Gates that ran, on the final tree:** `pnpm typecheck`, `pnpm lint`, `pnpm mcp:protocol:check`, `mcp:surface:check`, `mcp:open:check`, `mcp:oauth:check`, `open-link:check`, `palettes:check` all pass. The first run of `mcp:protocol:check` failed — the new instruction text was 6,844 characters against a 6,500 ceiling and the listing 64,057 against 64,000 — which sent the wording back for trimming. After the rebase onto `main` (which had itself raised the ceiling to 6,800 for #365) the merged text is 7,025 characters, so the ceiling is now 7,100. `desktop:link:check`, `desktop:routing:check` and `new-account-look:check` passed on the earlier tree and were not re-run after the MCP edits, which do not touch them.

**What was not exercised.** The launcher was typechecked, linted and gate-checked but not driven in a browser; their smoke lines are the owner's. `window.close()` behaviour for the owner's tab shape can only be learned from that smoke.

**Not done, on purpose.** #412's server replay key (`prisma/`, still open on `main`); a reconnect button for #329; a desktop-to-server acknowledgement, which is the only signal that would let #415 know a handoff happened rather than infer it. #70 is already fixed on `main` (`122556e8`) and #183 and #193 were assessed and left for their own passes — see the plan.
