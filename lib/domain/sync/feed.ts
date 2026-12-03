import "server-only";

/**
 * The Finder change feed's Postgres side (FILE-PROVIDER-SYNC-API.md D1, D2, D6; layout B).
 *
 * Reads the trigger-maintained ContentSyncState / ContentSyncPurge in sync-position order,
 * then projects each changed node into what Finder shows: a file or folder, plus — for any
 * non-folder that has visible children — the Finder-only `<id>:contents` folder its children
 * report as their parent. Pure rules live in ./feed-logic so `pnpm sync:check` can test them.
 */

import { prisma } from "@/lib/database/client";
import { generatedSizes } from "./sizes";
import {
  FINDER_KINDS,
  HOT_WINDOW_MS,
  contentsFolderName,
  contentsId,
  finderName,
  holdsViaContents,
  isFinderKind,
  isUuid,
  isVisibleInFinder,
  versionOf,
} from "./feed-logic";

export const FEED_PAGE_SIZE = 500;
/** The domain root as the extension knows it. */
export const FINDER_ROOT_ID = "root";

export interface FeedItem {
  id: string;
  parentId: string;
  name: string;
  isFolder: boolean;
  contentType: string;
  contentVersion: string;
  metadataVersion: string;
  size: number | null;
  modifiedAt: string;
  /** Set only on a `<id>:contents` folder: the node it belongs to. */
  pairedNoteId?: string;
}

export interface FeedPage {
  items: FeedItem[];
  /** Ids Finder should drop: trashed, hidden, out of scope, purged — each with its `:contents`. */
  deletions: string[];
  /** The highest sync position this page covered, as a decimal string. */
  nextSeq: string;
  hasMore: boolean;
  /** The owner's most recent change, for `quietFor` when the counter is missing. */
  lastChangedAtMs: number | null;
}

/** How a token's `rootIds` shape Finder (layout B gap 13). */
export interface FeedScope {
  ownerId: string;
  /** Validated UUIDs. Empty = the whole garden. One = that node IS the domain root. */
  rootIds: string[];
}

/** Every node under the token's roots (inclusive), or null for "the whole garden". */
async function scopedIds(scope: FeedScope): Promise<Set<string> | null> {
  if (scope.rootIds.length === 0) return null;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE tree AS (
      SELECT id FROM "ContentNode"
      WHERE id = ANY(${scope.rootIds}::uuid[]) AND "ownerId" = ${scope.ownerId}::uuid
      UNION
      SELECT child.id FROM "ContentNode" child JOIN tree ON child."parentId" = tree.id
    )
    SELECT id::text AS id FROM tree`;
  return new Set(rows.map((r) => r.id));
}

export function validRootIds(rootIds: readonly string[]): string[] {
  return rootIds.filter(isUuid);
}

export async function readChangeFeed(scope: FeedScope, cursorSeq: string, nowMs: number): Promise<FeedPage> {
  const seq = BigInt(cursorSeq);
  const hotSince = new Date(nowMs - HOT_WINDOW_MS);

  const [states, purges, latest] = await Promise.all([
    // Rows past the cursor, plus anything changed in the hot window: a transaction that
    // took its sequence number before the cursor's but committed after it (D1 late commits).
    prisma.contentSyncState.findMany({
      where: { ownerId: scope.ownerId, OR: [{ syncSeq: { gt: seq } }, { changedAt: { gte: hotSince } }] },
      orderBy: { syncSeq: "asc" },
      take: FEED_PAGE_SIZE + 1,
      select: { contentId: true, syncSeq: true, changedAt: true },
    }),
    prisma.contentSyncPurge.findMany({
      where: { ownerId: scope.ownerId, syncSeq: { gt: seq } },
      orderBy: { syncSeq: "asc" },
      take: FEED_PAGE_SIZE + 1,
      select: { contentId: true, syncSeq: true },
    }),
    prisma.contentSyncState.findFirst({
      where: { ownerId: scope.ownerId },
      orderBy: { syncSeq: "desc" },
      select: { changedAt: true },
    }),
  ]);

  // One ordered page across both sources.
  const merged = [
    ...states.map((s) => ({ id: s.contentId, seq: s.syncSeq, purged: false, changedAt: s.changedAt })),
    ...purges.map((p) => ({ id: p.contentId, seq: p.syncSeq, purged: true, changedAt: null as Date | null })),
  ].sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));
  const page = merged.slice(0, FEED_PAGE_SIZE);
  const hasMore = merged.length > FEED_PAGE_SIZE;
  const nextSeq = page.reduce((max, entry) => (entry.seq > max ? entry.seq : max), seq);

  const deletions: string[] = [];
  for (const entry of page.filter((e) => e.purged)) deletions.push(entry.id, contentsId(entry.id));

  const changedAtById = new Map(page.filter((e) => !e.purged).map((e) => [e.id, e.changedAt]));
  const nodeIds = [...changedAtById.keys()];
  const [nodes, inScope] = await Promise.all([
    prisma.contentNode.findMany({
      where: { id: { in: nodeIds }, ownerId: scope.ownerId },
      select: {
        id: true,
        parentId: true,
        title: true,
        contentType: true,
        role: true,
        deletedAt: true,
        updatedAt: true,
        notePayload: { select: { updatedAt: true, tiptapJson: true } },
        filePayload: { select: { updatedAt: true, fileSize: true, fileExtension: true } },
        htmlPayload: { select: { updatedAt: true, html: true } },
        codePayload: { select: { updatedAt: true, language: true, code: true } },
        externalPayload: { select: { updatedAt: true, url: true } },
      },
    }),
    scopedIds(scope),
  ]);

  const found = new Set(nodes.map((n) => n.id));
  for (const id of nodeIds) if (!found.has(id)) deletions.push(id, contentsId(id));

  // Parent types decide whether a child reports `<parent>:contents` (layout B).
  const parentIds = [...new Set(nodes.map((n) => n.parentId).filter((p): p is string => p !== null))];
  const [parents, childCounts] = await Promise.all([
    parentIds.length
      ? prisma.contentNode.findMany({ where: { id: { in: parentIds } }, select: { id: true, contentType: true } })
      : Promise.resolve([]),
    nodeIds.length
      ? prisma.contentNode.groupBy({
          by: ["parentId"],
          where: { parentId: { in: nodeIds }, deletedAt: null, role: "primary", contentType: { in: [...FINDER_KINDS] } },
          _count: { _all: true },
        })
      : Promise.resolve([]),
  ]);
  const parentType = new Map(parents.map((p) => [p.id, p.contentType as string]));
  const visibleChildren = new Map(childCounts.map((c) => [c.parentId, c._count._all]));
  const singleRoot = scope.rootIds.length === 1 ? scope.rootIds[0] : null;
  const roots = new Set(scope.rootIds);

  const finderParent = (node: { id: string; parentId: string | null }): string => {
    if (node.parentId === null) return FINDER_ROOT_ID;
    if (singleRoot && node.parentId === singleRoot) return FINDER_ROOT_ID;
    if (!singleRoot && roots.has(node.id)) return FINDER_ROOT_ID;
    const type = parentType.get(node.parentId);
    return type && holdsViaContents(type) ? contentsId(node.parentId) : node.parentId;
  };

  // Exact sizes for generated files: a placeholder size truncates a first read (./sizes).
  const contentDateOf = (node: (typeof nodes)[number]) =>
    node.contentType === "data"
      ? changedAtById.get(node.id)
      : node.notePayload?.updatedAt ??
        node.htmlPayload?.updatedAt ??
        node.codePayload?.updatedAt ??
        node.externalPayload?.updatedAt ??
        null;
  const sizes = await generatedSizes(
    nodes
      .filter((n) => n.contentType !== "folder" && n.contentType !== "file" && isFinderKind(n.contentType) && n.deletedAt === null)
      .map((n) => ({
        id: n.id,
        ownerId: scope.ownerId,
        contentType: n.contentType,
        contentVersion: versionOf(contentDateOf(n)),
        tiptapJson: n.notePayload?.tiptapJson,
        html: n.htmlPayload?.html,
        code: n.codePayload?.code,
        url: n.externalPayload?.url,
      })),
  );

  const items: FeedItem[] = [];
  for (const node of nodes) {
    if (singleRoot && node.id === singleRoot) continue; // the domain root itself (gap 13)
    const visible = isVisibleInFinder({
      contentType: node.contentType,
      role: node.role,
      deletedAt: node.deletedAt,
      inScope: inScope === null || inScope.has(node.id),
    });
    if (!visible || !isFinderKind(node.contentType)) {
      deletions.push(node.id, contentsId(node.id));
      continue;
    }
    const kind = node.contentType;
    const name = finderName({
      title: node.title,
      contentType: kind,
      fileExtension: node.filePayload?.fileExtension,
      language: node.codePayload?.language,
    });
    const payloadUpdatedAt =
      node.notePayload?.updatedAt ??
      node.filePayload?.updatedAt ??
      node.htmlPayload?.updatedAt ??
      node.codePayload?.updatedAt ??
      node.externalPayload?.updatedAt ??
      null;
    // A database's rows don't touch its payload row; its sync position moves instead.
    const contentDate = kind === "data" ? changedAtById.get(node.id) : payloadUpdatedAt;
    const parentId = finderParent(node);
    items.push({
      id: node.id,
      parentId,
      name,
      isFolder: kind === "folder",
      contentType: kind,
      contentVersion: kind === "folder" ? "0" : versionOf(contentDate),
      metadataVersion: versionOf(node.updatedAt),
      size: node.filePayload ? Number(node.filePayload.fileSize) : (sizes.get(node.id) ?? null),
      modifiedAt: (contentDate ?? node.updatedAt).toISOString(),
    });
    if (holdsViaContents(kind)) {
      if ((visibleChildren.get(node.id) ?? 0) > 0) {
        items.push({
          id: contentsId(node.id),
          parentId,
          name: contentsFolderName(name),
          isFolder: true,
          contentType: "folder",
          contentVersion: "0",
          metadataVersion: versionOf(node.updatedAt),
          size: null,
          modifiedAt: node.updatedAt.toISOString(),
          pairedNoteId: node.id,
        });
      } else {
        // No children on the server. A Mac that showed this folder keeps it (sticky per Mac).
        deletions.push(contentsId(node.id));
      }
    }
  }

  return {
    items,
    deletions: [...new Set(deletions)],
    nextSeq: nextSeq.toString(),
    hasMore,
    lastChangedAtMs: latest ? latest.changedAt.getTime() : null,
  };
}
