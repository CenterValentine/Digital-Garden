import type { PrismaClient } from "@/lib/database/generated/prisma";
import { chatIdOfUrl, classifyChatUrl } from "./chat-url-pure";
import { chatKeyOf, type ChatIdentity } from "./identity-pure";
import { brandOf, OPEN_SOURCE } from "./view-pure";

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

/** The latest N chats that wrote, started or were linked to an item are kept per user; older rows are pruned on write. */
export const MAX_CHATS_PER_ITEM = 3;
/** Chats that only showed the item have their own allowance, so reading a note often can never push out the chat that wrote it. */
export const MAX_OPENS_PER_ITEM = 10;

/** What the chat did with the item; the MCP server's `ItemUse`, which this module cannot be imported by. */
export type ChatUse = "write" | "start" | "open";
const SOURCE: Record<ChatUse, string> = { write: "mcp-write", start: "mcp-start", open: OPEN_SOURCE };

/** The delegate methods the stamp and the paste use, typed from the real client so a schema change breaks the build here. */
export interface ChatLinkDb {
  contentChatLink: Pick<PrismaClient["contentChatLink"], "upsert" | "findMany" | "updateMany" | "deleteMany">;
}

export interface StampRequest {
  userId: string;
  /** Already normalised to a UUID by the caller. */
  contentId: string;
  identity: ChatIdentity;
  /** The token's display name: a label for "which client", never an identifier. */
  clientName: string;
  use: ChatUse;
}

export interface StampOutcome {
  /** "skipped": an app we cannot name only looked at the item, which says nothing worth showing. */
  status: "stamped" | "skipped" | "table_missing" | "failed";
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

/** Keep this user's latest chats of one kind for the item and drop the rest. Keyed by the user, like every query here. */
async function pruneOld(db: ChatLinkDb, userId: string, contentId: string, opens = false): Promise<void> {
  const stale = await db.contentChatLink.findMany({
    where: { userId, contentId, source: opens ? OPEN_SOURCE : { not: OPEN_SOURCE } },
    orderBy: { lastAt: "desc" },
    skip: opens ? MAX_OPENS_PER_ITEM : MAX_CHATS_PER_ITEM,
    select: { id: true },
  });
  if (stale.length > 0) {
    await db.contentChatLink.deleteMany({ where: { userId, id: { in: stale.map((row) => row.id) } } });
  }
}

/**
 * Record that this chat wrote, started or showed this item (L0, and L1 where the
 * client sent an id the vendor documents a link for). Never throws: a provenance
 * write must not be able to fail or slow an MCP call.
 *
 * One chat is one row, and the row says the most the chat did. Showing a note a
 * chat wrote changes neither the claim nor its time ("last written" stays true);
 * writing in a note it had only shown turns the row into a written one, dated from
 * that write. A chat that started the note stays the one that started it.
 */
export async function stampWith(db: ChatLinkDb, request: StampRequest, now: Date = new Date()): Promise<StampOutcome> {
  const { userId, contentId, identity, use } = request;
  const opens = use === "open";
  const chatKey = chatKeyOf(identity);
  const clientName = request.clientName.slice(0, 80);
  if (opens && brandOf({ vendor: identity.vendor, clientName }) === "other") return { status: "skipped" };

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
        source: SOURCE[use],
        firstAt: now,
        lastAt: now,
      },
      update: { ...(opens ? {} : { lastAt: now, clientName }), ...(identity.url ? { url: identity.url } : {}) },
    });
    const thisChat = { userId, contentId, vendor: identity.vendor, chatKey };
    if (opens) {
      await db.contentChatLink.updateMany({ where: { ...thisChat, userId, source: OPEN_SOURCE }, data: { lastAt: now, clientName } });
    } else {
      await db.contentChatLink.updateMany({ where: { ...thisChat, userId, source: { in: [OPEN_SOURCE, "paste"] } }, data: { source: SOURCE[use], firstAt: now } });
    }

    await pruneOld(db, userId, contentId, opens);
    return { status: "stamped" };
  } catch (error) {
    const described = describeError(error);
    return { status: isMissingTable(described.errorCode) ? "table_missing" : "failed", ...described };
  }
}

export interface LinkRequest {
  userId: string;
  /** Already normalised to a UUID by the caller. */
  contentId: string;
  /** What the owner pasted. Judged here against the allowlist, whatever the caller already checked. */
  url: string;
}

export interface LinkOutcome {
  /** "refused": the address is not an allowed private conversation form, and nothing was written. */
  status: "linked" | "refused" | "table_missing" | "failed";
  errorName?: string;
  errorCode?: string;
}

/**
 * Attach a chat address the owner pasted to this item (L2, "Link this chat…").
 *
 * The address is judged against the allowlist FIRST, before any query, so a
 * share link or a lookalike host never reaches the table whatever the caller
 * did. It only ever touches THIS item's rows: it does not spread the address to
 * the item's siblings, because until the ChatGPT and Claude session ids are
 * confirmed as per-conversation, two chats could share a key and one paste would
 * link notes from the other (Codex's thread id is confirmed, and for Codex the
 * paste merges with the row the server already built, by the same key).
 *
 *   - a row for the same chat (same key) learns the address and is touched;
 *   - else the newest row for that app that has no address yet (a "written by"
 *     row the server could not link) learns it;
 *   - else a new row is made, source "paste".
 *
 * Never throws, and never returns the error: see `describeError`.
 */
export async function linkWith(db: ChatLinkDb, request: LinkRequest, now: Date = new Date()): Promise<LinkOutcome> {
  const chat = classifyChatUrl(request.url);
  const chatId = chatIdOfUrl(request.url);
  if (!chat || !chatId) return { status: "refused" };

  const { userId, contentId } = request;
  const identity: ChatIdentity = { vendor: chat.vendor, chatId, url: chat.href };
  const chatKey = chatKeyOf(identity);

  try {
    const sameApp = await db.contentChatLink.findMany({
      where: { userId, contentId, vendor: chat.vendor },
      orderBy: { lastAt: "desc" },
      select: { id: true, chatKey: true, url: true, source: true },
    });
    const sameChat = sameApp.some((row) => row.chatKey === chatKey);
    // The chat the chip leads with is the one being linked: a writer before a chat that only showed the item.
    const bareRows = sameChat ? [] : sameApp.filter((row) => !row.url);
    const bare = bareRows.find((row) => row.source !== OPEN_SOURCE) ?? bareRows[0];

    if (bare) {
      await db.contentChatLink.updateMany({ where: { userId, id: bare.id }, data: { url: chat.href, lastAt: now } });
    } else {
      await db.contentChatLink.upsert({
        where: { userId_contentId_vendor_chatKey: { userId, contentId, vendor: chat.vendor, chatKey } },
        create: { userId, contentId, vendor: chat.vendor, chatKey, url: chat.href, clientName: null, source: "paste", firstAt: now, lastAt: now },
        update: { url: chat.href, lastAt: now },
      });
    }
    await pruneOld(db, userId, contentId);
    return { status: "linked" };
  } catch (error) {
    const described = describeError(error);
    return { status: isMissingTable(described.errorCode) ? "table_missing" : "failed", ...described };
  }
}
