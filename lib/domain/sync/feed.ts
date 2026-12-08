import "server-only";

/**
 * The Finder change feed's Postgres side (FILE-PROVIDER-SYNC-API.md D1, D2, D6, D10; layout B).
 *
 * Reads the trigger-maintained ContentSyncState / ContentSyncPurge in sync-position order,
 * then projects each changed node into what Finder shows: a file or folder, plus — for any
 * non-folder that has visible children — the Finder-only `<id>:contents` folder its children
 * report as their parent. Content Finder itself trashed is reported in Finder's Trash (D10).
 * Pure rules live in ./feed-logic so `pnpm sync:check` can test them.
 *
 * `projectNodes` is shared with the write API: a write answers with every item it changed,
 * in exactly the shape the feed would have sent.
 */

import { prisma } from "@/lib/database/client";
import { generatedSizes } from "./sizes";
import {
  FEED_CHUNK_SIZE,
  FEED_TIME_BUDGET_MS,
  FINDER_KINDS,
  FINDER_TRASH_ID,
  HOT_WINDOW_MS,
  TRASHED_VIA_FINDER,
  contentsFolderName,
  contentsId,
  finderName,
  finderPlacement,
  holdsViaContents,
  isFinderKind,
  showsAsFolder,
  isUuid,
  shouldEndPage,
  versionOf,
} from "./feed-logic";

import { readDemoSettings } from "@/extensions/live-demos/lib/demo-settings";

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
  /**
   * Keep everything inside downloaded on the Mac (a toolchain Live Demo: a
   * build needs real files, not placeholders — LIVE-DEMOS-PLAN L2b). Absent = false.
   */
  keepDownloaded?: boolean;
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

export interface Projection {
  items: FeedItem[];
  deletions: string[];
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

/**
 * For each trashed id: the top of what was trashed with it (walk up while the parent was
 * trashed at the same instant), and whether Finder trashed that top (D10).
 */
async function trashOrigins(ids: string[]): Promise<Map<string, { rootId: string; viaFinder: boolean }>> {
  const origins = new Map<string, { rootId: string; viaFinder: boolean }>();
  if (ids.length === 0) return origins;
  const rows = await prisma.$queryRaw<Array<{ start: string; root: string }>>`
    WITH RECURSIVE up AS (
      SELECT n.id AS start, n.id, n."parentId", n."deletedAt", 0 AS depth
      FROM "ContentNode" n
      WHERE n.id = ANY(${ids}::uuid[]) AND n."deletedAt" IS NOT NULL
      UNION ALL
      SELECT up.start, p.id, p."parentId", p."deletedAt", up.depth + 1
      FROM "ContentNode" p JOIN up ON p.id = up."parentId"
      WHERE p."deletedAt" = up."deletedAt" AND up.depth < 100
    )
    SELECT DISTINCT ON (start) start::text AS start, id::text AS root
    FROM up ORDER BY start, depth DESC`;
  const roots = [...new Set(rows.map((r) => r.root))];
  const bins = roots.length
    ? await prisma.trashBin.findMany({ where: { contentId: { in: roots } }, select: { contentId: true, contentSnapshot: true } })
    : [];
  const via = new Map(
    bins.map((b) => [b.contentId, (b.contentSnapshot as { via?: unknown } | null)?.via === TRASHED_VIA_FINDER]),
  );
  for (const row of rows) origins.set(row.start, { rootId: row.root, viaFinder: via.get(row.root) === true });
  return origins;
}

/**
 * What Finder shows for these nodes now. `changedAt` supplies a database's content version
 * (its rows don't touch its payload); missing entries are read from ContentSyncState.
 */
export async function projectNodes(
  scope: FeedScope,
  nodeIds: string[],
  changedAt?: Map<string, Date | null>,
): Promise<Projection> {
  const deletions: string[] = [];
  const ids = [...new Set(nodeIds.filter(isUuid))];
  if (ids.length === 0) return { items: [], deletions };

  const [nodes, inScope, stateRows] = await Promise.all([
    prisma.contentNode.findMany({
      where: { id: { in: ids }, ownerId: scope.ownerId },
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
        demoPayload: { select: { settings: true } },
      },
    }),
    scopedIds(scope),
    changedAt && ids.every((id) => changedAt.has(id))
      ? Promise.resolve([])
      : prisma.contentSyncState.findMany({ where: { contentId: { in: ids } }, select: { contentId: true, changedAt: true } }),
  ]);
  const changedAtById = new Map<string, Date | null>(stateRows.map((r) => [r.contentId, r.changedAt]));
  if (changedAt) for (const [id, at] of changedAt) changedAtById.set(id, at);

  const found = new Set(nodes.map((n) => n.id));
  for (const id of ids) if (!found.has(id)) deletions.push(id, contentsId(id));

  // Parent types decide whether a child reports `<parent>:contents` (layout B); trashed
  // nodes need to know whether Finder trashed them, and which of them top their trash.
  const parentIds = [...new Set(nodes.map((n) => n.parentId).filter((p): p is string => p !== null))];
  const trashedIds = nodes.filter((n) => n.deletedAt !== null).map((n) => n.id);
  const [parents, children, origins] = await Promise.all([
    parentIds.length
      ? prisma.contentNode.findMany({ where: { id: { in: parentIds } }, select: { id: true, contentType: true } })
      : Promise.resolve([]),
    prisma.contentNode.findMany({
      where: { parentId: { in: ids }, role: "primary", contentType: { in: [...FINDER_KINDS] } },
      select: { parentId: true, deletedAt: true },
    }),
    trashOrigins(trashedIds),
  ]);
  const parentType = new Map(parents.map((p) => [p.id, p.contentType as string]));
  const singleRoot = scope.rootIds.length === 1 ? scope.rootIds[0] : null;
  const roots = new Set(scope.rootIds);

  // A holder shows `:contents` when it has children in the same state as itself: live
  // children for a live note, children trashed with it for a note in Finder's Trash.
  const deletedAtOf = new Map(nodes.map((n) => [n.id, n.deletedAt?.getTime() ?? null]));
  const visibleChildren = new Map<string, number>();
  for (const child of children) {
    if (!child.parentId) continue;
    if ((child.deletedAt?.getTime() ?? null) !== deletedAtOf.get(child.parentId)) continue;
    visibleChildren.set(child.parentId, (visibleChildren.get(child.parentId) ?? 0) + 1);
  }

  const finderParent = (node: { id: string; parentId: string | null }): string => {
    const origin = origins.get(node.id);
    if (origin && origin.rootId === node.id) return FINDER_TRASH_ID; // tops its trash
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

  const placements = new Map(
    nodes.map((node) => [
      node.id,
      finderPlacement({
        contentType: node.contentType,
        role: node.role,
        deletedAt: node.deletedAt,
        inScope: inScope === null || inScope.has(node.id),
        trashedViaFinder: origins.get(node.id)?.viaFinder === true,
      }),
    ]),
  );

  const sizes = await generatedSizes(
    nodes
      .filter((n) => !showsAsFolder(n.contentType) && n.contentType !== "file" && placements.get(n.id) !== "gone")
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
    if (placements.get(node.id) === "gone" || !isFinderKind(node.contentType)) {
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
      isFolder: showsAsFolder(kind),
      // A Live Demo reaches the Mac as an ordinary folder; the extension needs no new kind.
      contentType: kind === "demo" ? "folder" : kind,
      contentVersion: showsAsFolder(kind) ? "0" : versionOf(contentDate),
      metadataVersion: versionOf(node.updatedAt),
      size: node.filePayload ? Number(node.filePayload.fileSize) : (sizes.get(node.id) ?? null),
      modifiedAt: (contentDate ?? node.updatedAt).toISOString(),
      ...(kind === "demo" && readDemoSettings(node.demoPayload?.settings).toolchain ? { keepDownloaded: true } : {}),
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

  return { items, deletions: [...new Set(deletions)] };
}

export async function readChangeFeed(
  scope: FeedScope,
  cursorSeq: string,
  nowMs: number,
  budgetMs: number = FEED_TIME_BUDGET_MS,
): Promise<FeedPage> {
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

  // Projected in chunks under a time budget (feed-logic shouldEndPage): each chunk's sizes
  // are cached as it finishes, and a page that runs long ends early with hasMore.
  const startedAtMs = Date.now();
  const items: FeedItem[] = [];
  const deletions: string[] = [];
  let nextSeq = seq;
  let covered = 0;
  while (covered < page.length) {
    const chunk = page.slice(covered, covered + FEED_CHUNK_SIZE);
    for (const entry of chunk) {
      if (entry.purged) deletions.push(entry.id, contentsId(entry.id));
      if (entry.seq > nextSeq) nextSeq = entry.seq;
    }
    const changedAtById = new Map(chunk.filter((e) => !e.purged).map((e) => [e.id, e.changedAt]));
    const projection = await projectNodes(scope, [...changedAtById.keys()], changedAtById);
    items.push(...projection.items);
    deletions.push(...projection.deletions);
    covered += chunk.length;
    const end = shouldEndPage({
      covered,
      total: page.length,
      elapsedMs: Date.now() - startedAtMs,
      budgetMs,
      cursorAdvanced: nextSeq > seq,
    });
    if (end) break;
  }

  return {
    items,
    deletions: [...new Set(deletions)],
    nextSeq: nextSeq.toString(),
    hasMore: merged.length > FEED_PAGE_SIZE || covered < page.length,
    lastChangedAtMs: latest ? latest.changedAt.getTime() : null,
  };
}
