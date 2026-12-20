import "server-only";

import { logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import type { ChatIdentity } from "./identity-pure";
import { stampWith } from "./stamp-pure";

export { MAX_CHATS_PER_ITEM } from "./stamp-pure";

/**
 * The private table behind the chat chip (CHAT-PROVENANCE-PLAN, Storage).
 *
 * `ContentChatLink` is per USER and per item, in a table of its own: it is not a
 * `ContentNode` column and not in the note body, and nothing that serialises a
 * note (publish, share, export, AI reads, search) names it, so a leak needs a
 * deliberate join. `pnpm chat-provenance:check` fails the build if any file
 * outside its short allowlist reaches this module or the table, if any egress
 * seam can reach it through imports, and if the writer logs anything but an
 * error's class name and code.
 *
 * This file is the WRITE side (P4-1), wiring the real client and logger around
 * the pure `stampWith`. The read side lands with the chip (P4-2).
 */

/**
 * Set once the table is found missing (the migration has not been run in this
 * environment yet), so each AI write does not retry and log a failing query. A
 * restart after the migration clears it.
 */
let tableMissing = false;

export interface StampInput {
  userId: string;
  contentId: string;
  identity: ChatIdentity;
  /** The token's display name: a label for "which client", never an identifier. */
  clientName: string;
}

/**
 * Record that this chat edited this item. Awaited by nobody that matters: it can
 * never fail or slow an MCP call.
 *
 * What is logged on a failure is the outcome's error NAME and CODE and nothing
 * else. Never the error itself: a Prisma validation error's message embeds the
 * failing call's arguments, which include the chat link.
 */
export async function stampChatProvenance(input: StampInput): Promise<void> {
  if (tableMissing) return;
  const contentId = normalizeContentId(input.contentId);
  if (!contentId) return;

  const outcome = await stampWith(prisma, { ...input, contentId });
  if (outcome.status === "stamped") return;

  const attrs = {
    ...(outcome.errorName ? { errorName: outcome.errorName } : {}),
    ...(outcome.errorCode ? { errorCode: outcome.errorCode } : {}),
  };
  if (outcome.status === "table_missing") {
    tableMissing = true;
    logger.warn({
      layer: "ai",
      event: "mcp:chat_provenance_table_missing",
      summary: "ContentChatLink does not exist here yet; chat provenance is not being recorded (run the migration)",
      attrs,
    });
    return;
  }
  logger.warn({ layer: "ai", event: "mcp:chat_provenance_failed", summary: "recording which chat edited an item failed", attrs });
}
