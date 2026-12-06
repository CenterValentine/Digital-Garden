/**
 * Admin API - Resend a user's verification email
 *
 * POST /api/admin/users/[id]/verification-email
 *
 * Owner only. For the user who says the email never came. Goes to the
 * address on the account (an admin can't redirect it), audit-logged.
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/database/client";
import { requireRole } from "@/lib/infrastructure/auth/middleware";
import { logAuditAction, handleApiError } from "@/lib/domain/admin/audit";
import { AUDIT_ACTIONS } from "@/lib/domain/admin/api-types";
import { sendVerificationEmail } from "@/lib/domain/account-mail";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await requireRole("owner");
    const { id: userId } = await params;

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, username: true, emailVerifiedAt: true },
    });
    if (!user) {
      return NextResponse.json({ success: false, error: { code: "NOT_FOUND", message: "User not found" } }, { status: 404 });
    }
    if (user.emailVerifiedAt) {
      return NextResponse.json({ success: false, error: { code: "ALREADY_VERIFIED", message: "This address is already verified." } }, { status: 400 });
    }

    const outcome = await sendVerificationEmail(user, session.user.id);
    await logAuditAction(
      session.user.id,
      AUDIT_ACTIONS.VERIFICATION_EMAIL_RESENT,
      { targetUserId: user.id, status: outcome.status, providerCode: outcome.providerCode ?? null },
      request,
    );
    return NextResponse.json({ success: true, data: { outcome } });
  } catch (error) {
    return handleApiError(error);
  }
}
