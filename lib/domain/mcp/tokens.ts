import "server-only";

/**
 * MCP personal access tokens (MCP-DATABASE-REACH-PLAN §4).
 *
 * Mirrors the workflow service-token module: sha256 at rest, a 12-char
 * display prefix, the plaintext returned exactly once at creation and never
 * stored. `validateMcpToken` is the ONE verifier — a PAT minted on the
 * settings page and a token issued through the OAuth flow are the same row,
 * so the MCP route's `verifyToken` has a single implementation (§8.1).
 */

import crypto from "crypto";
import { prisma } from "@/lib/database/client";
import type { McpToken } from "@/lib/database/generated/prisma";
import { forgetSyncToken } from "@/lib/domain/sync/token-cache";
import { supersededOAuthTokenFilter } from "./oauth/policy";
import {
  MCP_TOKEN_PATTERN,
  MCP_TOKEN_PREFIX,
  parseMcpCapabilities,
  type McpCapability,
} from "./capabilities";

export interface McpTokenDto {
  id: string;
  name: string;
  tokenPrefix: string;
  capabilities: McpCapability[];
  rootIds: string[];
  allChats: boolean;
  readTokenCap: number | null;
  dailyCallCap: number | null;
  issuedVia: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

export interface McpTokenCreateDto {
  /** Plaintext, shown once. */
  token: string;
  record: McpTokenDto;
}

export function hashMcpToken(token: string): string {
  return crypto.createHash("sha256").update(token.trim()).digest("hex");
}

export function createMcpTokenValue(): string {
  return `${MCP_TOKEN_PREFIX}${crypto.randomBytes(24).toString("hex")}`;
}

export function createMcpTokenPrefix(token: string): string {
  return token.slice(0, 12);
}

function asIso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function formatRecord(token: McpToken): McpTokenDto {
  return {
    id: token.id,
    name: token.name,
    tokenPrefix: token.tokenPrefix,
    capabilities: token.capabilities as McpCapability[],
    rootIds: token.rootIds,
    allChats: token.allChats,
    readTokenCap: token.readTokenCap,
    dailyCallCap: token.dailyCallCap,
    issuedVia: token.issuedVia,
    createdAt: token.createdAt.toISOString(),
    lastUsedAt: asIso(token.lastUsedAt),
    expiresAt: asIso(token.expiresAt),
    revokedAt: asIso(token.revokedAt),
  };
}

export { formatRecord as formatMcpTokenRecord };

/** The verified identity an MCP request runs as. */
const LAST_USED_EVERY_MS = 60_000;

export interface McpTokenContext {
  userId: string;
  record: McpTokenDto;
}

/**
 * Null on any failure: unknown, revoked, expired, or missing the required
 * capability. Stamps `lastUsedAt` best-effort, at most once a minute: an open chat
 * editor asks every few seconds, and each ask would otherwise be a database write.
 */
export async function validateMcpToken(
  token: string,
  requiredCapability: McpCapability = "garden:read"
): Promise<McpTokenContext | null> {
  if (!token.trim().startsWith(MCP_TOKEN_PREFIX)) return null;
  const record = await prisma.mcpToken.findUnique({ where: { tokenHash: hashMcpToken(token) } });
  if (!record) return null;
  if (record.revokedAt) return null;
  if (record.expiresAt && record.expiresAt.getTime() <= Date.now()) return null;
  if (!record.capabilities.includes(requiredCapability)) return null;
  if (!record.lastUsedAt || Date.now() - record.lastUsedAt.getTime() > LAST_USED_EVERY_MS) {
    try {
      await prisma.mcpToken.update({ where: { id: record.id }, data: { lastUsedAt: new Date() } });
    } catch {
      // the token is valid regardless of the stamp
    }
  }
  return { userId: record.userId, record: formatRecord(record) };
}

export async function listMcpTokens(userId: string): Promise<McpTokenDto[]> {
  const tokens = await prisma.mcpToken.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
  return tokens.map(formatRecord);
}

export interface CreateMcpTokenInput {
  name?: string;
  capabilities?: unknown;
  rootIds?: string[];
  allChats?: boolean;
  readTokenCap?: number | null;
  dailyCallCap?: number | null;
  expiresAt?: string | null;
  /** "desktop": minted by "Link this Mac" for Finder sync (lib/domain/desktop/link.ts). */
  issuedVia?: "pat" | "oauth" | "desktop";
  /**
   * OAuth only: the value the token endpoint already generated (the library
   * asks for it before saving). Must match the PAT shape; never user input.
   */
  tokenValue?: string;
}

/** Roots must be the owner's own live nodes; throws naming the rule otherwise. */
export async function assertOwnedMcpRoots(userId: string, rootIds: string[]): Promise<void> {
  if (rootIds.length === 0) return;
  const owned = await prisma.contentNode.findMany({
    where: { id: { in: rootIds }, ownerId: userId, deletedAt: null },
    select: { id: true },
  });
  const ownedIds = new Set(owned.map((n) => n.id));
  if (ownedIds.size !== rootIds.length) {
    throw new Error("Every root must be one of your own folders or databases");
  }
}

export async function createMcpTokenRecord(
  userId: string,
  input: CreateMcpTokenInput
): Promise<McpTokenCreateDto> {
  const caps = parseMcpCapabilities(input.capabilities);
  if (!caps.ok) throw new Error(caps.reason ?? "invalid capabilities");
  const rootIds = (input.rootIds ?? []).filter((id) => typeof id === "string" && id.length > 0);
  // A foreign id is refused, not trusted.
  await assertOwnedMcpRoots(userId, rootIds);
  if (input.tokenValue !== undefined && !MCP_TOKEN_PATTERN.test(input.tokenValue)) {
    throw new Error("tokenValue must be a dgmcp_ token");
  }
  const tokenValue = input.tokenValue ?? createMcpTokenValue();
  const token = await prisma.mcpToken.create({
    data: {
      userId,
      name: input.name?.trim() || "MCP token",
      tokenHash: hashMcpToken(tokenValue),
      tokenPrefix: createMcpTokenPrefix(tokenValue),
      capabilities: caps.capabilities,
      rootIds,
      allChats: input.allChats === true,
      readTokenCap: input.readTokenCap ?? null,
      dailyCallCap: input.dailyCallCap ?? null,
      issuedVia: input.issuedVia ?? "pat",
      expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    },
  });
  return { token: tokenValue, record: formatRecord(token) };
}

/**
 * A reconnect replaces the app's earlier OAuth tokens. The issuer hands out no
 * refresh tokens, so reconnecting (ChatGPT does, with the same client every
 * time) mints a fresh token and used to leave every older one live until it
 * expired. Called right after the new token exists, never before: a failure
 * here must not cost the owner the connection they just approved.
 *
 * Returns how many tokens were deleted. See `supersededOAuthTokenFilter` for
 * exactly which ones are eligible (never a PAT or a desktop token).
 */
export async function pruneSupersededOAuthTokens(
  userId: string,
  keepTokenId: string,
  keepCreatedAt: Date,
  clientName: unknown
): Promise<number> {
  const where = supersededOAuthTokenFilter(userId, keepTokenId, keepCreatedAt, clientName);
  if (!where) return 0;
  const stale = await prisma.mcpToken.findMany({ where, select: { tokenHash: true } });
  if (stale.length === 0) return 0;
  const { count } = await prisma.mcpToken.deleteMany({ where });
  // The same cache drop deleteMcpToken does, so a deleted token stops working now.
  await Promise.all(stale.map((t) => forgetSyncToken(t.tokenHash)));
  return count;
}

export async function revokeMcpToken(userId: string, tokenId: string): Promise<McpTokenDto> {
  const token = await prisma.mcpToken.findFirst({ where: { id: tokenId, userId } });
  if (!token) throw new Error("MCP token not found");
  const updated = await prisma.mcpToken.update({
    where: { id: token.id },
    data: { revokedAt: new Date() },
  });
  // Sync routes verify from a cache (lib/domain/sync/token-cache.ts); drop it so the
  // revocation takes effect now, not when the entry expires.
  await forgetSyncToken(token.tokenHash);
  return formatRecord(updated);
}

export async function deleteMcpToken(userId: string, tokenId: string): Promise<{ id: string }> {
  const token = await prisma.mcpToken.findFirst({ where: { id: tokenId, userId } });
  if (!token) throw new Error("MCP token not found");
  await prisma.mcpToken.delete({ where: { id: token.id } });
  await forgetSyncToken(token.tokenHash);
  return { id: token.id };
}
