/**
 * Single-use link tokens for verification and password reset.
 *
 * The raw token exists only in the email; the database keeps its SHA-256.
 * Consuming is one conditional UPDATE (unused AND unexpired), so two clicks
 * racing on the same link succeed once.
 */

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/database/client";
import type { AuthTokenPurpose } from "@/lib/database/generated/prisma";

export const TOKEN_TTL_MS: Record<AuthTokenPurpose, number> = {
  email_verify: 48 * 60 * 60 * 1000,
  password_reset: 60 * 60 * 1000,
  email_change: 24 * 60 * 60 * 1000,
};

export function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

/**
 * Issue a fresh token. Earlier unused tokens of the same purpose stop working
 * (so a second "change email" request replaces the first pending address).
 */
export async function issueAuthToken(
  userId: string,
  purpose: AuthTokenPurpose,
  options: { newEmail?: string } = {},
): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  const now = new Date();
  await prisma.$transaction([
    prisma.authToken.updateMany({
      where: { userId, purpose, usedAt: null },
      data: { usedAt: now },
    }),
    prisma.authToken.create({
      data: {
        userId,
        purpose,
        tokenHash: hashToken(raw),
        newEmail: options.newEmail ?? null,
        expiresAt: new Date(now.getTime() + TOKEN_TTL_MS[purpose]),
      },
    }),
  ]);
  return raw;
}

/** Spend an email-change token. Returns who and to what, or null when unknown, used or expired. */
export async function consumeEmailChangeToken(raw: string): Promise<{ userId: string; newEmail: string } | null> {
  if (!raw || raw.length > 200) return null;
  const tokenHash = hashToken(raw);
  const row = await prisma.authToken.findUnique({
    where: { tokenHash },
    select: { userId: true, purpose: true, newEmail: true },
  });
  if (!row || row.purpose !== "email_change" || !row.newEmail) return null;
  const now = new Date();
  const spent = await prisma.authToken.updateMany({
    where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  return spent.count === 1 ? { userId: row.userId, newEmail: row.newEmail } : null;
}

/** The address waiting for confirmation, if a live email-change link exists. */
export async function readPendingEmailChange(userId: string): Promise<{ newEmail: string; expiresAt: Date } | null> {
  const row = await prisma.authToken.findFirst({
    where: { userId, purpose: "email_change", usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { newEmail: true, expiresAt: true },
  });
  return row?.newEmail ? { newEmail: row.newEmail, expiresAt: row.expiresAt } : null;
}

/**
 * Retire every unused link for this user. Called when the address changes:
 * a reset or verify link mailed to the OLD address must stop working, or
 * whoever still reads that inbox keeps a way into the account.
 */
export async function retireAuthTokens(userId: string, purposes?: AuthTokenPurpose[]): Promise<void> {
  await prisma.authToken.updateMany({
    where: { userId, usedAt: null, ...(purposes ? { purpose: { in: purposes } } : {}) },
    data: { usedAt: new Date() },
  });
}

/** Spend a token. Returns its user id, or null when unknown, used or expired. */
export async function consumeAuthToken(raw: string, purpose: AuthTokenPurpose): Promise<string | null> {
  if (!raw || raw.length > 200) return null;
  const tokenHash = hashToken(raw);
  const now = new Date();
  const row = await prisma.authToken.findUnique({ where: { tokenHash }, select: { userId: true, purpose: true } });
  if (!row || row.purpose !== purpose) return null;
  const spent = await prisma.authToken.updateMany({
    where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  return spent.count === 1 ? row.userId : null;
}

/** Check a token without spending it (the reset page validates before showing the form). */
export async function peekAuthToken(raw: string, purpose: AuthTokenPurpose): Promise<boolean> {
  if (!raw || raw.length > 200) return false;
  const row = await prisma.authToken.findUnique({
    where: { tokenHash: hashToken(raw) },
    select: { purpose: true, usedAt: true, expiresAt: true },
  });
  return !!row && row.purpose === purpose && row.usedAt === null && row.expiresAt > new Date();
}
