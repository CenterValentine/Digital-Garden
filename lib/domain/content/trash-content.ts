import "server-only";

/**
 * Moving content to the trash — every follow-up a trash must reach, in one place.
 *
 * Extracted from `DELETE /api/content/content/[id]` (2026-12-03) so a Finder "Move to
 * Trash" (FILE-PROVIDER-PLAN, Phase 1b) trashes exactly as the web app does: the item and
 * what it holds at the same instant (restore brings back that instant), the trash-bin
 * entry, the owned side chats and their outputs, a chat's Conversation, orphaned
 * generated/embedded media, workspace tabs, and an n8n flow's webhook. Missing any one of
 * these from a second copy leaves content live that the user just threw away.
 *
 * Framework-free: the caller schedules `markContextDirty([parentId])` after responding.
 */

import { prisma } from "@/lib/database/client";
import { softDeleteIfOrphaned } from "@/lib/domain/content/image-refs";
import { invalidateCachedContent } from "@/lib/domain/content/content-cache";
import { softDeleteConversation } from "@/lib/features/conversations";
import { TRASH_RETENTION_DAYS, trashDescendants } from "@/lib/features/trash";
import { logger, withSpan } from "@/lib/core/logger";
import { OWNER_CONVERSATION } from "@/lib/features/conversations/owner-scope";

export interface TrashContentOutcome {
  error?: { code: "NOT_FOUND" | "FORBIDDEN"; message: string; status: 403 | 404 };
  trashed?: {
    id: string;
    parentId: string | null;
    deletedAt: Date;
    scheduledDeletion: Date;
    /** Descendants trashed with it, at the same instant. */
    descendantIds: string[];
  };
}

export async function trashContent(input: {
  userId: string;
  id: string;
  /** One instant for several trashes that Put Back must restore together. Default: now. */
  at?: Date;
  /**
   * Which surface trashed it, kept on the trash entry's snapshot. The Finder sync API passes
   * "finder": only Finder-trashed content appears in Finder's Trash (FILE-PROVIDER-SYNC-API D10).
   */
  via?: string;
}): Promise<TrashContentOutcome> {
  const { userId, id } = input;

  const existing = await withSpan(
    { layer: "content", name: "payload" },
    { attrs: { content_id: id }, summary: id },
    async (span) => {
      const result = await prisma.contentNode.findUnique({
        where: { id },
        include: {
          children: {
            select: { id: true },
          },
        },
      });
      if (result) {
        span
          .attr("kind", result.contentType)
          .attr("has_children", result.children.length > 0)
          .summary(`${id} ${result.contentType}`);
      } else {
        span.attr("found", false).summary(`${id} not found`);
      }
      return result;
    },
  );

  if (!existing) return { error: { code: "NOT_FOUND", message: "Content not found", status: 404 } };
  if (existing.ownerId !== userId) return { error: { code: "FORBIDDEN", message: "Access denied", status: 403 } };

  // Soft delete (move to trash)
  const now = input.at ?? new Date();
  const scheduledDeletion = new Date(now.getTime() + TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const contentSnapshot = {
    title: existing.title,
    slug: existing.slug,
    parentId: existing.parentId,
    hasChildren: existing.children.length > 0,
    ...(input.via ? { via: input.via } : {}),
  };

  await withSpan(
    { layer: "content", name: "soft_delete" },
    { attrs: { content_id: id }, summary: "trash + 30d schedule" },
    async () => {
      await prisma.$transaction([
        // Mark as deleted
        prisma.contentNode.update({
          where: { id },
          data: {
            deletedAt: now,
            deletedBy: userId,
          },
        }),

        // Trash bin entry — upsert, not create: contentId is unique and a
        // delete→restore→delete cycle used to leave the old row behind,
        // making every re-delete 500 on the constraint ("undeletable"
        // content whose delete silently did nothing).
        prisma.trashBin.upsert({
          where: { contentId: id },
          create: { contentId: id, deletedBy: userId, scheduledDeletion, contentSnapshot },
          update: { deletedBy: userId, deletedAt: now, scheduledDeletion, contentSnapshot },
        }),
      ]);
    },
  );

  // What it holds goes to the trash WITH it, at the same instant
  // (lib/features/trash/subtree.ts). Leaving children live made them
  // unreachable in the tree yet still found by search, MCP and AI reads,
  // and blocked the nightly purge on the parent→child FK. Restore brings
  // back exactly this instant's rows.
  const descendantIds = await withSpan(
    { layer: "content", name: "trash_descendants" },
    { attrs: { content_id: id } },
    async (span) => {
      const ids = await trashDescendants(id, userId, now);
      span.attr("count", ids.length).summary(`${ids.length} descendants`);
      return ids;
    },
  );
  for (const childId of descendantIds) invalidateCachedContent(childId);

  // Drop the cache entry so the next GET observes the soft-delete
  // instead of returning a stale cached copy. The setCachedContent
  // guard for deletedAt prevents re-population from in-flight reads.
  invalidateCachedContent(id);

  // WS6 (Chat Outputs & References): cascade the delete down the ownership
  // chain — a deleted node's owned side chats (and the outputs those chats
  // generated) go with it, and each chat's Conversation is soft-deleted
  // too. Best-effort — a cascade hiccup must never fail the primary delete.
  try {
    await cascadeOwnedDeletes(id, userId, now);
  } catch (error) {
    logger.warn({
      layer: "route",
      event: "content.delete.cascade_failed",
      summary: `WS6 owned-delete cascade failed for ${id}`,
      error,
    });
  }

  // Scrub the node from every workspace's saved pane state + assignments.
  // Stored paneState isn't touched by the soft delete, so without this the
  // workspace snapshot restore resurrects the deleted node's tab in the
  // main panel (and the tab renders as if the content were never deleted).
  try {
    const { removeContentFromWorkspaces } = await import("@/extensions/workplaces/server/service");
    await removeContentFromWorkspaces(userId, id);
  } catch (error) {
    logger.warn({
      layer: "route",
      event: "content.delete.workspace_scrub_failed",
      summary: `failed to scrub ${id} from workspaces`,
      attrs: { content_id: id },
      error,
    });
  }

  // n8n Flows own an engine-side workflow whose production webhook stays
  // live otherwise. Trash = deactivate (restore reactivates; purge tears
  // down fully in lib/features/trash). Best-effort — n8n being down must
  // not block the delete.
  if (existing.contentType === "workflow") {
    try {
      const { deactivateN8nFlowForContent } = await import(
        "@/extensions/workflows/server/engines/n8n/teardown"
      );
      await deactivateN8nFlowForContent(id);
    } catch (error) {
      logger.warn({
        layer: "route",
        event: "content.delete.n8n_deactivate_failed",
        summary: `failed to deactivate n8n workflow for ${id}`,
        attrs: { content_id: id },
        error,
      });
    }
  }

  // Chat nodes are Conversation-backed (ContentNode = shell,
  // Conversation = live data). Deleting the node deletes the chat, so
  // cascade the soft-delete to the backing Conversation — otherwise it
  // lingers in sidebar tabs and the picker. softDeleteConversation also
  // publishes the `conversation.deleted` SSE so open surfaces drop it
  // live.
  if (existing.contentType === "chat") {
    const backing = await prisma.conversation.findFirst({
      where: { ...OWNER_CONVERSATION,
        archivedToContentNodeId: id,
        ownerId: userId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (backing) {
      await softDeleteConversation(userId, backing.id).catch(() => {
        /* best-effort cascade — node delete already succeeded */
      });
    }
  }

  // Cascade generated/referenced media. When a source node is trashed,
  // soft-delete the referenced media it OWNED (generated from it) or
  // EMBEDDED — but only when that media has no other LIVE reference, so a
  // generated image/clip reused in another note or card survives. The
  // source was soft-deleted above, so its own edges no longer count.
  try {
    const [ownedEmbeds, embeddedLinks] = await Promise.all([
      prisma.contentNode.findMany({
        where: { ownedByNoteId: id, role: "referenced", deletedAt: null },
        select: { id: true },
      }),
      prisma.contentLink.findMany({
        where: {
          sourceId: id,
          linkType: { in: ["image-ref", "audio-ref"] },
        },
        select: { targetId: true },
      }),
    ]);
    const candidateIds = new Set<string>([
      ...ownedEmbeds.map((n) => n.id),
      ...embeddedLinks.map((l) => l.targetId),
    ]);
    for (const targetId of candidateIds) {
      await softDeleteIfOrphaned(targetId, userId);
    }
  } catch (cascadeError) {
    logger.warn({
      event: "content.delete.media_cascade_failed",
      summary: "generated-media cascade failed (node soft-delete already done)",
      error: cascadeError,
    });
  }

  return {
    trashed: { id, parentId: existing.parentId, deletedAt: now, scheduledDeletion, descendantIds },
  };
}

/**
 * WS6 (Chat Outputs & References) owned-delete cascade.
 *
 * Breadth-first soft-delete down the `ownedByNoteId` ownership chain from a
 * just-deleted root: its owned side chats, then those chats' generated
 * outputs, etc. Each `chat` node's linked Conversation is soft-deleted too.
 * Depth is shallow in practice (content → side chat → outputs) and bounded to
 * guard against pathological cycles. Only touches EXPLICITLY-owned content
 * (`ownedByNoteId` set) — embedded media (owned via the ContentLink embed
 * graph, no `ownedByNoteId`) is out of scope and handled by its own lifecycle.
 */
async function cascadeOwnedDeletes(rootId: string, userId: string, now: Date): Promise<void> {
  let frontier = [rootId];
  const seen = new Set<string>([rootId]);
  for (let depth = 0; depth < 5 && frontier.length > 0; depth++) {
    const owned = await prisma.contentNode.findMany({
      where: {
        ownedByNoteId: { in: frontier },
        ownerId: userId,
        deletedAt: null,
      },
      select: { id: true, contentType: true },
    });
    const fresh = owned.filter((o) => !seen.has(o.id));
    if (fresh.length === 0) break;
    const ids = fresh.map((o) => o.id);
    for (const id of ids) seen.add(id);

    await prisma.contentNode.updateMany({
      where: { id: { in: ids } },
      data: { deletedAt: now, deletedBy: userId },
    });

    const chatIds = fresh.filter((o) => o.contentType === "chat").map((o) => o.id);
    if (chatIds.length > 0) {
      const convs = await prisma.conversation.findMany({
        where: { ...OWNER_CONVERSATION,
          archivedToContentNodeId: { in: chatIds },
          ownerId: userId,
          deletedAt: null,
        },
        select: { id: true },
      });
      for (const conv of convs) {
        await softDeleteConversation(userId, conv.id).catch(() => null);
      }
    }

    frontier = ids;
  }
}
