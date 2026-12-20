---
date: 2026-12-03
order: 1
---

## December 3, 2026 — DG sends email

Branch `feat/outbound-email` (worktree `.claude/worktrees/email`, DB `dg_email`). Plan: [OUTBOUND-EMAIL-PLAN.md](OUTBOUND-EMAIL-PLAN.md). Migration `20261203120000_outbound_email`; no TipTap change → no Hocuspocus redeploy.

### Shipped
- ✅ Email seam (Resend): categories, suppression, delivery log, webhook, unsubscribe, React Email layout.
- ✅ Account mail 1–5: verify, password reset (new — none existed), new-device sign-in, app connected, role changed / deleted; admin test send + resend verification.
- ✅ Owner alerts 18–21: new user, failed job, feedback (not owners'), first rate-limit trip.
- ✅ Notification emails 7–10, 13 via `publishEvent`; invitations to non-users (6) + attach on verification.

### Found
- ⚠ All four Vercel crons 405 on GET and have never run in prod. Not changed here — enabling them starts the trash purge (run `scripts/trash-subtree-backfill.ts` dry run first).

### Owner smoke (pending — domains verified 2026-12-03; add `notify.thinketh.is` in Resend and set `EMAIL_FROM` to it first)
See the checklist at the end of OUTBOUND-EMAIL-PLAN.md.

### Owner-run after deploy (prod)
- `npx prisma migrate deploy` (adds 4 tables, 4 enums, `User.emailVerifiedAt`; backfills Google users as verified).
- Resend → Webhooks → `https://www.davidvalentine.org/api/email/webhook` (email.delivered, email.bounced, email.complained) → `RESEND_WEBHOOK_SECRET` on Production.
