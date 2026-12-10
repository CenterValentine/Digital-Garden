/**
 * GET /api/auth/email-change?token=… — the link in the "confirm your new
 * email" message. Works without a session (the token proves the new inbox;
 * the request itself was password-checked), then lands on account settings.
 */

import { NextRequest, NextResponse } from "next/server";
import { confirmEmailChange } from "@/lib/domain/account-mail";

export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get("token") ?? "";
  const status = await confirmEmailChange(token);
  const result = status === "changed" ? "1" : status;
  return NextResponse.redirect(new URL(`/settings/account?email_changed=${result}`, request.url));
}
