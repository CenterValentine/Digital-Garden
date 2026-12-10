/**
 * Planning column ADDITIONS to an existing database — the one judgement every
 * AI surface shares (MCP-CHARTERS-AND-SCHEMA-PLAN §B3).
 *
 * Chat's `propose_database_columns` renders the plan as a review card; the
 * MCP `garden_change_columns` tool will apply it under the table's policy.
 * Consent differs by surface; what counts as a valid change must not, so
 * both call `planColumnAdds` and neither carries its own validator.
 *
 * Pure: no Prisma, no I/O. The one lookup a plan needs — does a relation's
 * target database exist? — is done by the caller and handed in as
 * `relationTargetProblem`, so each surface also phrases that refusal in its
 * own tool names. For the same reason a refusal carries a `refusalKind`:
 * the planner's text is surface-neutral, and a caller rewrites the kinds
 * whose honest answer names one of its own tools (`new-table-ref`).
 *
 * The companion for rename / remove is `planColumnChanges`
 * (`./column-changes.ts`, PR #306).
 */

import { z } from "zod/v4";
import {
  AI_PROPOSABLE_COLUMN_TYPES,
  NEW_TABLE_REF_PREFIX,
  ROLLUP_FNS,
  STATUS_GROUPS,
} from "./types";

// ── Shape ─────────────────────────────────────────────────────────────────

export const proposedOption = z.object({
  label: z.string().min(1).max(120),
  color: z.string().optional(),
  group: z.enum(STATUS_GROUPS).optional(),
});

export const proposedColumn = z.object({
  name: z.string().min(1).max(120),
  type: z
    .enum(AI_PROPOSABLE_COLUMN_TYPES)
    .describe(
      "Column type. Money/counts → number; paragraphs → longText; a vocabulary the USER controls → select/multiSelect/status (with options); a link to rows of ANOTHER database → relation (set target); a value read across a relation → lookup; a count/sum over one → rollup; anything free-form → text."
    ),
  description: z
    .string()
    .min(8)
    .max(500)
    .describe(
      "REQUIRED: what goes in this column and where its values come from — this is the model-facing capture context, not decoration."
    ),
  options: z
    .array(proposedOption)
    .max(50)
    .optional()
    .describe(
      "select/multiSelect/status ONLY, and REQUIRED for them: the initial vocabulary."
    ),
  target: z
    .string()
    .max(160)
    .optional()
    .describe(
      "relation ONLY, and REQUIRED for it: the database this column links to — its exact title or id. In propose_linked_databases, use \"$new:<Title>\" for a table in that same proposal."
    ),
  backlinkName: z
    .string()
    .max(120)
    .optional()
    .describe(
      "relation only: what the mirrored column on the TARGET should be called (it appears there automatically). Defaults to this table's name."
    ),
  through: z
    .string()
    .max(120)
    .optional()
    .describe(
      "lookup/rollup ONLY, and REQUIRED for them: the name of the relation column on THIS table to read across."
    ),
  column: z
    .string()
    .max(120)
    .optional()
    .describe(
      "lookup: the column on the target table to show. rollup: the column to aggregate (omit for count)."
    ),
  fn: z
    .enum(ROLLUP_FNS)
    .optional()
    .describe("rollup only: the aggregation. Defaults to count."),
});

export type ProposedColumn = z.infer<typeof proposedColumn>;

/**
 * Shape checks the Zod schema cannot express (a relation needs a target, a
 * select needs options). Returns a refusal the tool hands straight back to
 * the model, or null when the column is well-formed.
 */
export function checkProposedColumn(column: ProposedColumn): string | null {
  const name = column.name.trim();
  const selectLike =
    column.type === "select" ||
    column.type === "multiSelect" ||
    column.type === "status";
  if (selectLike && (!column.options || column.options.length === 0)) {
    return `"${name}" is a ${column.type} column with NO initial options — an option-less ${column.type} rejects every value written to it. Provide the vocabulary, or make it a text column if the values are free-form.`;
  }
  if (!selectLike && column.options && column.options.length > 0) {
    return `"${name}" is a ${column.type} column — options belong only to select/multiSelect/status.`;
  }
  if (column.type === "relation" && !column.target?.trim()) {
    return `"${name}" is a relation column with no target — name the database it links to.`;
  }
  if (column.type !== "relation" && column.target) {
    return `"${name}" is a ${column.type} column — target belongs only to relation columns.`;
  }
  if (
    (column.type === "lookup" || column.type === "rollup") &&
    !column.through?.trim()
  ) {
    return `"${name}" is a ${column.type} column with no through — name the relation column on this table it reads across.`;
  }
  if (column.type === "lookup" && !column.column?.trim()) {
    return `"${name}" is a lookup with no column — name what it should read on the target table.`;
  }
  if (
    column.type === "rollup" &&
    (column.fn ?? "count") !== "count" &&
    !column.column?.trim()
  ) {
    return `"${name}" is a ${column.fn} rollup with no column — name what it aggregates.`;
  }
  return null;
}

/** The card / apply payload for one proposed column — graph fields only when set. */
export function serialiseProposedColumn(column: ProposedColumn) {
  return {
    name: column.name.trim().slice(0, 120),
    type: column.type,
    description: column.description.trim(),
    ...(column.options && column.options.length > 0
      ? {
          options: column.options
            .map((o) => ({
              label: o.label.trim().slice(0, 120),
              ...(o.color && /^[a-z][a-z0-9-]{0,23}$/.test(o.color)
                ? { color: o.color }
                : {}),
              ...(column.type === "status"
                ? { group: o.group ?? ("todo" as const) }
                : {}),
            }))
            .filter((o) => o.label.length > 0),
        }
      : {}),
    ...(column.target ? { target: column.target.trim() } : {}),
    ...(column.backlinkName ? { backlinkName: column.backlinkName.trim() } : {}),
    ...(column.through ? { through: column.through.trim() } : {}),
    ...(column.column ? { column: column.column.trim() } : {}),
    ...(column.type === "rollup" ? { fn: column.fn ?? ("count" as const) } : {}),
  };
}

export type SerialisedColumn = ReturnType<typeof serialiseProposedColumn>;

// ── Plan ──────────────────────────────────────────────────────────────────

/** What a refusal is about — lets a surface re-phrase the ones that name its tools. */
export type ColumnAddRefusalKind =
  | "duplicate"
  | "shape"
  | "new-table-ref"
  | "relation-target"
  | "through";

export interface PlanColumnAddsInput {
  /** The database's title, for messages. */
  tableTitle: string;
  /** The table's LIVE columns (soft-deleted ones excluded by the caller). */
  liveColumns: ReadonlyArray<{ name: string; type: string }>;
  /** The full wanted set, in display order — present ones are dropped, not refused. */
  proposed: ReadonlyArray<ProposedColumn>;
  /**
   * The refusal for a relation target that does not resolve, or null when it
   * does. The caller resolves targets (an async lookup) before planning.
   */
  relationTargetProblem: (target: string) => string | null;
}

/**
 * A flat result (this tsconfig does not narrow unions on a discriminant):
 * `refusal` set means nothing in the plan may be applied.
 */
export interface ColumnAddsPlan {
  refusal?: string;
  refusalKind?: ColumnAddRefusalKind;
  /** The proposed column the refusal is about (as the caller sent it). */
  refusalColumn?: ProposedColumn;
  /** Columns to add, serialised, in proposal order. */
  additions: SerialisedColumn[];
  /** Proposed names the table already has; a type mismatch is spelled out. */
  alreadyPresent: string[];
}

/**
 * Plan adding `proposed` to a table. Checks run per column in proposal order
 * and the FIRST problem refuses the whole plan — a partial schema the model
 * did not ask for is worse than a refusal it can fix in the same turn.
 */
export function planColumnAdds(input: PlanColumnAddsInput): ColumnAddsPlan {
  const liveLower = new Map(
    input.liveColumns.map((c) => [c.name.trim().toLowerCase(), c])
  );
  const additions: SerialisedColumn[] = [];
  const alreadyPresent: string[] = [];
  const seen = new Set<string>();
  const refuse = (
    kind: ColumnAddRefusalKind,
    column: ProposedColumn,
    refusal: string
  ): ColumnAddsPlan => ({
    refusal,
    refusalKind: kind,
    refusalColumn: column,
    additions: [],
    alreadyPresent: [],
  });

  for (const raw of input.proposed) {
    const name = raw.name.trim().slice(0, 120);
    if (!name) continue;
    const lower = name.toLowerCase();
    if (seen.has(lower)) {
      return refuse(
        "duplicate",
        raw,
        `Duplicate column name "${name}" in the proposal — every column needs a distinct name.`
      );
    }
    seen.add(lower);

    const existing = liveLower.get(lower);
    if (existing) {
      alreadyPresent.push(
        existing.type === raw.type
          ? name
          : `${name} (exists as ${existing.type}, you asked for ${raw.type})`
      );
      continue;
    }

    const problem = checkProposedColumn(raw);
    if (problem) return refuse("shape", raw, problem);

    if (raw.target?.startsWith(NEW_TABLE_REF_PREFIX)) {
      return refuse(
        "new-table-ref",
        raw,
        `"${name}" targets ${raw.target}, a table that does not exist yet — columns can only be added to, and link to, databases that already exist.`
      );
    }

    if (raw.type === "relation") {
      const targetProblem = input.relationTargetProblem(raw.target!.trim());
      if (targetProblem) return refuse("relation-target", raw, targetProblem);
    }

    if (raw.type === "lookup" || raw.type === "rollup") {
      const through = raw.through!.trim().toLowerCase();
      const inProposal = input.proposed.some(
        (c) => c.type === "relation" && c.name.trim().toLowerCase() === through
      );
      const onTable = input.liveColumns.some(
        (c) => c.type === "relation" && c.name.trim().toLowerCase() === through
      );
      if (!inProposal && !onTable) {
        return refuse(
          "through",
          raw,
          `"${name}" reads through "${raw.through}", which is not a relation column on "${input.tableTitle}" and is not in this proposal. Propose the relation too, or point at an existing one.`
        );
      }
    }

    additions.push(serialiseProposedColumn(raw));
  }

  return { additions, alreadyPresent };
}

/**
 * The relation targets a plan will ask about — what the caller resolves
 * before calling `planColumnAdds`. Skips shapes the planner refuses before
 * it would ever look a target up (no target, `$new:` refs).
 */
export function relationTargetsToResolve(
  proposed: ReadonlyArray<ProposedColumn>
): string[] {
  const out = new Set<string>();
  for (const raw of proposed) {
    if (raw.type !== "relation") continue;
    const target = raw.target?.trim();
    if (!target || target.startsWith(NEW_TABLE_REF_PREFIX)) continue;
    out.add(target);
  }
  return [...out];
}
