import "server-only";

/**
 * "Your tree changed from outside the browser" — one small per-user signal in Redis.
 *
 * The web app's file tree refreshes after its own writes, but has no way to notice a write
 * made somewhere else. Finder is the first writer entirely outside the browser
 * (FILE-PROVIDER-SYNC-API D10), so its write routes bump this signal and the tree checks it
 * while the user is looking (lib/features/content/use-outside-tree-changes.ts).
 *
 * Deliberately NOT the D3 change counter: that one is per database and moves on every
 * keystroke autosave, so a tree keyed on it would refetch for everyone, constantly.
 * Here only structural writes from outside bump, and only for their owner. Reading it is
 * one Redis GET — never Postgres.
 */

import { syncKeyPrefix, syncRedis } from "./change-counter";

const SIGNAL_TTL_SECONDS = 24 * 60 * 60;

const key = (userId: string) => `${syncKeyPrefix()}:tree:${userId}`;

/** Best effort: a missed bump only means the tree waits for its next ordinary refresh. */
export async function bumpTreeSignal(userId: string): Promise<void> {
  const redis = syncRedis();
  if (!redis) return;
  try {
    await redis.multi().incr(key(userId)).expire(key(userId), SIGNAL_TTL_SECONDS).exec();
  } catch {
    // Redis unavailable: nothing to do.
  }
}

/** The signal's current value, or null when there is none (never bumped, expired, no Redis). */
export async function readTreeSignal(userId: string): Promise<string | null> {
  const redis = syncRedis();
  if (!redis) return null;
  try {
    return await redis.get(key(userId));
  } catch {
    return null;
  }
}
