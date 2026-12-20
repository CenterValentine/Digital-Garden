import "server-only";

/**
 * The in-app chat's organizing tools. Today one, READ-ONLY:
 *
 *   find_clutter   what has drifted out of the user's folders — stale workspace
 *                  tabs, orphan notes, likely duplicates, empty folders
 *
 * Hygiene is a read, so it needs no approval and no per-turn budget; its levers
 * (kind, days, folder, workspace, limit, offset) are how the model spends the
 * user's context on purpose instead of by default (an overview first, then one
 * kind at a time). The rules and the wording are `lib/domain/organizing/`, shared
 * with the MCP `garden_find_clutter` so the two cannot drift; this file adds only
 * the model-facing description and the schema.
 *
 * The schema describes shape and `execute` judges (AI-ARCHITECTURE.md §5): an
 * unknown kind or an out-of-range lever returns a teaching reply, never a Zod dump.
 * `pnpm organizing:check` pins that this file, like the reads under it, writes nothing.
 */

import { tool } from "ai";
import { z } from "zod/v4";
import { logger } from "@/lib/core/logger";
import { runHygiene, WHOLE_GARDEN } from "@/lib/domain/organizing/hygiene-service";

export interface OrganizingToolsContext {
  userId: string;
}

export function createOrganizingTools(ctx: OrganizingToolsContext) {
  return {
    find_clutter: tool({
      description:
        "Find what has drifted out of the user's folders, so you can OFFER to tidy it. kind: \"overview\" (default: counts for all four, with a few names each — start here), " +
        "\"stale_tabs\" (items sitting in a workspace for days without being edited; the garden keeps no view history, so say 'not edited', never 'unread'), " +
        "\"orphans\" (notes at the top level with no folder, no links to them, no tags and no shortcut), " +
        "\"duplicates\" (notes with the same visible text, or the same title in one folder), \"empty_folders\". " +
        "Results are ranked and paged: it says 'showing a–b of N'; use offset to read on, and days, folder or workspace to narrow rather than reading everything. " +
        "This only looks. Nothing is moved, tagged or deleted, and you must not say it was. Tell the user what you found and offer a folder they ALREADY have as a home; " +
        "never invent new folders, tags or categories. Workspaces the user hid from AI are not included.",
      inputSchema: z.object({
        kind: z.string().optional().describe("overview (default), stale_tabs, orphans, duplicates or empty_folders."),
        days: z.number().optional().describe("How old something must be to count (stale_tabs 14, orphans 7, empty_folders 7 by default)."),
        folder: z.string().optional().describe("Only inside this folder (its id, or its exact name). Does not apply to orphans, which have no folder."),
        workspace: z.string().optional().describe("Only for stale_tabs: one workspace's id or exact name (from list_workspaces)."),
        limit: z.number().optional().describe("How many to show (default 15, at most 100 per call)."),
        offset: z.number().optional().describe("Skip this many, to read the next page."),
      }),
      execute: async (args) => {
        try {
          const result = await runHygiene(ctx.userId, args, WHOLE_GARDEN);
          return result.text;
        } catch (error) {
          logger.warn({ layer: "ai", event: "chat:find_clutter_caught", summary: "find_clutter failed", error });
          return "I couldn't check for clutter just now. Carry on without it; nothing was changed.";
        }
      },
    }),
  };
}
