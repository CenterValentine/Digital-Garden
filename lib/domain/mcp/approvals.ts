import "server-only";

/**
 * Approval records in Redis (MCP-APPS-PLAN §3.1). Keys carry the database
 * fingerprint (`syncKeyPrefix`), so a dev server on the shared Upstash
 * instance can never read, decide or spend a production approval. Without
 * Redis nothing can be asked: callers get `unavailable` and fall back to what
 * they did before approvals existed.
 */

import { logger } from "@/lib/core/logger";
import { getRedisPublisher } from "@/lib/domain/ai/resumable/redis";
import { syncKeyPrefix } from "@/lib/domain/sync/change-counter";
import {
  APPROVAL_TTL_SECONDS,
  approvalIndexKey,
  approvalKey,
  buildApproval,
  checkConsume,
  decideApproval,
  newApprovalId,
  parseApproval,
  remainingSeconds,
  subjectHash,
  type ApprovalKind,
  type ApprovalRecord,
  type ApprovalWanted,
  type DecisionRefusal,
} from "./approvals-pure";

export async function readApproval(id: string): Promise<ApprovalRecord | null> {
  const redis = getRedisPublisher();
  if (!redis) return null;
  try {
    return parseApproval(await redis.get(approvalKey(syncKeyPrefix(), id)));
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:approval_read_failed", summary: "reading an approval failed; treating as none", error });
    return null;
  }
}

async function findApproval(wanted: ApprovalWanted): Promise<ApprovalRecord | null> {
  const redis = getRedisPublisher();
  if (!redis) return null;
  const id = await redis.get(approvalIndexKey(syncKeyPrefix(), wanted));
  return id ? readApproval(id) : null;
}

/**
 * Spend an approved record. `DEL` reports how many keys it removed, so of any
 * number of simultaneous callers exactly one gets 1 — the single-use rule
 * does not depend on a read-then-write.
 */
async function consumeApproval(record: ApprovalRecord, wanted: ApprovalWanted): Promise<boolean> {
  const redis = getRedisPublisher();
  if (!redis) return false;
  try {
    const removed = await redis.del(approvalKey(syncKeyPrefix(), record.id));
    await redis.del(approvalIndexKey(syncKeyPrefix(), wanted)).catch(() => 0);
    return removed === 1;
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:approval_consume_failed", summary: "spending an approval failed", error });
    return false;
  }
}

async function discardApproval(record: ApprovalRecord, wanted: ApprovalWanted): Promise<void> {
  const redis = getRedisPublisher();
  if (!redis) return;
  try {
    await redis.del(approvalKey(syncKeyPrefix(), record.id));
    await redis.del(approvalIndexKey(syncKeyPrefix(), wanted));
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:approval_discard_failed", summary: "discarding an approval failed", error });
  }
}

export interface ApprovalAsk {
  /**
   * approved — the user said yes and the approval is now spent (proceed);
   * pending — waiting on the user (`record` has the link's id);
   * declined — the user said no (the record is gone);
   * unavailable — approvals can't be kept here (no Redis, or it failed).
   */
  state: "approved" | "pending" | "declined" | "unavailable";
  record?: ApprovalRecord;
}

export interface AskInput {
  userId: string;
  tokenId: string;
  kind: ApprovalKind;
  /** Exactly what is being asked about; an agent's retry must produce the same set. */
  subject: readonly string[];
  summary: string;
  lines?: readonly string[];
  reason?: string;
  client?: string;
  openId?: string;
}

/**
 * Open a request without ever spending one: for a caller whose ask and run are
 * separate moments (Scribe). Returns the request already waiting for this
 * exact subject, or a new one. Null when approvals can't be kept here.
 */
export async function openApproval(input: AskInput, now: Date = new Date()): Promise<ApprovalRecord | null> {
  const redis = getRedisPublisher();
  if (!redis) return null;
  const wanted = wantedFrom(input);
  try {
    const existing = await findApproval(wanted);
    if (existing && checkConsume(existing, wanted, now) === "pending") return existing;
    return await createApproval(input, wanted, now);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:approval_open_failed", summary: "opening an approval failed", error });
    return null;
  }
}

/**
 * Spend an approval that is already given, and only that. True exactly once;
 * false for pending, declined, expired, missing, or no store at all.
 */
export async function spendApproval(input: Pick<AskInput, "userId" | "tokenId" | "kind" | "subject">, now: Date = new Date()): Promise<boolean> {
  const wanted = wantedFrom(input);
  try {
    const existing = await findApproval(wanted);
    if (!existing || checkConsume(existing, wanted, now) !== "ok") return false;
    return await consumeApproval(existing, wanted);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:approval_spend_failed", summary: "spending an approval failed", error });
    return false;
  }
}

function wantedFrom(input: Pick<AskInput, "userId" | "tokenId" | "kind" | "subject">): ApprovalWanted {
  return { userId: input.userId, tokenId: input.tokenId, kind: input.kind, subjectHash: subjectHash(input.kind, input.subject) };
}

async function createApproval(input: AskInput, wanted: ApprovalWanted, now: Date): Promise<ApprovalRecord | null> {
  const redis = getRedisPublisher();
  if (!redis) return null;
  const record = buildApproval({ ...input, id: newApprovalId() }, now);
  const prefix = syncKeyPrefix();
  await redis.set(approvalKey(prefix, record.id), JSON.stringify(record), "EX", APPROVAL_TTL_SECONDS);
  await redis.set(approvalIndexKey(prefix, wanted), record.id, "EX", APPROVAL_TTL_SECONDS);
  return record;
}

/**
 * One call for a tool that needs a human: spends an approval that is already
 * given, reports one that is still waiting (the SAME link, not a new record on
 * every retry), or opens a new request.
 */
export async function askForApproval(input: AskInput, now: Date = new Date()): Promise<ApprovalAsk> {
  const redis = getRedisPublisher();
  if (!redis) return { state: "unavailable" };
  const wanted = wantedFrom(input);
  try {
    const existing = await findApproval(wanted);
    if (existing) {
      const verdict = checkConsume(existing, wanted, now);
      if (verdict === "ok" && (await consumeApproval(existing, wanted))) return { state: "approved", record: existing };
      if (verdict === "declined") {
        await discardApproval(existing, wanted);
        return { state: "declined", record: existing };
      }
      if (verdict === "pending") return { state: "pending", record: existing };
      // expired, mismatched, or lost a race to spend it: ask afresh.
    }
    const record = await createApproval(input, wanted, now);
    return record ? { state: "pending", record } : { state: "unavailable" };
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:approval_ask_failed", summary: "asking for an approval failed", error });
    return { state: "unavailable" };
  }
}

export interface DecisionResult {
  record?: ApprovalRecord;
  refusal?: DecisionRefusal | "missing" | "unavailable";
}

/**
 * The person's decision, from the signed-in page. A missing record and
 * someone else's record are the same answer to the caller ("not yours"
 * wording), so the endpoint can't be used to probe which ids exist.
 */
export async function decideApprovalById(id: string, actorUserId: string, decision: "approve" | "decline", now: Date = new Date()): Promise<DecisionResult> {
  const redis = getRedisPublisher();
  if (!redis) return { refusal: "unavailable" };
  const record = await readApproval(id);
  if (!record) return { refusal: "missing" };
  const outcome = decideApproval(record, decision, actorUserId, now);
  if (!outcome.record) return { refusal: outcome.refusal };
  try {
    await redis.set(approvalKey(syncKeyPrefix(), id), JSON.stringify(outcome.record), "EX", remainingSeconds(outcome.record, now));
    return { record: outcome.record };
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:approval_decide_failed", summary: "saving an approval decision failed", error });
    return { refusal: "unavailable" };
  }
}
