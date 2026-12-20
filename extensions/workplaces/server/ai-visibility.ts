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

export interface AiStaleTabRow {
  workspaceId: string;
  workspaceName: string;
  contentId: string;
  title: string;
  type: string;
  parent: string | null;
  /** When the item joined the workspace. */
  addedAt: Date;
  /** When the item itself was last edited. */
  updatedAt: Date;
}

export interface AiStaleTabs {
  rows: AiStaleTabRow[];
  /** The caller named a workspace it may not use (gone, hidden, out of reach: ONE answer). All visible ones were read instead. */
  workspaceUnavailable: boolean;
}

/**
 * Tabs that have sat in a workspace the user lets an AI see, with the item
 * unedited since `cutoff` (garden hygiene, `find_clutter`). The ONLY read of
 * workspace tabs on an AI's behalf, so the hidden-workspace rule applies here
 * exactly as it does to the listing: a workspace the user hid, and its
 * workbenches, contribute no rows — not to the list, not to a count.
 *
 * `allowedWorkspaceIds` narrows further (an MCP token's reach); `workspace`
 * narrows to one named workspace (id or exact name), and a name that cannot be
 * used reads every visible one instead of saying why.
 */
export async function loadAiStaleTabs(
  userId: string,
  opts: { cutoff: Date; workspace?: string | null; allowedWorkspaceIds?: ReadonlySet<string> | null }
): Promise<AiStaleTabs> {
  const visible = await loadAiWorkspaces(userId);
  const names = new Map<string, string>();
  for (const w of visible) {
    names.set(w.id, w.name);
    for (const b of w.benches) names.set(b.id, `${b.name} (workbench of ${w.name})`);
  }
  let ids = [...names.keys()].filter((id) => !opts.allowedWorkspaceIds || opts.allowedWorkspaceIds.has(id));

  let workspaceUnavailable = false;
  if (opts.workspace?.trim()) {
    const choice = chooseWorkspace(visible, opts.workspace);
    const target = choice.kind === "found" ? choice.id : choice.kind === "main" ? visible.find((w) => w.main)?.id : null;
    if (target && ids.includes(target)) {
      const own = visible.find((w) => w.id === target);
      const family = new Set([target, ...(own?.benches.map((b) => b.id) ?? [])]);
      ids = ids.filter((id) => family.has(id));
    } else {
      workspaceUnavailable = true;
    }
  }
  if (ids.length === 0) return { rows: [], workspaceUnavailable };

  const tabs = await prisma.contentWorkspaceTab.findMany({
    where: {
      workspaceId: { in: ids },
      addedAt: { lt: opts.cutoff },
      content: { ownerId: userId, deletedAt: null, updatedAt: { lt: opts.cutoff } },
    },
    select: {
      workspaceId: true,
      addedAt: true,
      content: { select: { id: true, title: true, contentType: true, updatedAt: true, parent: { select: { title: true } } } },
    },
  });
  return {
    workspaceUnavailable,
    rows: tabs.map((tab) => ({
      workspaceId: tab.workspaceId,
      workspaceName: names.get(tab.workspaceId) ?? "a workspace",
      contentId: tab.content.id,
      title: tab.content.title,
      type: tab.content.contentType,
      parent: tab.content.parent?.title ?? null,
      addedAt: tab.addedAt,
      updatedAt: tab.content.updatedAt,
    })),
  };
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
  // A description is a LABEL, not part of the pane snapshot, so writing one must
  // NOT move the workspace's `updatedAt`: that stamp is the revision every open
  // window's next layout save is based on (`baseUpdatedAt`), and bumping it from
  // here would 409 the user's own next tab open or close, and make other windows
  // reconcile their layout for no reason (the same reason `moveWorkspaceTab`
  // leaves the source row's stamp alone). So the write is guarded on the stamp
  // we read and puts that same stamp back. If a layout save lands in between
  // (the guard misses), re-read and try again; after a few misses, write
  // normally rather than lose the edit: a one-off bump is only a brief 409.
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await prisma.contentWorkspace.findFirst({ where: { id, ownerId: userId }, select: { settings: true, updatedAt: true } });
    if (!row) return;
    const current = row.settings && typeof row.settings === "object" && !Array.isArray(row.settings) ? (row.settings as Record<string, unknown>) : {};
    const settings = {
      ...current,
      [WORKSPACE_DESCRIPTION_KEY]: next,
      [DESCRIPTION_PREVIOUS_KEY]: previous ?? "",
      [DESCRIPTION_EDITED_BY_AI_KEY]: true,
    } as unknown as Prisma.InputJsonValue;
    const written = await prisma.contentWorkspace.updateMany({
      where: { id, ownerId: userId, updatedAt: row.updatedAt },
      data: { settings, updatedAt: row.updatedAt },
    });
    if (written.count === 1) return;
  }
  const last = await prisma.contentWorkspace.findFirst({ where: { id, ownerId: userId }, select: { settings: true } });
  if (!last) return;
  const base = last.settings && typeof last.settings === "object" && !Array.isArray(last.settings) ? (last.settings as Record<string, unknown>) : {};
  await prisma.contentWorkspace.update({
    where: { id },
    data: {
      settings: {
        ...base,
        [WORKSPACE_DESCRIPTION_KEY]: next,
        [DESCRIPTION_PREVIOUS_KEY]: previous ?? "",
        [DESCRIPTION_EDITED_BY_AI_KEY]: true,
      } as unknown as Prisma.InputJsonValue,
    },
  });
}
