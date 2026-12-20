import "server-only";

/**
 * `garden_open` — an AI says "show the user this" (MCP-APPS-PLAN §1.5).
 *
 * The server cannot reach a Mac, so a request is queued for a garden page that
 * is open and in use to pick up. What the user allowed (Settings → Links &
 * Desktop → "When an AI wants to show you a note") decides what happens:
 *
 *   Off              nothing is queued; the AI is told to hand over the link
 *   Ask / Always     queued with the user's setting as it was NOW, so the
 *                    page that picks it up needs no database read
 *   no window alive  nothing is queued (an "open this" that fires hours later
 *                    would be a surprise); the AI is told to hand over the link
 *
 * It reports what really happened, and never claims the note opened: it can't
 * see that. It writes nothing to the user's content.
 */

import type { z } from "zod";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { resolveAiOpen } from "@/lib/domain/content/open-link-preferences";
import { getUserSettings } from "@/lib/features/settings/operations";
import type { McpPrincipal } from "../auth";
import type { McpScope } from "../jurisdiction";
import { enqueueOpen, isWindowAlive } from "../open-inbox";
import { openLayoutForUser } from "./open-layout";
import { resolveOpenWorkspace } from "./workspaces";
import { buildOpenRequest, decideOpen, describeOpenOutcome, type LinkReason, type QueuedMode } from "../open-inbox-pure";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import type { openInput } from "../schemas";

type OpenArgs = z.infer<typeof openInput>;

export async function openForUser(scope: McpScope, principal: McpPrincipal, args: OpenArgs): Promise<McpToolResult> {
  // Several items that belong together: ONE arranged link, never queued (open-layout.ts).
  if (args.alongside && args.alongside.length > 0) return openLayoutForUser(scope, principal, args);
  try {
    const id = normalizeContentId(args.id);
    if (!id) return refuse("garden_open takes an item's id (the UUID garden_search or garden_list_tree returned).");
    if (!(await scope.nodeInScope(id))) return refuse("That item is not reachable with this token.");
    const node = await prisma.contentNode.findFirst({
      where: { id, ownerId: scope.userId, deletedAt: null },
      select: { id: true, title: true },
    });
    if (!node) return refuse("No such item (it may be in the trash).");

    // Which workspace it belongs in (Main when none was named or the one named is
    // not available to this token): after reach and the item, before anything is queued.
    const workspace = await resolveOpenWorkspace(scope, args.workspaceId);
    const withNote = (text: string) => (workspace.note ? `${text}\n${workspace.note}` : text);

    const settings = await getUserSettings(scope.userId);
    const mode = resolveAiOpen(settings.links?.aiOpen);
    const decision = decideOpen(mode, mode === "off" ? false : await isWindowAlive(scope.userId));

    const asLink = (reason: LinkReason) =>
      ok(withNote(describeOpenOutcome({ outcome: "link", reason, title: node.title })), {
        id: node.id,
        outcome: "link",
        reason,
        ...(workspace.ref ? { workspaceId: workspace.ref } : {}),
      });

    if (decision === "link-off") return asLink("off");
    if (decision === "link-no-window") return asLink("no-window");

    const queuedMode = mode as QueuedMode;
    const queued = await enqueueOpen(
      scope.userId,
      buildOpenRequest(
        { contentId: node.id, title: node.title, client: principal.token.name, mode: queuedMode, workspaceId: workspace.ref ?? undefined },
        new Date()
      )
    );
    if (queued !== "queued") return asLink(queued === "full" ? "full" : "unavailable");
    return ok(withNote(describeOpenOutcome({ outcome: "queued", mode: queuedMode, title: node.title })), {
      id: node.id,
      outcome: "queued",
      mode: queuedMode,
      ...(workspace.ref ? { workspaceId: workspace.ref } : {}),
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:open_caught", summary: "garden_open failed", error });
    return internalError("garden_open", error, Object.keys(args));
  }
}
