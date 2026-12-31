import "server-only";

/**
 * Organizing over MCP: `garden_move_items`, `garden_rename_items`,
 * `garden_trash_items`, `garden_restore_items` (ORGANIZING-TOOLS-PLAN.md).
 *
 * The judging and the writes are `lib/domain/organizing/organize-service.ts`. This
 * file adds what is MCP's: the token's reach, the user's request in their words, a
 * notice in the user's inbox, and for the trash the user's own yes. That comes from
 * a form when the client can show one and from the garden's approval page when it
 * can't, exactly as `garden_delete_rows` asks. Nothing is trashed on the
 * assistant's word alone.
 */

import { acceptedContent, inputRequired, type InputRequiredResult, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { publishEvent } from "@/lib/domain/notifications/service";
import { trashLines, trashSummary } from "@/lib/domain/organizing/organize-pure";
import { applyTrash, moveItems, planTrash, renameItems, restoreItems, type OrganizeReach, type OrganizeResult } from "@/lib/domain/organizing/organize-service";
import { askForApproval } from "../approvals";
import { approvalLink, describePending, MAX_LINES } from "../approvals-pure";
import type { McpPrincipal } from "../auth";
import type { McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import type { moveItemsInput, renameItemsInput, restoreItemsInput, trashItemsInput } from "../schemas";

const NO_REQUEST = "This runs only on the user's request: put what they asked, in their words, in userRequest. If they did not ask, say what you noticed and offer instead.";

async function reachOf(scope: McpScope): Promise<OrganizeReach> {
  return { allowedIds: await scope.subtreeIds(), rootIds: scope.rootIds };
}

const toResult = (r: OrganizeResult): McpToolResult => (r.refused ? refuse(r.text, r.data) : ok(r.text, r.data));

/** The user hears about every change, wherever the assistant runs. Never fails the call. */
export async function notify(scope: McpScope, principal: McpPrincipal, title: string, request: string, result: Pick<OrganizeResult, "changed" | "text">): Promise<void> {
  if (result.changed === 0) return;
  try {
    await publishEvent(prisma, {
      kind: "ai.notify",
      actorType: "ai",
      actorLabel: `MCP token "${principal.token.name}"`,
      payload: { title, body: `You asked: ${request.trim().slice(0, 240)}\n${result.text.split("\nTo undo")[0]}`.slice(0, NOTICE_BODY_MAX) },
      recipients: [{ userId: scope.userId }],
    });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:organize_notice_failed", summary: "inbox notice not posted", error });
  }
}

/** The notice schema refuses a longer body (`aiNotifyPayloadSchema`), which would lose the notice. */
const NOTICE_BODY_MAX = 1000;

const items = (n: number) => `${n} item${n === 1 ? "" : "s"}`;

export async function moveItemsForAi(scope: McpScope, principal: McpPrincipal, args: z.infer<typeof moveItemsInput>): Promise<McpToolResult> {
  try {
    if (!args.userRequest.trim()) return refuse(NO_REQUEST);
    const result = await moveItems(scope.userId, args, await reachOf(scope));
    await notify(scope, principal, `MCP moved ${items(result.changed)}`, args.userRequest, result);
    return toResult(result);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:move_items_caught", summary: "garden_move_items failed", error });
    return internalError("garden_move_items", error, Object.keys(args));
  }
}

export async function renameItemsForAi(scope: McpScope, principal: McpPrincipal, args: z.infer<typeof renameItemsInput>): Promise<McpToolResult> {
  try {
    if (!args.userRequest.trim()) return refuse(NO_REQUEST);
    const result = await renameItems(scope.userId, args.renames, await reachOf(scope));
    await notify(scope, principal, `MCP renamed ${items(result.changed)}`, args.userRequest, result);
    return toResult(result);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:rename_items_caught", summary: "garden_rename_items failed", error });
    return internalError("garden_rename_items", error, Object.keys(args));
  }
}

const confirmSchema = z.object({ confirm: z.boolean() });

/** A trash request in the garden's own words, for an in-app host's approval card. */
export async function describeTrash(scope: McpScope, items: string[]): Promise<{ title: string; lines: string[] } | null> {
  const plan = await planTrash(scope.userId, items, await reachOf(scope));
  if (plan.refusal || plan.targets.length === 0) return null;
  return { title: trashSummary(plan.targets), lines: [...trashLines(plan.targets, MAX_LINES), "The trash keeps them for 30 days."] };
}

export async function trashItemsForAi(
  scope: McpScope,
  principal: McpPrincipal,
  args: z.infer<typeof trashItemsInput>,
  ctx: ServerContext,
  ask: { canElicit: boolean }
): Promise<McpToolResult | InputRequiredResult> {
  try {
    if (!args.userRequest.trim()) return refuse(NO_REQUEST);
    const plan = await planTrash(scope.userId, args.items, await reachOf(scope));
    if (plan.refusal) return toResult(plan.refusal);
    const summary = trashSummary(plan.targets);

    const accepted = acceptedContent(ctx.mcpReq.inputResponses, "confirm", confirmSchema);
    if (accepted?.confirm !== true && principal.approvedByHost !== true) {
      if (ctx.mcpReq.inputResponses && "confirm" in ctx.mcpReq.inputResponses) {
        return refuse("The user did not confirm. Nothing was moved to the trash.", { changed: 0, confirmed: false });
      }
      if (ask.canElicit) {
        const message = `${summary}?\n${trashLines(plan.targets, plan.targets.length).join("\n")}\nReason given: ${args.userRequest}\n(The trash keeps them for 30 days.)`;
        return inputRequired({ inputRequests: { confirm: inputRequired.elicit({ message, requestedSchema: confirmSchema }) } });
      }
      const approval = await askForApproval({
        userId: scope.userId,
        tokenId: principal.token.id,
        kind: "trash-items",
        // Everything that would go, not just what was named: a note added to the
        // folder after the user looked makes this a different request.
        subject: plan.coveredIds,
        summary,
        lines: trashLines(plan.targets, MAX_LINES),
        reason: args.userRequest,
        client: principal.token.name,
        openId: plan.targets[0]?.id,
      });
      if (approval.state === "declined") return refuse("The user declined this in their garden. Nothing was moved to the trash.", { changed: 0, confirmed: false });
      if (approval.state === "pending" && approval.record) {
        const url = approvalLink(principal.origin, approval.record.id);
        return ok(`Nothing trashed yet. ${describePending(approval.record, url)}`, {
          changed: 0,
          approval: { state: "pending", url, expiresAt: approval.record.expiresAt },
        });
      }
      if (approval.state !== "approved") {
        return refuse("Nothing was moved to the trash: the user has to confirm, and this client can't ask them. Tell them they can delete these in the app.", { changed: 0 });
      }
    }

    // The user just said yes, so there is no inbox notice (the same rule as deleted rows).
    return toResult(await applyTrash(scope.userId, plan));
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:trash_items_caught", summary: "garden_trash_items failed", error });
    return internalError("garden_trash_items", error, Object.keys(args));
  }
}

export async function restoreItemsForAi(scope: McpScope, principal: McpPrincipal, args: z.infer<typeof restoreItemsInput>): Promise<McpToolResult> {
  try {
    const result = await restoreItems(scope.userId, args, await reachOf(scope));
    await notify(scope, principal, `MCP restored ${items(result.changed)} from the trash`, args.userRequest ?? "restore from the trash", result);
    return toResult(result);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:restore_items_caught", summary: "garden_restore_items failed", error });
    return internalError("garden_restore_items", error, Object.keys(args));
  }
}
