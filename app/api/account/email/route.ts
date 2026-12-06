/**
 * /api/account/email — the signed-in user's own address.
 *   GET    → current address, verified?, has a password?, pending change
 *   POST   → { newEmail, currentPassword? } request a change (confirmed by link)
 *   DELETE → cancel a pending change
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import {
  cancelEmailChange,
  readEmailAccountState,
  requestEmailChange,
} from "@/lib/domain/account-mail";

const STATUS_BY_CODE: Record<string, number> = {
  requested: 200,
  invalid_email: 400,
  same_email: 400,
  wrong_password: 403,
  taken: 409,
  rate_limited: 429,
  send_failed: 502,
  not_found: 404,
};

async function signedInUserId(): Promise<string | null> {
  try {
    return (await requireAuth()).user.id;
  } catch {
    return null;
  }
}

function unauthorized() {
  return NextResponse.json({ success: false, error: { code: "UNAUTHORIZED", message: "Sign in first." } }, { status: 401 });
}

export async function GET() {
  const userId = await signedInUserId();
  if (!userId) return unauthorized();
  const state = await readEmailAccountState(userId);
  if (!state) return NextResponse.json({ success: false, error: { code: "NOT_FOUND", message: "Account not found." } }, { status: 404 });
  return NextResponse.json({ success: true, data: state });
}

export async function POST(request: NextRequest) {
  const userId = await signedInUserId();
  if (!userId) return unauthorized();
  const body = (await request.json().catch(() => ({}))) as { newEmail?: unknown; currentPassword?: unknown };
  const outcome = await requestEmailChange({ userId, newEmail: body.newEmail, currentPassword: body.currentPassword });
  if (outcome.code !== "requested") {
    return NextResponse.json(
      { success: false, error: { code: outcome.code.toUpperCase(), message: outcome.message } },
      { status: STATUS_BY_CODE[outcome.code] ?? 400 },
    );
  }
  return NextResponse.json({ success: true, data: { pendingEmail: outcome.pendingEmail } });
}

export async function DELETE() {
  const userId = await signedInUserId();
  if (!userId) return unauthorized();
  await cancelEmailChange(userId);
  return NextResponse.json({ success: true, data: { pendingEmail: null } });
}
