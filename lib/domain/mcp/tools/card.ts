import "server-only";

/**
 * What the note card needs from the database (MCP-APPS-PLAN §2): the facts it
 * prints, and the card's "is it still there?" check. Titles and trails only —
 * never body text — and only for items inside the token's reach.
 */

import { prisma } from "@/lib/database/client";
import { PAYLOAD_STAMP_SELECT, contentUpdatedAt } from "@/lib/domain/content/content-updated-at";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { cardPath, cardTitle, MAX_PATH_SEGMENTS, type CardFacts } from "../cards/note-card";
import type { McpScope } from "../jurisdiction";
import { ok, type McpToolResult } from "../results";

/**
 * Four ancestors, nearest first: MAX_PATH_SEGMENTS (3) are shown and the
 * fourth only says the trail was cut. A literal select, not a recursive
 * builder, so Prisma's types stay honest.
 */
const PARENT_CHAIN = {
  select: {
    title: true,
    parent: {
      select: {
        title: true,
        parent: { select: { title: true, parent: { select: { title: true, parent: { select: { id: true } } } } } },
      },
    },
  },
} as const;
const PARENT_DEPTH = MAX_PATH_SEGMENTS + 1;

interface ParentChain {
  title?: string;
  parent?: ParentChain | null;
}

/** Nearest parent first; `truncated` when there were more than the card shows. */
function walk(parent: ParentChain | null | undefined): { titles: string[]; truncated: boolean } {
  const titles: string[] = [];
  let cur = parent;
  for (let i = 0; cur && i < PARENT_DEPTH; i += 1) {
    if (typeof cur.title === "string") titles.push(cur.title);
    cur = cur.parent;
  }
  return { titles, truncated: titles.length >= PARENT_DEPTH && !!cur };
}

/** The card's facts for ONE item in reach, or null (not the owner's, trashed, out of scope). */
export async function cardFacts(scope: McpScope, rawId: unknown): Promise<CardFacts | null> {
  const id = normalizeContentId(rawId);
  if (!id || !(await scope.nodeInScope(id))) return null;
  const node = await prisma.contentNode.findFirst({
    where: { id, ownerId: scope.userId, deletedAt: null },
    select: {
      id: true,
      title: true,
      contentType: true,
      updatedAt: true,
      parent: PARENT_CHAIN,
      ...PAYLOAD_STAMP_SELECT,
    },
  });
  if (!node) return null;
  const { titles, truncated } = walk(node.parent);
  return {
    id: node.id,
    type: node.contentType,
    title: cardTitle(node.title),
    path: cardPath(titles, truncated),
    updatedAt: contentUpdatedAt(node).toISOString(),
  };
}

/**
 * `garden_item_status`: still there / in the trash / gone. A trashed item is
 * reported only to the token that could reach it while it was alive — judged
 * by its parent, since the scope map holds live nodes only. Anything else is
 * "gone", with no title: a card must not reveal what a token can't reach.
 */
export async function itemStatus(scope: McpScope, args: { id: string }): Promise<McpToolResult> {
  const id = normalizeContentId(args.id);
  if (!id) return ok("Not available.", { state: "gone" });

  const facts = await cardFacts(scope, id);
  if (facts) return ok(`${facts.title} is in the garden.`, { state: "ok", title: facts.title, path: facts.path });

  const trashed = await prisma.contentNode.findFirst({
    where: { id, ownerId: scope.userId, deletedAt: { not: null } },
    select: { title: true, parentId: true },
  });
  if (trashed) {
    const reachable = scope.wholeGarden || scope.rootIds.includes(id) || (!!trashed.parentId && (await scope.nodeInScope(trashed.parentId)));
    if (reachable) return ok(`${cardTitle(trashed.title)} is in the trash.`, { state: "trashed", title: cardTitle(trashed.title) });
  }
  return ok("Not available.", { state: "gone" });
}
