import "server-only";

/**
 * Renaming and deleting columns over MCP — `garden_rename_columns`,
 * `garden_delete_columns` (owner directive 2026-12-01).
 *
 * ISOLATED from `garden_change_columns` on purpose: renames and deletes are
 * their own tools behind their own grant (`garden:rename-delete-columns`),
 * and every call carries the user's request in their words, so an assistant
 * never renames or deletes a column as a side effect of ordinary column
 * writing or on its own judgement.
 *
 * The judgement is chat's: `planColumnChanges` (PR #306) — system columns,
 * the primary column, name collisions, repeats — plus the user's own
 * protection (`config.protected`), refused by the same planner. Same plan →
 * apply-against-the-fingerprint → read-back contract as
 * `garden_change_columns`. Deletes are soft: values are kept, the user
 * restores from the database's side panel ("Deleted columns").
 */

import type { z } from "zod";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { markContextDirty } from "@/lib/domain/ai-context/context-dirty";
import { canAlterSchema } from "@/lib/domain/data/server/access";
import { loadTable } from "@/lib/domain/data/server/queries";
import { softDeleteColumn, updateColumn } from "@/lib/domain/data/server/mutations";
import { planColumnChanges, type RequestedColumnChange } from "@/lib/domain/data/column-changes";
import { schemaFingerprint } from "@/lib/domain/data/schema-fingerprint";
import type { DataColumn, DataTable } from "@/lib/domain/data";
import { publishEvent } from "@/lib/domain/notifications/service";
import type { McpPrincipal } from "../auth";
import { openTable, type McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import type { deleteColumnsInput, renameColumnsInput } from "../schemas";

const MAX_CHANGES = 10;

type RenameArgs = z.infer<typeof renameColumnsInput>;
type DeleteArgs = z.infer<typeof deleteColumnsInput>;

interface Common {
  database: string;
  userRequest: string;
  mode?: "plan" | "apply";
  expectSchema?: string;
}

interface Line {
  column: string;
  status: "will_apply" | "refused";
  detail: string;
}

const live = (t: DataTable): DataColumn[] => t.columns.filter((c) => !c.deletedAt);

function plan(table: DataTable, requested: RequestedColumnChange[]) {
  const p = planColumnChanges(live(table), requested);
  const lines: Line[] = [
    ...p.changes.map((c): Line => ({
      column: c.columnName,
      status: "will_apply",
      detail: c.op === "rename" ? `renames to "${c.to}"` : `deletes the ${c.columnType} column (values kept; restorable)`,
    })),
    ...p.refused.map((r): Line => ({ column: r.column, status: "refused", detail: r.reason })),
  ];
  return { plan: p, lines, applicable: p.refused.length === 0 && p.changes.length > 0 };
}

async function run(
  scope: McpScope,
  principal: McpPrincipal,
  args: Common,
  verb: "rename" | "delete",
  requested: RequestedColumnChange[]
): Promise<McpToolResult> {
  const tool = verb === "rename" ? "garden_rename_columns" : "garden_delete_columns";
  try {
    if (!args.userRequest?.trim()) {
      return refuse(`${tool} runs only on the user's clear request: put what they asked, in their words, in userRequest. If they did not ask, do not ${verb} columns — say what you noticed instead.`);
    }
    if (requested.length === 0) return refuse(`Name at least one column to ${verb}.`);
    if (requested.length > MAX_CHANGES) return refuse(`At most ${MAX_CHANGES} columns per call (${requested.length} given).`);

    const opened = await openTable(scope, args.database, "write");
    if ("refusal" in opened) return refuse(opened.refusal);
    if (!canAlterSchema(opened.level)) return refuse(`Only "${opened.table.title}"'s owner can ${verb} its columns — tell the user.`);
    const { databaseId, table } = opened;

    const fingerprint = schemaFingerprint(table.columns);
    const p = plan(table, requested);
    const render = (lines: Array<{ column: string; status?: string; outcome?: string; detail: string }>) =>
      lines.map((l) => `- ${l.outcome ?? l.status} · ${verb} "${l.column}" — ${l.detail}`).join("\n");
    const planned = { database: databaseId, title: table.title, schema: fingerprint, applicable: p.applicable, changes: p.lines };
    const planText = (head: string) => `${head}\n${render(p.lines)}\n\nSchema fingerprint: ${fingerprint}`;

    if ((args.mode ?? "plan") === "plan") {
      const head = p.applicable
        ? `Plan to ${verb} on "${table.title}" — nothing written. Show it to the user; to apply, call again with mode "apply" and expectSchema "${fingerprint}".`
        : `Plan to ${verb} on "${table.title}" — nothing written, and it cannot be applied as is: drop the refused column${p.plan.refused.length === 1 ? "" : "s"} and plan again.`;
      return ok(planText(head), { mode: "plan", ...planned });
    }

    if (!args.expectSchema) {
      return refuse(`apply needs expectSchema: call with mode "plan" first, show the plan to the user, then apply with the fingerprint it returns.`, { mode: "apply", applied: 0 });
    }
    if (args.expectSchema.trim() !== fingerprint) {
      return refuse(
        planText(`Nothing written: "${table.title}"'s columns changed since that plan (expected ${args.expectSchema.trim()}, now ${fingerprint}). Here is the plan against the current schema — show it to the user before applying it.`),
        { mode: "apply", applied: 0, stale: true, ...planned }
      );
    }
    if (!p.applicable) {
      return refuse(planText("Nothing written: some columns are refused. Drop them, then plan again."), { mode: "apply", applied: 0, ...planned });
    }

    // Writes through the domain's schema writers (they re-check the system
    // and primary locks against the live row).
    const failures = new Map<string, string>();
    for (const change of p.plan.changes) {
      const r = change.op === "rename" ? await updateColumn(change.columnId, { name: change.to! }) : await softDeleteColumn(change.columnId);
      if (!r.ok) failures.set(change.columnId, r.reason ?? "refused");
    }

    // Read back: the outcome is what the database holds.
    const after = await loadTable(databaseId, scope.userId);
    if (!after) throw new Error("table vanished after the column writes");
    const afterLive = live(after);
    const outcomes = p.plan.changes.map((change) => {
      const now = afterLive.find((c) => c.id === change.columnId);
      const failed = failures.get(change.columnId);
      const landed = change.op === "rename" ? now?.name === change.to : !now;
      return {
        column: change.columnName,
        outcome: failed || !landed ? ("failed" as const) : ("applied" as const),
        detail: failed ?? (landed ? (change.op === "rename" ? `now "${change.to}"` : "deleted (values kept)") : "the database does not show it"),
      };
    });
    const applied = outcomes.filter((o) => o.outcome === "applied");
    const failedCount = outcomes.length - applied.length;
    const newFingerprint = schemaFingerprint(after.columns);

    try {
      await markContextDirty([databaseId]);
    } catch (error) {
      logger.warn({ layer: "ai", event: "mcp:restructure_dirty_failed", summary: "context not marked dirty", error });
    }
    const after_ =
      verb === "rename"
        ? "Links made with the link picker follow a rename; hand-typed [[Table#Old name]] links do not — check notes and charters that name it."
        : "Deleted columns keep their values: restore them from the database's side panel → Deleted columns.";
    if (applied.length > 0) {
      try {
        await publishEvent(prisma, {
          kind: "ai.notify",
          actorType: "ai",
          actorLabel: `MCP token "${principal.token.name}"`,
          payload: {
            title: `MCP ${verb === "rename" ? "renamed" : "deleted"} ${applied.length} column${applied.length === 1 ? "" : "s"} on ${after.title}`,
            body: `You asked: ${args.userRequest.trim().slice(0, 280)}\n${applied.map((a) => `"${a.column}" — ${a.detail}`).join("\n")}\n${after_}`,
          },
          subjectType: "content",
          subjectId: databaseId,
          recipients: [{ userId: scope.userId }],
        });
      } catch (error) {
        logger.warn({ layer: "ai", event: "mcp:restructure_notice_failed", summary: "inbox notice not posted", error });
      }
    }

    const head =
      failedCount === 0
        ? `${verb === "rename" ? "Renamed" : "Deleted"} ${applied.length} column${applied.length === 1 ? "" : "s"} on "${after.title}" (the user was notified).`
        : `PARTIAL: ${applied.length} applied, ${failedCount} FAILED on "${after.title}" — tell the user which failed.`;
    const text = `${head}\n${render(outcomes)}\n${after_}\n\nColumns now (re-read from the database): ${afterLive.map((c) => c.name).join(", ")}\nSchema fingerprint: ${newFingerprint}`;
    const structured = { mode: "apply", database: databaseId, title: after.title, applied: applied.length, failed: failedCount, outcomes, schema: newFingerprint, columns: afterLive.map((c) => c.name) };
    return applied.length === 0 ? refuse(text, structured) : ok(text, structured);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:restructure_caught", summary: `${tool} failed`, error });
    return internalError(tool, error, Object.keys(args));
  }
}

export function renameColumns(scope: McpScope, principal: McpPrincipal, args: RenameArgs): Promise<McpToolResult> {
  return run(scope, principal, args, "rename", args.renames.map((r) => ({ column: r.column, op: "rename" as const, to: r.to })));
}

export function deleteColumns(scope: McpScope, principal: McpPrincipal, args: DeleteArgs): Promise<McpToolResult> {
  return run(scope, principal, args, "delete", args.columns.map((column) => ({ column, op: "remove" as const })));
}
