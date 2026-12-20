/**
 * One n8n account per garden member, created and kept by the garden (plan §0, D4–D5).
 *
 * - `ensureN8nAccount` sets the account up the first time (n8n member, invite
 *   accepted server-side with a random password, a short-lived API key) and keeps
 *   it healthy afterwards (re-seals under the current key, refreshes the key).
 * - `offboardN8nAccount` is what demotion runs: a fresh password ends every n8n
 *   session, the API key is deleted, the flows stay.
 * - The owner is never managed here: they sign into n8n themselves, and the
 *   garden uses the instance owner key (`N8N_API_KEY`) for their flows.
 *
 * Secrets never leave the server except inside the ticket (ticket.ts), encrypted
 * to the Worker.
 */
import { prisma } from "@/lib/database/client";
import type { N8nAccount } from "@/lib/database/generated/prisma";
import { logger } from "@/lib/core/logger";
import type { UserRole } from "@/lib/infrastructure/auth/types";

import {
  n8nAcceptInvite,
  n8nChangePassword,
  n8nCreateApiKey,
  n8nCreateMember,
  n8nDeleteApiKey,
  n8nDeleteUser,
  n8nLogin,
  n8nOwnerUserId,
} from "./n8n-http";
import { isN8nOffline } from "../engines/n8n/client";
import {
  generateN8nPassword,
  needsReseal,
  openN8nSecrets,
  sealN8nSecrets,
  type N8nAccountSecrets,
} from "./secrets";

/** Keys live 90 days and are replaced once fewer than 14 remain. */
const API_KEY_TTL_SEC = 90 * 24 * 3600;
const API_KEY_REFRESH_BEFORE_MS = 14 * 24 * 3600 * 1000;
const API_KEY_LABEL = "garden (managed)";

const ROLE_RANK: Record<UserRole, number> = { guest: 0, member: 1, admin: 2, owner: 3 };

export function roleMayUseN8n(role: string): boolean {
  return (ROLE_RANK[role as UserRole] ?? -1) >= ROLE_RANK.member;
}

/** Owners sign into n8n themselves; the garden never holds their password. */
export function roleSignsInManually(role: string): boolean {
  return role === "owner";
}

export class N8nAccountError extends Error {
  constructor(
    message: string,
    readonly code: "not_member" | "owner_manual" | "disabled" | "setup_failed"
  ) {
    super(message);
    this.name = "N8nAccountError";
  }
}

export interface ManagedN8nAccount {
  account: N8nAccount;
  secrets: N8nAccountSecrets;
}

async function loadUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, username: true, role: true },
  });
  if (!user) throw new N8nAccountError("No such user", "not_member");
  return user;
}

/**
 * Serialise setup per user across serverless instances: two first opens racing
 * would otherwise create two n8n users. Transaction-scoped advisory lock, so a
 * pooled connection never keeps it.
 */
async function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`n8n-account:${userId}`}))`;
      return fn();
    },
    { timeout: 60_000, maxWait: 15_000 }
  );
}

/**
 * The user's managed n8n account, created on first use. Throws N8nAccountError
 * for non-members and the owner.
 */
export async function ensureN8nAccount(userId: string): Promise<ManagedN8nAccount> {
  const user = await loadUser(userId);
  if (!roleMayUseN8n(user.role)) {
    throw new N8nAccountError("n8n Flows are available to members.", "not_member");
  }
  if (roleSignsInManually(user.role)) {
    throw new N8nAccountError("The owner signs into n8n directly.", "owner_manual");
  }

  return withUserLock(userId, async () => {
    const existing = await prisma.n8nAccount.findUnique({ where: { userId } });
    if (existing) return refresh(existing);
    return create(user);
  });
}

async function create(user: { id: string; email: string; username: string }): Promise<ManagedN8nAccount> {
  const password = generateN8nPassword();
  const member = await n8nCreateMember(user.email);
  try {
    const inviterId = await n8nOwnerUserId();
    await n8nAcceptInvite({
      inviteeId: member.id,
      inviterId,
      password,
      firstName: user.username.slice(0, 32) || "Garden",
      lastName: "Garden",
    });
    const session = await n8nLogin(user.email, password);
    const key = await n8nCreateApiKey(session, API_KEY_LABEL, API_KEY_TTL_SEC);
    const secrets = { password, apiKey: key.rawApiKey };
    const sealed = sealN8nSecrets(user.id, secrets);
    const account = await prisma.n8nAccount.create({
      data: {
        userId: user.id,
        n8nUserId: member.id,
        n8nEmail: user.email,
        secretsEnc: sealed.sealed,
        secretsKeyId: sealed.keyId,
        apiKeyId: key.id,
        apiKeyExpiresAt: key.expiresAt ? new Date(key.expiresAt * 1000) : null,
      },
    });
    logger.info({
      layer: "external",
      event: "workflows_n8n:account_created",
      summary: "Managed n8n account created",
      attrs: { userId: user.id, n8nUserId: member.id },
    });
    return { account, secrets };
  } catch (error) {
    // Half-made accounts would block the retry (the email is taken in n8n).
    // The new member owns nothing yet, so deleting it loses nothing.
    await n8nDeleteUser(member.id).catch(() => undefined);
    // "Offline" must stay recognisable: callers tell the user to ask the admin
    // to turn the workflow server on, not that their account is broken.
    if (isN8nOffline(error)) throw error;
    throw new N8nAccountError(
      `n8n account setup failed: ${error instanceof Error ? error.message : String(error)}`,
      "setup_failed"
    );
  }
}

async function refresh(account: N8nAccount): Promise<ManagedN8nAccount> {
  // A disabled account belongs to someone promoted again (ensureN8nAccount checked
  // the role): the stored password is the rotated one, so it still signs in.
  let secrets = openN8nSecrets(account.userId, account.secretsEnc);
  const expiresSoon =
    !account.apiKeyExpiresAt ||
    account.apiKeyExpiresAt.getTime() - Date.now() < API_KEY_REFRESH_BEFORE_MS;
  const missingKey = !secrets.apiKey || !account.apiKeyId;
  const data: Partial<N8nAccount> = {};

  if (account.status === "disabled" || expiresSoon || missingKey) {
    const session = await n8nLogin(account.n8nEmail, secrets.password);
    const key = await n8nCreateApiKey(session, API_KEY_LABEL, API_KEY_TTL_SEC);
    if (account.apiKeyId) await n8nDeleteApiKey(session, account.apiKeyId).catch(() => undefined);
    secrets = { password: secrets.password, apiKey: key.rawApiKey };
    data.apiKeyId = key.id;
    data.apiKeyExpiresAt = key.expiresAt ? new Date(key.expiresAt * 1000) : null;
    data.status = "active";
    data.disabledAt = null;
  }
  if (Object.keys(data).length > 0 || needsReseal(account.secretsEnc)) {
    const sealed = sealN8nSecrets(account.userId, secrets);
    data.secretsEnc = sealed.sealed;
    data.secretsKeyId = sealed.keyId;
    account = await prisma.n8nAccount.update({ where: { id: account.id }, data });
  }
  return { account, secrets };
}

/**
 * Demotion: end every n8n session and revoke API access, keeping the flows.
 * Safe to call for users without an account. Never deletes the n8n user
 * (that would delete their flows).
 */
export async function offboardN8nAccount(userId: string): Promise<"none" | "disabled"> {
  return withUserLock(userId, async () => {
    const account = await prisma.n8nAccount.findUnique({ where: { userId } });
    if (!account) return "none";
    if (account.status === "disabled") return "disabled";
    const current = openN8nSecrets(userId, account.secretsEnc);
    const nextPassword = generateN8nPassword();
    const session = await n8nLogin(account.n8nEmail, current.password);
    if (account.apiKeyId) await n8nDeleteApiKey(session, account.apiKeyId);
    await n8nChangePassword(session, current.password, nextPassword);
    const sealed = sealN8nSecrets(userId, { password: nextPassword, apiKey: "" });
    await prisma.n8nAccount.update({
      where: { id: account.id },
      data: {
        secretsEnc: sealed.sealed,
        secretsKeyId: sealed.keyId,
        apiKeyId: null,
        apiKeyExpiresAt: null,
        status: "disabled",
        disabledAt: new Date(),
      },
    });
    logger.info({
      layer: "external",
      event: "workflows_n8n:account_disabled",
      summary: "Managed n8n account disabled",
      attrs: { userId, n8nUserId: account.n8nUserId },
    });
    return "disabled";
  });
}

/** The API key for a member's own-key calls, or null when they have no active account. */
export async function activeN8nApiKey(userId: string): Promise<string | null> {
  const account = await prisma.n8nAccount.findUnique({ where: { userId } });
  if (!account || account.status !== "active") return null;
  const { apiKey } = openN8nSecrets(userId, account.secretsEnc);
  return apiKey || null;
}

/**
 * Garden account deletion: remove the n8n user, handing their flows to the
 * instance owner (n8n would otherwise delete them with the user). Must run
 * BEFORE the garden user row is deleted (the N8nAccount row cascades with it).
 */
export async function removeN8nAccountForDeletedUser(
  userId: string
): Promise<"none" | "removed"> {
  const account = await prisma.n8nAccount.findUnique({ where: { userId } });
  if (!account) return "none";
  const ownerN8nId = await n8nOwnerUserId();
  await n8nDeleteUser(account.n8nUserId, ownerN8nId);
  await prisma.n8nAccount.delete({ where: { id: account.id } });
  logger.info({
    layer: "external",
    event: "workflows_n8n:account_removed",
    summary: "Managed n8n account removed; flows handed to the owner",
    attrs: { userId, n8nUserId: account.n8nUserId },
  });
  return "removed";
}
