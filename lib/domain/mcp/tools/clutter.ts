import "server-only";

/**
 * `garden_find_clutter`: what has drifted out of the user's folders — stale
 * workspace tabs, orphan notes, likely duplicates, empty folders. READ-ONLY, and
 * it needs only the read grant every token has: it moves, tags and deletes
 * nothing, so there is no new consent to ask for. (The structure WRITES that
 * follow it will be their own grant, `garden:organize` — ORGANIZING-TOOLS-PLAN.md.)
 *
 * Everything is `runHygiene`, the same function the in-app `find_clutter` calls.
 * This file adds only the token's REACH: the folders it may read and the
 * workspaces it may see through, so a token scoped to one folder never learns
 * what sits beside it, and a workspace the user hid from AI contributes nothing.
 */

import type { z } from "zod";
import { logger } from "@/lib/core/logger";
import { runHygiene } from "@/lib/domain/organizing/hygiene-service";
import type { findClutterInput } from "../schemas";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import { loadReachableAiWorkspaces } from "./workspaces";

export async function findClutterForAi(scope: McpScope, args: z.infer<typeof findClutterInput>): Promise<McpToolResult> {
  try {
    const allowedIds = await scope.subtreeIds();
    const reachable = scope.wholeGarden ? null : await loadReachableAiWorkspaces(scope);
    const result = await runHygiene(scope.userId, args, {
      allowedIds,
      allowedWorkspaceIds: reachable ? new Set(reachable.flatMap((w) => [w.id, ...w.benches.map((b) => b.id)])) : null,
    });
    return result.refused ? refuse(result.text, result.data) : ok(result.text, result.data);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:find_clutter_caught", summary: "garden_find_clutter failed", error });
    return internalError("garden_find_clutter", error, []);
  }
}
