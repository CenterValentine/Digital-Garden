/**
 * Email delivery — shared types.
 *
 * The seam is channel-shaped on purpose: SMS arrives later as a second
 * provider behind the same outcome contract (BACKLOG "Outbound comms").
 */

import type { EmailContent } from "./template";

/**
 * Which lane a message travels. Decides which suppressions apply:
 * - account:      resets, verification, security notices. Ignores notification settings.
 * - notification: copies of in-app notifications. Settings, unsubscribe and every suppression apply.
 * - invite:       to someone who is not a DG user yet.
 * - owner_alert:  to the owners (OUTBOUND-EMAIL-PLAN.md, 18–21).
 * - test:         the admin test send.
 * - demo:         a Live Demo's email action (every suppression applies).
 */
export type EmailCategory = "account" | "notification" | "invite" | "owner_alert" | "test" | "demo";

export interface EmailMessage {
  to: string;
  subject: string;
  content: EmailContent;
  category: EmailCategory;
  /** Which email this is — a notification kind ("comment.mention") or a fixed name ("password_reset"). */
  kind: string;
  /** The DG user the address belongs to, when there is one. */
  recipientUserId?: string;
  /** The user whose action caused the send (abuse queries group by this). */
  triggeredByUserId?: string;
  /** Notification emails: with `to`, makes a second dispatch of the same event a no-op. */
  eventId?: string;
  /** Overrides EMAIL_FROM for this one message. Must be on a verified domain. */
  from?: string;
  replyTo?: string;
  /** Provider-side dedupe key — use wherever a retry or double click could send twice. */
  idempotencyKey?: string;
}

/**
 * Why a send did not deliver.
 * - config:    our setup is wrong (bad key, unverified from-domain). Retrying won't help; fix settings.
 * - rejected:  the provider refused this message (invalid recipient, validation). Retrying won't help.
 * - quota:     a plan/day/month limit was hit. Retry after the window resets.
 * - transient: provider or network hiccup. Safe to retry soon.
 * - unknown:   anything we have not classified.
 */
export type EmailFailureKind = "config" | "rejected" | "quota" | "transient" | "unknown";

/**
 * The outcome of one send. Flat with optional fields rather than a
 * discriminated union — tsconfig is non-strict, so tsc would not narrow on
 * `status` (see CLAUDE.md "Code Standards").
 */
export interface EmailSendOutcome {
  /**
   * sent:    accepted by the provider (delivery itself is reported later by the webhook).
   * skipped: deliberately not sent — no provider configured here, suppressed address, or already sent.
   * failed:  the provider refused or could not be reached.
   */
  status: "sent" | "skipped" | "failed";
  messageId?: string;
  failureKind?: EmailFailureKind;
  /** Provider's error code, e.g. "invalid_from_address". */
  providerCode?: string;
  /** Human-readable explanation for skipped/failed. Safe to show an owner. */
  reason?: string;
}

export interface EmailConfig {
  /** True only when both an API key and a from-address are set. */
  configured: boolean;
  apiKeyPresent: boolean;
  from: string | null;
}
