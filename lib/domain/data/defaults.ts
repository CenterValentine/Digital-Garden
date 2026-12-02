/**
 * What a brand-new database looks like, and the form-label fallback chain.
 *
 * Pure — safe to import from client components.
 */

import { keyAtEnd, generateColumnKey } from "./ordering";
import { encodeCell, isEncodeError } from "./cells";
import {
  STATUS_GROUPS,
  type CellValue,
  type DataColumn,
  type DataColumnConfig,
  type DataColumnType,
  type DataView,
  type FormFieldConfig,
  type SelectOption,
  type StatusGroup,
} from "./types";

// ── Empty state ──────────────────────────────────────────────────────────

/**
 * A new database gets ONE text column named "Name" and nothing else.
 *
 * Deliberately not Notion's Name/Tags/Date: columns a user did not ask for
 * are noise they must delete before they can start, and adding `status` or a
 * date is one click away. The primary column has to exist because promotion
 * and titles depend on it (plan Phase 1a).
 */
export function buildDefaultColumns(): Array<
  Pick<DataColumn, "key" | "name" | "type" | "position" | "isPrimary" | "config" | "description">
> {
  return [
    {
      key: generateColumnKey(),
      name: "Name",
      type: "text",
      position: keyAtEnd(null),
      isPrimary: true,
      config: {},
      description: null,
    },
  ];
}

/** The implicit first view. Every table has at least one. */
export function buildDefaultView(): Pick<
  DataView,
  "name" | "mode" | "access" | "filters" | "sorts" | "groupByColumnId" | "columnPrefs" | "config" | "position" | "section"
> {
  return {
    name: "All",
    mode: "grid",
    access: "collaborative",
    section: null,
    filters: { op: "and", children: [] },
    sorts: [],
    groupByColumnId: null,
    columnPrefs: {},
    config: {},
    position: keyAtEnd(null),
  };
}

// ── Status options ───────────────────────────────────────────────────────

const STATUS_SEED: Array<{ label: string; group: StatusGroup; color: string }> = [
  { label: "Not started", group: "todo", color: "neutral" },
  { label: "In progress", group: "active", color: "primary" },
  { label: "Done", group: "done", color: "success" },
];

/**
 * Seed options for a new `status` column. A status column with no options is
 * useless — a board built on it renders zero groups — so it is created
 * populated and the user edits from there.
 */
export function buildDefaultStatusOptions(): SelectOption[] {
  return STATUS_SEED.map((s) => ({
    id: generateColumnKey(),
    label: s.label,
    color: s.color,
    group: s.group,
  }));
}

/**
 * The config a brand-new `status` column gets: the seed options, and new
 * rows starting in the first To-do option. A status a row was never given
 * is almost never what the user meant — it lands in the board's "No status"
 * lane — so the column starts with a default the user can change or clear.
 */
export function buildDefaultStatusConfig(): Pick<DataColumnConfig, "options" | "defaultValue"> {
  const options = buildDefaultStatusOptions();
  const first = options.find((o) => o.group === "todo") ?? options[0];
  return { options, ...(first ? { defaultValue: first.id } : {}) };
}

/**
 * Types whose new rows may start with a value. Everything that stores a
 * plain value the column editor can express. Person, contentLink and file
 * are deferred (their chips need hydrated names); relation, lookup, rollup
 * and the system types store nothing in the row to default.
 */
export const DEFAULTABLE_COLUMN_TYPES: readonly DataColumnType[] = [
  "text",
  "longText",
  "number",
  "checkbox",
  "date",
  "select",
  "status",
  "multiSelect",
  "url",
  "email",
  "phone",
];

const OPTION_TYPES: readonly DataColumnType[] = ["select", "status", "multiSelect"];

/** What a row being created right now needs to resolve "today". */
export interface DefaultContext {
  /**
   * The creator's local calendar day, "YYYY-MM-DD" — sent by the browser
   * that adds the row, because the server knows no user timezone. Absent
   * (AI, MCP, quests) → the UTC day.
   */
  localDate?: string;
  now?: Date;
}

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The browser's own calendar day — what "Today" means to the person clicking. */
export function localDateKey(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The cell value a new row of this column starts with, or null.
 *
 * ONE resolver for every creation path (createRows calls it), and the
 * value goes back through `encodeCell`, the same encoder a cell write runs:
 * a default the column has since outgrown is skipped rather than written as
 * a bad cell. Option defaults first drop ids that no longer name an option,
 * so removing one ticked option trims a list default instead of voiding it;
 * a list keeps option order, and status/select take the first live id.
 */
/**
 * The fields a default needs — all `encodeCell` reads (name for its
 * messages, type, config) — so schema rows that are not full DataColumns
 * (the AI digest, the schema export) resolve through the same code.
 */
export type DefaultableColumn = Pick<DataColumn, "name" | "type" | "config"> & {
  deletedAt?: string | null;
};

export function resolveColumnDefault(
  column: DefaultableColumn,
  ctx: DefaultContext = {}
): CellValue | null {
  if (column.deletedAt || !DEFAULTABLE_COLUMN_TYPES.includes(column.type)) return null;
  const config = column.config ?? {};

  if (column.type === "checkbox") return config.defaultChecked === true ? true : null;

  if (column.type === "date" && config.defaultToday) {
    const now = ctx.now ?? new Date();
    if (config.includeTime) return now.toISOString();
    return ctx.localDate && LOCAL_DATE.test(ctx.localDate)
      ? ctx.localDate
      : now.toISOString().slice(0, 10);
  }

  let raw: CellValue | undefined = config.defaultValue;
  if (raw === undefined || raw === null) return null;

  if (OPTION_TYPES.includes(column.type)) {
    const wanted = new Set(Array.isArray(raw) ? raw : [raw]);
    const live = (config.options ?? []).filter((o) => wanted.has(o.id)).map((o) => o.id);
    if (live.length === 0) return null;
    raw = column.type === "multiSelect" ? live : live[0];
  }

  // Safe widening: encodeCell reads only name, type and config.
  const encoded = encodeCell(column as DataColumn, raw);
  if (isEncodeError(encoded) || encoded.value === undefined) return null;
  return encoded.value;
}

/** The default as words, for the AI's schema description. Null = none. */
export function describeColumnDefault(column: DefaultableColumn): string | null {
  if (column.type === "date" && column.config?.defaultToday) {
    return column.config.includeTime ? "the moment it is created" : "the day it is created";
  }
  const value = resolveColumnDefault(column);
  if (value === null) return null;
  if (OPTION_TYPES.includes(column.type)) {
    const ids = Array.isArray(value) ? value : [value];
    return ids
      .map((id) => column.config.options?.find((o) => o.id === id)?.label ?? id)
      .join(", ");
  }
  return typeof value === "boolean" ? (value ? "checked" : "unchecked") : String(value);
}

/** Board column order. Ungrouped options sort last, preserving their order. */
export const STATUS_GROUP_ORDER: readonly StatusGroup[] = STATUS_GROUPS;

/** How each group reads in the column editor's picker. */
export const STATUS_GROUP_LABEL: Record<StatusGroup, string> = {
  todo: "To do",
  active: "Active",
  done: "Done",
  canceled: "Canceled",
};

export function sortStatusOptions(options: SelectOption[]): SelectOption[] {
  return [...options].sort((a, b) => {
    const ai = a.group ? STATUS_GROUP_ORDER.indexOf(a.group) : STATUS_GROUP_ORDER.length;
    const bi = b.group ? STATUS_GROUP_ORDER.indexOf(b.group) : STATUS_GROUP_ORDER.length;
    return ai - bi;
  });
}

// ── Form labelling (plan O15) ────────────────────────────────────────────

/**
 * Resolve a form field's label and help text.
 *
 *   label = view override  ??  column.name
 *   help  = view override  ??  column.description  ??  none
 *
 * The override lives on the VIEW, not the column, for two reasons. A grid
 * header is terse because a column is narrow ("Est. hrs") while a form label
 * can afford a sentence. And `column.description` is written for the AI that
 * maintains the table — internal phrasing — whereas form help addresses
 * whoever is filling the form in, possibly a stranger. One table may need a
 * public submission form and an internal intake form whose wording differs;
 * column-level storage makes that impossible.
 */
export function resolveFormField(
  column: DataColumn,
  override: FormFieldConfig | undefined
): { label: string; help: string | null; required: boolean; hidden: boolean; placeholder: string | null } {
  return {
    label: override?.label?.trim() || column.name,
    help: override?.help?.trim() || column.description || null,
    required: override?.required ?? false,
    hidden: override?.hidden ?? false,
    placeholder: override?.placeholder?.trim() || null,
  };
}
