import "server-only";

/**
 * `garden_revert_edit` — the edit review card's Revert (MCP-APPS-PLAN §2.3).
 *
 * App-only and deliberately timid. It restores the pre-edit document the write
 * path kept in `ContentHistory`, and ONLY when all of these hold:
 *   - the item is a note in the token's reach;
 *   - that exact history version exists for THIS note and is inside the one-day
 *     retention window (`decideRevert`: expired → refuse);
 *   - the note still reads exactly as the AI left it (the fingerprint the write
 *     recorded matches the note NOW) — the user's later edits are never wiped.
 * The write goes through `writeNoteContent` with the shrink guard ON
 * (`destructiveApproved: false`): a click in a card the server cannot see is
 * not the owner's approval of a destructive rewrite, so a revert that would cut
 * most of the note is refused and points to the app's history instead.
 * That write snapshots the AI-edited document first, so a revert is itself
 * recoverable for the same day.
 */

import type { JSONContent } from "@tiptap/core";
import type { z } from "zod";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { contentUpdatedAt, PAYLOAD_STAMP_SELECT } from "@/lib/domain/content/content-updated-at";
import { historyCutoff, NOTE_HISTORY_TTL_MS } from "@/lib/domain/content/note-history-envelope";
import { extractSearchTextFromTipTap } from "@/lib/domain/content/search-text";
import { NoteEditRefused, writeNoteContent } from "@/lib/domain/content/write-note-content";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import { decideRevert, REVERT_REFUSALS } from "../cards/edit-review";
import type { revertEditInput } from "../schemas";

type RevertEditArgs = z.infer<typeof revertEditInput>;

export async function revertEdit(scope: McpScope, args: RevertEditArgs): Promise<McpToolResult> {
  try {
    if (!(await scope.nodeInScope(args.id))) return refuse("That item is not reachable with this token.");
    const node = await prisma.contentNode.findFirst({
      where: { id: args.id, ownerId: scope.userId, deletedAt: null, contentType: "note" },
      select: { id: true, title: true, updatedAt: true, notePayload: { select: { tiptapJson: true, updatedAt: true } } },
    });
    if (!node?.notePayload) return refuse("Only a note's text can be reverted here.");

    const row = await prisma.contentHistory.findFirst({
      where: { contentId: node.id, version: args.version },
      select: { changedAt: true, snapshot: true },
    });
    const before = (row?.snapshot as { tiptapJson?: JSONContent } | null | undefined)?.tiptapJson;
    const hasSnapshot = !!row && !!before;
    const now = new Date();
    // A row older than the window is as good as gone, even if the sweep hasn't run.
    const live = hasSnapshot && row.changedAt.getTime() >= historyCutoff(now).getTime();
    const decision = decideRevert({
      now,
      until: row ? new Date(row.changedAt.getTime() + NOTE_HISTORY_TTL_MS) : now,
      hasSnapshot: live,
      current: extractSearchTextFromTipTap(node.notePayload.tiptapJson as unknown as JSONContent),
      expect: args.expect,
      before: before ? extractSearchTextFromTipTap(before) : "",
    });
    if (decision !== "ok") return refuse(REVERT_REFUSALS[decision], { reverted: false, decision });

    try {
      const result = await writeNoteContent({
        contentId: node.id,
        ownerId: scope.userId,
        mode: "replace",
        content: before as JSONContent,
        destructiveApproved: false,
      });
      const stamp = await prisma.contentNode.findUnique({ where: { id: node.id }, select: { updatedAt: true, ...PAYLOAD_STAMP_SELECT } });
      const updatedAt = stamp ? contentUpdatedAt(stamp).toISOString() : null;
      return ok(`Reverted "${node.title}" to the version before the AI's edit (${result.charsBefore} → ${result.charsAfter} chars).`, {
        id: node.id,
        reverted: true,
        updatedAt,
        mayBeMaskedInOpenEditor: result.mayBeMaskedInOpenEditor,
      });
    } catch (error) {
      if (error instanceof NoteEditRefused) {
        return refuse(`Not reverted: ${error.message} Open the note's history in the app to restore it yourself.`, { reverted: false, decision: "refused", refusedBy: "shrink-guard" });
      }
      throw error;
    }
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:revert_edit_caught", summary: "garden_revert_edit failed", error });
    return internalError("garden_revert_edit", error, Object.keys(args));
  }
}
