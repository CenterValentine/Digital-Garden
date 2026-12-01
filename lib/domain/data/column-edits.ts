/**
 * Planning the column edits that are neither adds nor rename/remove:
 * descriptions, option additions and moves (MCP-CHARTERS-AND-SCHEMA-PLAN
 * §B4). The companion of `planColumnAdds` (`./column-adds.ts`).
 *
 * Every planner here answers one question per requested change — will it
 * apply, is it already so, or is it refused and why — and never writes.
 * The MCP tool `garden_change_columns` runs them for `plan` and runs them
 * AGAIN against the re-read table for `apply`, so what a plan promises and
 * what an apply does come from one judgement. Chat's
 * `propose_column_options` cleans its options through `planOptionAdds` too.
 *
 * "Omitted means unchanged" (owner, 2026-11-24): nothing here touches a
 * column the caller did not name.
 *
 * Pure: no Prisma, no I/O — the gate loads this file.
 */

import { findColumn } from "./capture-core";
import { isProtectedColumn, protectedColumnReason } from "./column-protection";
import { keyAtEnd, keyBetween } from "./ordering";
import type { DataColumn, StatusGroup } from "./types";

export type EditStatus = "will_apply" | "unchanged" | "refused";

/** Descriptions are capped so one cannot blow the AI capsule's budget (grid route, plan D9). */
export const COLUMN_DESCRIPTION_MAX = 280;
/** Mirrors chat's option proposal cap — past it, the column wants free text. */
export const OPTION_ADD_MAX = 50;

const SELECT_LIKE = new Set(["select", "multiSelect", "status"]);

function namesOf(columns: ReadonlyArray<{ name: string }>): string {
  return columns.map((c) => c.name).join(", ") || "(none)";
}

// ── Descriptions ─────────────────────────────────────────────────────────

export interface DescribeRequest {
  column: string;
  description: string;
}

export interface PlannedDescribe {
  column: string;
  status: EditStatus;
  detail: string;
  /** Set when will_apply. */
  columnId?: string;
  /** Set when will_apply: the stored value (null clears). */
  description?: string | null;
}

/**
 * Overwrite descriptions. An empty string clears one. A column added in the
 * same call takes its description from `add`, so naming it here is refused
 * with that pointer rather than silently ordered after the add.
 */
export function planDescribes(
  live: DataColumn[],
  requests: ReadonlyArray<DescribeRequest>,
  addedNamesLower: ReadonlySet<string>
): PlannedDescribe[] {
  const seen = new Set<string>();
  return requests.map((req): PlannedDescribe => {
    const text = req.description.trim();
    const column = findColumn(live, req.column);
    if (!column) {
      return addedNamesLower.has(req.column.trim().toLowerCase())
        ? { column: req.column, status: "refused", detail: `"${req.column}" is being added in this call — give its description in add.` }
        : { column: req.column, status: "refused", detail: `No column named "${req.column}". Columns: ${namesOf(live)}.` };
    }
    if (seen.has(column.id)) {
      return { column: column.name, status: "refused", detail: `"${column.name}" is named twice in describe — send one description.` };
    }
    seen.add(column.id);
    if (isProtectedColumn(column)) {
      return { column: column.name, status: "refused", detail: protectedColumnReason(column.name) };
    }
    if (text.length > COLUMN_DESCRIPTION_MAX) {
      return {
        column: column.name,
        status: "refused",
        detail: `A column description is at most ${COLUMN_DESCRIPTION_MAX} characters (this one is ${text.length}). Shorten it.`,
      };
    }
    const next = text || null;
    if ((column.description ?? null) === next) {
      return { column: column.name, status: "unchanged", detail: next ? "already has this description" : "already has no description" };
    }
    return {
      column: column.name,
      status: "will_apply",
      detail: next ? `description → "${next}"` : "description cleared",
      columnId: column.id,
      description: next,
    };
  });
}

// ── Option additions ─────────────────────────────────────────────────────

export interface OptionDraft {
  label: string;
  color?: string;
  group?: StatusGroup;
}

export type OptionAddRefusalKind = "system" | "protected" | "type" | "empty" | "too-many";

export interface OptionAddsPlan {
  refusal?: string;
  refusalKind?: OptionAddRefusalKind;
  /** The options to add (or the full set, under `replace`), cleaned, in order. */
  cleaned: OptionDraft[];
  /** Labels the column already has (add mode), as the caller sent them. */
  skippedExisting: string[];
}

/**
 * Clean a set of options for a select-family column: trim and cap labels,
 * collapse case-insensitive duplicates, keep only slug-shaped colour
 * intents, default status options to the todo group. In add mode a label
 * the column already has is reported, never re-added.
 *
 * An empty `cleaned` with no refusal is an ANSWER (everything already
 * exists, or every label was blank) — the caller phrases it.
 */
export function planOptionAdds(input: {
  column: DataColumn;
  live: DataColumn[];
  options: ReadonlyArray<OptionDraft>;
  replace?: boolean;
}): OptionAddsPlan {
  const { column } = input;
  const refuse = (refusalKind: OptionAddRefusalKind, refusal: string): OptionAddsPlan => ({
    refusal,
    refusalKind,
    cleaned: [],
    skippedExisting: [],
  });
  // Charter-ledger machinery: the quest code writes option ids it minted.
  if (column.config?.system === true) {
    return refuse(
      "system",
      `"${column.name}" is a SYSTEM column of a charter ledger — its options are written by the quest machinery and are locked. Add a NEW column for a user-controlled vocabulary instead.`
    );
  }
  if (isProtectedColumn(column)) return refuse("protected", protectedColumnReason(column.name));
  if (!SELECT_LIKE.has(column.type)) {
    const selectLikes = input.live.filter((c) => SELECT_LIKE.has(c.type));
    return refuse(
      "type",
      `"${column.name}" is a ${column.type} column — options belong to select, multi-select, and status columns${
        selectLikes.length > 0 ? ` (here: ${namesOf(selectLikes)})` : " (this table has none)"
      }.`
    );
  }
  if (input.options.length === 0) return refuse("empty", "No options given — propose at least one.");
  if (input.options.length > OPTION_ADD_MAX) {
    return refuse(
      "too-many",
      `At most ${OPTION_ADD_MAX} options per proposal — a longer vocabulary than that is usually a sign the column wants free text instead.`
    );
  }

  const existingLower = new Set((column.config?.options ?? []).map((o) => o.label.trim().toLowerCase()));
  const replace = input.replace === true;
  const seen = new Set<string>();
  const cleaned: OptionDraft[] = [];
  const skippedExisting: string[] = [];
  for (const raw of input.options) {
    const label = raw.label.trim().slice(0, 120);
    if (!label) continue;
    const lower = label.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    if (!replace && existingLower.has(lower)) {
      skippedExisting.push(label);
      continue;
    }
    cleaned.push({
      label,
      // Colour intents are free-form tokens for the renderer; keep only
      // slug-shaped values so junk never reaches config.
      ...(raw.color && /^[a-z][a-z0-9-]{0,23}$/.test(raw.color) ? { color: raw.color } : {}),
      ...(column.type === "status" ? { group: raw.group ?? "todo" } : {}),
    });
  }
  return { cleaned, skippedExisting };
}

// ── Moves ────────────────────────────────────────────────────────────────

export interface MoveRequest {
  column: string;
  after?: string;
  before?: string;
}

/** A column as the move planner sees it: live columns, plus adds not yet written. */
export interface OrderedColumn {
  id: string;
  name: string;
  position: string;
  /** The user protected it from AI changes: it may anchor a move, never be moved. */
  protected?: boolean;
}

export interface PlannedMove {
  column: string;
  status: EditStatus;
  detail: string;
  /** Set when will_apply. */
  columnId?: string;
  /** Set when will_apply: the fractional key that lands it there. */
  position?: string;
}

/** Synthetic entries for columns an `add` will append, in order — moves may name them. */
export function withPendingAdds(live: OrderedColumn[], addedNames: ReadonlyArray<string>): OrderedColumn[] {
  const sorted = sortByPosition(live);
  let last = sorted.length > 0 ? sorted[sorted.length - 1].position : null;
  const pending = addedNames.map((name) => {
    last = keyAtEnd(last);
    return { id: `pending:${name}`, name, position: last };
  });
  return [...sorted, ...pending];
}

function sortByPosition(columns: OrderedColumn[]): OrderedColumn[] {
  return [...columns].sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : 1));
}

function findOrdered(columns: OrderedColumn[], ref: string): OrderedColumn | undefined {
  const lower = ref.trim().toLowerCase();
  return columns.find((c) => c.id === ref) ?? columns.find((c) => c.name.trim().toLowerCase() === lower);
}

/**
 * Place columns relative to others, in request order: each move sees the
 * order the earlier ones produced. Relative on purpose — "after Company"
 * still means the same thing if someone reorders other columns meanwhile —
 * and each will_apply move rewrites ONE column's fractional key.
 *
 * A move only ever happens because the user asked for that placement; this
 * planner judges whether it CAN, not whether it should.
 */
export function planMoves(columns: OrderedColumn[], requests: ReadonlyArray<MoveRequest>): PlannedMove[] {
  let order = sortByPosition(columns);
  return requests.map((req): PlannedMove => {
    const hasAfter = !!req.after?.trim();
    const hasBefore = !!req.before?.trim();
    if (hasAfter === hasBefore) {
      return { column: req.column, status: "refused", detail: "Give exactly one of after or before." };
    }
    const column = findOrdered(order, req.column);
    if (!column) return { column: req.column, status: "refused", detail: `No column named "${req.column}". Columns: ${namesOf(order)}.` };
    const anchorRef = (hasAfter ? req.after : req.before)!;
    const anchor = findOrdered(order, anchorRef);
    if (!anchor) return { column: column.name, status: "refused", detail: `No column named "${anchorRef}" to place it ${hasAfter ? "after" : "before"}. Columns: ${namesOf(order)}.` };
    if (column.protected) {
      return { column: column.name, status: "refused", detail: protectedColumnReason(column.name) };
    }
    if (anchor.id === column.id) {
      return { column: column.name, status: "refused", detail: "A column cannot be placed relative to itself." };
    }

    const from = order.findIndex((c) => c.id === column.id);
    const rest = order.filter((c) => c.id !== column.id);
    const anchorAt = rest.findIndex((c) => c.id === anchor.id);
    const to = hasAfter ? anchorAt + 1 : anchorAt;
    const where = `${hasAfter ? "after" : "before"} ${anchor.name}`;
    if (to === from) return { column: column.name, status: "unchanged", detail: `already ${where}` };

    const prev = to > 0 ? rest[to - 1].position : null;
    const next = to < rest.length ? rest[to].position : null;
    let position: string;
    try {
      position = keyBetween(prev, next);
    } catch {
      // Neighbours whose keys leave no room between them — equal, or not
      // valid fractional keys (only reachable through hand-edited data).
      // Refuse rather than guess.
      return { column: column.name, status: "refused", detail: `Could not compute a position ${where}: the neighbouring columns' sort keys leave no room between them. Ask the user to drag it in the grid.` };
    }
    const moved = { ...column, position };
    order = [...rest.slice(0, to), moved, ...rest.slice(to)];
    return { column: column.name, status: "will_apply", detail: `moves ${where}`, columnId: column.id, position };
  });
}
