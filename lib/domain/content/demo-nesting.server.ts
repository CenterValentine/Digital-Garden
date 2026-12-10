import "server-only";

/**
 * Tree reads for the demo-nesting rule (./demo-nesting.ts). Every seam that
 * gives an item a parent calls `demoNestingRefusal`: the create route, the
 * shared move service (web tree, drag, Finder sync) and the Live Demo dialog's
 * location lookup.
 */

import { prisma } from "@/lib/database/client";
import { DEMO_NESTING_MESSAGE, wouldNestDemo } from "./demo-nesting";

const MAX_DEPTH = 64;

export interface EnclosingDemo {
  id: string;
  parentId: string | null;
  title: string;
}

/**
 * The OUTERMOST Live Demo among `nodeId` and its ancestors, or null. Outermost,
 * so "put it beside the demo" always lands outside every demo.
 */
export async function findEnclosingDemo(nodeId: string | null): Promise<EnclosingDemo | null> {
  if (!nodeId) return null;
  const rows = await prisma.$queryRaw<Array<{ id: string; parentId: string | null; title: string; contentType: string; depth: number }>>`
    WITH RECURSIVE up AS (
      SELECT id, "parentId", title, "contentType"::text AS "contentType", 0 AS depth
      FROM "ContentNode" WHERE id = ${nodeId}::uuid
      UNION ALL
      SELECT n.id, n."parentId", n.title, n."contentType"::text, up.depth + 1
      FROM "ContentNode" n JOIN up ON n.id = up."parentId"
      WHERE up.depth < ${MAX_DEPTH}
    )
    SELECT id, "parentId", title, "contentType", depth FROM up
  `;
  const demos = rows.filter((row) => row.contentType === "demo").sort((a, b) => b.depth - a.depth);
  const outer = demos[0];
  return outer ? { id: outer.id, parentId: outer.parentId, title: outer.title } : null;
}

/** Is `rootId` a demo, or is any live item under it one? */
export async function subtreeContainsDemo(rootId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ found: boolean }>>`
    WITH RECURSIVE sub AS (
      SELECT id, "contentType"::text AS "contentType", 0 AS depth
      FROM "ContentNode" WHERE id = ${rootId}::uuid
      UNION ALL
      SELECT c.id, c."contentType"::text, sub.depth + 1
      FROM "ContentNode" c JOIN sub ON c."parentId" = sub.id
      WHERE c."deletedAt" IS NULL AND sub.depth < ${MAX_DEPTH}
    )
    SELECT EXISTS (SELECT 1 FROM sub WHERE "contentType" = 'demo') AS found
  `;
  return Boolean(rows[0]?.found);
}

/**
 * The refusal message when placing `moving` (an existing item, or a new demo
 * when `creatingDemo`) under `targetParentId` would nest a demo; else null.
 * Cheap path first: nothing to check when the target is outside every demo.
 */
export async function demoNestingRefusal(input: {
  targetParentId: string | null;
  movingId?: string;
  creatingDemo?: boolean;
}): Promise<string | null> {
  const enclosing = await findEnclosingDemo(input.targetParentId);
  if (!enclosing) return null;
  const movingContainsDemo = input.creatingDemo ? true : input.movingId ? await subtreeContainsDemo(input.movingId) : false;
  return wouldNestDemo({ targetInsideDemo: true, movingContainsDemo }) ? DEMO_NESTING_MESSAGE : null;
}
