/**
 * Changing an account's email.
 *
 * The account keeps its CURRENT address until the new one is confirmed. The
 * alternative — switch at once and mark it unverified — lets a typo strand the
 * account (password resets go to an address nobody reads) and lets anyone
 * holding a session quietly redirect account recovery. Here neither can
 * happen: the new address must prove itself first, and the old address is
 * told a change is pending.
 */

import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { verifyPassword } from "@/lib/infrastructure/auth/password";
import { isValidEmail } from "@/lib/infrastructure/auth/types";
import { consumeRateLimit, RATE_LIMITS } from "@/lib/infrastructure/rate-limiting";
import { claimPendingInvites } from "@/lib/domain/connections/invite-email";
import { sendEmailChangeConfirmation, sendEmailChangeNotice } from "./messages";
import { consumeEmailChangeToken, readPendingEmailChange, retireAuthTokens } from "./tokens";

export type EmailChangeRequestCode =
  | "requested"
  | "invalid_email"
  | "same_email"
  | "taken"
  | "wrong_password"
  | "rate_limited"
  | "send_failed"
  | "not_found";

/** Flat outcome (tsconfig is non-strict, so no discriminated unions). */
export interface EmailChangeRequestOutcome {
  code: EmailChangeRequestCode;
  pendingEmail?: string;
  message?: string;
}

export interface EmailAccountState {
  email: string;
  verified: boolean;
  hasPassword: boolean;
  pendingEmail: string | null;
  pendingExpiresAt: string | null;
}

export function normalizeNewEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

async function addressBelongsToSomeoneElse(userId: string, address: string): Promise<boolean> {
  const owner = await prisma.user.findFirst({
    where: { email: { equals: address, mode: "insensitive" }, NOT: { id: userId } },
    select: { id: true },
  });
  return owner !== null;
}

export async function readEmailAccountState(userId: string): Promise<EmailAccountState | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerifiedAt: true, passwordHash: true },
  });
  if (!user) return null;
  const pending = await readPendingEmailChange(userId);
  return {
    email: user.email,
    verified: user.emailVerifiedAt !== null,
    hasPassword: !!user.passwordHash,
    pendingEmail: pending?.newEmail ?? null,
    pendingExpiresAt: pending?.expiresAt.toISOString() ?? null,
  };
}

export async function requestEmailChange(input: {
  userId: string;
  newEmail: unknown;
  currentPassword: unknown;
}): Promise<EmailChangeRequestOutcome> {
  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: { id: true, email: true, username: true, passwordHash: true, emailVerifiedAt: true },
  });
  if (!user) return { code: "not_found", message: "Account not found." };

  const newEmail = normalizeNewEmail(input.newEmail);
  if (!isValidEmail(newEmail)) return { code: "invalid_email", message: "Enter a valid email address." };
  if (newEmail === user.email.toLowerCase()) {
    return { code: "same_email", message: "That's already your email." };
  }

  // Re-authenticate: a borrowed or stolen session must not be enough to
  // move account recovery elsewhere. Google-only accounts have no password;
  // their session (Google sign-in) is the proof.
  if (user.passwordHash) {
    const password = typeof input.currentPassword === "string" ? input.currentPassword : "";
    if (!(await verifyPassword(password, user.passwordHash))) {
      return { code: "wrong_password", message: "Your current password is incorrect." };
    }
  }

  if (await addressBelongsToSomeoneElse(user.id, newEmail)) {
    return { code: "taken", message: "Another account already uses that address." };
  }

  const limit = await consumeRateLimit({
    key: `email-change:${user.id}`,
    ...RATE_LIMITS.EMAIL_CHANGE_REQUESTS_PER_HOUR,
  });
  if (!limit.ok) {
    return {
      code: "rate_limited",
      message: `Too many requests. Try again in ${Math.ceil(limit.retryAfterSeconds / 60)} min.`,
    };
  }

  const confirmation = await sendEmailChangeConfirmation(user, newEmail);
  if (confirmation.status !== "sent") {
    // The link was issued but never left; retire it so the settings page
    // doesn't show a "pending" change nobody can confirm.
    await retireAuthTokens(user.id, ["email_change"]);
    return {
      code: "send_failed",
      message: confirmation.reason ?? "The confirmation email could not be sent. Try again later.",
    };
  }

  // Tell the current address — but only if it was ever confirmed. An
  // unverified address may be a typo that belongs to a stranger.
  if (user.emailVerifiedAt) {
    await sendEmailChangeNotice(user, newEmail);
  }

  return { code: "requested", pendingEmail: newEmail };
}

export async function cancelEmailChange(userId: string): Promise<void> {
  await retireAuthTokens(userId, ["email_change"]);
}

export type EmailChangeConfirmStatus = "changed" | "invalid" | "taken";

/** The link in the confirmation email. */
export async function confirmEmailChange(rawToken: string): Promise<EmailChangeConfirmStatus> {
  const spent = await consumeEmailChangeToken(rawToken);
  if (!spent) return "invalid";

  // Someone may have signed up with the address between request and click.
  if (await addressBelongsToSomeoneElse(spent.userId, spent.newEmail)) return "taken";

  try {
    await prisma.user.update({
      where: { id: spent.userId },
      data: { email: spent.newEmail, emailVerifiedAt: new Date() },
    });
  } catch (error) {
    if (typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002") return "taken";
    throw error;
  }

  // Links mailed to the OLD address (reset, verify) must stop working.
  await retireAuthTokens(spent.userId);
  logger.info({
    layer: "auth",
    event: "email_change:confirmed",
    summary: "account email changed after the new address confirmed",
    attrs: { user_id: spent.userId },
  });
  // Invitations sent to the new address before it was this account's.
  await claimPendingInvites(spent.userId, spent.newEmail);
  return "changed";
}
