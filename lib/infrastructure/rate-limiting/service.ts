/**
 * DB-backed fixed-window rate limiter.
 *
 * One atomic upsert-increment per check against RateLimitCounter, keyed by
 * (key, windowStart). Fixed windows are adequate at this deployment's scale
 * and avoid introducing Redis. Stale windows are swept by the notifications
 * maintenance cron.
 */

import { prisma } from "@/lib/database/client";
import { notifyOwnersInBackground } from "@/lib/infrastructure/email/owner-alerts";
import type { PrismaClient, Prisma } from "@/lib/database/generated/prisma";

type RateLimitPrismaClient = PrismaClient | Prisma.TransactionClient;

export interface ConsumeRateLimitOptions {
  /** Namespaced counter key, e.g. "invite:<userId>" */
  key: string;
  /** Maximum operations allowed per window */
  limit: number;
  /** Window length in seconds */
  windowSeconds: number;
  db?: RateLimitPrismaClient;
  /**
   * Don't raise the owner abuse alert when this counter trips. For counters
   * that are throttles rather than abuse signals (e.g. "one invitation
   * email per address per week" — two friends inviting the same person is normal).
   */
  quiet?: boolean;
}

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export const RATE_LIMITS = {
  CONNECTION_INVITES_PER_HOUR: { limit: 3, windowSeconds: 3_600 },
  CONNECTION_INVITES_PER_DAY: { limit: 10, windowSeconds: 86_400 },
  DM_MESSAGES_PER_HOUR: { limit: 120, windowSeconds: 3_600 },
  AI_NOTIFY_PER_HOUR: { limit: 10, windowSeconds: 3_600 },
  // In-app feedback files PUBLIC GitHub issues under the owner's token.
  FEEDBACK_ISSUES_PER_HOUR: { limit: 5, windowSeconds: 3_600 },
  FEEDBACK_ISSUES_PER_DAY: { limit: 15, windowSeconds: 86_400 },
  // Comment threads + replies on notes (every collaborator can comment).
  COMMENTS_PER_HOUR: { limit: 60, windowSeconds: 3_600 },
  // Owner-only test email. Low on purpose: the free tier allows 100/day per
  // ACCOUNT, shared by every environment, so a stuck button must not eat it.
  EMAIL_TEST_SENDS_PER_HOUR: { limit: 5, windowSeconds: 3_600 },
  // Account email. Reset requests are limited per ADDRESS (stops someone
  // flooding a victim's inbox) and per IP (stops address enumeration sprays).
  PASSWORD_RESET_PER_ADDRESS_HOUR: { limit: 3, windowSeconds: 3_600 },
  PASSWORD_RESET_PER_IP_HOUR: { limit: 10, windowSeconds: 3_600 },
  VERIFY_EMAIL_SENDS_PER_HOUR: { limit: 3, windowSeconds: 3_600 },
  // Each request mails a stranger-supplied address, so it's capped like an invite.
  EMAIL_CHANGE_REQUESTS_PER_HOUR: { limit: 3, windowSeconds: 3_600 },
  // "Link this Mac" (desktop browser sign-in). Each link mints a web session and
  // a sync token, so repeated links from one account are worth an alert.
  DESKTOP_LINKS_PER_HOUR: { limit: 10, windowSeconds: 3_600 },
  // Code redemption is unauthenticated (the code IS the credential, 256-bit and
  // PKCE-bound), so it's capped per IP against blind guessing.
  DESKTOP_EXCHANGES_PER_IP_HOUR: { limit: 30, windowSeconds: 3_600 },
  // thinketh.is contact + waitlist forms: anonymous, so capped per IP. Each
  // contact message is an email to the shared inbox (Resend's daily quota).
  PLATFORM_CONTACT_PER_IP_HOUR: { limit: 5, windowSeconds: 3_600 },
  PLATFORM_WAITLIST_PER_IP_HOUR: { limit: 5, windowSeconds: 3_600 },
} as const;

export async function consumeRateLimit(
  options: ConsumeRateLimitOptions,
): Promise<RateLimitResult> {
  const { key, limit, windowSeconds } = options;
  const db = options.db ?? prisma;

  const windowMs = windowSeconds * 1_000;
  const nowMs = Date.now();
  const windowStartMs = Math.floor(nowMs / windowMs) * windowMs;
  const windowStart = new Date(windowStartMs);

  const counter = await db.rateLimitCounter.upsert({
    where: { key_windowStart: { key, windowStart } },
    update: { count: { increment: 1 } },
    create: { key, windowStart, count: 1 },
  });

  const ok = counter.count <= limit;
  // Abuse alert #1 (OUTBOUND-EMAIL-PLAN.md): the FIRST over-limit hit in a
  // window tells the owners once; later hits in the same window stay quiet.
  if (counter.count === limit + 1 && !options.quiet) {
    alertOwnersOfTrip(key, limit, windowSeconds);
  }
  return {
    ok,
    remaining: Math.max(0, limit - counter.count),
    retryAfterSeconds: ok
      ? 0
      : Math.ceil((windowStartMs + windowMs - nowMs) / 1_000),
  };
}

const UUID_IN_KEY = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function describeWindow(windowSeconds: number): string {
  if (windowSeconds % 86_400 === 0) return `${windowSeconds / 86_400} day(s)`;
  if (windowSeconds % 3_600 === 0) return `${windowSeconds / 3_600} hour(s)`;
  return `${Math.round(windowSeconds / 60)} minute(s)`;
}

function alertOwnersOfTrip(key: string, limit: number, windowSeconds: number): void {
  const userId = key.match(UUID_IN_KEY)?.[0];
  const scope = key.split(":")[0] ?? key;
  notifyOwnersInBackground({
    kind: "rate_limit_tripped",
    subject: `Rate limit hit: ${scope}`,
    heading: "An account went over a rate limit",
    paragraphs: [
      `Limit: ${limit} per ${describeWindow(windowSeconds)}\nCounter: ${key}${userId ? `\nUser id: ${userId}` : ""}`,
      "Further requests are refused until the window resets, and you won't get another alert for this counter in this window. One trip is usually a heavy user; repeated trips from the same account are worth a look.",
    ],
    triggeredByUserId: userId,
  });
}

/** Delete counter rows whose window ended more than `olderThanSeconds` ago. */
export async function sweepStaleRateLimitCounters(
  db: RateLimitPrismaClient,
  olderThanSeconds = 172_800,
): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanSeconds * 1_000);
  const result = await db.rateLimitCounter.deleteMany({
    where: { windowStart: { lt: cutoff } },
  });
  return result.count;
}
