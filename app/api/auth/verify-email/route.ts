/**
 * GET /api/auth/verify-email?token=… — the link in the verification email.
 * Spends the token, marks the address verified, and lands the user in the app.
 */

import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/database/client";
import { consumeAuthToken } from "@/lib/domain/account-mail";
import { claimPendingInvites } from "@/lib/domain/connections/invite-email";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const userId = await consumeAuthToken(token, "email_verify");
  if (!userId) {
    return NextResponse.redirect(new URL("/content?email_verified=invalid", request.url));
  }
  await prisma.user.updateMany({
    where: { id: userId, emailVerifiedAt: null },
    data: { emailVerifiedAt: new Date() },
  });
  // Invitations sent to this address before the account existed.
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (user) after(() => claimPendingInvites(userId, user.email));
  return NextResponse.redirect(new URL("/content?email_verified=1", request.url));
}
