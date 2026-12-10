import "server-only";

/**
 * Renaming content — the title rules and the mirrors a rename must reach.
 *
 * Extracted from `PATCH /api/content/content/[id]` (2026-12-03) so a rename from Finder
 * (FILE-PROVIDER-PLAN, Phase 1b) behaves like a rename in the tree: same validation, a
 * fresh slug, and the title carried into the places that keep their own copy of it — a
 * promoted row's primary cell and a chat's backing Conversation.
 *
 * Not here: the Google Drive rename of a Drive-backed file. It calls an internal route
 * with the browser's cookie, so it stays in the web route; a Finder rename of such a file
 * leaves the Drive copy's name behind (recorded in FILE-PROVIDER-PLAN, 1b).
 */

import { prisma } from "@/lib/database/client";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { publishConversationEvent } from "@/lib/features/conversations/events";
import { logger } from "@/lib/core/logger";
import { OWNER_CONVERSATION } from "@/lib/features/conversations/owner-scope";

export const MAX_TITLE_LENGTH = 255;

/** The reason a title is refused, or null when it is acceptable. */
export function titleProblem(title: unknown): string | null {
  if (typeof title !== "string" || title.trim().length === 0) return "Title cannot be empty";
  if (title.length > MAX_TITLE_LENGTH) return `Title must be ${MAX_TITLE_LENGTH} characters or less`;
  return null;
}

/**
 * Carry a changed title into the copies other tables keep. Best-effort: a failure here is
 * logged and never undoes the rename itself.
 */
export async function mirrorRenamedTitle(input: {
  id: string;
  userId: string;
  contentType: string;
  title: string;
}): Promise<void> {
  const { id, userId, contentType, title } = input;

  // Two-way title sync for promoted rows (owner report, 2026-08-28):
  // a page rename from ANY surface — tree, tab, the AI's rename tool,
  // Finder — flows back into the row's primary cell, mirroring the
  // cell→node direction writeCells already handles. The grid's poller
  // picks the cell change up within one tick.
  try {
    const { syncNodeTitleToRow } = await import("@/lib/domain/data/server/promotion");
    await syncNodeTitleToRow(id, title);
  } catch (error) {
    logger.warn({
      layer: "route",
      event: "content.rename.row_sync_failed",
      summary: `failed to mirror title into promoted row cell for ${id}`,
      attrs: { content_id: id },
      error,
    });
  }

  // Chat-content title cascade. A chat lives in TWO tables: ContentNode
  // (what the file tree / tab read) and Conversation (what ChatViewer
  // reads via useConversationBinding). Mirror the title to the backing
  // Conversation, then publish `conversation.updated` so any open
  // ChatViewer instance refreshes via SSE.
  if (contentType !== "chat") return;
  try {
    const backing = await prisma.conversation.findFirst({
      where: { ...OWNER_CONVERSATION,
        archivedToContentNodeId: id,
        ownerId: userId,
        deletedAt: null,
      },
      select: { id: true },
    });
    if (backing) {
      await prisma.conversation.update({
        where: { id: backing.id },
        data: { title },
      });
      publishConversationEvent(userId, {
        type: "conversation.updated",
        conversationId: backing.id,
        title,
        at: new Date().toISOString(),
      });
    }
  } catch (error) {
    logger.warn({
      layer: "route",
      event: "content.rename.conversation_sync_failed",
      summary: `failed to mirror title to backing Conversation for ${id}`,
      attrs: { content_id: id },
      error,
    });
  }
}

export interface RenameContentOutcome {
  /** Set when the rename was refused. `status` is the HTTP status to answer with. */
  error?: { code: "VALIDATION_ERROR" | "NOT_FOUND" | "FORBIDDEN"; message: string; status: 400 | 403 | 404 };
  renamed?: { id: string; title: string; slug: string; changed: boolean };
}

/**
 * Rename one item the user owns: validate, write title + slug, mirror. A rename to the
 * current title is a successful no-op.
 */
export async function renameContent(input: {
  userId: string;
  id: string;
  title: string;
}): Promise<RenameContentOutcome> {
  const problem = titleProblem(input.title);
  if (problem) return { error: { code: "VALIDATION_ERROR", message: problem, status: 400 } };

  const existing = await prisma.contentNode.findUnique({
    where: { id: input.id },
    select: { id: true, ownerId: true, title: true, slug: true, contentType: true, deletedAt: true },
  });
  if (!existing || existing.deletedAt) {
    return { error: { code: "NOT_FOUND", message: "Content not found", status: 404 } };
  }
  if (existing.ownerId !== input.userId) {
    return { error: { code: "FORBIDDEN", message: "Access denied", status: 403 } };
  }
  if (existing.title === input.title) {
    return { renamed: { id: existing.id, title: existing.title, slug: existing.slug, changed: false } };
  }

  const slug = await generateUniqueSlug(input.title, input.userId, input.id);
  const updated = await prisma.contentNode.update({
    where: { id: input.id },
    data: { title: input.title, slug },
    select: { id: true, title: true, slug: true },
  });
  await mirrorRenamedTitle({
    id: updated.id,
    userId: input.userId,
    contentType: existing.contentType,
    title: updated.title,
  });
  return { renamed: { ...updated, changed: true } };
}
