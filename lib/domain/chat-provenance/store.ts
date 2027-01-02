import "server-only";

import { logger } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { allowedChatUrl } from "./chat-url-pure";
import { CHAT_VENDORS, type ChatIdentity, type ChatVendor } from "./identity-pure";
import { describeError, isMissingTable, linkWith, MAX_CHATS_PER_ITEM, MAX_OPENS_PER_ITEM, stampWith, type ChatUse } from "./stamp-pure";
import type { ChatLinkRow } from "./view-pure";

export { MAX_CHATS_PER_ITEM } from "./stamp-pure";

/**
 * The private table behind the chat chip (CHAT-PROVENANCE-PLAN, Storage).
 *
 * `ContentChatLink` is per USER and per item, in a table of its own: it is not a
 * `ContentNode` column and not in the note body, and nothing that serialises a
 * note (publish, share, export, AI reads, search) names it, so a leak needs a
 * deliberate join. `pnpm chat-provenance:check` fails the build if any file
 * outside its short allowlist reaches this module or the table, if any egress
 * seam can reach it through imports, if a query here does not name the user, and
 * if anything logs more than an error's class name and code.
 *
 * Two sides. WRITE: the stamp an AI write leaves (P4-1), the pure `stampWith`
 * wrapped in the real client and logger. READ: the owner-only list the chip
 * shows and the clear that removes a link (P4-2), reached only through
 * `app/api/chat-provenance/`.
 */

/**
 * Set once the table is found missing (the migration has not been run in this
 * environment yet), so each AI write does not retry and log a failing query. A
 * restart after the migration clears it.
 */
let tableMissing = false;

/**
 * Record a failure without the error itself: what is logged is its class name
 * and code. A Prisma validation error's message embeds the failing call's
 * arguments, which include the chat link. Callers hand over the already-described
 * name and code (`describeError`, or a stamp outcome), never the error.
 */
function logFailure(event: string, summary: string, details: { errorName?: string; errorCode?: string }): void {
  if (isMissingTable(details.errorCode)) tableMissing = true;
  const attrs = { ...(details.errorName ? { errorName: details.errorName } : {}), ...(details.errorCode ? { errorCode: details.errorCode } : {}) };
  logger.warn({ layer: "ai", event, summary, attrs });
}

const TABLE_MISSING_SUMMARY = "ContentChatLink does not exist here yet; chat provenance is not being recorded (run the migration)";

export interface StampInput {
  userId: string;
  contentId: string;
  identity: ChatIdentity;
  /** The token's display name: a label for "which client", never an identifier. */
  clientName: string;
  use: ChatUse;
}

/**
 * Record that this chat wrote, started or showed this item. Awaited by nobody that matters: it can
 * never fail or slow an MCP call.
 */
export async function stampChatProvenance(input: StampInput): Promise<void> {
  if (tableMissing) return;
  const contentId = normalizeContentId(input.contentId);
  if (!contentId) return;

  const outcome = await stampWith(prisma, { ...input, contentId });
  if (outcome.status === "stamped" || outcome.status === "skipped") return;

  if (outcome.status === "table_missing") {
    logFailure("mcp:chat_provenance_table_missing", TABLE_MISSING_SUMMARY, outcome);
    return;
  }
  logFailure("mcp:chat_provenance_failed", "recording which chat used an item failed", outcome);
}

const asVendor = (value: string): ChatVendor => ((CHAT_VENDORS as readonly string[]).includes(value) ? (value as ChatVendor) : "other");

/**
 * This user's chats for this item, newest first. Keyed by the signed-in user, so
 * a collaborator opening the same note gets an empty list. The address goes out
 * only if it is an allowed private-conversation form, and the hash key never does.
 */
export async function listChatLinks(input: { userId: string; contentId: string }): Promise<ChatLinkRow[]> {
  const contentId = normalizeContentId(input.contentId);
  if (!contentId || tableMissing) return [];
  try {
    const rows = await prisma.contentChatLink.findMany({
      where: { userId: input.userId, contentId },
      orderBy: { lastAt: "desc" },
      take: MAX_CHATS_PER_ITEM + MAX_OPENS_PER_ITEM,
      select: { id: true, vendor: true, url: true, clientName: true, source: true, firstAt: true, lastAt: true },
    });
    return rows.map((row) => ({
      id: row.id,
      vendor: asVendor(row.vendor),
      url: allowedChatUrl(row.url),
      clientName: row.clientName,
      source: row.source,
      firstAt: row.firstAt.toISOString(),
      lastAt: row.lastAt.toISOString(),
    }));
  } catch (error) {
    logFailure("chat_provenance:list_failed", "reading an item's chat links failed", describeError(error));
    return [];
  }
}

/**
 * Remove this user's chat links for this item: one when `id` is given, else all
 * of them. Returns how many went. Never touches anyone else's rows.
 */
export async function clearChatLinks(input: { userId: string; contentId: string; id?: string }): Promise<number> {
  const contentId = normalizeContentId(input.contentId);
  if (!contentId) return 0;
  const rowId = input.id === undefined ? undefined : normalizeContentId(input.id);
  if (input.id !== undefined && !rowId) return 0;
  try {
    const result = await prisma.contentChatLink.deleteMany({
      where: { userId: input.userId, contentId, ...(rowId ? { id: rowId } : {}) },
    });
    return result.count;
  } catch (error) {
    logFailure("chat_provenance:clear_failed", "clearing an item's chat links failed", describeError(error));
    return 0;
  }
}

export type LinkChatResult = "linked" | "refused" | "failed";

/**
 * Attach an address the owner pasted to this item (L2). `linkWith` judges the
 * address against the allowlist before it queries anything, so the caller's own
 * check is a courtesy, not the guard. Reached only through the owner-only
 * endpoint, after it has confirmed the signed-in user owns the item.
 */
export async function linkChatByUrl(input: { userId: string; contentId: string; url: string }): Promise<LinkChatResult> {
  const contentId = normalizeContentId(input.contentId);
  if (!contentId || tableMissing) return "failed";

  const outcome = await linkWith(prisma, { userId: input.userId, contentId, url: input.url });
  if (outcome.status === "linked") return "linked";
  if (outcome.status === "refused") return "refused";
  if (outcome.status === "table_missing") {
    logFailure("chat_provenance:table_missing", TABLE_MISSING_SUMMARY, outcome);
    return "failed";
  }
  logFailure("chat_provenance:link_failed", "linking a pasted chat address failed", outcome);
  return "failed";
}
