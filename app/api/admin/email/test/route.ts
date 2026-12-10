/**
 * Admin API - Send a test email
 *
 * POST /api/admin/email/test
 *
 * Owner only. Always sends to the signed-in owner's own address — the
 * request body cannot name a recipient, so this route can never be used to
 * mail anyone else. Rate-limited and written to the audit log.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/infrastructure/rate-limiting";
import { sendEmail, readEmailConfig } from "@/lib/infrastructure/email";
import { logAuditAction, handleApiError } from "@/lib/domain/admin/audit";
import { AUDIT_ACTIONS } from "@/lib/domain/admin/api-types";

export async function POST(request: NextRequest) {
  try {
    const session = await requireRole("owner");
    const to = session.user.email;

    const limit = await consumeRateLimit({
      key: `email-test:${session.user.id}`,
      ...RATE_LIMITS.EMAIL_TEST_SENDS_PER_HOUR,
    });
    if (!limit.ok) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "RATE_LIMITED",
            message: `Test emails are limited to ${RATE_LIMITS.EMAIL_TEST_SENDS_PER_HOUR.limit} per hour. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} min.`,
          },
        },
        {
          status: 429,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        },
      );
    }

    const sentAt = new Date();
    const environment = process.env.VERCEL_ENV ?? "local";
    const outcome = await sendEmail({
      to,
      subject: "Digital Garden test email",
      category: "test",
      kind: "admin_test",
      recipientUserId: session.user.id,
      triggeredByUserId: session.user.id,
      content: {
        preview: "If this reached your inbox, outbound email works.",
        heading: "Test email",
        paragraphs: [
          "This is a test email from Digital Garden.",
          `Sent: ${sentAt.toISOString()}\nEnvironment: ${environment}`,
          "If it reached your inbox (not spam), the sending domain is set up correctly.",
        ],
      },
    });

    await logAuditAction(
      session.user.id,
      AUDIT_ACTIONS.EMAIL_TEST_SENT,
      {
        status: outcome.status,
        messageId: outcome.messageId ?? null,
        failureKind: outcome.failureKind ?? null,
        providerCode: outcome.providerCode ?? null,
        from: readEmailConfig().from,
        environment,
      },
      request,
    );

    return NextResponse.json({ success: true, data: { to, outcome } });
  } catch (error) {
    return handleApiError(error);
  }
}
