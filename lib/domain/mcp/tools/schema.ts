import "server-only";

/**
 * Column editing over MCP — `garden_change_columns`
 * (MCP-CHARTERS-AND-SCHEMA-PLAN §B4–§B6).
 *
 * Plan, then apply against the schema you planned on:
 *   - `plan` writes nothing and returns, per requested change, what the
 *     shared planners decided (`planColumnAdds`, `planDescribes`,
 *     `planOptionAdds`, `planMoves`) plus the schema fingerprint.
 *   - `apply` requires that fingerprint back (`expectSchema`). A mismatch
 *     writes nothing and returns a FRESH plan, because the plan the user saw
 *     is no longer the plan. Then it re-plans against the live table, so an
 *     apply can never do something a plan of the same moment would refuse.
 *   - The apply result is the schema RE-READ from the database after the
 *     writes, with each change's outcome checked against that read — never
 *     an echo of the input.
 *
 * Consent (§B6, D2): everything this tool can do today is additive or
 * cosmetic — add a column, overwrite a description, add options, move a
 * column — so it applies at once with an inbox notice. Renames and removes
 * (PR #306's planner) will follow the table's `aiPolicy.schema`.
 *
 * Owner only (`canAlterSchema`), checked after the token's capability and
 * scope. Writes go through the domain's schema writers
 * (`applyLinkedSchema`, `updateColumn`) — never Prisma directly.
 */

import type { z } from "zod";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { markContextDirty } from "@/lib/domain/ai-context/context-dirty";
import { canAlterSchema, resolveDataTableAccess } from "@/lib/domain/data/server/access";
import { resolveDatabaseRef } from "@/lib/domain/data/server/resolve";
import { loadTable } from "@/lib/domain/data/server/queries";
import { updateColumn } from "@/lib/domain/data/server/mutations";
import { applyLinkedSchema, LinkedSchemaError, touchedTableIds } from "@/lib/domain/data/server/linked-schema";
import { planColumnAdds, relationTargetsToResolve } from "@/lib/domain/data/column-adds";
import {
  planDescribes,
  planMoves,
  planOptionAdds,
  withPendingAdds,
  type EditStatus,
} from "@/lib/domain/data/column-edits";
import { findColumn } from "@/lib/domain/data/capture-core";
import { isProtectedColumn } from "@/lib/domain/data/column-protection";
import { generateColumnKey } from "@/lib/domain/data/ordering";
import { schemaFingerprint } from "@/lib/domain/data/schema-fingerprint";
import type { DataColumn, DataTable, SelectOption } from "@/lib/domain/data";
import { publishEvent } from "@/lib/domain/notifications/service";
import type { McpPrincipal } from "../auth";
import { openTable, type McpScope } from "../jurisdiction";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import type { changeColumnsInput } from "../schemas";

type ChangeColumnsArgs = z.infer<typeof changeColumnsInput>;

const MAX_ADDS = 30;
const MAX_EDITS = 30;

type ChangeKind = "add" | "describe" | "options" | "move";
type PlanStatus = EditStatus | "already_present";

interface PlannedChange {
  kind: ChangeKind;
  column: string;
  status: PlanStatus;
  detail: string;
}

type Outcome = "applied" | "unchanged" | "failed";

interface AppliedChange {
  kind: ChangeKind;
  column: string;
  outcome: Outcome;
  detail: string;
}

/** Everything a plan decided, plus what apply needs to write it. */
interface FullPlan {
  changes: PlannedChange[];
  applicable: boolean;
  /** Serialised additions with relation targets pinned to ids. */
  additions: ReturnType<typeof planColumnAdds>["additions"];
  describes: ReturnType<typeof planDescribes>;
  options: Array<{ column: DataColumn; drafts: ReturnType<typeof planOptionAdds>["cleaned"] }>;
  moves: ReturnType<typeof planMoves>;
  /** Tables a relation add will also touch (its backlink lands there). */
  relationTargetIds: string[];
}

function live(table: DataTable): DataColumn[] {
  return table.columns.filter((c) => !c.deletedAt);
}

/**
 * Relation targets: resolvable, inside this token's reach, and schema-owned
 * by the user — a relation mints its mirrored column ON the target, so the
 * target is a schema change too.
 */
async function resolveTargets(scope: McpScope, args: ChangeColumnsArgs): Promise<{ ids: Map<string, string>; problems: Map<string, string> }> {
  const ids = new Map<string, string>();
  const problems = new Map<string, string>();
  for (const target of relationTargetsToResolve(args.add ?? [])) {
    const ref = await resolveDatabaseRef({ userId: scope.userId }, target);
    if ("refusal" in ref) {
      problems.set(target, `Relation target "${target}" is not one of the user's databases. Use its exact title or id (garden_search with types ["data"]).`);
      continue;
    }
    if (!(await scope.tableInScope(ref.id))) {
      problems.set(target, `Relation target "${target}" is outside this token's reach — linking to it also adds a column there. Ask the user to widen the token on Settings → MCP.`);
      continue;
    }
    if (!canAlterSchema(await resolveDataTableAccess(ref.id, scope.userId))) {
      problems.set(target, `Linking to "${target}" also adds its mirrored column there, and only that database's owner can change its columns.`);
      continue;
    }
    ids.set(target, ref.id);
  }
  return { ids, problems };
}

/** Run every planner against `table`. Pure apart from the target lookups. */
async function planAll(scope: McpScope, table: DataTable, args: ChangeColumnsArgs): Promise<FullPlan> {
  const columns = live(table);
  const changes: PlannedChange[] = [];
  const adds = args.add ?? [];

  // Caps a model can trip over are judged here, with a reason — not at parse.
  const tooMany =
    adds.length > MAX_ADDS
      ? `At most ${MAX_ADDS} columns per call (${adds.length} given).`
      : [args.describe, args.options, args.move].some((l) => (l?.length ?? 0) > MAX_EDITS)
        ? `At most ${MAX_EDITS} describe, options or move entries each per call.`
        : null;
  if (tooMany) {
    return { changes: [{ kind: "add", column: "(request)", status: "refused", detail: tooMany }], applicable: false, additions: [], describes: [], options: [], moves: [], relationTargetIds: [] };
  }

  // ── add ──
  const targets = await resolveTargets(scope, args);
  const addPlan = planColumnAdds({
    tableTitle: table.title,
    liveColumns: columns,
    proposed: adds,
    relationTargetProblem: (t) => targets.problems.get(t) ?? null,
  });
  if (addPlan.refusal) {
    const offender = addPlan.refusalColumn?.name?.trim() || "(add)";
    const detail =
      addPlan.refusalKind === "new-table-ref"
        ? `"${offender}" targets ${addPlan.refusalColumn?.target}, a database that does not exist yet. Columns can only link to databases that already exist — ask the user to create it in the app first.`
        : addPlan.refusal;
    changes.push({ kind: "add", column: offender, status: "refused", detail });
  } else {
    for (const a of addPlan.additions) changes.push({ kind: "add", column: a.name, status: "will_apply", detail: `new ${a.type} column` });
    for (const p of addPlan.alreadyPresent) changes.push({ kind: "add", column: p.replace(/ \(exists as .*$/, ""), status: "already_present", detail: p.includes("(exists as") ? p.slice(p.indexOf("(") + 1, -1) : "already on the table" });
  }
  const additions = addPlan.refusal
    ? []
    : addPlan.additions.map((a) => (a.target && targets.ids.has(a.target) ? { ...a, target: targets.ids.get(a.target)! } : a));
  const addedNames = addPlan.refusal ? [] : addPlan.additions.map((a) => a.name);
  const addedLower = new Set(adds.map((a) => a.name.trim().toLowerCase()));

  // ── describe ──
  const describes = planDescribes(columns, args.describe ?? [], addedLower);
  for (const d of describes) changes.push({ kind: "describe", column: d.column, status: d.status, detail: d.detail });

  // ── options ──
  const options: FullPlan["options"] = [];
  const optionTargets = new Set<string>();
  for (const entry of args.options ?? []) {
    const column = findColumn(columns, entry.column);
    if (!column) {
      changes.push({
        kind: "options",
        column: entry.column,
        status: "refused",
        detail: addedLower.has(entry.column.trim().toLowerCase())
          ? `"${entry.column}" is being added in this call — give its options in add.`
          : `No column named "${entry.column}". Columns: ${columns.map((c) => c.name).join(", ")}.`,
      });
      continue;
    }
    if (optionTargets.has(column.id)) {
      changes.push({ kind: "options", column: column.name, status: "refused", detail: `"${column.name}" is named twice in options — send its options together.` });
      continue;
    }
    optionTargets.add(column.id);
    const p = planOptionAdds({ column, live: columns, options: entry.add });
    if (p.refusal) {
      changes.push({ kind: "options", column: column.name, status: "refused", detail: p.refusal });
    } else if (p.cleaned.length === 0) {
      changes.push({
        kind: "options",
        column: column.name,
        status: "already_present",
        detail: p.skippedExisting.length > 0 ? `already has ${p.skippedExisting.join(", ")}` : "no usable labels (all blank)",
      });
    } else {
      options.push({ column, drafts: p.cleaned });
      changes.push({
        kind: "options",
        column: column.name,
        status: "will_apply",
        detail: `adds ${p.cleaned.map((o) => o.label).join(", ")}${p.skippedExisting.length > 0 ? ` (already there: ${p.skippedExisting.join(", ")})` : ""}`,
      });
    }
  }

  // ── move ── (sees the columns this call adds, at the end, in order)
  const moves = planMoves(
    withPendingAdds(columns.map((c) => ({ id: c.id, name: c.name, position: c.position, protected: isProtectedColumn(c) })), addedNames),
    args.move ?? []
  );
  for (const m of moves) changes.push({ kind: "move", column: m.column, status: m.status, detail: m.detail });

  return {
    changes,
    applicable: !changes.some((c) => c.status === "refused"),
    additions,
    describes,
    options,
    moves,
    relationTargetIds: [...new Set(additions.map((a) => a.target).filter((t): t is string => !!t))],
  };
}

function renderChanges(changes: ReadonlyArray<{ kind: string; column: string; status?: string; outcome?: string; detail: string }>): string {
  return changes.map((c) => `- ${c.outcome ?? c.status} · ${c.kind} "${c.column}" — ${c.detail}`).join("\n") || "- (no changes named)";
}

function renderSchema(table: DataTable): string {
  return live(table)
    .sort((a, b) => (a.position < b.position ? -1 : 1))
    .map((c) => `- ${c.name} (${c.type}${c.isPrimary ? ", primary" : ""}${c.config?.system ? ", system" : ""})${c.description ? ` — ${c.description}` : ""}${c.config?.options?.length ? ` · options: ${c.config.options.map((o) => o.label).join(", ")}` : ""}`)
    .join("\n");
}

function schemaStructured(table: DataTable) {
  return live(table)
    .sort((a, b) => (a.position < b.position ? -1 : 1))
    .map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      description: c.description ?? null,
      ...(c.config?.options?.length ? { options: c.config.options.map((o) => o.label) } : {}),
    }));
}

/** Did the re-read table end up the way a change asked? The outcome is read, not assumed. */
function verify(after: DataTable, change: PlannedChange, plan: FullPlan): AppliedChange {
  const columns = live(after);
  const base = { kind: change.kind, column: change.column };
  // Refused here means the re-plan against the real table refused it.
  if (change.status === "refused") return { ...base, outcome: "failed", detail: change.detail };
  if (change.status !== "will_apply") return { ...base, outcome: "unchanged", detail: change.detail };
  switch (change.kind) {
    case "add": {
      const c = findColumn(columns, change.column);
      return c ? { ...base, outcome: "applied", detail: `${c.type} column present` } : { ...base, outcome: "failed", detail: "not found on the table after the write" };
    }
    case "describe": {
      const d = plan.describes.find((x) => x.column === change.column && x.status === "will_apply");
      const c = d?.columnId ? columns.find((x) => x.id === d.columnId) : undefined;
      return c && (c.description ?? null) === (d?.description ?? null)
        ? { ...base, outcome: "applied", detail: change.detail }
        : { ...base, outcome: "failed", detail: "the description read back differs" };
    }
    case "options": {
      const o = plan.options.find((x) => x.column.name === change.column);
      const c = o ? columns.find((x) => x.id === o.column.id) : undefined;
      const have = new Set((c?.config?.options ?? []).map((x) => x.label.trim().toLowerCase()));
      const missing = (o?.drafts ?? []).filter((d) => !have.has(d.label.toLowerCase())).map((d) => d.label);
      return c && missing.length === 0
        ? { ...base, outcome: "applied", detail: change.detail }
        : { ...base, outcome: "failed", detail: `missing after the write: ${missing.join(", ") || "the column"}` };
    }
    case "move": {
      // Checked against the column's LAST planned key: a column moved twice
      // in one call ends where its last move put it.
      const m = plan.moves.filter((x) => x.column === change.column && x.status === "will_apply").pop();
      const c = m?.columnId ? columns.find((x) => x.id === m.columnId) : findColumn(columns, change.column);
      return c && m?.position !== undefined && c.position === m.position
        ? { ...base, outcome: "applied", detail: change.detail }
        : { ...base, outcome: "failed", detail: "its position read back differs" };
    }
  }
}

export async function changeColumns(scope: McpScope, principal: McpPrincipal, args: ChangeColumnsArgs): Promise<McpToolResult> {
  try {
    const opened = await openTable(scope, args.database, "write");
    if ("refusal" in opened) return refuse(opened.refusal);
    const { databaseId } = opened;
    if (!canAlterSchema(opened.level)) {
      return refuse(`Only "${opened.table.title}"'s owner can change its columns — tell the user.`);
    }
    const named = (args.add?.length ?? 0) + (args.describe?.length ?? 0) + (args.options?.length ?? 0) + (args.move?.length ?? 0);
    if (named === 0) return refuse("Name at least one change: add, describe, options or move. Anything you leave out is unchanged.");

    const mode = args.mode ?? "plan";
    const fingerprint = schemaFingerprint(opened.table.columns);
    const plan = await planAll(scope, opened.table, args);
    const planText = (head: string) => `${head}\n${renderChanges(plan.changes)}\n\nSchema fingerprint: ${fingerprint}`;
    const planStructured = { database: databaseId, title: opened.table.title, schema: fingerprint, applicable: plan.applicable, changes: plan.changes };

    if (mode === "plan") {
      const head = plan.applicable
        ? `Plan for "${opened.table.title}" — nothing written. Show it to the user; to apply, call again with mode "apply" and expectSchema "${fingerprint}".`
        : `Plan for "${opened.table.title}" — nothing written, and it cannot be applied as is: fix or drop the refused change${plan.changes.filter((c) => c.status === "refused").length === 1 ? "" : "s"} and plan again.`;
      return ok(planText(head), { mode: "plan", ...planStructured });
    }

    // ── apply ──
    if (!args.expectSchema) {
      return refuse('apply needs expectSchema: call with mode "plan" first, show the plan to the user, then apply with the fingerprint it returns.', { mode: "apply", applied: 0 });
    }
    if (args.expectSchema.trim() !== fingerprint) {
      return refuse(
        planText(`Nothing written: "${opened.table.title}"'s columns changed since that plan (expected ${args.expectSchema.trim()}, now ${fingerprint}). Here is the plan against the current schema — show it to the user before applying it.`),
        { mode: "apply", applied: 0, stale: true, ...planStructured }
      );
    }
    if (!plan.applicable) {
      return refuse(planText("Nothing written: some changes are refused. Fix or drop them, then plan again."), { mode: "apply", applied: 0, ...planStructured });
    }
    if (!plan.changes.some((c) => c.status === "will_apply")) {
      return ok(planText(`Nothing to change: "${opened.table.title}" already matches.`), { mode: "apply", applied: 0, ...planStructured });
    }

    // 1. Adds — ONE transaction (relation pairs and their backlinks included).
    //    A rejected spec writes nothing, so nothing after it runs either.
    const touched = new Set<string>([databaseId]);
    if (plan.additions.length > 0) {
      try {
        const result = await applyLinkedSchema(scope.userId, {
          extend: [{ tableId: databaseId, title: opened.table.title, columns: plan.additions }],
        });
        for (const id of touchedTableIds(result)) touched.add(id);
      } catch (error) {
        if (error instanceof LinkedSchemaError) {
          return refuse(`Nothing written: ${error.message}`, { mode: "apply", applied: 0, ...planStructured });
        }
        throw error;
      }
    }

    // 2. Options, descriptions and moves, planned AGAIN against the table as
    //    it now is (the adds are real columns now, with real positions).
    const failures: AppliedChange[] = [];
    const afterAdds = plan.additions.length > 0 ? await loadTable(databaseId, scope.userId) : opened.table;
    if (!afterAdds) throw new Error("table vanished after adding columns");
    const afterAddsLive = live(afterAdds);

    for (const o of plan.options) {
      const column = afterAddsLive.find((c) => c.id === o.column.id);
      if (!column) {
        failures.push({ kind: "options", column: o.column.name, outcome: "failed", detail: "the column is gone" });
        continue;
      }
      const fresh = planOptionAdds({ column, live: afterAddsLive, options: o.drafts });
      if (fresh.refusal || fresh.cleaned.length === 0) continue; // nothing new any more
      const minted: SelectOption[] = fresh.cleaned.map((d) => ({ id: generateColumnKey(), ...d }));
      const r = await updateColumn(column.id, { config: { ...column.config, options: [...(column.config?.options ?? []), ...minted] } });
      if (!r.ok) failures.push({ kind: "options", column: column.name, outcome: "failed", detail: r.reason ?? "refused" });
    }

    for (const d of plan.describes) {
      if (d.status !== "will_apply" || !d.columnId) continue;
      const r = await updateColumn(d.columnId, { description: d.description ?? null });
      if (!r.ok) failures.push({ kind: "describe", column: d.column, outcome: "failed", detail: r.reason ?? "refused" });
    }

    if ((args.move?.length ?? 0) > 0) {
      const movesNow = planMoves(afterAddsLive.map((c) => ({ id: c.id, name: c.name, position: c.position, protected: isProtectedColumn(c) })), args.move ?? []);
      for (const m of movesNow) {
        if (m.status !== "will_apply" || !m.columnId || !m.position) continue;
        const r = await updateColumn(m.columnId, { position: m.position });
        if (!r.ok) failures.push({ kind: "move", column: m.column, outcome: "failed", detail: r.reason ?? "refused" });
      }
      // Outcomes describe what was planned against the REAL table.
      plan.moves = movesNow;
      plan.changes = [
        ...plan.changes.filter((c) => c.kind !== "move"),
        ...movesNow.map((m): PlannedChange => ({ kind: "move", column: m.column, status: m.status, detail: m.detail })),
      ];
    }

    // 3. Read back. The result is the database, not the request.
    const after = await loadTable(databaseId, scope.userId);
    if (!after) throw new Error("table vanished after the column writes");
    const outcomes = plan.changes.map((c) => failures.find((f) => f.kind === c.kind && f.column === c.column) ?? verify(after, c, plan));
    const applied = outcomes.filter((o) => o.outcome === "applied");
    const failed = outcomes.filter((o) => o.outcome === "failed");
    const newFingerprint = schemaFingerprint(after.columns);

    try {
      await markContextDirty([...touched]);
    } catch (error) {
      logger.warn({ layer: "ai", event: "mcp:change_columns_dirty_failed", summary: "context not marked dirty", error });
    }
    if (applied.length > 0) {
      try {
        await publishEvent(prisma, {
          kind: "ai.notify",
          actorType: "ai",
          actorLabel: `MCP token "${principal.token.name}"`,
          payload: {
            title: `MCP changed ${applied.length} column setting${applied.length === 1 ? "" : "s"} on ${after.title}`,
            body: `${applied.map((a) => `${a.kind} "${a.column}" — ${a.detail}`).join("\n")}\nTo undo: delete an added column from its header menu in the grid; descriptions, options and order are editable there too.`,
          },
          subjectType: "content",
          subjectId: databaseId,
          recipients: [{ userId: scope.userId }],
        });
      } catch (error) {
        logger.warn({ layer: "ai", event: "mcp:change_columns_notice_failed", summary: "inbox notice not posted", error });
      }
    }

    const head =
      failed.length === 0
        ? `Applied ${applied.length} change${applied.length === 1 ? "" : "s"} to "${after.title}" (the user was notified).`
        : `PARTIAL: applied ${applied.length}, FAILED ${failed.length} on "${after.title}" — tell the user which failed.`;
    const text = `${head}\n${renderChanges(outcomes)}\n\nColumns now (re-read from the database):\n${renderSchema(after)}\n\nSchema fingerprint: ${newFingerprint}`;
    const structured = {
      mode: "apply",
      database: databaseId,
      title: after.title,
      applied: applied.length,
      failed: failed.length,
      outcomes,
      schema: newFingerprint,
      columns: schemaStructured(after),
    };
    return failed.length > 0 && applied.length === 0 ? refuse(text, structured) : ok(text, structured);
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:change_columns_caught", summary: "garden_change_columns failed", error });
    return internalError("garden_change_columns", error, Object.keys(args));
  }
}
