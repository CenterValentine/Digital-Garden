---
status: built — owner smoke pending
branch: feat/email-test-send
worktree: .claude/worktrees/email
created: 2026-12-03
---

# Outbound email — plan

DG sends its first email. Resend is the provider (owner's existing account; see BACKLOG "Outbound comms"). This plan covers the email the owner picked on 2026-12-02/03. SMS, digests and the rest are backlogged there.

## What ships

| # | Email | To | Can the user turn it off? |
|---|---|---|---|
| 1 | Password reset | the account's address | No (account mail) |
| 2 | Verify your email (password sign-ups) | the new address | No |
| 3 | New sign-in from a new device | the account | No |
| 4 | New app connected to your garden (MCP OAuth consent, personal token created) | the account | No |
| 5 | Your role was changed / your account was deleted | the target user | No |
| 6 | You're invited to Digital Garden (invite to a non-user's email) | a stranger | Recipient: unsubscribe link → suppressed |
| 7 | @mentioned in a comment (`comment.mention`) | user | Yes — default ON |
| 8 | Reply in your thread (`comment.reply`) | user | Yes — default ON |
| 9 | New direct message (`dm.message`), one per unread conversation | user | Yes — default ON |
| — | Connection invite to an existing user (`connection.invite`) | user | Yes — default ON |
| 10 | Invite accepted (`connection.accepted`) | user | Yes — default OFF |
| 13 | AI notice (`ai.notify`, incl. MCP delete/restructure notices) | user | Yes — default OFF |
| 18 | Owner alert: new user signed up | owners | — |
| 19 | Owner alert: a scheduled job failed | owners | — |
| 20 | Owner alert: feedback filed (skipped when the submitter is an owner) | owners | — |
| 21 | Owner alert: an account went over a rate limit (first trip per window) | owners | — |
| — | Admin test send (already built) | the signed-in owner | — |

## Decisions (owner, 2026-12-03)

- **Unverified password accounts** use the app normally behind a banner, but trigger NO outbound email to anyone (no notification email, no invite email to non-users). Read-only-until-verified is backlogged until missed verification email is proven rare.
- **Admin can resend a verification email** (Users page). Ships here.
- **Notification email defaults:** direct ones ON (mention, reply, DM, invite), the rest OFF.
- **Owner alerts** go to every user with role `owner`; `OWNER_ALERT_EMAIL` is the fallback when no owner has a usable address or every owner send failed/skipped.
- **First abuse alert:** any account's first over-limit hit in a window of the shared rate limiter (`consumeRateLimit`), which already guards invites, DMs, comments, feedback, AI notices and test sends.

## Design

### One seam, two lanes

Everything calls `sendEmail()` (`lib/infrastructure/email/`). Each message carries a **category**:

- `account` (1–5) and `owner_alert` (18–21): direct calls, ignore notification settings, still respect hard-bounce suppression.
- `notification` (7–10, 13): only via the notification channel below; recipient must be verified; respects settings, unsubscribe and all suppression.
- `invite` (6): to a non-user; inviter must be verified; respects suppression; an address gets at most one invite email per 7 days across all inviters.

`sendEmail` writes one `EmailDelivery` row per attempt (including skips) and checks `EmailSuppression` before calling Resend.

### Notification channel (in `publishEvent`)

`publishEvent` may run inside the caller's transaction, so it must not send. When it creates a NEW recipient row (not a coalesced one — so a DM streak emails once), it queues `(eventId, userId)` with Next's `after()`. The dispatcher runs after the response: it re-reads the `ActivityEvent` (absent → the transaction rolled back → skip), checks the user's `notifications.emailKinds[kind]` (absent → the kind's default), verification and suppression, then sends. `EmailDelivery` has a unique `(eventId, toAddress)`, so a retry can't double-send.

### Links in email

Verification, reset and unsubscribe links carry tokens. Verify/reset tokens are random, stored only as a SHA-256 hash in `AuthToken`, single-use, short-lived (verify 48 h, reset 1 h). Unsubscribe links are HMAC-signed (key derived from `STORAGE_ENCRYPTION_KEY` with a fixed label — no new secret) and need no row. Notification and invite mail also carry `List-Unsubscribe` + `List-Unsubscribe-Post` (Gmail/Yahoo one-click).

### New-device detection

A long-lived httpOnly `dg_device` cookie holds a random id; `UserDevice` stores its hash per user. A sign-in whose cookie is missing or unknown for that user sends email 3 — except the account's first device (sign-up, or an account with no devices yet, which covers every existing user on first sign-in after deploy).

### Password reset

Request always answers the same way (no account enumeration), rate-limited per address and per IP. A Google-only account gets "you sign in with Google" instead of a link. Completing a reset revokes every session and marks the address verified (the user just proved they read it).

### Delivery webhook

`POST /api/email/webhook` (Svix-signed, `RESEND_WEBHOOK_SECRET`) moves `EmailDelivery.status` to delivered / bounced / complained and adds `EmailSuppression` rows for hard bounces and complaints. Unset secret → the route answers 503 and nothing else changes.

### Templates

React Email (`@react-email/components`) — one shared layout, each email a small component; Resend renders the plain-text part.

## Schema (one migration)

- `User.emailVerifiedAt DateTime?` — backfilled to `createdAt` for users with a Google `Account`.
- `AuthToken` — userId, purpose (`email_verify` | `password_reset`), tokenHash (unique), expiresAt, usedAt.
- `EmailDelivery` — category, kind, toAddress, recipientUserId?, triggeredByUserId?, eventId?, status, failureKind?, providerCode?, providerMessageId (unique), timestamps; unique (eventId, toAddress).
- `EmailSuppression` — address (unique), reason (`hard_bounce` | `complaint` | `unsubscribe`), createdAt.
- `UserDevice` — userId, deviceHash, userAgent, firstSeenAt, lastSeenAt; unique (userId, deviceHash).

## Environment

| Variable | Where | Notes |
|---|---|---|
| `RESEND_API_KEY` | Production + local | Set. Absent on Preview → sends skipped on purpose |
| `EMAIL_FROM` | Production, Preview, local | Set |
| `RESEND_WEBHOOK_SECRET` | Production | From Resend → Webhooks, endpoint `/api/email/webhook` |
| `OWNER_ALERT_EMAIL` | Production (optional) | Fallback inbox for owner alerts |

## Phases

1. Foundation — schema + migration, categories, delivery log, suppression, templates, webhook, unsubscribe.
2. Account mail — 1–5, verification banner, admin resend.
3. Owner alerts — 18–21.
4. Notification channel — 6–10, 13, Email column in `NotificationPreferences`.

## Pre-merge smoke (owner)

Needs the sending domain verified in Resend first.

- [ ] Admin → Email → Send test email → arrives in the inbox (not spam)
- [ ] Sign up with a password → verification email → link verifies, banner disappears
- [ ] Forgot password → email → reset works, other sessions are signed out
- [ ] Sign in from a second browser → "new sign-in" email; signing in again there → no second email
- [ ] Connect an MCP client → "new app connected" email
- [ ] @mention a second account in a comment → it gets an email; turn the kind off → no email
- [ ] Trip the test-send limit (6 sends in an hour) → owner abuse alert arrives
