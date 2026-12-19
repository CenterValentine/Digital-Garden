import "server-only";

/**
 * The server half of "what an AI may know about workspaces": the ONE place that
 * reads a user's workspaces on an AI's behalf. The rule itself is
 * `visibleToAi` (ai-visibility-pure.ts); this only loads the rows it judges.
 * `pnpm workspace:ai:check` fails if another file lists workspaces for an AI.
 */

import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import {
  DESCRIPTION_EDITED_BY_AI_KEY,
  DESCRIPTION_PREVIOUS_KEY,
  WORKSPACE_DESCRIPTION_KEY,
  chooseWorkspace,
  readWorkspaceDescription,
  visibleToAi,
  type AiWorkspace,
  type WorkspaceRow,
} from "./ai-visibility-pure";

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

export interface AiDescriptionTarget {
  id: string;
  name: string;
  /** The FULL saved text (the listing's copy is capped; an edit must judge the whole). */
  saved: string | null;
}

/**
 * The workspace an AI may edit the description of, or null. Visible top-level
 * workspaces only: a hidden one, a missing one and a workbench (which has no
 * description of its own) are all the same answer, so nothing can be probed.
 */
export async function findAiDescriptionTarget(userId: string, raw: string): Promise<AiDescriptionTarget | null> {
  const visible = await loadAiWorkspaces(userId);
  const choice = chooseWorkspace(visible, raw);
  const id = choice.kind === "found" ? choice.id : choice.kind === "main" ? visible.find((w) => w.main)?.id : null;
  if (!id || !visible.some((w) => w.id === id)) return null;
  const row = await prisma.contentWorkspace.findFirst({
    where: { id, ownerId: userId },
    select: { id: true, name: true, settings: true },
  });
  if (!row) return null;
  const settings = row.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? (row.settings as Record<string, unknown>) : {};
  return { id: row.id, name: row.name, saved: readWorkspaceDescription(settings) };
}

/**
 * Writes an AI's description, keeping what it replaced and marking the edit as
 * the AI's, which is what lets Workspace settings show "edited by AI · restore".
 */
export async function saveAiDescription(userId: string, id: string, next: string, previous: string | null): Promise<void> {
  const row = await prisma.contentWorkspace.findFirst({ where: { id, ownerId: userId }, select: { settings: true } });
  if (!row) return;
  const current = row.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? (row.settings as Record<string, unknown>) : {};
  const settings = {
    ...current,
    [WORKSPACE_DESCRIPTION_KEY]: next,
    [DESCRIPTION_PREVIOUS_KEY]: previous ?? "",
    [DESCRIPTION_EDITED_BY_AI_KEY]: true,
  };
  await prisma.contentWorkspace.update({ where: { id }, data: { settings: settings as unknown as Prisma.InputJsonValue } });
}
