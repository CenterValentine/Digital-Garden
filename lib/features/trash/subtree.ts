/**
 * Trash works on SUBTREES, not rows (2026-12-02).
 *
 * Deleting an item used to soft-delete only its own row. Its children stayed
 * live but unreachable in the tree: hidden there, yet still returned by
 * search, MCP and AI reads (every read filters `deletedAt` on the row itself).
 * And because `Hierarchy` is `onDelete: NoAction`, the nightly purge's single
 * `deleteMany` failed outright on any expired parent with a live child, so
 * the trash stopped emptying for everyone (prod 2026-12-02: 463 rows past the
 * window, the oldest from 2026-01-24).
 *
 * The rule now:
 *  - **Trash** stamps the item AND every live descendant with the same
 *    `deletedAt` instant. The shared instant is what "deleted together" means.
 *  - **Restore** clears exactly the rows carrying the item's instant. A child
 *    the user trashed separately before keeps its own (different) instant and
 *    stays in the trash.
 *  - **Purge** deletes the whole subtree in ONE statement (Postgres checks a
 *    NO ACTION foreign key at the end of the statement, so parent and children
 *    go together), and deletes object-storage blobs only AFTER the rows are
 *    gone. A failed row delete must never leave a restorable row whose blob is
 *    already deleted.
 *
 * Nesting is no longer folder-only (notes hold content too), which is why this
 * is keyed on `parentId`, never on content type.
 */

import "server-only";
import { prisma } from "@/lib/database/client";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { logger } from "@/lib/core/logger";

/** A runaway (corrupt, cyclic) chain must not hang a request. */
const MAX_SUBTREE_ROWS = 20_000;

export interface SubtreeRow {
  id: string;
  parentId: string | null;
  ownerId: string;
  contentType: string;
  deletedAt: Date | null;
}

/**
 * The root and every descendant by `parentId`, whatever their `deletedAt`.
 * `UNION` (not `UNION ALL`) de-duplicates, so a corrupt cycle terminates.
 */
export async function collectSubtree(rootId: string): Promise<SubtreeRow[]> {
  return prisma.$queryRaw<SubtreeRow[]>`
    WITH RECURSIVE sub AS (
      SELECT id FROM "ContentNode" WHERE id = ${rootId}::uuid
      UNION
      SELECT c.id FROM "ContentNode" c JOIN sub s ON c."parentId" = s.id
    )
    SELECT n.id, n."parentId", n."ownerId", n."contentType"::text AS "contentType", n."deletedAt"
    FROM sub JOIN "ContentNode" n ON n.id = sub.id
    LIMIT ${MAX_SUBTREE_ROWS}
  `;
}

/**
 * Soft-delete every LIVE descendant of `rootId` with the root's own instant.
 * The caller stamps the root itself (it owns the TrashBin entry). Returns the
 * ids it stamped, so the caller can drop cache entries.
 */
export async function trashDescendants(
  rootId: string,
  userId: string,
  at: Date,
): Promise<string[]> {
  const rows = await collectSubtree(rootId);
  const ids = rows
    .filter((row) => row.id !== rootId && row.deletedAt === null && row.ownerId === userId)
    .map((row) => row.id);
  if (ids.length === 0) return [];
  await prisma.contentNode.updateMany({
    where: { id: { in: ids }, deletedAt: null },
    data: { deletedAt: at, deletedBy: userId },
  });
  return ids;
}

/**
 * Restore the descendants that were trashed WITH the root: the rows whose
 * `deletedAt` is exactly the root's instant. Returns how many came back.
 */
export async function restoreDescendants(rootId: string, at: Date): Promise<number> {
  const rows = await collectSubtree(rootId);
  const ids = rows
    .filter((row) => row.id !== rootId && row.deletedAt?.getTime() === at.getTime())
    .map((row) => row.id);
  if (ids.length === 0) return 0;
  const { count } = await prisma.contentNode.updateMany({
    where: { id: { in: ids }, deletedAt: at },
    data: { deletedAt: null, deletedBy: null },
  });
  return count;
}

/**
 * Permanently delete `rootId` and everything under it. Order matters:
 *  1. n8n teardown reads WorkflowPayload, so it runs before the rows go;
 *  2. the rows go in ONE statement (the parent→child FK is NO ACTION);
 *  3. blobs go last: if step 2 throws, nothing in storage was touched.
 * Returns the number of rows deleted.
 */
export async function hardDeleteSubtree(rootId: string): Promise<number> {
  const rows = await collectSubtree(rootId);
  if (rows.length === 0) return 0;
  const ids = rows.map((row) => row.id);

  for (const row of rows) {
    if (row.contentType !== "workflow") continue;
    try {
      const { teardownN8nFlowForContent } = await import(
        "@/extensions/workflows/server/engines/n8n/teardown"
      );
      await teardownN8nFlowForContent(row.id, row.ownerId);
    } catch (error) {
      logger.warn({
        layer: "route",
        event: "trash.purge.workflow_teardown_failed",
        summary: `failed n8n teardown for ${row.id}`,
        error,
      });
    }
  }

  const blobs = await prisma.filePayload.findMany({
    where: { contentId: { in: ids } },
    select: { storageKey: true, content: { select: { ownerId: true } } },
  });

  const { count } = await prisma.contentNode.deleteMany({ where: { id: { in: ids } } });

  const keysByOwner = new Map<string, string[]>();
  for (const blob of blobs) {
    if (!blob.storageKey) continue;
    const ownerId = blob.content.ownerId;
    const list = keysByOwner.get(ownerId) ?? [];
    list.push(blob.storageKey);
    keysByOwner.set(ownerId, list);
  }
  for (const [ownerId, keys] of keysByOwner) {
    let provider;
    try {
      provider = await getUserStorageProvider(ownerId);
    } catch {
      continue; // no storage configured — nothing to clean
    }
    for (const key of keys) {
      try {
        await provider.deleteFile(key);
      } catch (error) {
        logger.warn({
          layer: "storage",
          event: "trash.purge.content_blob_failed",
          summary: `failed to delete content blob ${key}`,
          error,
        });
      }
    }
  }
  return count;
}

/**
 * Of a set of trashed rows, the ones that are the TOP of what was deleted
 * together: a row whose parent was trashed at the same instant is listed
 * under that parent, not on its own.
 */
export function trashRoots<T extends { id: string; parentId: string | null; deletedAt: Date | null }>(
  rows: readonly T[],
  lookupParent: (parentId: string) => { deletedAt: Date | null } | undefined,
): T[] {
  return rows.filter((row) => {
    if (!row.parentId || !row.deletedAt) return true;
    const parent = lookupParent(row.parentId);
    return !(parent?.deletedAt && parent.deletedAt.getTime() === row.deletedAt.getTime());
  });
}
