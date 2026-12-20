/**
 * Trash service — soft-deleted items + 30-day TTL purge.
 *
 * Surfaces what's already soft-deleted (Conversations + ContentNodes carry
 * `deletedAt`), supports restore + delete-now, and provides the daily-cron
 * purge that hard-deletes anything past the retention window and cleans up
 * its object-storage blobs.
 *
 * Chat attachments are R2 blobs referenced by message file parts; their
 * storage keys are stashed in each file part's `providerMetadata.app.key`
 * (set at send time), so purge can delete them deterministically.
 */

import "server-only";
import { prisma } from "@/lib/database/client";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { logger } from "@/lib/core/logger";
import { hardDeleteSubtree, restoreDescendants, trashRoots } from "./subtree";
import { OWNER_CONVERSATION } from "@/lib/features/conversations/owner-scope";

/** Days a soft-deleted item is retained before the cron hard-deletes it. */
export const TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type TrashItemKind = "chat" | "content";

export interface TrashItem {
  kind: TrashItemKind;
  id: string;
  title: string | null;
  /** Content node type (note/file/chat/…); null for conversations. */
  contentType: string | null;
  deletedAt: string;
  /** Whole days until auto-purge (0 = purges on the next cron run). */
  daysLeft: number;
  /** Content only: how many items were trashed together with this one. */
  containedCount?: number;
}

function daysLeft(deletedAt: Date): number {
  const elapsed = Date.now() - deletedAt.getTime();
  return Math.max(0, TRASH_RETENTION_DAYS - Math.floor(elapsed / DAY_MS));
}

/** List the user's soft-deleted chats + content, newest-deleted first. */
export async function listTrash(userId: string): Promise<TrashItem[]> {
  const [chats, content] = await Promise.all([
    prisma.conversation.findMany({
      where: { ...OWNER_CONVERSATION, ownerId: userId, deletedAt: { not: null } },
      select: { id: true, title: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
    }),
    prisma.contentNode.findMany({
      where: { ownerId: userId, deletedAt: { not: null } },
      select: { id: true, parentId: true, title: true, contentType: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
    }),
  ]);

  // Rows trashed WITH a parent are listed under it, not on their own: one
  // entry per delete the user made, carrying how much went with it.
  const byId = new Map(content.map((n) => [n.id, n]));
  const roots = trashRoots(content, (parentId) => byId.get(parentId));
  const rootIds = new Set(roots.map((n) => n.id));
  const containedCount = new Map<string, number>();
  for (const row of content) {
    if (rootIds.has(row.id)) continue;
    // Walk up through same-instant parents to the listed root.
    let cursor = row;
    for (let hop = 0; hop < 256 && !rootIds.has(cursor.id); hop++) {
      const parent = cursor.parentId ? byId.get(cursor.parentId) : undefined;
      if (!parent) break;
      cursor = parent;
    }
    if (rootIds.has(cursor.id)) {
      containedCount.set(cursor.id, (containedCount.get(cursor.id) ?? 0) + 1);
    }
  }

  const items: TrashItem[] = [
    ...chats.map((c) => ({
      kind: "chat" as const,
      id: c.id,
      title: c.title,
      contentType: null,
      deletedAt: c.deletedAt!.toISOString(),
      daysLeft: daysLeft(c.deletedAt!),
    })),
    ...roots.map((n) => ({
      kind: "content" as const,
      id: n.id,
      title: n.title,
      contentType: n.contentType,
      deletedAt: n.deletedAt!.toISOString(),
      daysLeft: daysLeft(n.deletedAt!),
      containedCount: containedCount.get(n.id) ?? 0,
    })),
  ];
  items.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  return items;
}

/** Restore a soft-deleted item (clear `deletedAt`). Ownership-gated. */
export async function restoreTrashItem(
  userId: string,
  kind: TrashItemKind,
  id: string,
): Promise<boolean> {
  if (kind === "chat") {
    const { count } = await prisma.conversation.updateMany({
      where: { ...OWNER_CONVERSATION, id, ownerId: userId, deletedAt: { not: null } },
      data: { deletedAt: null },
    });
    return count > 0;
  }
  const node = await prisma.contentNode.findFirst({
    where: { id, ownerId: userId, deletedAt: { not: null } },
    select: { id: true, contentType: true, deletedAt: true },
  });
  if (!node) return false;
  // What was trashed WITH this item (same instant) comes back with it —
  // before the root, so the root never reappears with an empty inside.
  if (node.deletedAt) await restoreDescendants(id, node.deletedAt);
  await prisma.$transaction([
    prisma.contentNode.update({
      where: { id },
      data: { deletedAt: null, deletedBy: null },
    }),
    // Clear the trash entry — contentId is unique on TrashBin, and a leftover
    // row made every future delete of a restored node 500 on the constraint.
    prisma.trashBin.deleteMany({ where: { contentId: id } }),
  ]);
  if (node.contentType === "workflow") {
    // n8n Flows were deactivated engine-side on trash; bring the webhook back.
    const { reactivateN8nFlowForContent } = await import(
      "@/extensions/workflows/server/engines/n8n/teardown"
    );
    await reactivateN8nFlowForContent(id).catch(() => undefined);
  }
  return true;
}

/** Permanently delete a single soft-deleted item now. Ownership-gated. */
export async function purgeTrashItem(
  userId: string,
  kind: TrashItemKind,
  id: string,
): Promise<boolean> {
  if (kind === "chat") {
    const conv = await prisma.conversation.findFirst({
      where: { ...OWNER_CONVERSATION, id, ownerId: userId, deletedAt: { not: null } },
      select: { id: true },
    });
    if (!conv) return false;
    await purgeConversationBlobs(userId, id);
    await prisma.conversation.delete({ where: { id } });
    return true;
  }
  const node = await prisma.contentNode.findFirst({
    where: { id, ownerId: userId, deletedAt: { not: null } },
    select: { id: true },
  });
  if (!node) return false;
  // The whole subtree, in one statement, blobs last (subtree.ts). The old
  // single-row delete failed on the parent→child FK for anything holding
  // content, and never removed a file's blob at all.
  await hardDeleteSubtree(id);
  return true;
}

/**
 * Cron entry: hard-delete everything past the retention window across all
 * users, cleaning up chat-attachment blobs first. Returns purge counts.
 */
export async function purgeExpiredTrash(): Promise<{
  chats: number;
  content: number;
}> {
  const cutoff = new Date(Date.now() - TRASH_RETENTION_DAYS * DAY_MS);

  const expiredChats = await prisma.conversation.findMany({
    where: { ...OWNER_CONVERSATION, deletedAt: { lt: cutoff } },
    select: { id: true, ownerId: true },
  });
  for (const c of expiredChats) {
    try {
      await purgeConversationBlobs(c.ownerId, c.id);
      await prisma.conversation.delete({ where: { id: c.id } });
    } catch (error) {
      logger.warn({
        layer: "ai",
        event: "trash.purge.chat_failed",
        summary: `failed to purge conversation ${c.id}`,
        error,
      });
    }
  }

  // Content: purge per SUBTREE (subtree.ts). The old single deleteMany
  // failed on the parent→child FK whenever an expired parent still had a
  // live child, so nothing was purged for anyone — and it deleted blobs
  // BEFORE that failing delete, leaving restorable rows with no file behind
  // them. Each expired root goes in its own statement with its own catch:
  // one stuck subtree can no longer stall the rest.
  const expiredContentNodes = await prisma.contentNode.findMany({
    where: { deletedAt: { lt: cutoff } },
    select: { id: true, parentId: true },
  });
  const expiredIds = new Set(expiredContentNodes.map((n) => n.id));
  // A row whose parent is ALSO expired goes with that parent's subtree.
  const expiredRoots = expiredContentNodes.filter(
    (n) => !n.parentId || !expiredIds.has(n.parentId),
  );
  let purgedContent = 0;
  for (const root of expiredRoots) {
    try {
      purgedContent += await hardDeleteSubtree(root.id);
    } catch (error) {
      logger.warn({
        layer: "route",
        event: "trash.purge.subtree_failed",
        summary: `failed to purge subtree ${root.id}`,
        error,
      });
    }
  }
  const expiredContent = { count: purgedContent };

  // Finder sync's purge log keeps 90 days (FILE-PROVIDER-SYNC-API.md D2): a sync cursor
  // older than 85 days is refused (410) and the Mac re-enumerates, so nothing older is
  // ever read.
  await prisma.contentSyncPurge.deleteMany({
    where: { purgedAt: { lt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } },
  });

  // Workbenches (folder-derived sub-workspaces) whose backing folder was just
  // hard-deleted. The FK is SetNull, so those rows survive the cascade with a
  // null viewRootContentId — and a workbench without a folder is dead by
  // definition, since createWorkbench always sets one. Soft delete only
  // ARCHIVES them, so a trash restore can bring the layout back; this is the
  // point of no return, where the content itself is gone.
  let purgedWorkbenches = 0;
  try {
    const { count } = await prisma.contentWorkspace.deleteMany({
      where: { parentWorkspaceId: { not: null }, viewRootContentId: null },
    });
    purgedWorkbenches = count;
  } catch (error) {
    logger.warn({
      layer: "route",
      event: "trash.purge.workbench_failed",
      summary: "failed to purge orphaned workbenches",
      error,
    });
  }

  logger.info({
    layer: "ai",
    event: "trash.purge.expired",
    summary: `purged ${expiredChats.length} chats + ${expiredContent.count} content nodes + ${purgedWorkbenches} workbenches`,
    attrs: {
      chats: expiredChats.length,
      content: expiredContent.count,
      workbenches: purgedWorkbenches,
    },
  });

  return { chats: expiredChats.length, content: expiredContent.count };
}

/**
 * Delete a conversation's attachment blobs from object storage. Best-effort:
 * walks message file parts for `providerMetadata.app.key` and removes each.
 */
async function purgeConversationBlobs(
  ownerId: string,
  conversationId: string,
): Promise<void> {
  const messages = await prisma.conversationMessage.findMany({
    where: { conversationId },
    select: { parts: true },
  });

  const keys = new Set<string>();
  for (const m of messages) {
    if (!Array.isArray(m.parts)) continue;
    for (const part of m.parts as Array<Record<string, unknown>>) {
      if (part?.type !== "file") continue;
      const meta = part.providerMetadata as
        | { app?: { key?: unknown } }
        | undefined;
      const key = meta?.app?.key;
      if (typeof key === "string" && key.length > 0) keys.add(key);
    }
  }
  if (keys.size === 0) return;

  let provider;
  try {
    provider = await getUserStorageProvider(ownerId);
  } catch {
    return; // no storage configured — nothing to clean
  }
  for (const key of keys) {
    try {
      await provider.deleteFile(key);
    } catch (error) {
      logger.warn({
        layer: "storage",
        event: "trash.purge.blob_failed",
        summary: `failed to delete attachment blob ${key}`,
        error,
      });
    }
  }
}
