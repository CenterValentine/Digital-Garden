/**
 * Scribe — undo a direct landing or a requested reorganize (SCRIBE-PLAN §5).
 *
 * POST /api/ai/scribe/undo
 *   body: { kind: "rows", tableId, rowIds }                → soft-deletes the rows the landing inserted
 *   body: { kind: "reorganize", moves: [{contentId, fromParentId, prevOrder}] } → restores parent + position
 *   → { success: true, data: { reverted: number } }
 *
 * Folder-assist precedent: the inverse operation rides in the tool result
 * (`__rowWrites` / `__reorganize`), the client echoes it back, nothing is
 * stored server-side as a pending undo. Never enablement-gated — undo must
 * always work.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth";
import { prisma } from "@/lib/database/client";
import { softDeleteRows } from "@/lib/domain/data/server/mutations";
import { updateMaterializedPath } from "@/lib/domain/content";
import { markContextDirty } from "@/lib/domain/ai-context/context-dirty";
import { logger, withRouteTrace, withSpan } from "@/lib/core/logger";

const ROUTE_PATH = "/api/ai/scribe/undo";

type RowsUndo = { kind: "rows"; tableId: string; rowIds: string[] };
type ReorganizeUndo = {
  kind: "reorganize";
  moves: Array<{ contentId: string; fromParentId: string | null; prevOrder: number }>;
};

function isUuid(s: unknown): s is string {
  return typeof s === "string" && /^[0-9a-f-]{36}$/i.test(s);
}

export async function POST(request: NextRequest) {
  return withRouteTrace(request, { route: ROUTE_PATH }, async () => {
    try {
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
        const { moves } = body as Partial<ReorganizeUndo>;
        if (
          !Array.isArray(moves) ||
          moves.length === 0 ||
          !moves.every(
            (m) =>
              isUuid(m?.contentId) &&
              (m.fromParentId === null || isUuid(m.fromParentId)) &&
              typeof m.prevOrder === "number",
          )
        ) {
          return NextResponse.json({ success: false, error: "Invalid reorganize undo payload." }, { status: 400 });
        }
        let reverted = 0;
        const touched = new Set<string>();
        // Reverse order so each item returns to its slot before the one
        // ahead of it does (the forward move walked the list front to back).
        for (const m of [...moves].reverse()) {
          const node = await prisma.contentNode.findFirst({
            where: { id: m.contentId, ownerId: userId, deletedAt: null },
            select: { id: true, parentId: true, contentType: true },
          });
          if (!node) continue;
          if (m.fromParentId) {
            const parent = await prisma.contentNode.findFirst({
              where: { id: m.fromParentId, ownerId: userId, deletedAt: null },
              select: { id: true },
            });
            if (!parent) continue;
          }
          await prisma.contentNode.update({
            where: { id: node.id },
            data: { parentId: m.fromParentId, displayOrder: m.prevOrder },
          });
          if (node.parentId !== m.fromParentId) {
            await updateMaterializedPath(node.id);
            if (node.contentType === "folder") {
              const kids = await prisma.contentNode.findMany({
                where: { parentId: node.id, deletedAt: null },
                select: { id: true },
              });
              for (const k of kids) await updateMaterializedPath(k.id);
            }
          }
          if (node.parentId) touched.add(node.parentId);
          if (m.fromParentId) touched.add(m.fromParentId);
          reverted += 1;
        }
        void markContextDirty([...touched]).catch(() => undefined);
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
