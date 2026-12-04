/**
 * POST /api/auth/password-reset/request  { email }
 *
 * Always answers the same way whether or not the address has an account,
 * so the form cannot be used to discover who uses Digital Garden. Limited
 * per address (no inbox flooding) and per IP (no enumeration sprays).
 */

import { NextRequest, NextResponse, after } from "next/server";
import { prisma } from "@/lib/database/client";
import { isValidEmail } from "@/lib/infrastructure/auth/types";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/infrastructure/rate-limiting";
import { normalizeAddress } from "@/lib/infrastructure/email";
import { sendPasswordResetEmail } from "@/lib/domain/account-mail";

const SAME_ANSWER = {
  success: true,
  data: { message: "If an account uses that address, we've sent it a link to reset the password." },
};

function clientIp(request: NextRequest): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
}

export async function POST(request: NextRequest) {
  let email = "";
  try {
    const body: unknown = await request.json();
    if (body && typeof body === "object" && typeof (body as { email?: unknown }).email === "string") {
      email = (body as { email: string }).email;
    }
  } catch {
    // fall through to validation
  }
  if (!isValidEmail(email)) {
    return NextResponse.json({ success: false, error: { code: "INVALID_EMAIL", message: "Enter a valid email address." } }, { status: 400 });
  }
  const address = normalizeAddress(email);

  const byIp = await consumeRateLimit({ key: `password-reset-ip:${clientIp(request)}`, ...RATE_LIMITS.PASSWORD_RESET_PER_IP_HOUR });
  if (!byIp.ok) {
    return NextResponse.json(
      { success: false, error: { code: "RATE_LIMITED", message: "Too many requests. Try again later." } },
      { status: 429 },
    );
  }
  // Over the per-address limit → same answer, nothing sent (don't reveal it).
  const byAddress = await consumeRateLimit({ key: `password-reset:${address}`, ...RATE_LIMITS.PASSWORD_RESET_PER_ADDRESS_HOUR });
  if (!byAddress.ok) return NextResponse.json(SAME_ANSWER);

  const user = await prisma.user.findFirst({
    where: { email: { equals: address, mode: "insensitive" } },
    select: { id: true, email: true, username: true, passwordHash: true },
  });
  if (user) {
    // After the response, so timing doesn't reveal whether an account exists.
    after(() =>
      sendPasswordResetEmail({ id: user.id, email: user.email, username: user.username, hasPassword: !!user.passwordHash }),
    );
  }
  return NextResponse.json(SAME_ANSWER);
}
