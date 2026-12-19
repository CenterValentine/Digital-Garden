import "server-only";

/**
 * The in-app chat's workspace tools (owner brief, 2026-12-19; rules in
 * `workspace-tools-pure.ts`, pinned by `pnpm chat:workspaces:check`):
 *
 *   list_workspaces               which workspaces exist and what each is for
 *   open_content                  show the user content, in a workspace
 *   update_workspace_description  keep a workspace's description current
 *
 * Every read of the user's workspaces goes through `loadAiWorkspaces` (the one
 * function that drops hidden ones), and every open goes through the SAME queue
 * the MCP `garden_open` uses, so Settings → Links & Desktop → "AI opening notes"
 * means one thing on both surfaces. This file adds only the chat's own limits:
 * the tool is absent when the user turned opening off, a call offers or opens as
 * the setting says, and one action per turn.
 */

import { tool } from "ai";
import { z } from "zod/v4";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { resolveArrangement, type AiOpenPreference } from "@/lib/domain/content/open-link-preferences";
import { MAX_LAYOUT_ITEMS, describeLayout, layoutPath, planLayout } from "@/lib/domain/content/workspace-layout-link";
import { getUserSettings } from "@/lib/features/settings/operations";
import { enqueueOpen, markAiActive } from "@/lib/domain/mcp/open-inbox";
import { buildOpenRequest, type QueuedMode } from "@/lib/domain/mcp/open-inbox-pure";
import { findAiDescriptionTarget, loadAiWorkspaces, saveAiDescription } from "@/extensions/workplaces/server/ai-visibility";
import { AI_DESCRIPTION_MAX_CHARS, chooseWorkspace } from "@/extensions/workplaces/server/ai-visibility-pure";
import {
  MAX_AI_DESCRIPTION_CHARS,
  decideChatOpen,
  describeChatOpen,
  describeDescriptionEdit,
  openToolAvailable,
  planDescriptionEdit,
} from "./workspace-tools-pure";

export interface WorkspaceToolsContext {
  userId: string;
  /** The workspace the user is in right now (from the chat request). Null when unknown. */
  activeWorkspaceId?: string | null;
  /** The user's "AI opening notes" setting as it is NOW. */
  openMode: AiOpenPreference;
}

export function createWorkspaceTools(ctx: WorkspaceToolsContext) {
  // `createBaseTools` runs once per chat turn, so this counts the turn's opens.
  let opensThisTurn = 0;

  const shared = {
  list_workspaces: tool({
    description:
      "List the user's workspaces and what each is for (its description), with the workbenches under them. " +
      "Use it when the user asks where something belongs, or before you offer to show them content in a workspace. " +
      "Workspaces the user hid from AI are not listed.",
    inputSchema: z.object({}),
    execute: async () => {
      try {
        const workspaces = await loadAiWorkspaces(ctx.userId);
        const folderIds = [
          ...new Set(workspaces.flatMap((w) => [w.viewRootId, ...w.benches.map((b) => b.folderId)]).filter((id): id is string => !!id)),
        ];
        const titles = new Map(
          folderIds.length === 0
            ? []
            : (
                await prisma.contentNode.findMany({
                  where: { id: { in: folderIds }, ownerId: ctx.userId, deletedAt: null },
                  select: { id: true, title: true },
                })
              ).map((row) => [row.id, row.title])
        );
        const lines = [
          "The user's workspaces. Pass an id or the exact name as `workspaceId` to open_content. Keep related content in one workspace; Main is the default.",
        ];
        for (const w of workspaces) {
          const folder = w.viewRootId ? titles.get(w.viewRootId) : null;
          lines.push(
            `- ${w.name} [${w.main ? "main" : w.id}]${w.id === ctx.activeWorkspaceId ? " (the one they are in now)" : ""}` +
              `${folder ? ` (file tree scoped to "${folder}")` : ""}${w.description ? `: ${w.description}` : ""}`
          );
          for (const b of w.benches) {
            const benchFolder = b.folderId ? titles.get(b.folderId) : null;
            lines.push(`    · workbench ${b.name} [${b.id}]${benchFolder ? ` (folder "${benchFolder}")` : ""}`);
          }
        }
        return lines.join("\n");
      } catch (error) {
        logger.warn({ layer: "ai", event: "chat:list_workspaces_caught", summary: "list_workspaces failed", error });
        return "I couldn't read the workspaces just now. Carry on without them.";
      }
    },
  }),

  update_workspace_description: tool({
    description:
      "Rewrite one workspace's description (the line shown on hover, which you and other AI read). " +
      "Only when the user asked for it or agreed to your suggestion. The user approves the new text before it is saved, " +
      "and the old text is kept so they can restore it. Keep it to a short label of what the workspace is for.",
    needsApproval: true,
    inputSchema: z.object({
      workspaceId: z.string().describe("The workspace's id or exact name (from list_workspaces), or \"main\"."),
      description: z.string().describe("The full new description. Replaces the old one."),
    }),
    execute: async ({ workspaceId, description }) => {
      try {
        const target = await findAiDescriptionTarget(ctx.userId, workspaceId);
        // One answer for missing, hidden and a workbench: nothing can be probed.
        if (!target) return "I can't edit that one (it isn't a workspace you can name). Check list_workspaces.";
        const edit = planDescriptionEdit(target.saved, description, AI_DESCRIPTION_MAX_CHARS);
        if (edit.kind === "unchanged") return `"${target.name}" already says that. Nothing changed.`;
        if (edit.kind === "too-long-to-edit") {
          return `"${target.name}" has a longer description (${edit.savedChars} characters) than I am shown, so an edit could cut off what the user wrote. Ask them to edit it in Workspace settings.`;
        }
        if (edit.kind === "too-long") return `Keep it under ${edit.max} characters: a short label of what the workspace is for.`;
        await saveAiDescription(ctx.userId, target.id, edit.next, edit.previous);
        return describeDescriptionEdit(target.name, edit.previous, edit.next);
      } catch (error) {
        logger.warn({ layer: "ai", event: "chat:description_caught", summary: "update_workspace_description failed", error });
        return "I couldn't save that description just now. Nothing changed.";
      }
    },
  }),
  };

  const opener = {
  open_content: tool({
    description:
      "Show the user content in their garden, in the workspace where it belongs. " +
      "Offer first: say what you would open and where, and call this only when they said yes or asked for it. " +
      "Depending on their setting it leaves an \"Open\" button for them to click, or opens it directly. " +
      "Pass `alongside` ONLY for items that belong together (at most " +
      `${MAX_LAYOUT_ITEMS - 1}); that gives one link that arranges them. One open per message.`,
    inputSchema: z.object({
      id: z.string().describe("The content id (from search_content or read_content)."),
      alongside: z.array(z.string()).optional().describe("Ids of items to open together with it, arranged in one workspace."),
      workspaceId: z.string().optional().describe("Which workspace: an id or exact name from list_workspaces, or \"main\". Omit to use the one they are in."),
      arrange: z.string().optional().describe("Only when the user said how: \"side-by-side\", \"stacked\" or \"tabs\"."),
    }),
    execute: async ({ id, alongside, workspaceId, arrange }) => {
      const decision = decideChatOpen(ctx.openMode, opensThisTurn);
      // A refused attempt still spends the budget, so retrying cannot become a loop.
      opensThisTurn += 1;
      try {
        if (decision === "budget" || decision === "link-off") return describeChatOpen(decision, "", "");

        const wanted = [id, ...(alongside ?? [])].map((raw) => normalizeContentId(raw)).filter((v): v is string => !!v);
        const asked = [...new Set(wanted)].slice(0, MAX_LAYOUT_ITEMS);
        if (asked.length === 0) return "open_content takes a content id (from search_content or read_content).";
        const nodes = await prisma.contentNode.findMany({
          where: { id: { in: asked }, ownerId: ctx.userId, deletedAt: null },
          select: { id: true, title: true },
        });
        const byId = new Map(nodes.map((n) => [n.id, n.title]));
        const ids = asked.filter((x) => byId.has(x));
        if (ids.length === 0) return "No such item (it may be in the trash).";

        // Which workspace: the one named, else the one they are in, else the window's own.
        // A hidden or missing one is Main, said plainly, never an error: nothing to probe.
        const visible = await loadAiWorkspaces(ctx.userId);
        const choice = chooseWorkspace(visible, workspaceId ?? ctx.activeWorkspaceId ?? "");
        const ref = choice.kind === "found" ? choice.id : choice.kind === "main" ? "main" : choice.kind === "unavailable" ? "main" : null;
        const where =
          choice.kind === "found"
            ? `the workspace "${choice.name}"`
            : ref === "main"
              ? "Main"
              : "the workspace they are in";
        const note = choice.kind === "unavailable" ? `I couldn't use the workspace "${(workspaceId ?? "").slice(0, 60)}", so this goes to Main.\n` : "";

        if (ids.length > 1) {
          const settings = await getUserSettings(ctx.userId);
          const hint = arrange === "side-by-side" || arrange === "stacked" || arrange === "tabs" ? arrange : null;
          const plan = planLayout(ids.length, resolveArrangement(settings.links?.arrangement), hint);
          const path = layoutPath(ids, plan, ref);
          if (!path) return "Could not build a link for those items.";
          return (
            `${note}Give the user this link; it opens all ${ids.length} together in ${where}: ${path}\n` +
            `It ${describeLayout(plan, ids.length)}. I can't see it open, so say it should open arranged, not that it did.`
          );
        }

        const title = byId.get(ids[0]) ?? "Untitled";
        const queuedMode: QueuedMode = decision === "open" ? "always" : "ask";
        void markAiActive(ctx.userId);
        const queued = await enqueueOpen(
          ctx.userId,
          buildOpenRequest({ contentId: ids[0], title, client: "The assistant", mode: queuedMode, workspaceId: ref ?? undefined }, new Date())
        );
        if (queued !== "queued") return `${note}I couldn't reach the garden window just now. Tell the user where "${title}" is instead.`;
        return note + describeChatOpen(decision, title, where);
      } catch (error) {
        logger.warn({ layer: "ai", event: "chat:open_content_caught", summary: "open_content failed", error });
        return "I couldn't open that just now. Tell the user where it is instead.";
      }
    },
  }),
  };

  return {
    ...shared,
    // Absent, not refused, when the user turned opening off: nothing to talk it into.
    ...(openToolAvailable(ctx.openMode) ? opener : {}),
  };
}

export { MAX_AI_DESCRIPTION_CHARS };
