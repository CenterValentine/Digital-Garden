import "server-only";

/**
 * `garden_open` with `alongside`: several items that belong together, shown as
 * ONE link that opens them arranged in the workspace (MCP-LAYOUT-LINKS).
 *
 * Kept apart from `open.ts` on purpose. That file is the "show the user ONE
 * item" path, whose order (reach → item → setting → queue) `mcp:open:check`
 * pins. This path never queues: an open request carries one item, and a layout
 * is a URL the user (or their browser) follows. So it needs no window, no AI-open
 * setting and no inbox, only reach and the person's "arrange" preference.
 *
 * It writes nothing to the user's content, and reports what really happened: the
 * link, how it arranges the items, and which asked-for items were left out (not
 * reachable with this token, or in the trash). It cannot see the page open.
 */

import type { z } from "zod";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { resolveArrangement } from "@/lib/domain/content/open-link-preferences";
import { MAX_LAYOUT_ITEMS, describeLayout, layoutUrl, planLayout } from "@/lib/domain/content/workspace-layout-link";
import { getUserSettings } from "@/lib/features/settings/operations";
import type { McpPrincipal } from "../auth";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import { resolveOpenWorkspace } from "./workspaces";
import type { openInput } from "../schemas";

type OpenArgs = z.infer<typeof openInput>;

export const LAYOUT_LINK_LABEL = "Open these together in the garden:";

export async function openLayoutForUser(scope: McpScope, principal: McpPrincipal, args: OpenArgs): Promise<McpToolResult> {
  try {
    const primary = normalizeContentId(args.id);
    if (!primary) return refuse("garden_open takes an item's id (the UUID garden_search or garden_list_tree returned).");

    // Everything asked for, primary first, each id once. Anything that isn't a UUID is named, not dropped silently.
    const asked: string[] = [];
    const notIds: string[] = [];
    for (const raw of [args.id, ...(args.alongside ?? [])]) {
      const id = normalizeContentId(raw);
      if (!id) notIds.push(String(raw).slice(0, 40));
      else if (!asked.includes(id)) asked.push(id);
    }
    if (asked.length > MAX_LAYOUT_ITEMS) {
      return refuse(`That is more than ${MAX_LAYOUT_ITEMS} items. Open the folder that holds them instead (garden_open with the folder's id).`);
    }

    // Reach first, per item, then the items themselves: only the user's own, undeleted ones.
    const reachable: string[] = [];
    for (const id of asked) if (await scope.nodeInScope(id)) reachable.push(id);
    if (!reachable.includes(primary)) return refuse("That item is not reachable with this token.");
    const nodes = await prisma.contentNode.findMany({
      where: { id: { in: reachable }, ownerId: scope.userId, deletedAt: null },
      select: { id: true, title: true },
    });
    const byId = new Map(nodes.map((n) => [n.id, n.title]));
    if (!byId.has(primary)) return refuse("No such item (it may be in the trash).");

    const ids = asked.filter((id) => byId.has(id));
    const leftOut = asked.filter((id) => !byId.has(id)).length + notIds.length;

    const settings = await getUserSettings(scope.userId);
    const plan = planLayout(ids.length, resolveArrangement(settings.links?.arrangement), args.arrange ?? null);
    // Which workspace the arrangement lands in: the one the AI chose to keep these
    // together in, else Main. The saved layout belongs to THAT workspace.
    const workspace = await resolveOpenWorkspace(scope, args.workspaceId);
    const url = layoutUrl(principal.origin, ids, plan, workspace.ref);
    if (!url) return refuse("Could not build a link for those items.");

    const titles = ids.map((id) => `"${byId.get(id) ?? "Untitled"}"`).join(", ");
    const lines = [
      `${LAYOUT_LINK_LABEL} ${url}`,
      `It ${describeLayout(plan, ids.length)}: ${titles}. They are added to the user's workspace and their other tabs stay. I can't see it open, so say it should open arranged, not that it did.`,
    ];
    if (workspace.name && workspace.ref !== null) lines.push(`It opens in the workspace "${workspace.name}".`);
    if (workspace.note) lines.push(workspace.note);
    if (leftOut > 0) {
      lines.push(`${leftOut} of the items you asked for ${leftOut === 1 ? "was" : "were"} left out (not reachable with this token, in the trash, or not an id).`);
    }
    if (ids.length > 1) {
      lines.push(`Give the user THIS link: it opens all of them. The single-item link below opens only the first.`);
    }
    return ok(lines.join("\n"), {
      id: primary,
      outcome: "layout",
      layoutUrl: url,
      layout: plan.layout,
      tabs: plan.tabs,
      arrangedBy: plan.reason,
      items: ids,
      leftOut,
      ...(workspace.ref ? { workspaceId: workspace.ref } : {}),
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:open_layout_caught", summary: "garden_open with alongside failed", error });
    return internalError("garden_open", error, Object.keys(args));
  }
}
