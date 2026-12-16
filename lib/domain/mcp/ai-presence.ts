import "server-only";

/**
 * An AI's presence on a note, in Redis (MCP-APPS-PLAN §10.1; rules in
 * `ai-presence-pure.ts`). Written when an MCP tool touches an item, read by the
 * presence route that tabs already poll, so no new request exists.
 *
 * Redis and never Postgres: a row per MCP call would wake the database for a
 * fact that expires in two minutes. Without Redis there is simply no AI
 * presence, and nothing else changes. Nothing here may fail a tool call or the
 * presence poll, so both functions swallow errors and say so in the log.
 */

import { logger } from "@/lib/core/logger";
import { getRedisPublisher } from "@/lib/domain/ai/resumable/redis";
import { syncKeyPrefix } from "@/lib/domain/sync/change-counter";
import {
  AI_PRESENCE_TTL_SECONDS,
  aiPresenceKey,
  buildAiPresence,
  clientField,
  freshAiPresence,
  parseAiPresence,
  type AiPresence,
  type AiPresenceAction,
  type AiPresenceView,
} from "./ai-presence-pure";

/** Note that `client` is working with `contentId` for `userId`. Fire and forget. */
export async function recordAiPresence(input: {
  userId: string;
  contentId: string;
  client: string;
  action: AiPresenceAction;
}): Promise<void> {
  const redis = getRedisPublisher();
  if (!redis) return;
  const key = aiPresenceKey(syncKeyPrefix(), input.userId, input.contentId);
  if (!key) return;
  try {
    const record = buildAiPresence({ client: input.client, action: input.action }, new Date());
    await redis.hset(key, clientField(record.client), JSON.stringify(record));
    await redis.expire(key, AI_PRESENCE_TTL_SECONDS);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:ai_presence_write_failed", summary: "recording an AI's presence failed", error });
  }
}

/**
 * The AI chips for these notes, for ONE person: the keys are built from the
 * signed-in user's id, so nobody else's AI activity can be listed.
 */
export async function readAiPresence(userId: string, contentIds: string[]): Promise<Record<string, AiPresenceView[]>> {
  const out: Record<string, AiPresenceView[]> = {};
  const redis = getRedisPublisher();
  if (!redis || contentIds.length === 0) return out;
  try {
    const prefix = syncKeyPrefix();
    const asked = contentIds
      .map((contentId) => ({ contentId, key: aiPresenceKey(prefix, userId, contentId) }))
      .filter((entry): entry is { contentId: string; key: string } => entry.key !== null);
    if (asked.length === 0) return out;
    const pipeline = redis.pipeline();
    for (const { key } of asked) pipeline.hgetall(key);
    const replies = (await pipeline.exec()) ?? [];
    const now = new Date();
    asked.forEach(({ contentId }, index) => {
      const [error, hash] = replies[index] ?? [null, null];
      if (error || !hash || typeof hash !== "object") return;
      const records = Object.values(hash as Record<string, string>)
        .map((raw) => parseAiPresence(raw))
        .filter((record): record is AiPresence => record !== null);
      const fresh = freshAiPresence(records, now);
      if (fresh.length > 0) out[contentId] = fresh;
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:ai_presence_read_failed", summary: "reading AI presence failed", error });
    return {};
  }
  return out;
}
