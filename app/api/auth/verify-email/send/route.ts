/**
 * POST /api/auth/verify-email/send — "Resend the email" from the banner.
 * Signed-in user only, to their own address, rate-limited.
 */

import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/infrastructure/rate-limiting";
import { sendVerificationEmail } from "@/lib/domain/account-mail";

export async function POST() {
  let session;
  try {
    session = await requireAuth();
  } catch {
    return NextResponse.json({ success: false, error: { code: "UNAUTHORIZED", message: "Sign in first." } }, { status: 401 });
  }
  const { user } = session;
  if (user.emailVerifiedAt) {
    return NextResponse.json({ success: true, data: { status: "already_verified" } });
  }

  const limit = await consumeRateLimit({ key: `verify-email:${user.id}`, ...RATE_LIMITS.VERIFY_EMAIL_SENDS_PER_HOUR });
  if (!limit.ok) {
    return NextResponse.json(
      { success: false, error: { code: "RATE_LIMITED", message: `Too many requests. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} min.` } },
      { status: 429 },
    );
  }

  const outcome = await sendVerificationEmail(user);
  return NextResponse.json({ success: outcome.status === "sent", data: { status: outcome.status, reason: outcome.reason } });
}
