/**
 * Redis cache of verified `garden:sync` tokens (FILE-PROVIDER-SYNC-API.md D5).
 *
 * `validateMcpToken` reads the token row AND stamps `lastUsedAt` — a database write per
 * request, which would keep Neon awake on every Finder poll. The sync routes verify through
 * this cache instead: a hit touches no database at all. Entries live 10 minutes, and
 * revoking or deleting a token removes its entry at once (lib/domain/mcp/tokens.ts).
 *
 * Separate from ./auth so tokens.ts can import it without a cycle.
 */

import { syncKeyPrefix, syncRedis } from "./change-counter";

export const TOKEN_CACHE_TTL_SECONDS = 10 * 60;

export interface CachedSyncToken {
  tokenId: string;
  userId: string;
  capabilities: string[];
  rootIds: string[];
  /** Epoch ms, or null for no expiry. */
  expiresAtMs: number | null;
}

const keyFor = (tokenHash: string) => `${syncKeyPrefix()}:tok:${tokenHash}`;

export async function readCachedSyncToken(tokenHash: string): Promise<CachedSyncToken | null> {
  const redis = syncRedis();
  if (!redis) return null;
  try {
    const raw = await redis.get(keyFor(tokenHash));
    return raw ? (JSON.parse(raw) as CachedSyncToken) : null;
  } catch {
    return null;
  }
}

export async function cacheSyncToken(tokenHash: string, token: CachedSyncToken): Promise<void> {
  const redis = syncRedis();
  if (!redis) return;
  try {
    await redis.set(keyFor(tokenHash), JSON.stringify(token), "EX", TOKEN_CACHE_TTL_SECONDS);
  } catch {
    // Best effort: a miss just verifies against Postgres again.
  }
}

/** Revocation and deletion call this, so a revoked token stops working immediately. */
export async function forgetSyncToken(tokenHash: string): Promise<void> {
  const redis = syncRedis();
  if (!redis) return;
  try {
    await redis.del(keyFor(tokenHash));
  } catch {
    // Best effort; the entry still expires within TOKEN_CACHE_TTL_SECONDS.
  }
}
