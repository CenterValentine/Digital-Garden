import "server-only";

/**
 * Charter-run records in Redis (MCP-APPS-PLAN §5.2). Short-lived by design: a
 * run is resumed or it lapses. Keys carry the database fingerprint
 * (`syncKeyPrefix`), so a dev server on the shared Upstash instance can never
 * read or write a production run. Without Redis every call degrades to "no
 * run" — the charter still runs, it just isn't resumable.
 */

import { logger } from "@/lib/core/logger";
import { getRedisPublisher } from "@/lib/domain/ai/resumable/redis";
import { syncKeyPrefix } from "@/lib/domain/sync/change-counter";
import { parseRun, runKey, runTtlSeconds, type RunRecord } from "./runs-pure";

export async function readRun(userId: string, charterId: string): Promise<RunRecord | null> {
  const redis = getRedisPublisher();
  if (!redis) return null;
  try {
    return parseRun(await redis.get(runKey(syncKeyPrefix(), userId, charterId)));
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:run_read_failed", summary: "reading a charter run failed; treating as none", error });
    return null;
  }
}

/** True when the record was stored. */
export async function saveRun(userId: string, run: RunRecord): Promise<boolean> {
  const redis = getRedisPublisher();
  if (!redis) return false;
  try {
    await redis.set(runKey(syncKeyPrefix(), userId, run.charterId), JSON.stringify(run), "EX", runTtlSeconds(run.status));
    return true;
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:run_save_failed", summary: "saving a charter run failed", error });
    return false;
  }
}

/** Best effort: the closing call must never fail because a bookkeeping key did. */
export async function clearRun(userId: string, charterId: string): Promise<void> {
  const redis = getRedisPublisher();
  if (!redis) return;
  try {
    await redis.del(runKey(syncKeyPrefix(), userId, charterId));
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:run_clear_failed", summary: "clearing a charter run failed", error });
  }
}
