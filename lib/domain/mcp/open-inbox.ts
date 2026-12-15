import "server-only";

/**
 * The open-requests inbox, "AI active" flag and "a garden window is alive"
 * stamp, in Redis (MCP-APPS-PLAN §1.5). Keys carry the database fingerprint
 * (`syncKeyPrefix`), so a dev server on the shared Upstash instance can never
 * touch a production inbox. Nothing here reads Postgres: a page that checks
 * often must not keep the database awake. Without Redis there is no inbox, and
 * every caller degrades to "give the user the link".
 */

import { logger } from "@/lib/core/logger";
import { getRedisPublisher } from "@/lib/domain/ai/resumable/redis";
import { syncKeyPrefix } from "@/lib/domain/sync/change-counter";
import {
  AI_ACTIVE_TTL_SECONDS,
  MAX_PENDING_OPENS,
  OPEN_REQUEST_TTL_SECONDS,
  WINDOW_ALIVE_TTL_SECONDS,
  aiActiveKey,
  inboxKey,
  isOpenRequestLive,
  parseOpenRequest,
  windowAliveKey,
  type OpenRequest,
} from "./open-inbox-pure";

/** Every MCP request marks the user's garden "an AI is working": pages then check quickly. */
export async function markAiActive(userId: string): Promise<void> {
  const redis = getRedisPublisher();
  if (!redis) return;
  try {
    await redis.set(aiActiveKey(syncKeyPrefix(), userId), "1", "EX", AI_ACTIVE_TTL_SECONDS);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:ai_active_failed", summary: "marking an AI active failed", error });
  }
}

export async function isAiActive(userId: string): Promise<boolean> {
  const redis = getRedisPublisher();
  if (!redis) return false;
  try {
    return (await redis.exists(aiActiveKey(syncKeyPrefix(), userId))) === 1;
  } catch {
    return false;
  }
}

/** A garden page checked in: someone could receive a request right now. */
export async function stampWindowAlive(userId: string): Promise<void> {
  const redis = getRedisPublisher();
  if (!redis) return;
  try {
    await redis.set(windowAliveKey(syncKeyPrefix(), userId), "1", "EX", WINDOW_ALIVE_TTL_SECONDS);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:window_alive_failed", summary: "stamping a live garden window failed", error });
  }
}

export async function isWindowAlive(userId: string): Promise<boolean> {
  const redis = getRedisPublisher();
  if (!redis) return false;
  try {
    return (await redis.exists(windowAliveKey(syncKeyPrefix(), userId))) === 1;
  } catch {
    return false;
  }
}

/**
 * One request per note (a second ask for the same note replaces the first),
 * and at most `MAX_PENDING_OPENS` waiting, so an AI can't pile prompts up.
 */
export async function enqueueOpen(userId: string, request: OpenRequest): Promise<"queued" | "full" | "unavailable"> {
  const redis = getRedisPublisher();
  if (!redis) return "unavailable";
  try {
    const key = inboxKey(syncKeyPrefix(), userId);
    const known = (await redis.hexists(key, request.contentId)) === 1;
    if (!known && (await redis.hlen(key)) >= MAX_PENDING_OPENS) return "full";
    await redis.hset(key, request.contentId, JSON.stringify(request));
    await redis.expire(key, OPEN_REQUEST_TTL_SECONDS);
    return "queued";
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:open_enqueue_failed", summary: "queueing an open request failed", error });
    return "unavailable";
  }
}

/**
 * Take what is waiting, once. `HDEL` reports how many fields it removed, so of
 * several pages polling at the same moment each request goes to exactly one.
 * Expired and malformed entries are dropped, never delivered.
 */
export async function claimOpens(userId: string, now: Date = new Date()): Promise<OpenRequest[]> {
  const redis = getRedisPublisher();
  if (!redis) return [];
  try {
    const key = inboxKey(syncKeyPrefix(), userId);
    const entries = await redis.hgetall(key);
    const claimed: OpenRequest[] = [];
    for (const [field, raw] of Object.entries(entries)) {
      const removed = await redis.hdel(key, field);
      if (removed !== 1) continue;
      const request = parseOpenRequest(raw);
      if (request && request.contentId === field && isOpenRequestLive(request, now)) claimed.push(request);
    }
    return claimed;
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:open_claim_failed", summary: "claiming open requests failed", error });
    return [];
  }
}
