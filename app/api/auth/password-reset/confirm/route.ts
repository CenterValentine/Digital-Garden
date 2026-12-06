/**
 * GET  /api/auth/password-reset/confirm?token=…  → { valid } (the page checks before showing the form)
 * POST /api/auth/password-reset/confirm  { token, password, passwordConfirm }
 *
 * A completed reset signs out EVERY session (whoever had the old password
 * is out) and marks the address verified — the user just proved they read it.
 */

import { NextRequest, NextResponse, after } from "next/server";
import { claimPendingInvites } from "@/lib/domain/connections/invite-email";
import { prisma } from "@/lib/database/client";
import { hashPassword } from "@/lib/infrastructure/auth/password";
import { isValidPassword } from "@/lib/infrastructure/auth/types";
import { consumeAuthToken, peekAuthToken } from "@/lib/domain/account-mail";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  return NextResponse.json({ success: true, data: { valid: await peekAuthToken(token, "password_reset") } });
}

export async function POST(request: NextRequest) {
  let token = "";
  let password = "";
  let passwordConfirm = "";
  try {
    const body = (await request.json()) as Record<string, unknown>;
    token = typeof body.token === "string" ? body.token : "";
    password = typeof body.password === "string" ? body.password : "";
    passwordConfirm = typeof body.passwordConfirm === "string" ? body.passwordConfirm : "";
  } catch {
    // fall through
  }

  if (!isValidPassword(password)) {
    return NextResponse.json({ success: false, error: { code: "WEAK_PASSWORD", message: "Password must be at least 8 characters long." } }, { status: 400 });
  }
  if (password !== passwordConfirm) {
    return NextResponse.json({ success: false, error: { code: "WEAK_PASSWORD", message: "Passwords do not match." } }, { status: 400 });
  }

  // Validate the password BEFORE spending the token, so a typo doesn't burn the link.
  const userId = await consumeAuthToken(token, "password_reset");
  if (!userId) {
    return NextResponse.json(
      { success: false, error: { code: "INVALID_TOKEN", message: "This reset link has expired or was already used. Request a new one." } },
      { status: 400 },
    );
  }

  const passwordHash = await hashPassword(password);
  const now = new Date();
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
    prisma.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: now } }),
    prisma.session.deleteMany({ where: { userId } }),
  ]);
  // The address is now proven; attach invitations waiting for it.
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  if (user) after(() => claimPendingInvites(userId, user.email));

  return NextResponse.json({ success: true, data: { message: "Password changed. Sign in with your new password." } });
}
