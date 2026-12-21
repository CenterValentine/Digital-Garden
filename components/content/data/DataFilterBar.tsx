"use client";

/**
 * Per-view filter editor (plan Phase 2).
 *
 * A flat list of AND-joined conditions — the stored tree supports arbitrary
 * AND/OR nesting (plan B8c), but the editor deliberately starts with the
 * shape people actually build: "Status is Reading AND Rating > 3". OR groups
 * get UI when a use case demands them; the storage already supports it, so
 * that day costs a component, not a migration.
 *
 * Filters belong to the VIEW and run server-side (filterToWhere), so a
 * filtered board and a filtered grid both come back pre-narrowed and
 * pagination stays correct.
 */

import { useCallback, useImperativeHandle, useState } from "react";
import { ArrowUpDown, ListFilter, Plus, Trash2 } from "lucide-react";
import { cn } from "@/lib/core/utils";
import {
  isFilterGroup,
  operatorsForType,
  sortStatusOptions,
  type DataColumn,
  type DataSort,
  type DataView,
  type FilterCondition,
  type FilterNode,
  type FilterOperator,
} from "@/lib/domain/data";
import { PanelPortal } from "./PanelPortal";

const OPERATOR_LABEL: Record<FilterOperator, string> = {
  isEmpty: "is empty",
  isNotEmpty: "is not empty",
  is: "is",
  isNot: "is not",
  contains: "contains",
  notContains: "doesn't contain",
  startsWith: "starts with",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  hasAny: "has any of",
  hasAll: "has all of",
  hasNone: "has none of",
  isWithin: "is within",
};

const DATE_WINDOWS = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["last7Days", "Last 7 days"],
  ["last30Days", "Last 30 days"],
  ["thisMonth", "This month"],
  ["thisYear", "This year"],
] as const;

const fieldClass = cn(
  "rounded-md border border-border bg-background px-2 py-1 text-xs",
  "outline-none focus:ring-2 focus:ring-primary"
);

/** The editor's working shape: the flat AND list. */
function toConditions(filters: FilterNode | null | undefined): FilterCondition[] {
  if (!filters || !isFilterGroup(filters)) return [];
  return filters.children.filter((c): c is FilterCondition => !isFilterGroup(c));
}

/** Types a sort can order meaningfully. multiSelect and files have no single value. */
export const SORTABLE_TYPES: ReadonlySet<string> = new Set([
  "text",
  "longText",
  "number",
  "checkbox",
  "date",
  "select",
  "status",
  "url",
  "email",
  "phone",
]);

/**
 * What a sort means for a column's type, in the words a header menu shows
 * next to "Sort ascending / descending" — "A → Z" reads faster than the
 * direction's name.
 */
export function sortDirectionHints(type: string): { asc: string; desc: string } {
  switch (type) {
    case "number":
      return { asc: "1 → 9", desc: "9 → 1" };
    case "date":
      return { asc: "Old → New", desc: "New → Old" };
    case "checkbox":
      return { asc: "☐ → ☑", desc: "☑ → ☐" };
    case "select":
    case "status":
      return { asc: "Option order", desc: "Reversed" };
    default:
      return { asc: "A → Z", desc: "Z → A" };
  }
}

/** Opened from outside the bar — a column header's "Filter by this column…". */
export interface DataFilterBarHandle {
  /** Open the filter panel with a new condition on this column, ready to fill in. */
  openFilterFor: (columnId: string) => void;
}

interface DataFilterBarProps {
  view: DataView;
  columns: DataColumn[];
  canWrite: boolean;
  onSave: (filters: FilterNode) => Promise<void>;
  onSaveSorts: (sorts: DataSort[]) => Promise<void>;
  /** Lets the grid open the panel preset to a column (header menus). */
  handleRef?: React.Ref<DataFilterBarHandle>;
}

export function DataFilterBar({ view, columns, canWrite, onSave, onSaveSorts, handleRef }: DataFilterBarProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterCondition[] | null>(null);
  const active = toConditions(view.filters);
  const locked = view.access === "locked";

  const conditions = draft ?? active;

  // The header menus' entry point: the SAME panel and the SAME draft as the
  // Filter button, with a new condition on the chosen column appended — so
  // both ways in edit one list and save through one Apply.
  useImperativeHandle(
    handleRef,
    () => ({
      openFilterFor: (columnId: string) => {
        const column = columns.find((c) => c.id === columnId);
        if (!column || operatorsForType(column.type).length === 0) return;
        setDraft((cur) => [
          ...(cur ?? toConditions(view.filters)),
          { columnId, operator: operatorsForType(column.type)[0] },
        ]);
        setOpen(true);
      },
    }),
    [columns, view.filters]
  );

  const close = useCallback(() => {
    setOpen(false);
    setDraft(null);
  }, []);

  const save = useCallback(async () => {
    if (!draft) {
      close();
      return;
    }
    // Complete conditions only — a half-built row (no value where one is
    // required) is dropped rather than saved as an always-false clause.
    const complete = draft.filter(
      (c) =>
        c.operator === "isEmpty" ||
        c.operator === "isNotEmpty" ||
        (c.value !== undefined && c.value !== "")
    );
    await onSave({ op: "and", children: complete });
    close();
  }, [draft, onSave, close]);

  const filterable = columns.filter(
    (c) => operatorsForType(c.type).length > 0
  );

  return (
    <div className="relative flex items-center gap-2 border-b border-border/60 px-3 py-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex items-center gap-1.5 rounded px-2 py-1 text-xs",
          active.length > 0
            ? "bg-primary-fill/10 font-medium text-primary"
            : "text-muted-foreground hover:bg-muted"
        )}
      >
        <ListFilter className="h-3.5 w-3.5" />
        Filter
        {active.length > 0 && (
          <span className="font-mono text-[10px] tabular-nums">{active.length}</span>
        )}
      </button>

      <SortButton
        view={view}
        columns={columns}
        canWrite={canWrite}
        onSave={onSaveSorts}
      />

      <PanelPortal open={open} onDismiss={close} className="w-[22rem]">
        <div className="flex flex-col gap-2">
          {conditions.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No filters — every row shows.
            </p>
          )}
          {conditions.map((condition, i) => (
            <ConditionRow
              key={i}
              condition={condition}
              columns={filterable}
              disabled={!canWrite || locked}
              onChange={(next) => {
                const list = [...conditions];
                list[i] = next;
                setDraft(list);
              }}
              onRemove={() => setDraft(conditions.filter((_, j) => j !== i))}
            />
          ))}

          <div className="mt-1 flex items-center justify-between">
            <button
              type="button"
              disabled={!canWrite || locked || filterable.length === 0}
              onClick={() => {
                const col = filterable[0];
                setDraft([
                  ...conditions,
                  { columnId: col.id, operator: operatorsForType(col.type)[0] },
                ]);
              }}
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted disabled:opacity-40"
            >
              <Plus className="h-3 w-3" />
              Add filter
            </button>
            <button
              type="button"
              disabled={!canWrite || locked || draft === null}
              onClick={() => void save()}
              className="rounded bg-primary-fill px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-40"
            >
              Apply
            </button>
          </div>
          {locked && (
            <p className="text-[10px] text-muted-foreground">
              This view is locked — its filters cannot change.
            </p>
          )}
        </div>
      </PanelPortal>
    </div>
  );
}

// ── One condition ────────────────────────────────────────────────────────

interface ConditionRowProps {
  condition: FilterCondition;
  columns: DataColumn[];
  disabled: boolean;
  onChange: (next: FilterCondition) => void;
  onRemove: () => void;
}

function ConditionRow({ condition, columns, disabled, onChange, onRemove }: ConditionRowProps) {
  const column = columns.find((c) => c.id === condition.columnId) ?? columns[0];
  if (!column) return null;
  const operators = operatorsForType(column.type);
  const needsValue =
    condition.operator !== "isEmpty" && condition.operator !== "isNotEmpty";

  // Two lines: selects + remove on the first, the VALUE on its own
  // full-width second line. The first cut squeezed the value input into the
  // leftovers of a 256px panel, which collapsed it to a sliver — typed text
  // had nowhere to render (owner bug, 2026-08-24).
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border/60 p-1.5">
      <div className="flex items-center gap-1.5">
        <select
          value={column.id}
          disabled={disabled}
          onChange={(e) => {
            const next = columns.find((c) => c.id === e.target.value);
            if (!next) return;
            // Column change resets operator + value — operators are per-type
            // and a stale value silently filters wrong.
            onChange({
              columnId: next.id,
              operator: operatorsForType(next.type)[0],
            });
          }}
          className={cn(fieldClass, "min-w-0 flex-1")}
        >
          {columns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          value={condition.operator}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              columnId: column.id,
              operator: e.target.value as FilterOperator,
            })
          }
          className={cn(fieldClass, "min-w-0 flex-1")}
        >
          {operators.map((op) => (
            <option key={op} value={op}>
              {OPERATOR_LABEL[op]}
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={disabled}
          onClick={onRemove}
          aria-label="Remove filter"
          className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive-fill/10 hover:text-destructive disabled:opacity-40"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>

      {needsValue && (
        <ValueInput
          column={column}
          condition={condition}
          disabled={disabled}
          onChange={onChange}
        />
      )}
    </div>
  );
}

interface ValueInputProps {
  column: DataColumn;
  condition: FilterCondition;
  disabled: boolean;
  onChange: (next: FilterCondition) => void;
}

function ValueInput({ column, condition, disabled, onChange }: ValueInputProps) {
  const set = (value: FilterCondition["value"]) =>
    onChange({ ...condition, value });

  if (condition.operator === "isWithin") {
    return (
      <select
        value={typeof condition.value === "string" ? condition.value : ""}
        disabled={disabled}
        onChange={(e) => set(e.target.value)}
        className={cn(fieldClass, "w-full")}
      >
        <option value="">Choose…</option>
        {DATE_WINDOWS.map(([v, label]) => (
          <option key={v} value={v}>
            {label}
          </option>
        ))}
      </select>
    );
  }

  if (
    column.type === "select" ||
    column.type === "status" ||
    column.type === "multiSelect"
  ) {
    const options =
      column.type === "status"
        ? sortStatusOptions(column.config.options ?? [])
        : (column.config.options ?? []);
    const isSetOp =
      condition.operator === "hasAny" ||
      condition.operator === "hasAll" ||
      condition.operator === "hasNone";
    const current = isSetOp
      ? Array.isArray(condition.value)
        ? (condition.value[0] ?? "")
        : ""
      : typeof condition.value === "string"
        ? condition.value
        : "";
    return (
      <select
        value={current}
        disabled={disabled}
        onChange={(e) =>
          // Set operators carry arrays (plan B8c); the v1 editor picks one
          // option, stored as a one-element array.
          set(isSetOp ? [e.target.value] : e.target.value)
        }
        className={cn(fieldClass, "w-full")}
      >
        <option value="">Choose…</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }

  if (column.type === "checkbox") {
    return (
      <select
        value={condition.value === true ? "true" : condition.value === false ? "false" : ""}
        disabled={disabled}
        onChange={(e) => set(e.target.value === "true")}
        className={cn(fieldClass, "w-full")}
      >
        <option value="">Choose…</option>
        <option value="true">Checked</option>
        <option value="false">Unchecked</option>
      </select>
    );
  }

  return (
    <input
      type={
        column.type === "number" ? "number" : column.type === "date" ? "date" : "text"
      }
      value={typeof condition.value === "string" || typeof condition.value === "number" ? String(condition.value) : ""}
      disabled={disabled}
      onChange={(e) =>
        set(
          column.type === "number" && e.target.value !== ""
            ? Number(e.target.value)
            : e.target.value
        )
      }
      placeholder="Value"
      className={cn(fieldClass, "w-full")}
    />
  );
}


// ── Sorts ────────────────────────────────────────────────────────────────

interface SortButtonProps {
  view: DataView;
  columns: DataColumn[];
  canWrite: boolean;
  onSave: (sorts: DataSort[]) => Promise<void>;
}

/**
 * Per-view sort editor. Up to three (column, direction) pairs, applied in
 * order. Sorting runs SERVER-side through the raw ORDER BY path — never a
 * page-local shuffle — so it stays correct past the first page.
 */
function SortButton({ view, columns, canWrite, onSave }: SortButtonProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DataSort[] | null>(null);
  const active = view.sorts ?? [];
  const locked = view.access === "locked";
  const sorts = draft ?? active;
  const sortable = columns.filter((c) => SORTABLE_TYPES.has(c.type));

  const close = useCallback(() => {
    setOpen(false);
    setDraft(null);
  }, []);

  const apply = useCallback(async () => {
    if (draft) await onSave(draft);
    close();
  }, [draft, onSave, close]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex items-center gap-1.5 rounded px-2 py-1 text-xs",
          active.length > 0
            ? "bg-primary-fill/10 font-medium text-primary"
            : "text-muted-foreground hover:bg-muted"
        )}
      >
        <ArrowUpDown className="h-3.5 w-3.5" />
        Sort
        {active.length > 0 && (
          <span className="font-mono text-[10px] tabular-nums">{active.length}</span>
        )}
      </button>

      <PanelPortal open={open} onDismiss={close} className="w-72">
        <div className="flex flex-col gap-2">
          {sorts.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No sorts — rows keep their manual order.
            </p>
          )}
          {sorts.map((sort, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <select
                value={sort.columnId}
                disabled={!canWrite || locked}
                onChange={(e) => {
                  const list = [...sorts];
                  list[i] = { ...sort, columnId: e.target.value };
                  setDraft(list);
                }}
                className={cn(fieldClass, "min-w-0 flex-1")}
              >
                {sortable.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={sort.direction}
                disabled={!canWrite || locked}
                onChange={(e) => {
                  const list = [...sorts];
                  list[i] = {
                    ...sort,
                    direction: e.target.value as DataSort["direction"],
                  };
                  setDraft(list);
                }}
                className={cn(fieldClass, "shrink-0")}
              >
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>
              <button
                type="button"
                disabled={!canWrite || locked}
                onClick={() => setDraft(sorts.filter((_, j) => j !== i))}
                aria-label="Remove sort"
                className="shrink-0 rounded p-1 text-muted-foreground hover:bg-destructive-fill/10 hover:text-destructive disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}

          <div className="mt-1 flex items-center justify-between">
            <button
              type="button"
              disabled={!canWrite || locked || sorts.length >= 3 || sortable.length === 0}
              onClick={() =>
                setDraft([
                  ...sorts,
                  { columnId: sortable[0].id, direction: "asc" },
                ])
              }
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted disabled:opacity-40"
            >
              <Plus className="h-3 w-3" />
              Add sort
            </button>
            <button
              type="button"
              disabled={!canWrite || locked || draft === null}
              onClick={() => void apply()}
              className="rounded bg-primary-fill px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-40"
            >
              Apply
            </button>
          </div>
          {locked && (
            <p className="text-[10px] text-muted-foreground">
              This view is locked — its sorts cannot change.
            </p>
          )}
        </div>
      </PanelPortal>
    </>
  );
}
