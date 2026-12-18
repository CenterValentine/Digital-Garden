import "server-only";

/**
 * `garden_workspaces`: which workspaces the user has, what each is for, and the
 * workbenches under them — so an AI that opens things can keep related content in
 * ONE workspace (owner ask, 2026-12-17).
 *
 * What it may say is decided in one place, `loadAiWorkspaces` (the workplaces
 * extension): a workspace the user hid from AI is not here, with its description
 * and benches. This file adds only the token's REACH: a workspace scoped to a
 * folder the token cannot reach is left out too, so its folder's name is not
 * leaked through the listing. Main scopes nothing and is always listed.
 *
 * It reads; it never opens anything (garden_open does, given a `workspaceId`).
 */

import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { loadAiWorkspaces } from "@/extensions/workplaces/server/ai-visibility";
import { chooseWorkspace, type AiWorkspace } from "@/extensions/workplaces/server/ai-visibility-pure";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, type McpToolResult } from "../results";

/** The AI-visible workspaces this token can reach (hidden ones and out-of-reach views are gone). */
export async function loadReachableAiWorkspaces(scope: McpScope): Promise<AiWorkspace[]> {
  const all = await loadAiWorkspaces(scope.userId);
  const reachable: AiWorkspace[] = [];
  for (const workspace of all) {
    if (workspace.viewRootId && !(await scope.nodeInScope(workspace.viewRootId))) continue;
    const benches = [];
    for (const bench of workspace.benches) {
      if (bench.folderId && !(await scope.nodeInScope(bench.folderId))) continue;
      benches.push(bench);
    }
    reachable.push({ ...workspace, benches });
  }
  return reachable;
}

export interface OpenWorkspaceTarget {
  /** The reference to put in the link: a workspace id, or `main`. Null when the AI named none (Main by default). */
  ref: string | null;
  name: string | null;
  /** A sentence for the AI when what it asked for was not available. */
  note: string | null;
}

/**
 * What `garden_open`'s `workspaceId` means. A name or id the AI may not use (gone,
 * archived, hidden, out of reach) opens in Main and SAYS so: an open is never
 * refused over the workspace, and one answer covers every reason, so a hidden
 * workspace cannot be found by asking.
 */
export async function resolveOpenWorkspace(scope: McpScope, raw: string | null | undefined): Promise<OpenWorkspaceTarget> {
  const asked = (raw ?? "").trim();
  if (!asked) return { ref: null, name: null, note: null };
  const choice = chooseWorkspace(await loadReachableAiWorkspaces(scope), asked);
  if (choice.kind === "main") return { ref: "main", name: "Main", note: null };
  if (choice.kind === "found") return { ref: choice.id, name: choice.name, note: null };
  return {
    ref: "main",
    name: "Main",
    note: `I couldn't use the workspace "${asked.slice(0, 60)}" (see garden_workspaces for the ones you can name), so this opens in Main.`,
  };
}

export async function listWorkspacesForAi(scope: McpScope): Promise<McpToolResult> {
  try {
    const workspaces = await loadReachableAiWorkspaces(scope);
    const folderIds = [...new Set(workspaces.flatMap((w) => [w.viewRootId, ...w.benches.map((b) => b.folderId)]).filter((id): id is string => !!id))];
    const titles = new Map(
      folderIds.length === 0
        ? []
        : (
            await prisma.contentNode.findMany({
              where: { id: { in: folderIds }, ownerId: scope.userId, deletedAt: null },
              select: { id: true, title: true },
            })
          ).map((row) => [row.id, row.title])
    );

    const entries = workspaces.map((w) => ({
      // Main is addressed by the word, so a model never has to hold its id.
      id: w.main ? "main" : w.id,
      name: w.name,
      main: w.main,
      description: w.description,
      folder: w.viewRootId ? (titles.get(w.viewRootId) ?? null) : null,
      workbenches: w.benches.map((b) => ({ id: b.id, name: b.name, folder: b.folderId ? (titles.get(b.folderId) ?? null) : null })),
    }));

    const lines = [
      "The user's workspaces. Pass an id (or the exact name) as `workspaceId` to garden_open to open items there. Keep related items in the same workspace; use Main when none fits. A workbench is a folder's own lightweight workspace.",
    ];
    for (const e of entries) {
      lines.push(`- ${e.name} [${e.id}]${e.folder ? ` (file tree scoped to "${e.folder}")` : ""}${e.description ? `: ${e.description}` : ""}`);
      for (const b of e.workbenches) lines.push(`    · workbench ${b.name} [${b.id}]${b.folder ? ` (folder "${b.folder}")` : ""}`);
    }
    return ok(lines.join("\n"), { workspaces: entries });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:workspaces_caught", summary: "garden_workspaces failed", error });
    return internalError("garden_workspaces", error, []);
  }
}
