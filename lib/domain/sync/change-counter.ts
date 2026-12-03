/**
 * The "anything changed?" counter (FILE-PROVIDER-SYNC-API.md D3, D4).
 *
 * One Redis hash per database: `{epoch, gen, lastChangedAt}`. Every synced Prisma write
 * bumps it (lib/database/client.ts); the change feed reads it so an unchanged poll never
 * wakes Neon. It is a HINT, never the truth: when it's missing (no Redis, expired, outage)
 * the feed asks Postgres, which can cost a wake but never misses a change.
 *
 * - Keyed by a fingerprint of the database (host + name, never credentials): a local dev
 *   server on the shared Upstash instance must never look like a production change.
 * - Bumps are leading-edge debounced per process (5 s); feed-logic's HOT_WINDOW covers
 *   the suppressed ones.
 * - The hash expires after 24 h (D9): writes made outside the app (manual SQL, backfills)
 *   bump nothing, so at most a day later the next poll falls back to Postgres once.
 */

import { createHash } from "node:crypto";
import type Redis from "ioredis";
import { waitUntil } from "@vercel/functions";
import { getRedisPublisher } from "@/lib/domain/ai/resumable/redis";
import type { SyncCounter } from "./feed-logic";

export const BUMP_DEBOUNCE_MS = 5_000;
export const COUNTER_TTL_SECONDS = 24 * 60 * 60;
/** How long a CLI process may linger so its last bump lands before it exits. */
const BUMP_DELIVERY_GRACE_MS = 2_000;

const unrefed = new WeakSet<Redis>();

/**
 * The shared Redis connection, made unable to keep a process alive.
 *
 * Found by the 1a smoke (2026-12-02): every synced Prisma write opens this connection, so
 * any SCRIPT that wrote content (seeds, imports, smokes) hung forever at exit once Redis was
 * configured. Servers (Next, Hocuspocus) stay alive on their own, so unref changes nothing
 * there. The socket is re-created on reconnect, so the unref is re-applied on every connect.
 */
export function syncRedis(): Redis | null {
  const redis = getRedisPublisher();
  if (redis && !unrefed.has(redis)) {
    unrefed.add(redis);
    const unref = () => (redis as unknown as { stream?: { unref?: () => void } }).stream?.unref?.();
    unref();
    redis.on("connect", unref);
  }
  return redis;
}

/** `sync:v1:<12 hex of host+db>` — exported for the token cache and tests. */
export function syncKeyPrefix(databaseUrl: string | undefined = process.env.DATABASE_URL): string {
  let identity = "unknown";
  try {
    const url = new URL(databaseUrl ?? "");
    identity = `${url.hostname}:${url.port}/${url.pathname.replace(/^\//, "")}`;
  } catch {
    // Unparseable URL: one shared fallback namespace is still isolated from real ones.
  }
  return `sync:v1:${createHash("sha256").update(identity).digest("hex").slice(0, 12)}`;
}

const counterKey = () => `${syncKeyPrefix()}:changed`;

// HSETNX keeps the epoch for the key's whole life; a recreated key gets a new epoch, so
// a client's old token can never accidentally match a fresh counter.
const BUMP_SCRIPT = `
redis.call('HSETNX', KEYS[1], 'epoch', ARGV[1])
redis.call('HINCRBY', KEYS[1], 'gen', 1)
redis.call('HSET', KEYS[1], 'lastChangedAt', ARGV[1])
redis.call('EXPIRE', KEYS[1], ARGV[2])
return 1`;

const SEED_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
redis.call('HSET', KEYS[1], 'epoch', ARGV[1], 'gen', 0, 'lastChangedAt', ARGV[2])
redis.call('EXPIRE', KEYS[1], ARGV[3])
return 1`;

const debounceState = globalThis as unknown as { dgSyncLastBumpAt?: number };

/**
 * Called after every synced write. Never throws and never delays the write: Redis errors
 * degrade to "the feed asks Postgres".
 */
export function noteSyncWrite(nowMs: number = Date.now()): void {
  const last = debounceState.dgSyncLastBumpAt ?? 0;
  if (nowMs - last < BUMP_DEBOUNCE_MS) return;
  debounceState.dgSyncLastBumpAt = nowMs;
  const redis = syncRedis();
  if (!redis) return;
  // The socket no longer holds the process open, so hold it with a timer instead — only
  // while this bump is in flight, and never longer than the grace period. A script's last
  // write still reaches the counter; otherwise Finder could miss it until the 24 h expiry.
  const hold = setTimeout(() => undefined, BUMP_DELIVERY_GRACE_MS);
  const pending = redis
    .eval(BUMP_SCRIPT, 1, counterKey(), String(nowMs), String(COUNTER_TTL_SECONDS))
    .catch(() => undefined)
    .finally(() => clearTimeout(hold));
  try {
    waitUntil(pending);
  } catch {
    // Outside a Vercel request (Hocuspocus, scripts) the promise simply runs to completion.
  }
}

/** Null when Redis is unavailable or the key is missing/expired. */
export async function readSyncCounter(): Promise<SyncCounter | null> {
  const redis = syncRedis();
  if (!redis) return null;
  try {
    const [epoch, gen, lastChangedAt] = await redis.hmget(counterKey(), "epoch", "gen", "lastChangedAt");
    if (!epoch || gen === null || !lastChangedAt) return null;
    return { epoch, gen, lastChangedAtMs: Number(lastChangedAt) };
  } catch {
    return null;
  }
}

/** After a Postgres answer, recreate a missing counter so the next poll can skip Postgres. */
export async function seedSyncCounter(lastChangedAtMs: number, nowMs: number = Date.now()): Promise<void> {
  const redis = syncRedis();
  if (!redis) return;
  try {
    await redis.eval(SEED_SCRIPT, 1, counterKey(), String(nowMs), String(lastChangedAtMs), String(COUNTER_TTL_SECONDS));
  } catch {
    // Best effort.
  }
}
