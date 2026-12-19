import "server-only";

/**
 * The server half of "what an AI may know about workspaces": the ONE place that
 * reads a user's workspaces on an AI's behalf. The rule itself is
 * `visibleToAi` (ai-visibility-pure.ts); this only loads the rows it judges.
 * `pnpm workspace:ai:check` fails if another file lists workspaces for an AI.
 */

import { prisma } from "@/lib/database/client";
import { visibleToAi, type AiWorkspace, type WorkspaceRow } from "./ai-visibility-pure";

/** The user's active, unexpired workspaces and (materialized, not dormant) workbenches. */
async function loadRows(userId: string): Promise<WorkspaceRow[]> {
  const rows = await prisma.contentWorkspace.findMany({
    where: {
      ownerId: userId,
      status: "active",
      archivedAt: null,
      dormantAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    select: { id: true, name: true, isMain: true, parentWorkspaceId: true, viewRootContentId: true, settings: true },
    orderBy: [{ isMain: "desc" }, { createdAt: "asc" }],
  });
  return rows.map((row) => ({
    ...row,
    settings:
      row.settings && typeof row.settings === "object" && !Array.isArray(row.settings)
        ? (row.settings as Record<string, unknown>)
        : {},
  }));
}

/** What an AI may see of the user's workspaces: hidden ones (and their benches) are not here. */
export async function loadAiWorkspaces(userId: string): Promise<AiWorkspace[]> {
  return visibleToAi(await loadRows(userId));
}
