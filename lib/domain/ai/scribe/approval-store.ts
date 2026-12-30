import "server-only";

/**
 * Scribe's approvals, kept in Redis on the MCP approval rules
 * (lib/domain/mcp/approvals.ts): one record per exact call, decided only from
 * a signed-in POST to /api/approvals/[id], spent once, gone in 15 minutes.
 *
 * Beside each record sits the call as the SERVER saw it, which is what the
 * card shows. The browser's copy of the arguments is never what is drawn.
 *
 * No Redis, no approvals: nothing can be asked, so nothing that needs asking
 * runs.
 */

import { createHash } from "node:crypto";
import { logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { getRedisPublisher } from "@/lib/domain/ai/resumable/redis";
import { syncKeyPrefix } from "@/lib/domain/sync/change-counter";
import { openApproval, readApproval, spendApproval } from "@/lib/domain/mcp/approvals";
import { APPROVAL_TTL_SECONDS, approvalStatus, type ApprovalStatus } from "@/lib/domain/mcp/approvals-pure";
import { canonicalInput, type ScribeApprovalStore, type ScribeCall } from "./guard";
import { describeScribeCall } from "./describe-call";
import { scribePrincipal } from "./mcp-bridge";
import type { CardReason } from "./tool-risk";
import { OWNER_CONVERSATION } from "@/lib/features/conversations/owner-scope";

export interface ScribeCallCard {
  approvalId: string;
  tool: string;
  title: string;
  lines: string[];
  reason: CardReason;
  status: ApprovalStatus;
}

interface StoredCall extends Omit<ScribeCallCard, "status"> {
  userId: string;
}

function callKey(userId: string, conversationId: string, toolCallId: string): string {
  // Hashed: the id is the model's text and must not shape a key.
  const id = createHash("sha256").update(toolCallId).digest("hex").slice(0, 32);
  return `${syncKeyPrefix()}:scribe-call:${userId}:${conversationId}:${id}`;
}

/** One string, so no rearrangement of the parts can collide. */
function subjectOf(conversationId: string, call: ScribeCall): string[] {
  return [canonicalInput([conversationId, call.toolCallId, call.tool, call.input])];
}

export function scribeApprovalStore(userId: string, conversationId: string, origin: string): ScribeApprovalStore {
  const wanted = (call: ScribeCall) => ({
    userId,
    tokenId: "scribe",
    kind: "scribe-action" as const,
    subject: subjectOf(conversationId, call),
  });

  return {
    async request(call, reason, ungiven) {
      const redis = getRedisPublisher();
      if (!redis) return;
      try {
        const { title, lines } = await describeScribeCall(scribePrincipal({ userId, origin }), call.tool, call.input, ungiven);
        const record = await openApproval({ ...wanted(call), summary: title, lines, client: "Scribe" });
        if (!record) return;
        const stored: StoredCall = { userId, approvalId: record.id, tool: call.tool, title, lines, reason };
        await redis.set(callKey(userId, conversationId, call.toolCallId), JSON.stringify(stored), "EX", APPROVAL_TTL_SECONDS);
      } catch (error) {
        logger.warn({ layer: "ai", event: "scribe:approval_request_failed", summary: "asking for a Scribe approval failed", error });
      }
    },
    async spend(call) {
      return spendApproval(wanted(call));
    },
  };
}

/** The card for one waiting call, or null (spent, expired, or not this user's). */
export async function readScribeCallCard(userId: string, conversationId: string, toolCallId: string): Promise<ScribeCallCard | null> {
  const redis = getRedisPublisher();
  if (!redis) return null;
  const raw = await redis.get(callKey(userId, conversationId, toolCallId));
  if (!raw) return null;
  const stored = JSON.parse(raw) as StoredCall;
  if (stored.userId !== userId) return null;
  const record = await readApproval(stored.approvalId);
  if (!record || record.userId !== userId) return null;
  const { userId: _owner, ...card } = stored;
  return { ...card, status: approvalStatus(record, new Date()) };
}

/** True when approvals can be kept here at all. */
export function approvalsAvailable(): boolean {
  return getRedisPublisher() !== null;
}

/** Conversations are only ever read by their owner. */
export async function ownsScribeSession(userId: string, conversationId: string): Promise<boolean> {
  const found = await prisma.conversation.findFirst({
    where: { ...OWNER_CONVERSATION, id: conversationId, ownerId: userId, kind: "scribe", deletedAt: null },
    select: { id: true },
  });
  return found !== null;
}
