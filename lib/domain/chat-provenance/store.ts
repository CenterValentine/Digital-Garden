import "server-only";

import { logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { chatKeyOf, type ChatIdentity } from "./identity-pure";

/**
 * The private table behind the chat chip (CHAT-PROVENANCE-PLAN, Storage).
 *
 * `ContentChatLink` is per USER and per item, in a table of its own: it is not a
 * `ContentNode` column and not in the note body, and nothing that serialises a
 * note (publish, share, export, AI reads, search) names it, so a leak needs a
 * deliberate join. `pnpm chat-provenance:check` fails the build if any file
 * outside its short allowlist reaches this module or the table.
 *
 * This file is the WRITE side (P4-1). The read side lands with the chip (P4-2).
 */

/** The latest N chats are kept per item per user; older rows are pruned on write. */
export const MAX_CHATS_PER_ITEM = 3;

/**
 * Set once the table is found missing (the migration has not been run in this
 * environment yet), so each AI write does not retry and log a failing query. A
 * restart after the migration clears it.
 */
let tableMissing = false;

function isMissingTable(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "P2021" || code === "P2022";
}

export interface StampInput {
  userId: string;
  contentId: string;
  identity: ChatIdentity;
  /** The token's display name: a label for "which client", never an identifier. */
  clientName: string;
}

/**
 * Record that this chat edited this item (L0, and L1 where the client sent an id
 * the vendor documents a link for). Awaited by nobody that matters: it can never
 * fail or slow an MCP call, so every error is caught and logged.
 */
export async function stampChatProvenance(input: StampInput): Promise<void> {
  if (tableMissing) return;
  const contentId = normalizeContentId(input.contentId);
  if (!contentId) return;
  const { userId, identity } = input;
  const chatKey = chatKeyOf(identity);
  const clientName = input.clientName.slice(0, 80);

  try {
    const now = new Date();
    await prisma.contentChatLink.upsert({
      where: { userId_contentId_vendor_chatKey: { userId, contentId, vendor: identity.vendor, chatKey } },
      create: {
        userId,
        contentId,
        vendor: identity.vendor,
        chatKey,
        url: identity.url,
        clientName,
        source: "mcp-write",
        firstAt: now,
        lastAt: now,
      },
      update: { lastAt: now, clientName, ...(identity.url ? { url: identity.url } : {}) },
    });

    const stale = await prisma.contentChatLink.findMany({
      where: { userId, contentId },
      orderBy: { lastAt: "desc" },
      skip: MAX_CHATS_PER_ITEM,
      select: { id: true },
    });
    if (stale.length > 0) {
      await prisma.contentChatLink.deleteMany({ where: { id: { in: stale.map((row) => row.id) } } });
    }
  } catch (error) {
    if (isMissingTable(error)) {
      tableMissing = true;
      logger.warn({
        layer: "ai",
        event: "mcp:chat_provenance_table_missing",
        summary: "ContentChatLink does not exist here yet; chat provenance is not being recorded (run the migration)",
      });
      return;
    }
    logger.warn({ layer: "ai", event: "mcp:chat_provenance_failed", summary: "recording which chat edited an item failed", error });
  }
}
