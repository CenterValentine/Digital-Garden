/**
 * Scribe — undo a direct landing or a requested reorganize (SCRIBE-PLAN §5).
 *
 * POST /api/ai/scribe/undo
 *   body: { kind: "rows", tableId, rowIds }                → soft-deletes the rows the landing inserted
 *   body: { kind: "reorganize", undo: [{ items, to, after }] } → replays the inverse moves through the shared organizing service
 *   → { success: true, data: { reverted: number } }
 *
 * Folder-assist precedent: the inverse operation rides in the tool result
 * (`__rowWrites` / `__reorganize`), the client echoes it back, nothing is
 * stored server-side as a pending undo. Never enablement-gated — undo must
 * always work.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth";
import { foreignPostRefusal } from "@/lib/infrastructure/auth/own-page";
import { prisma } from "@/lib/database/client";
import { softDeleteRows } from "@/lib/domain/data/server/mutations";
import { moveItems } from "@/lib/domain/organizing/organize-service";
import { FIRST_PLACE, MAX_ORGANIZE_ITEMS, TOP_LEVEL, type UndoMove } from "@/lib/domain/organizing/organize-pure";
import { logger, withRouteTrace, withSpan } from "@/lib/core/logger";

const ROUTE_PATH = "/api/ai/scribe/undo";

type RowsUndo = { kind: "rows"; tableId: string; rowIds: string[] };
type ReorganizeUndo = { kind: "reorganize"; undo: UndoMove[] };

const isPlace = (s: unknown, word: string) => s === word || isUuid(s);

function isUuid(s: unknown): s is string {
  return typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
}

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
      // Undo moves and removes things, so only the app's own page asks for it.
      const refused = foreignPostRefusal(request.headers);
      if (refused) return NextResponse.json({ success: false, error: "Undo from your garden." }, { status: refused });

      const session = await withSpan(
        { layer: "auth", name: "session" },
        { summary: "session lookup" },
        async () => requireAuth(),
      );
      const userId = session.user.id;
      const body = (await request.json()) as Partial<RowsUndo | ReorganizeUndo>;

      if (body.kind === "rows") {
        const { tableId, rowIds } = body as Partial<RowsUndo>;
        if (!isUuid(tableId) || !Array.isArray(rowIds) || !rowIds.every(isUuid) || rowIds.length === 0) {
          return NextResponse.json({ success: false, error: "Invalid rows undo payload." }, { status: 400 });
        }
        const table = await prisma.contentNode.findFirst({
          where: { id: tableId, ownerId: userId, deletedAt: null, contentType: "data" },
          select: { id: true },
        });
        if (!table) return NextResponse.json({ success: false, error: "Database not found." }, { status: 404 });
        const reverted = await softDeleteRows(tableId, rowIds, userId);
        return NextResponse.json({ success: true, data: { reverted } });
      }

      if (body.kind === "reorganize") {
        const { undo } = body as Partial<ReorganizeUndo>;
        if (
          !Array.isArray(undo) ||
          undo.length === 0 ||
          undo.length > MAX_ORGANIZE_ITEMS ||
          !undo.every(
            (u) =>
              Array.isArray(u?.items) &&
              u.items.length > 0 &&
              u.items.every(isUuid) &&
              isPlace(u.to, TOP_LEVEL) &&
              isPlace(u.after, FIRST_PLACE),
          )
        ) {
          return NextResponse.json({ success: false, error: "Invalid reorganize undo payload." }, { status: 400 });
        }
        // In order: each item's old neighbour is already home when its turn
        // comes. Ownership and every tree rule are judged by the service.
        let reverted = 0;
        const total = undo.reduce((n, u) => n + u.items.length, 0);
        for (const u of undo) {
          const result = await moveItems(
            userId,
            { items: u.items, to: u.to, after: u.after, mode: "apply" },
            { allowedIds: null, rootIds: [] },
          );
          reverted += result.changed;
        }
        if (reverted < total) {
          return NextResponse.json(
            {
              success: false,
              error:
                reverted === 0
                  ? "Couldn't move these back. The old location may have changed since."
                  : `Only ${reverted} of ${total} items moved back. Check the folder for the rest.`,
            },
            { status: 409 },
          );
        }
        return NextResponse.json({ success: true, data: { reverted } });
      }

      return NextResponse.json({ success: false, error: "Unknown undo kind." }, { status: 400 });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Undo failed";
      const status = message === "Authentication required" ? 401 : 500;
      logger.warn({ layer: "ai", event: "scribe.undo_failed", error: String(error) });
      return NextResponse.json({ success: false, error: message }, { status });
    }
  });
}
