/**
 * Bearer auth for the Finder sync routes (FILE-PROVIDER-SYNC-API.md D5).
 *
 * The credential is an MCP token carrying `garden:sync` until M1's device session
 * replaces it. Verification is served from Redis when possible, so the common "nothing
 * changed" poll never touches Postgres. On a cache miss the token row is read and
 * `lastUsedAt` stamped — so for sync tokens "last used" means "within the last 10 minutes".
 */

import { prisma } from "@/lib/database/client";
import { hashMcpToken } from "@/lib/domain/mcp/tokens";
import { MCP_TOKEN_PATTERN } from "@/lib/domain/mcp/capabilities";
import { cacheSyncToken, readCachedSyncToken, type CachedSyncToken } from "./token-cache";

export const SYNC_CAPABILITY = "garden:sync";

export interface SyncPrincipal {
  tokenId: string;
  userId: string;
  rootIds: string[];
  /** True when verifying this request already read Postgres. */
  touchedDatabase: boolean;
}

/** Null on any failure: missing, malformed, unknown, revoked, expired, or lacking garden:sync. */
export async function verifySyncBearer(authorization: string | null): Promise<SyncPrincipal | null> {
  const match = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  if (!match || !MCP_TOKEN_PATTERN.test(match[1])) return null;
  const tokenHash = hashMcpToken(match[1]);
  const now = Date.now();

  const usable = (t: CachedSyncToken) =>
    t.capabilities.includes(SYNC_CAPABILITY) && (t.expiresAtMs === null || t.expiresAtMs > now);

  const cached = await readCachedSyncToken(tokenHash);
  if (cached) {
    return usable(cached)
      ? { tokenId: cached.tokenId, userId: cached.userId, rootIds: cached.rootIds, touchedDatabase: false }
      : null;
  }

  const record = await prisma.mcpToken.findUnique({ where: { tokenHash } });
  if (!record || record.revokedAt) return null;
  const token: CachedSyncToken = {
    tokenId: record.id,
    userId: record.userId,
    capabilities: record.capabilities,
    rootIds: record.rootIds,
    expiresAtMs: record.expiresAt ? record.expiresAt.getTime() : null,
  };
  if (!usable(token)) return null;
  await cacheSyncToken(tokenHash, token);
  await prisma.mcpToken
    .update({ where: { id: record.id }, data: { lastUsedAt: new Date(now) } })
    .catch(() => undefined);
  return { tokenId: token.tokenId, userId: token.userId, rootIds: token.rootIds, touchedDatabase: true };
}
