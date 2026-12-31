/**
 * Content Move API
 *
 * POST /api/content/content/move - Move content to new parent
 *
 * Handles drag-and-drop reorganization of content tree. The rules live in
 * `lib/domain/content/move-content.ts`, shared with the Finder sync API.
 */

import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { markContextDirty } from "@/lib/domain/ai-context/context-dirty";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import type { MoveContentRequest } from "@/lib/domain/content/api-types";
import { moveContent } from "@/lib/domain/content/move-content";
import { logger, withRouteTrace, withSpan } from "@/lib/core/logger";

const ROUTE_PATH = "/api/content/content/move";

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      const session = await withSpan(
        { layer: "auth", name: "session" },
        { summary: "session lookup" },
        async () => requireAuth(),
      );
      const body = (await request.json()) as MoveContentRequest;

      const { contentId, targetParentId, newDisplayOrder } = body;
      // The row the item was dropped after (null = first). Preferred over
      // newDisplayOrder, which indexes the client's VISIBLE rows — a different
      // list from the sibling list below whenever a parent has referenced
      // media, hidden rows or an expanded reference block. Shape-checked only;
      // a name that isn't a sibling falls back to the index.
      const afterId =
        body.afterId === null || typeof body.afterId === "string"
          ? body.afterId
          : undefined;

      if (!contentId) {
        return NextResponse.json(
          {
            success: false,
            error: {
              code: "VALIDATION_ERROR",
              message: "contentId is required",
            },
          },
          { status: 400 }
        );
      }

      const outcome = await moveContent({
        userId: session.user.id,
        contentId,
        targetParentId,
        afterId,
        index: newDisplayOrder ?? 0,
      });

      if (outcome.error) {
        return NextResponse.json(
          {
            success: false,
            error: { code: outcome.error.code, message: outcome.error.message },
          },
          { status: outcome.error.status }
        );
      }

      const moved = outcome.moved;

      // Folder Studio auto-context: a cross-parent move changes BOTH
      // parents' roll-up inputs. Same-parent reorders don't — child order
      // isn't part of the folder source hash.
      if (moved.finalParentId !== moved.previousParentId) {
        after(() => markContextDirty([moved.previousParentId, moved.finalParentId]));
      }

      return NextResponse.json({
        success: true,
        data: {
          id: moved.id,
          parentId: moved.parentId,
          displayOrder: moved.displayOrder,
          stillReferencedBy: moved.stillReferencedBy,
          // The folder kept a sort and this drag reordered it: the sort is
          // off now, and the client says so.
          sortCleared: moved.sortCleared,
          // Where it came from — the move's own Undo sends it back here.
          previousParentId: moved.previousParentId,
          previousAfterId: moved.previousAfterId,
          message: "Content moved successfully",
        },
      });
    } catch (error) {
      logger.error({
        layer: "tree",
        event: "move:caught",
        summary: "move failed — 500",
        error,
      });
      return NextResponse.json(
        {
          success: false,
          error: {
            code: "SERVER_ERROR",
            message: "Failed to move content",
          },
        },
        { status: 500 }
      );
    }
  });
}
