import type { PrismaClient } from "@/lib/database/generated/prisma";
import { chatKeyOf, type ChatIdentity } from "./identity-pure";

/**
 * The write side of the chat chip, free of the database client and the logger so
 * `pnpm chat-provenance:check` can run it against a recording fake and put a
 * canary through it (CHAT-PROVENANCE-PLAN, leak gate). `store.ts` wires the real
 * client and the real logger around it.
 *
 * Two rules live here because a test can pin them and a review cannot:
 *   1. It touches `contentChatLink` and nothing else, and every query is keyed by
 *      the user, so one person's chat link can never be read, kept or deleted
 *      through another's.
 *   2. It hands back an OUTCOME, never an error. A Prisma validation error's
 *      message embeds the arguments of the failing call, and the arguments hold
 *      the chat link. The logger writes `error.message`, so passing the error on
 *      would put the link in the logs. The outcome carries the error's class
 *      name and Prisma code only.
 */

/** The latest N chats are kept per item per user; older rows are pruned on write. */
export const MAX_CHATS_PER_ITEM = 3;

/** The three delegate methods the stamp uses, typed from the real client so a schema change breaks the build here. */
export interface ChatLinkDb {
  contentChatLink: Pick<PrismaClient["contentChatLink"], "upsert" | "findMany" | "deleteMany">;
}

export interface StampRequest {
  userId: string;
  /** Already normalised to a UUID by the caller. */
  contentId: string;
  identity: ChatIdentity;
  /** The token's display name: a label for "which client", never an identifier. */
  clientName: string;
}

export interface StampOutcome {
  status: "stamped" | "table_missing" | "failed";
  /** The error's class name (e.g. `PrismaClientValidationError`). Never its message. */
  errorName?: string;
  /** A Prisma error code such as `P2021`, when the error carries one. */
  errorCode?: string;
}

const PRISMA_CODE = /^P\d{4}$/;
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9_]{0,59}$/;

/** Prisma's "table / column does not exist": the migration has not been run in this environment. */
export function isMissingTable(code: string | undefined): boolean {
  return code === "P2021" || code === "P2022";
}

/** The safe part of an unknown thrown value: a name and a code, nothing a caller could have put a link in. */
export function describeError(error: unknown): { errorName?: string; errorCode?: string } {
  const raw = error as { name?: unknown; code?: unknown } | null | undefined;
  const errorName = typeof raw?.name === "string" && ERROR_NAME.test(raw.name) ? raw.name : undefined;
  const errorCode = typeof raw?.code === "string" && PRISMA_CODE.test(raw.code) ? raw.code : undefined;
  return { errorName, errorCode };
}

/**
 * Record that this chat edited this item (L0, and L1 where the client sent an id
 * the vendor documents a link for). Never throws: a provenance write must not be
 * able to fail or slow an MCP call.
 */
export async function stampWith(db: ChatLinkDb, request: StampRequest, now: Date = new Date()): Promise<StampOutcome> {
  const { userId, contentId, identity } = request;
  const chatKey = chatKeyOf(identity);
  const clientName = request.clientName.slice(0, 80);

  try {
    await db.contentChatLink.upsert({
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

    const stale = await db.contentChatLink.findMany({
      where: { userId, contentId },
      orderBy: { lastAt: "desc" },
      skip: MAX_CHATS_PER_ITEM,
      select: { id: true },
    });
    if (stale.length > 0) {
      await db.contentChatLink.deleteMany({ where: { userId, id: { in: stale.map((row) => row.id) } } });
    }
    return { status: "stamped" };
  } catch (error) {
    const described = describeError(error);
    return { status: isMissingTable(described.errorCode) ? "table_missing" : "failed", ...described };
  }
}
