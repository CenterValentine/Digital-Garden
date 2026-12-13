---
date: 2026-12-09
order: 2
---

**December 9, 2026 — later** *(branch `fix/live-demos-spend-threshold`; `demos:tools:check` 52 checks (+1; 5/5 mutations caught) / typecheck / eslint; no migration)* — **The sandbox spend webhook waits for 100%.** Vercel's budget webhook fires at 50%, 75% and 100%; DG treated every signed call as over budget, so a $5 sandbox budget would have switched sandbox work off at $2.50, and it read the spend from outside Vercel's envelope, so the alert email never showed the amount. `readSpendAlert` reads the envelope; below 100% it only logs; an unreadable body still trips (D49). Also splits the fake `whsec_` test string that GitHub secret scanning flagged (alert #1, closed as used in tests). **Owner:** a Vercel Spend Management budget scoped to the `dg-sandboxes` project, $5, webhook to `/api/live-demos/spend-webhook`, its secret in `DEMO_SPEND_WEBHOOK_SECRET`, redeploy.
