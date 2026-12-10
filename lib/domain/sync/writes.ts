import "server-only";
import { isSyncFloorName } from "@/extensions/live-demos/lib/sync-rules";

/**
 * Finder's writes to the garden (FILE-PROVIDER-SYNC-API D10, Phase 1b).
 *
 * Every action delegates to the rule set the web app uses — move-content, rename-content,
 * trash-content, lib/features/trash — so Finder can never file, name or delete content in
 * a way the tree couldn't. This module only translates Finder's vocabulary (Finder ids,
 * `:contents` folders, names with extensions, Finder's Trash) into those calls, and answers
 * with every item the write changed, in feed shape.
 */

import { prisma } from "@/lib/database/client";
import { LAST_POSITION, moveContent } from "@/lib/domain/content/move-content";
import { renameContent } from "@/lib/domain/content/rename-content";
import { trashContent } from "@/lib/domain/content/trash-content";
import { purgeTrashItem, restoreTrashItem } from "@/lib/features/trash";
import { logger } from "@/lib/core/logger";
import { FINDER_ROOT_ID, projectNodes, type FeedItem, type FeedScope } from "./feed";
import { bumpTreeSignal } from "./tree-signal";
import {
  FINDER_KINDS,
  FINDER_TRASH_ID,
  TRASHED_VIA_FINDER,
  contentsId,
  isUuid,
  noteIdOfContents,
  titleForRename,
} from "./feed-logic";

export interface ItemChange {
  /** The item's new Finder name (with extension), when Finder renamed it. */
  name?: string;
  /** The Finder id of the new parent: `root`, a UUID, `<uuid>:contents`, or `trash`. */
  parentId?: string;
  /** true = Move to Trash, false = Put Back. */
  trashed?: boolean;
  /** The metadata version Finder's change was based on. Logged, not enforced (D10). */
  baseMetadataVersion?: string;
}

export interface WriteError {
  code: "BAD_REQUEST" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT";
  message: string;
  status: 400 | 403 | 404 | 409;
}

/** Flat on purpose (tsconfig is not strict). `item` is the requested id after the write. */
export interface WriteOutcome {
  error?: WriteError;
  item?: FeedItem | null;
  items?: FeedItem[];
  deletions?: string[];
}

const fail = (code: WriteError["code"], message: string, status: WriteError["status"]): WriteOutcome => ({
  error: { code, message, status },
});

export async function inScope(scope: FeedScope, id: string): Promise<boolean> {
  if (scope.rootIds.length === 0) return true;
  const rows = await prisma.$queryRaw<Array<{ hit: boolean }>>`
    WITH RECURSIVE up AS (
      SELECT id, "parentId" FROM "ContentNode" WHERE id = ${id}::uuid AND "ownerId" = ${scope.ownerId}::uuid
      UNION
      SELECT p.id, p."parentId" FROM "ContentNode" p JOIN up ON p.id = up."parentId"
    )
    SELECT EXISTS (SELECT 1 FROM up WHERE id = ANY(${scope.rootIds}::uuid[])) AS hit`;
  return rows[0]?.hit === true;
}

/**
 * A Finder parent id → the parent to store. `undefined` = not a valid destination.
 * The domain root is the garden's root, or the token's single root (gap 13).
 */
export function storedParent(scope: FeedScope, finderParentId: string): string | null | undefined {
  if (finderParentId === FINDER_ROOT_ID) {
    if (scope.rootIds.length === 0) return null;
    if (scope.rootIds.length === 1) return scope.rootIds[0];
    return undefined; // several roots: Finder's root is a view, not a place to store
  }
  const noteId = noteIdOfContents(finderParentId);
  if (noteId) return noteId;
  return isUuid(finderParentId) ? finderParentId : undefined;
}

/** Live (or, with `trashedAt`, trashed-at-that-instant) children Finder shows inside a holder. */
async function finderChildren(ownerId: string, holderId: string, trashedAt: Date | null) {
  return prisma.contentNode.findMany({
    where: {
      ownerId,
      parentId: holderId,
      role: "primary",
      contentType: { in: [...FINDER_KINDS] },
      deletedAt: trashedAt,
    },
    select: { id: true },
  });
}

/** Every successful write ends here: tell the web app's tree, then answer Finder. */
export async function answer(scope: FeedScope, requestedId: string, touched: Iterable<string | null | undefined>): Promise<WriteOutcome> {
  await bumpTreeSignal(scope.ownerId);
  const ids = [...new Set([...touched].filter((id): id is string => typeof id === "string" && isUuid(id)))];
  const projection = await projectNodes(scope, ids);
  return {
    item: projection.items.find((i) => i.id === requestedId) ?? null,
    items: projection.items,
    deletions: projection.deletions,
  };
}

/** PATCH: trash ↔ Put Back, then move, then rename (D10). */
export async function applyItemChange(scope: FeedScope, finderId: string, change: ItemChange): Promise<WriteOutcome> {
  const contentsOf = noteIdOfContents(finderId);
  const id = contentsOf ?? finderId;
  if (!isUuid(id)) return fail("BAD_REQUEST", "Not a content id", 400);

  const node = await prisma.contentNode.findFirst({
    where: { id, ownerId: scope.ownerId },
    select: { id: true, parentId: true, title: true, contentType: true, deletedAt: true, filePayload: { select: { fileExtension: true } }, codePayload: { select: { language: true } } },
  });
  if (!node || !(await inScope(scope, id))) return fail("NOT_FOUND", "Content not found", 404);

  if (change.baseMetadataVersion) {
    logger.info({
      layer: "content",
      event: "sync.write.base_version",
      summary: `write to ${finderId} based on metadata ${change.baseMetadataVersion}`,
      attrs: { content_id: id },
    });
  }

  const touched = new Set<string | null>([id, node.parentId]);
  // A move to Finder's Trash arrives as a parent change on some paths; it means "trash".
  const wantsTrash = change.trashed === true || change.parentId === FINDER_TRASH_ID;
  const targetFinderParent = change.parentId === FINDER_TRASH_ID ? undefined : change.parentId;

  // ── Trash ↔ Put Back ───────────────────────────────────────────────────────
  if (wantsTrash) {
    if (contentsOf) {
      // Trashing a `:contents` folder trashes what the note holds, at ONE instant, so Put
      // Back restores exactly that set. The note itself stays.
      const at = new Date();
      for (const child of await finderChildren(scope.ownerId, id, null)) {
        await trashContent({ userId: scope.ownerId, id: child.id, at, via: TRASHED_VIA_FINDER });
        touched.add(child.id);
      }
    } else if (node.deletedAt === null) {
      const outcome = await trashContent({ userId: scope.ownerId, id, via: TRASHED_VIA_FINDER });
      if (outcome.error) return fail(outcome.error.status === 403 ? "FORBIDDEN" : "NOT_FOUND", outcome.error.message, outcome.error.status);
      for (const descendant of outcome.trashed?.descendantIds ?? []) touched.add(descendant);
    }
  } else if (change.trashed === false || (node.deletedAt !== null && targetFinderParent !== undefined)) {
    if (contentsOf) {
      const latest = await prisma.contentNode.findFirst({
        where: { ownerId: scope.ownerId, parentId: id, deletedAt: { not: null } },
        orderBy: { deletedAt: "desc" },
        select: { deletedAt: true },
      });
      if (latest?.deletedAt) {
        for (const child of await finderChildren(scope.ownerId, id, latest.deletedAt)) {
          await restoreTrashItem(scope.ownerId, "content", child.id);
          touched.add(child.id);
        }
      }
    } else if (node.deletedAt !== null) {
      await restoreTrashItem(scope.ownerId, "content", id);
      const descendants = await prisma.contentNode.findMany({
        where: { ownerId: scope.ownerId, parentId: id },
        select: { id: true },
      });
      for (const d of descendants) touched.add(d.id);
    }
  }

  // ── Move ───────────────────────────────────────────────────────────────────
  if (targetFinderParent !== undefined && !wantsTrash) {
    const target = storedParent(scope, targetFinderParent);
    if (target === undefined) return fail("BAD_REQUEST", "Not a place content can be stored", 400);
    if (target !== null && !(await inScope(scope, target))) return fail("NOT_FOUND", "Destination not found", 404);
    const current = await prisma.contentNode.findUnique({ where: { id }, select: { parentId: true } });
    if (current && current.parentId !== target) {
      const moved = await moveContent({ userId: scope.ownerId, contentId: id, targetParentId: target, index: LAST_POSITION });
      if (moved.error) {
        return fail(moved.error.status === 403 ? "FORBIDDEN" : moved.error.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", moved.error.message, moved.error.status);
      }
      touched.add(current.parentId);
      touched.add(target);
    }
  }

  // ── Rename ─────────────────────────────────────────────────────────────────
  if (typeof change.name === "string") {
    const title = titleForRename(
      change.name,
      {
        title: node.title,
        contentType: node.contentType as (typeof FINDER_KINDS)[number],
        fileExtension: node.filePayload?.fileExtension,
        language: node.codePayload?.language,
      },
      { contentsFolder: contentsOf !== null },
    );
    // The floor (LIVE-DEMOS-PLAN §14.4): an item can't be renamed INTO a name
    // that never syncs (node_modules…), or the floor could be sidestepped.
    if (title !== null && isSyncFloorName(title)) {
      return fail("BAD_REQUEST", `"${title}" is a name Digital Garden never syncs`, 400);
    }
    if (title !== null) {
      const renamed = await renameContent({ userId: scope.ownerId, id, title });
      if (renamed.error) {
        return fail(renamed.error.status === 403 ? "FORBIDDEN" : renamed.error.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", renamed.error.message, renamed.error.status);
      }
    }
  }

  return answer(scope, finderId, touched);
}

/**
 * DELETE: permanent — but only for content in Finder's Trash. A live item is trashed
 * instead: Finder's "Delete Immediately" must not skip the 30-day net (D10). Content the
 * web app trashed is never in Finder's Trash, so it is never purged from here.
 */
export async function deleteItem(scope: FeedScope, finderId: string): Promise<WriteOutcome> {
  const contentsOf = noteIdOfContents(finderId);
  const id = contentsOf ?? finderId;
  if (!isUuid(id)) return fail("BAD_REQUEST", "Not a content id", 400);

  const node = await prisma.contentNode.findFirst({
    where: { id, ownerId: scope.ownerId },
    select: { id: true, parentId: true, deletedAt: true },
  });
  // Already gone: deleting it again is a success, so Finder stops asking.
  if (!node) return { item: null, items: [], deletions: [finderId, contentsId(id)] };
  if (!(await inScope(scope, id))) return fail("NOT_FOUND", "Content not found", 404);

  if (contentsOf) {
    const live = await finderChildren(scope.ownerId, id, null);
    if (live.length > 0) return applyItemChange(scope, finderId, { trashed: true });
    const latest = await prisma.contentNode.findFirst({
      where: { ownerId: scope.ownerId, parentId: id, deletedAt: { not: null } },
      orderBy: { deletedAt: "desc" },
      select: { deletedAt: true },
    });
    if (latest?.deletedAt) {
      for (const child of await finderChildren(scope.ownerId, id, latest.deletedAt)) {
        if (await trashedViaFinder(child.id)) await purgeTrashItem(scope.ownerId, "content", child.id);
      }
    }
    return answer(scope, finderId, [id]);
  }

  if (node.deletedAt === null) return applyItemChange(scope, finderId, { trashed: true });
  if (await trashedViaFinder(id)) await purgeTrashItem(scope.ownerId, "content", id);
  const outcome = await answer(scope, finderId, [node.parentId]);
  return { ...outcome, deletions: [...new Set([...(outcome.deletions ?? []), finderId, contentsId(id)])] };
}

async function trashedViaFinder(id: string): Promise<boolean> {
  const bin = await prisma.trashBin.findUnique({ where: { contentId: id }, select: { contentSnapshot: true } });
  return (bin?.contentSnapshot as { via?: unknown } | null)?.via === TRASHED_VIA_FINDER;
}
