"use client";

/**
 * Column editing: the add-column popover and the per-column header menu.
 *
 * Both panels are PORTALED to <body> and positioned with
 * `calculateMenuPosition` — the repo's canonical menu pattern (CLAUDE.md
 * "Menu Positioning"; same approach as ContextMenu and ContentTreePicker).
 * The first version rendered them `position: absolute` inside the header
 * cell, where the grid's overflow container clipped them and the left
 * sidebar painted over them. Portal + viewport-aware placement is the fix
 * that cannot regress per-panel.
 *
 * Type is chosen at creation and never afterwards (plan O4) — the edit menu
 * shows the type but offers no way to change it. Coercing every existing cell
 * is lossy in ways a preview cannot honestly convey, and "add a column and
 * migrate" is both cheaper to build and clearer about what happens to data.
 */

import { useCallback, useEffect, useState } from "react";
import { Check, GripVertical, Lock, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { PanelPortal } from "./PanelPortal";
import { ToggleSwitch } from "./ToggleSwitch";
import { FieldInput } from "./DataRowFields";
import {
  DEFAULTABLE_COLUMN_TYPES,
  encodeCell,
  formatNumberCell,
  generateColumnKey,
  isEncodeError,
  IMPLEMENTED_COLUMN_TYPES,
  ROLLUP_FNS,
  STATUS_GROUP_LABEL,
  STATUS_GROUPS,
  type CellValue,
  type DataColumn,
  type DataColumnConfig,
  type DataColumnType,
  type RollupFn,
  type SelectOption,
  type StatusGroup,
  moveEntry,
  NO_VALUE_ENTRY,
  splitNoValueEntry,
  withNoValueEntry,
} from "@/lib/domain/data";

export const TYPE_LABEL: Partial<Record<DataColumnType, string>> = {
  text: "Text",
  longText: "Long text",
  number: "Number",
  checkbox: "Checkbox",
  date: "Date",
  select: "Select",
  multiSelect: "Multi-select",
  status: "Status",
  url: "URL",
  email: "Email",
  relation: "Relation",
  lookup: "Lookup",
  rollup: "Rollup",
  contentLink: "Content link",
  person: "Person",
  file: "File",
};

const ROLLUP_LABEL: Record<RollupFn, string> = {
  count: "Count",
  sum: "Sum",
  min: "Min",
  max: "Max",
  join: "Join values",
};

/**
 * Offered currency codes — a closed list rather than free text because a
 * bad ISO code makes Intl.NumberFormat throw (the formatter degrades to
 * raw, but the user would see their choice silently ignored).
 */
const CURRENCY_CODES: ReadonlyArray<{ code: string; label: string }> = [
  { code: "USD", label: "USD — US Dollar ($)" },
  { code: "EUR", label: "EUR — Euro (€)" },
  { code: "GBP", label: "GBP — British Pound (£)" },
  { code: "JPY", label: "JPY — Japanese Yen (¥)" },
  { code: "CAD", label: "CAD — Canadian Dollar" },
  { code: "AUD", label: "AUD — Australian Dollar" },
  { code: "CHF", label: "CHF — Swiss Franc" },
  { code: "CNY", label: "CNY — Chinese Yuan (¥)" },
  { code: "INR", label: "INR — Indian Rupee (₹)" },
  { code: "KRW", label: "KRW — South Korean Won (₩)" },
  { code: "MXN", label: "MXN — Mexican Peso" },
  { code: "BRL", label: "BRL — Brazilian Real" },
  { code: "SEK", label: "SEK — Swedish Krona" },
  { code: "NOK", label: "NOK — Norwegian Krone" },
  { code: "DKK", label: "DKK — Danish Krone" },
  { code: "PLN", label: "PLN — Polish Złoty" },
  { code: "SGD", label: "SGD — Singapore Dollar" },
  { code: "HKD", label: "HKD — Hong Kong Dollar" },
  { code: "NZD", label: "NZD — New Zealand Dollar" },
  { code: "ZAR", label: "ZAR — South African Rand" },
];

const fieldClass = cn(
  "w-full rounded-md border border-border bg-background px-2 py-1.5",
  "text-xs outline-none focus:ring-2 focus:ring-primary"
);

// ── Add ──────────────────────────────────────────────────────────────────

interface AddColumnButtonProps {
  /** The table this column joins — excluded from relation targets (self-
   * relations are a later decision, not an accident waiting to happen). */
  tableId: string;
  /** Existing columns — lookup/rollup pick a relation to read through. */
  columns: DataColumn[];
  onAdd: (input: {
    name: string;
    type: DataColumnType;
    config?: DataColumnConfig;
    createBacklink?: boolean;
  }) => Promise<void>;
}

/** Picker-only pseudo-type: creates a `file` column with imageOnly set. */
const IMAGES_KIND = "__images__";


/** Display label — "Images" for the imageOnly file specialization. */
export function columnTypeLabel(column: DataColumn): string {
  if (column.type === "file" && column.config?.imageOnly) return "Images";
  if (column.type === "multiSelect" && column.config?.freeform)
    return "Multi-Select (free-form)";
  return TYPE_LABEL[column.type] ?? column.type;
}

export function AddColumnButton({ tableId, columns, onAdd }: AddColumnButtonProps) {
  const [open, setOpen] = useState(false);
  return (
    <div className="shrink-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        title="Add column"
        className="flex h-full w-10 items-center justify-center text-muted-foreground hover:bg-muted"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      <AddColumnPanel
        tableId={tableId}
        columns={columns}
        onAdd={onAdd}
        open={open}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}

/**
 * The add-column form in its panel — ONE form for every way in: the header
 * row's "+" and the column context menu's "Insert column left/right" (which
 * mounts it on the clicked column's header, so it opens right there). The
 * panel anchors to the element it is rendered inside.
 */
export function AddColumnPanel({
  tableId,
  columns,
  onAdd,
  open,
  onClose,
  heading,
}: AddColumnButtonProps & {
  open: boolean;
  onClose: () => void;
  /** e.g. "Insert column to the left of Stage" — absent for the "+" button. */
  heading?: string;
}) {
  const [name, setName] = useState("");

  const [type, setType] = useState<DataColumnType | typeof IMAGES_KIND>(
    "text"
  );
  const [freeform, setFreeform] = useState(false);
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [titleCase, setTitleCase] = useState(false);
  const [busy, setBusy] = useState(false);
  const [targetDbId, setTargetDbId] = useState("");
  const [withBacklink, setWithBacklink] = useState(true);
  const [databases, setDatabases] = useState<Array<{ id: string; title: string }>>([]);
  // Lookup/rollup wiring: the relation to traverse, the target-table column
  // to read, and (rollup) the aggregation.
  const [throughRelationId, setThroughRelationId] = useState("");
  const [targetColumnId, setTargetColumnId] = useState("");
  const [rollupFn, setRollupFn] = useState<RollupFn>("count");
  const [personSource, setPersonSource] = useState<"person" | "user">("person");
  const [targetColumns, setTargetColumns] = useState<DataColumn[] | null>(null);
  // Checkbox: creation-time default (owner, 2026-08-31 — the setting only
  // living in the edit menu meant a checklist couldn't START checked).
  const [defaultChecked, setDefaultChecked] = useState(false);

  const relationColumns = columns.filter(
    (c) => c.type === "relation" && !c.deletedAt
  );
  const isDerived = type === "lookup" || type === "rollup";
  const needsTargetColumn =
    type === "lookup" || (type === "rollup" && rollupFn !== "count");
  const throughRelation = relationColumns.find(
    (c) => c.id === throughRelationId
  );
  const throughTargetTableId = throughRelation?.config.relationTableId ?? "";

  // Load the chosen relation's target-table schema for the column picker.
  useEffect(() => {
    if (!isDerived || !throughTargetTableId) return;
    let cancelled = false;
    setTargetColumns(null);
    (async () => {
      try {
        const res = await fetch(
          `/api/content/data/${throughTargetTableId}`,
          { credentials: "include" }
        );
        const json = await res.json();
        if (!cancelled && json?.success) {
          setTargetColumns(json.data.table.columns as DataColumn[]);
        }
      } catch {
        if (!cancelled) setTargetColumns([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isDerived, throughTargetTableId]);

  // Relation targets load lazily, first time the type is picked.
  useEffect(() => {
    if (type !== "relation" || databases.length > 0 || !open) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/content/data", { credentials: "include" });
        const json = await res.json();
        if (!cancelled && json?.success) {
          setDatabases(
            (json.data.databases as Array<{ id: string; title: string }>).filter(
              (db) => db.id !== tableId
            )
          );
        }
      } catch {
        // The select stays empty; submit stays disabled — recoverable.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [type, open, databases.length, tableId]);

  const close = useCallback(() => {
    onClose();
    setName("");
    setType("text");
    setTargetDbId("");
    setThroughRelationId("");
    setTargetColumnId("");
    setRollupFn("count");
    setPersonSource("person");
    setTargetColumns(null);
    setDefaultChecked(false);
  }, [onClose]);

  const submit = useCallback(async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    if (type === "relation" && !targetDbId) return;
    if (isDerived && !throughRelationId) return;
    if (needsTargetColumn && !targetColumnId) return;
    setBusy(true);
    try {
      let config: DataColumnConfig | undefined;
      if (type === IMAGES_KIND) config = { imageOnly: true };
      else if (type === "multiSelect" && freeform)
        config = {
          freeform: true,
          splitOn: ",",
          options: [],
          ...(allowDuplicates ? { allowDuplicates: true } : {}),
          ...(titleCase ? { titleCase: true } : {}),
        };
      else if ((type === "multiSelect" || type === "select") && titleCase)
        config = { titleCase: true };
      else if (type === "relation") config = { relationTableId: targetDbId };
      else if (type === "lookup")
        config = {
          relationColumnId: throughRelationId,
          lookupColumnId: targetColumnId,
        };
      else if (type === "rollup")
        config = {
          relationColumnId: throughRelationId,
          rollupFn,
          ...(rollupFn !== "count" ? { rollupColumnId: targetColumnId } : {}),
        };
      else if (type === "person") config = { personSource };
      else if (type === "checkbox" && defaultChecked)
        config = { defaultChecked: true };
      await onAdd({
        name: trimmed,
        type: type === IMAGES_KIND ? "file" : type,
        config,
        createBacklink: type === "relation" ? withBacklink : undefined,
      });
      close();
    } finally {
      setBusy(false);
    }
  }, [
    name,
    type,
    freeform,
    allowDuplicates,
    titleCase,
    targetDbId,
    withBacklink,
    isDerived,
    needsTargetColumn,
    throughRelationId,
    targetColumnId,
    rollupFn,
    personSource,
    defaultChecked,
    busy,
    onAdd,
    close,
  ]);

  return (
      <PanelPortal open={open} onDismiss={close}>
        {heading && (
          <p className="mb-2 text-[11px] font-medium text-foreground/80">{heading}</p>
        )}
        <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Name
        </label>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void submit();
          }}
          placeholder="Column name"
          className={fieldClass}
        />

        <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
          Type
        </label>
        <select
          value={type}
          onChange={(e) =>
            setType(e.target.value as DataColumnType | typeof IMAGES_KIND)
          }
          className={fieldClass}
        >
          {IMPLEMENTED_COLUMN_TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t] ?? t}
            </option>
          ))}
          {/* File specialization, not an enum member (plan D11): image-only
              accept + thumbnail cells with a lightbox. */}
          <option value={IMAGES_KIND}>Images</option>
        </select>
        {type === "multiSelect" && (
          // A SETTING on multi-select, not a second entry in the picker: a
          // "Tags" pseudo-type looked identical to Multi-Select in the
          // dropdown and behaved identically too, because the difference is
          // in how the CELL is edited, not in what the column is (owner,
          // 2026-09-16). Free-form swaps the checklist for a type-and-pill
          // input. The backtick rule is NOT repeated here — it belongs in
          // the editor, where it is actionable.
          <ToggleSwitch
            checked={freeform}
            onChange={setFreeform}
            label="Free-form"
            hint="Type values instead of picking them."
          />
        )}
        {type === "multiSelect" && freeform && (
          // Only offered ALONGSIDE free-form: a controlled vocabulary cannot
          // be picked twice, so duplicates there would only ever be a bug.
          <ToggleSwitch
            checked={allowDuplicates}
            onChange={setAllowDuplicates}
            label="Allow repeats"
            hint="The same value can appear more than once."
            indented
          />
        )}
        {(type === "multiSelect" || type === "select") && (
          // Applies wherever options are MINTED — typed into a free-form
          // cell, or added with "+ New option". With it off, case is
          // significant and `how` beside `How` is a second value.
          <ToggleSwitch
            checked={titleCase}
            onChange={setTitleCase}
            label="Title Case"
            hint="Capitalise new values as they are added."
          />
        )}
        <p className="mt-1.5 text-[10px] leading-snug text-muted-foreground">
          Type is set once. To change it later, add a new column and move the
          values across.
        </p>

        {type === "relation" && (
          <>
            <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Links to
            </label>
            <select
              value={targetDbId}
              onChange={(e) => setTargetDbId(e.target.value)}
              className={fieldClass}
            >
              <option value="">Choose a database…</option>
              {databases.map((db) => (
                <option key={db.id} value={db.id}>
                  {db.title}
                </option>
              ))}
            </select>
            <label className="mt-2 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={withBacklink}
                onChange={(e) => setWithBacklink(e.target.checked)}
                className="h-3.5 w-3.5 accent-current"
              />
              Also add the linked column over there
            </label>
          </>
        )}

        {type === "checkbox" && (
          <label className="mt-3 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={defaultChecked}
              onChange={(e) => setDefaultChecked(e.target.checked)}
              className="h-3.5 w-3.5 accent-current"
            />
            New rows start checked
          </label>
        )}

        {type === "person" && (
          <>
            <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Who it points at
            </label>
            <select
              value={personSource}
              onChange={(e) =>
                setPersonSource(e.target.value as "person" | "user")
              }
              className={fieldClass}
            >
              <option value="person">People (your contacts)</option>
              <option value="user">App users</option>
            </select>
            <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
              People is usually right — it draws from your People extension.
            </p>
          </>
        )}

        {isDerived && (
          <>
            <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              Through relation
            </label>
            {relationColumns.length === 0 ? (
              <p className="text-[11px] text-muted-foreground">
                Add a Relation column first — {TYPE_LABEL[type]} reads its
                values through one.
              </p>
            ) : (
              <select
                value={throughRelationId}
                onChange={(e) => {
                  setThroughRelationId(e.target.value);
                  setTargetColumnId("");
                }}
                className={fieldClass}
              >
                <option value="">Choose a relation…</option>
                {relationColumns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}

            {type === "rollup" && (
              <>
                <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  Calculate
                </label>
                <select
                  value={rollupFn}
                  onChange={(e) => setRollupFn(e.target.value as RollupFn)}
                  className={fieldClass}
                >
                  {ROLLUP_FNS.map((fn) => (
                    <option key={fn} value={fn}>
                      {ROLLUP_LABEL[fn]}
                    </option>
                  ))}
                </select>
              </>
            )}

            {needsTargetColumn && throughRelationId && (
              <>
                <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                  {type === "lookup" ? "Show column" : "Over column"}
                </label>
                <select
                  value={targetColumnId}
                  onChange={(e) => setTargetColumnId(e.target.value)}
                  className={fieldClass}
                >
                  <option value="">
                    {targetColumns === null ? "Loading…" : "Choose a column…"}
                  </option>
                  {(targetColumns ?? [])
                    .filter((c) =>
                      type === "rollup" && rollupFn !== "join"
                        ? c.type === "number"
                        : c.type !== "relation" &&
                          c.type !== "lookup" &&
                          c.type !== "rollup"
                    )
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </>
            )}
          </>
        )}

        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={close}
            className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-muted"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={
              !name.trim() ||
              busy ||
              (type === "relation" && !targetDbId) ||
              (isDerived && !throughRelationId) ||
              (needsTargetColumn && !targetColumnId)
            }
            className="rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-40"
          >
            Add
          </button>
        </div>
      </PanelPortal>
  );
}

// ── Edit ─────────────────────────────────────────────────────────────────

interface ColumnEditFormProps {
  column: DataColumn;
  onSave: (patch: {
    name: string;
    description: string | null;
    config?: DataColumnConfig;
  }) => Promise<void>;
  onDelete: () => Promise<void>;
  /** Called after a successful save — dismiss the popover / collapse the row. */
  onClose: () => void;
  /** The popover autofocuses; the rail's inline form must not steal focus. */
  autoFocus?: boolean;
}

/**
 * Events inside the header-menu popover stop at the popover.
 *
 * It renders through a portal, but React bubbles synthetic events along the
 * COMPONENT tree — so every press, drag and click in here also reached the
 * column header it is mounted in: a press started the header's press-and-
 * hold (holding an option's drag grip re-toggled the menu shut — owner
 * report, 2026-12-02), a drag started the header's column reorder, a drop
 * could MOVE THE COLUMN, a click selected it, a right-click opened its
 * context menu over the editor. Stopped in the bubble phase, after every
 * handler inside has run; the native capture listeners (PanelPortal's
 * click-away) are unaffected.
 */
const stopAtPopover = (e: React.SyntheticEvent) => e.stopPropagation();
const POPOVER_BOUNDARY = {
  onClick: stopAtPopover,
  onDoubleClick: stopAtPopover,
  onContextMenu: stopAtPopover,
  onPointerDown: stopAtPopover,
  onPointerMove: stopAtPopover,
  onPointerUp: stopAtPopover,
  onPointerLeave: stopAtPopover,
  onDragStart: stopAtPopover,
  onDragOver: stopAtPopover,
  onDrop: stopAtPopover,
  onDragEnd: stopAtPopover,
} as const;

/** The header-menu popover: PanelPortal chrome around the shared form. */
export function ColumnMenu({
  column,
  onSave,
  onDelete,
  onClose,
}: ColumnEditFormProps) {
  return (
    <PanelPortal open onDismiss={onClose}>
      <div {...POPOVER_BOUNDARY}>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          {columnTypeLabel(column)}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="text-muted-foreground hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      <ColumnEditForm
        column={column}
        onSave={onSave}
        onDelete={onDelete}
        onClose={onClose}
      />
      </div>
    </PanelPortal>
  );
}

/**
 * Shared column editor — name, description, and per-type config (options
 * for select-likes, formatting for numbers). Rendered by BOTH the header
 * popover above and the context rail (DataSchemaRail), so the two editing
 * surfaces cannot drift.
 */
/** `config` with the user's protection switch applied (absent when off). */
function withProtection(config: DataColumnConfig, protect: boolean): DataColumnConfig {
  const next: DataColumnConfig = { ...config };
  if (protect) next.protected = true;
  else delete next.protected;
  return next;
}

export function ColumnEditForm({
  column,
  onSave,
  onDelete,
  onClose,
  autoFocus = true,
}: ColumnEditFormProps) {
  const [name, setName] = useState(column.name);
  const [description, setDescription] = useState(column.description ?? "");
  const [busy, setBusy] = useState(false);
  // System column (charter ledger machinery — DataColumnConfig.system): name,
  // type, options and existence are locked server-side (mutations.ts). The
  // form mirrors that so a Save never trips the lock — only the description
  // (and, via drag, the position) is sent for these.
  const locked = column.config?.system === true;
  // Protection from AI changes (DataColumnConfig.protected, owner directive
  // 2026-12-01): the user's switch. Every AI planner refuses a protected
  // column; the user's own edits here are unaffected. System columns are
  // already locked, so the switch is not offered for them.
  const [protect, setProtect] = useState(column.config?.protected === true);

  // Options editor (select / multiSelect / status). Cells store option IDS
  // (plan D3), so editing a label here renames it everywhere at once, and
  // removing an option orphans its id in cells — values are kept, display
  // goes blank — which is what makes re-adding or undoing non-destructive.
  const isSelectLike =
    column.type === "select" ||
    column.type === "multiSelect" ||
    column.type === "status";
  const [options, setOptions] = useState<SelectOption[]>(
    () => column.config.options ?? []
  );
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState("");
  // Option ORDER is meaningful: it is the Kanban's column order (and, for a
  // status column, the order within each status group) and the order of
  // every option picker. Reordered here by drag or Alt+↑/↓; saved with Save.
  const [dragOptionIndex, setDragOptionIndex] = useState<number | null>(null);
  const [dropOptionIndex, setDropOptionIndex] = useState<number | null>(null);
  // A Kanban-groupable column also lists a "No <column>" placeholder among
  // its options: where it sits is where the board's no-value lane sits
  // (board-lanes.ts). Not for a list column — it can't group a board.
  const lanesInEditor = column.type === "status" || column.type === "select";
  const [noValueAfter, setNoValueAfter] = useState<string | null | undefined>(
    () => column.config.noValueAfter
  );
  const entryIds = lanesInEditor
    ? withNoValueEntry(options.map((o) => o.id), noValueAfter)
    : options.map((o) => o.id);
  /** Re-split a reordered combined list into option order + placeholder. */
  const applyEntries = (next: string[]) => {
    const { optionIds, noValueAfter: after } = lanesInEditor
      ? splitNoValueEntry(next)
      : { optionIds: next, noValueAfter };
    setNoValueAfter(after);
    setOptions((cur) =>
      optionIds
        .map((id) => cur.find((o) => o.id === id))
        .filter((o): o is SelectOption => Boolean(o))
    );
  };
  const moveOption = (from: number, to: number) => applyEntries(moveEntry(entryIds, from, to));
  // Removing the option the placeholder follows re-anchors it to whatever
  // now precedes it, rather than letting it jump to the end.
  const removeOption = (id: string) => applyEntries(entryIds.filter((x) => x !== id));
  const updateOption = (id: string, patch: Partial<SelectOption>) =>
    setOptions((cur) => cur.map((x) => (x.id === id ? { ...x, ...patch } : x)));

  // The option(s) new rows start with — one for status/select, any number
  // for a list. Derived against the LIVE option list (in option order), so
  // removing a default option in this editor drops it from the default
  // immediately instead of leaving the picker pointing at nothing.
  const isMultiDefault = column.type === "multiSelect";
  const [defaultIds, setDefaultIds] = useState<string[]>(() => {
    const v = isSelectLike ? column.config.defaultValue : undefined;
    return Array.isArray(v) ? v : typeof v === "string" ? [v] : [];
  });
  const labelledOptions = options.filter((o) => o.label.trim());
  const effectiveDefaultIds = labelledOptions
    .filter((o) => defaultIds.includes(o.id))
    .map((o) => o.id)
    .slice(0, isMultiDefault ? undefined : 1);
  const toggleDefault = (id: string) =>
    setDefaultIds((cur) =>
      cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
    );

  // Every other value type: the default is edited with the SAME field the
  // row panel uses for that type (FieldInput), bound to a draft instead of
  // a cell — so a number default gets a number input, a date a date picker,
  // and none of that UI is written twice. Option types keep their own
  // picker above (it shows the live option list); checkbox keeps
  // "New rows start checked".
  const isValueDefault =
    DEFAULTABLE_COLUMN_TYPES.includes(column.type) && !isSelectLike && column.type !== "checkbox";
  const [defaultDraft, setDefaultDraft] = useState<CellValue | undefined>(() =>
    isValueDefault ? column.config.defaultValue : undefined
  );
  const [dateDefaultMode, setDateDefaultMode] = useState<"none" | "today" | "fixed">(() =>
    column.config.defaultToday
      ? "today"
      : column.config.defaultValue !== undefined
        ? "fixed"
        : "none"
  );
  const [defaultError, setDefaultError] = useState<string | null>(null);
  // Bumped to remount the (uncontrolled) field after Clear.
  const [defaultFieldKey, setDefaultFieldKey] = useState(0);

  // Number formatting (display-only — cells keep raw numbers; precision
  // additionally rounds future edits at encode time, as it always has).
  const isNumber = column.type === "number";
  const [numberFormat, setNumberFormat] = useState<
    "plain" | "currency" | "percent"
  >(column.config.numberFormat ?? "plain");
  const [precisionText, setPrecisionText] = useState(
    column.config.precision !== undefined ? String(column.config.precision) : ""
  );
  const [currencyCode, setCurrencyCode] = useState(
    column.config.currencyCode ?? "USD"
  );
  const [useGrouping, setUseGrouping] = useState(
    column.config.useGrouping === true
  );

  const parsedPrecision = (() => {
    const trimmed = precisionText.trim();
    if (trimmed === "") return undefined;
    const n = Math.floor(Number(trimmed));
    return Number.isFinite(n) ? Math.max(0, Math.min(8, n)) : undefined;
  })();

  // Text: character limit (encoder rejects past it — never truncates).
  const isTextLike = column.type === "text" || column.type === "longText";
  const [maxLengthText, setMaxLengthText] = useState(
    column.config.maxLength !== undefined ? String(column.config.maxLength) : ""
  );

  // Date: whether the time component is meaningful (config.includeTime).
  const isDate = column.type === "date";
  const [includeTime, setIncludeTime] = useState(
    column.config.includeTime === true
  );

  // Checkbox: display variant, color, and new-row default. Display is
  // cosmetic — cells store booleans in every mode.
  const isCheckbox = column.type === "checkbox";
  const [checkDisplay, setCheckDisplay] = useState<
    NonNullable<DataColumnConfig["checkDisplay"]>
  >(column.config.checkDisplay ?? "checkbox");
  const [checkColor, setCheckColor] = useState<
    NonNullable<DataColumnConfig["checkColor"]>
  >(column.config.checkColor ?? "default");
  const [defaultChecked, setDefaultChecked] = useState(
    column.config.defaultChecked === true
  );

  const buildTextConfig = useCallback((): DataColumnConfig => {
    const next: DataColumnConfig = { ...column.config };
    delete next.maxLength;
    const trimmed = maxLengthText.trim();
    if (trimmed !== "") {
      const n = Math.floor(Number(trimmed));
      if (Number.isFinite(n) && n > 0) next.maxLength = Math.min(n, 100000);
    }
    return next;
  }, [column.config, maxLengthText]);

  const buildDateConfig = useCallback((): DataColumnConfig => {
    const next: DataColumnConfig = { ...column.config };
    delete next.includeTime;
    if (includeTime) next.includeTime = true;
    return next;
  }, [column.config, includeTime]);

  const buildCheckboxConfig = useCallback((): DataColumnConfig => {
    const next: DataColumnConfig = { ...column.config };
    delete next.checkDisplay;
    delete next.checkColor;
    delete next.defaultChecked;
    if (checkDisplay !== "checkbox") next.checkDisplay = checkDisplay;
    if (checkColor !== "default") next.checkColor = checkColor;
    if (defaultChecked) next.defaultChecked = true;
    return next;
  }, [column.config, checkDisplay, checkColor, defaultChecked]);

  const buildNumberConfig = useCallback((): DataColumnConfig => {
    const next: DataColumnConfig = { ...column.config };
    delete next.numberFormat;
    delete next.currencyCode;
    delete next.useGrouping;
    delete next.precision;
    if (numberFormat !== "plain") next.numberFormat = numberFormat;
    if (numberFormat === "currency") next.currencyCode = currencyCode;
    else if (useGrouping) next.useGrouping = true;
    if (parsedPrecision !== undefined) next.precision = parsedPrecision;
    return next;
  }, [column.config, numberFormat, currencyCode, useGrouping, parsedPrecision]);

  const addBulk = useCallback(() => {
    // One label per line; commas work too. Dedupe case-insensitively
    // against existing options AND within the pasted list itself.
    const seen = new Set(options.map((o) => o.label.trim().toLowerCase()));
    const fresh: SelectOption[] = [];
    for (const raw of bulkText.split(/[\n,]/)) {
      const label = raw.trim();
      if (!label || seen.has(label.toLowerCase())) continue;
      seen.add(label.toLowerCase());
      fresh.push({
        id: generateColumnKey(),
        label,
        ...(column.type === "status" ? { group: "todo" as StatusGroup } : {}),
      });
    }
    if (fresh.length > 0) setOptions((o) => [...o, ...fresh]);
    setBulkText("");
    setBulkOpen(false);
  }, [bulkText, options, column.type]);

  const save = useCallback(async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const cleaned = options
        .map((o) => ({ ...o, label: o.label.trim() }))
        .filter((o) => o.label);
      // The type-specific config this save sends (if any), then protection
      // layered on top — so a protection change alone still saves, and a
      // type edit never drops the flag.
      const selectConfig: DataColumnConfig = { ...column.config, options: cleaned };
      // Where the board's "No <column>" lane sits; absent = last (default).
      delete selectConfig.noValueAfter;
      if (lanesInEditor && noValueAfter !== undefined) selectConfig.noValueAfter = noValueAfter;
      delete selectConfig.defaultValue;
      if (effectiveDefaultIds.length > 0) {
        selectConfig.defaultValue = isMultiDefault ? effectiveDefaultIds : effectiveDefaultIds[0];
      }
      let typeConfig: DataColumnConfig | undefined = locked
        ? undefined
        : isSelectLike
          ? selectConfig
          : isNumber
            ? buildNumberConfig()
            : isTextLike
              ? buildTextConfig()
              : isDate
                ? buildDateConfig()
                : isCheckbox
                  ? buildCheckboxConfig()
                  : undefined;
      if (!locked && isValueDefault) {
        // Encoded against the config being saved (a new precision or
        // character limit applies to the default too), and refused with the
        // encoder's own words rather than saved as a value no cell would take.
        const next: DataColumnConfig = { ...(typeConfig ?? column.config) };
        delete next.defaultValue;
        delete next.defaultToday;
        if (isDate && dateDefaultMode === "today") {
          next.defaultToday = true;
        } else if ((!isDate || dateDefaultMode === "fixed") && defaultDraft !== undefined) {
          const encoded = encodeCell({ ...column, config: next }, defaultDraft);
          if (isEncodeError(encoded)) {
            setDefaultError(encoded.error);
            return;
          }
          if (encoded.value !== undefined) next.defaultValue = encoded.value;
        }
        typeConfig = next;
      }
      const protectChanged = protect !== (column.config?.protected === true);
      const base = typeConfig ?? (protectChanged && !locked ? { ...column.config } : undefined);
      const config = base ? withProtection(base, protect) : undefined;
      await onSave({
        name: trimmed,
        description: description.trim() || null,
        ...(config ? { config } : {}),
      });
      onClose();
    } finally {
      setBusy(false);
    }
  }, [
    name,
    description,
    options,
    lanesInEditor,
    noValueAfter,
    column,
    isSelectLike,
    effectiveDefaultIds,
    isMultiDefault,
    isValueDefault,
    defaultDraft,
    dateDefaultMode,
    isNumber,
    buildNumberConfig,
    isTextLike,
    buildTextConfig,
    isDate,
    buildDateConfig,
    isCheckbox,
    buildCheckboxConfig,
    locked,
    protect,
    busy,
    onSave,
    onClose,
  ]);

  return (
    <>
      <label className="mb-1 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        Name
      </label>
      <input
        autoFocus={autoFocus && !locked}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
        }}
        disabled={locked}
        title={locked ? "System column — its name is locked" : undefined}
        className={fieldClass}
      />

      <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
        Description
      </label>
      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value.slice(0, 280))}
        rows={3}
        placeholder="What this column is for"
        className={cn(fieldClass, "resize-none")}
      />
      <div className="mt-1 flex items-baseline justify-between">
        <p className="text-[10px] leading-snug text-muted-foreground">
          Shown on hover, and given to the AI as context.
        </p>
        <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
          {description.length}/280
        </span>
      </div>

      {column.type === "relation" && (
        <p className="mt-2 rounded-md bg-muted/60 px-2 py-1.5 text-[10px] leading-snug text-muted-foreground">
          This relation&apos;s database is set once. To link somewhere else, add a
          new column — deleting this one keeps its links and can be undone.
        </p>
      )}

      {isNumber && (
        <>
          <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Format
          </label>
          <select
            value={numberFormat}
            onChange={(e) =>
              setNumberFormat(e.target.value as "plain" | "currency" | "percent")
            }
            className={fieldClass}
          >
            <option value="plain">Plain number</option>
            <option value="currency">Currency</option>
            <option value="percent">Percent</option>
          </select>

          {numberFormat === "currency" && (
            <>
              <label className="mb-1 mt-2 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Currency
              </label>
              <select
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                className={fieldClass}
              >
                {CURRENCY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
            </>
          )}

          <label className="mb-1 mt-2 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Decimal places
          </label>
          <input
            inputMode="numeric"
            value={precisionText}
            onChange={(e) =>
              setPrecisionText(e.target.value.replace(/[^\d]/g, "").slice(0, 1))
            }
            placeholder={numberFormat === "currency" ? "Currency default" : "As typed"}
            className={fieldClass}
          />

          {numberFormat !== "currency" && (
            <label className="mt-2 flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={useGrouping}
                onChange={(e) => setUseGrouping(e.target.checked)}
                className="h-3.5 w-3.5 accent-current"
              />
              Thousands separators
            </label>
          )}

          <p className="mt-2 rounded-md bg-muted/60 px-2 py-1.5 text-[10px] leading-snug text-muted-foreground">
            Preview:{" "}
            <span className="font-mono tabular-nums text-foreground">
              {formatNumberCell(
                { ...column, config: buildNumberConfig() },
                1234.5
              )}
            </span>
            {" · "}Cells keep the raw number — formatting is how it shows.
            {parsedPrecision !== undefined &&
              " Decimal places also round future edits."}
          </p>
        </>
      )}

      {isTextLike && (
        <>
          <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Character limit
          </label>
          <input
            inputMode="numeric"
            value={maxLengthText}
            onChange={(e) =>
              setMaxLengthText(e.target.value.replace(/[^\d]/g, "").slice(0, 6))
            }
            placeholder="No limit"
            className={fieldClass}
          />
          <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
            New edits past the limit are rejected, never cut short. Existing
            longer values stay until touched.
          </p>
        </>
      )}

      {isDate && (
        <>
          <label className="mt-3 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={includeTime}
              onChange={(e) => setIncludeTime(e.target.checked)}
              className="h-3.5 w-3.5 accent-current"
            />
            Include time
          </label>
          <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
            Cells open a date picker — with time, a date-and-time picker.
            Existing values keep what they stored.
          </p>
        </>
      )}

      {isCheckbox && (
        <>
          <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Display as
          </label>
          <select
            value={checkDisplay}
            onChange={(e) =>
              setCheckDisplay(
                e.target.value as NonNullable<DataColumnConfig["checkDisplay"]>
              )
            }
            className={fieldClass}
          >
            <option value="checkbox">Checkbox</option>
            <option value="check">✓ Check</option>
            <option value="star">★ Star</option>
            <option value="heart">♥ Heart</option>
            <option value="flag">⚑ Flag</option>
            <option value="thumbsUp">👍 Thumbs up</option>
            <option value="text">true / false text</option>
          </select>

          <label className="mb-1 mt-2 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Color
          </label>
          <select
            value={checkColor}
            onChange={(e) =>
              setCheckColor(
                e.target.value as NonNullable<DataColumnConfig["checkColor"]>
              )
            }
            className={fieldClass}
          >
            <option value="default">Default</option>
            <option value="blue">Blue</option>
            <option value="green">Green</option>
            <option value="amber">Amber</option>
            <option value="red">Red</option>
            <option value="purple">Purple</option>
          </select>

          <label className="mt-2 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={defaultChecked}
              onChange={(e) => setDefaultChecked(e.target.checked)}
              className="h-3.5 w-3.5 accent-current"
            />
            New rows start checked
          </label>
          <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
            Display-only — cells store true/false either way.
          </p>
        </>
      )}

      {isValueDefault && !locked && (
        <>
          <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            New rows start as
          </label>
          {isDate && (
            <select
              value={dateDefaultMode}
              onChange={(e) => {
                setDateDefaultMode(e.target.value as "none" | "today" | "fixed");
                setDefaultError(null);
              }}
              className={cn(fieldClass, dateDefaultMode === "fixed" && "mb-1.5")}
            >
              <option value="none">No default</option>
              <option value="today">
                {includeTime ? "Now — when the row is created" : "Today — the day the row is created"}
              </option>
              <option value="fixed">{includeTime ? "A fixed date and time" : "A fixed date"}</option>
            </select>
          )}
          {(!isDate || dateDefaultMode === "fixed") && (
            <div className="flex items-start gap-1">
              <div className="min-w-0 flex-1">
                <FieldInput
                  // Remount when the input's shape changes (time on/off) or
                  // after Clear — the text inputs are uncontrolled.
                  key={`${defaultFieldKey}:${includeTime}`}
                  column={{
                    ...column,
                    config: isNumber
                      ? buildNumberConfig()
                      : isTextLike
                        ? buildTextConfig()
                        : isDate
                          ? buildDateConfig()
                          : column.config,
                  }}
                  value={defaultDraft}
                  editable
                  onCommit={(v) => {
                    setDefaultDraft(
                      v === undefined || v === null || v === "" ? undefined : (v as CellValue)
                    );
                    setDefaultError(null);
                  }}
                />
              </div>
              {defaultDraft !== undefined && (
                <button
                  type="button"
                  onClick={() => {
                    setDefaultDraft(undefined);
                    setDefaultError(null);
                    setDefaultFieldKey((k) => k + 1);
                  }}
                  aria-label="Clear the default"
                  title="Clear the default"
                  className="mt-1 shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          )}
          {defaultError ? (
            <p role="alert" className="mt-1 text-[10px] leading-snug text-destructive">
              {defaultError}
            </p>
          ) : (
            <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
              {isDate && dateDefaultMode === "today"
                ? "The adding device's date. "
                : !isDate && defaultDraft === undefined
                  ? "Blank. "
                  : ""}
              New rows only.
            </p>
          )}
        </>
      )}

      {isSelectLike && !locked && (
        <>
          <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            Options
          </label>
          <div className="flex max-h-44 flex-col gap-1 overflow-y-auto">
            {entryIds.map((entryId, i) => {
              const o = options.find((x) => x.id === entryId);
              const isPlaceholder = entryId === NO_VALUE_ENTRY;
              if (!o && !isPlaceholder) return null;
              const label = isPlaceholder ? `No ${column.name || "value"}` : o!.label;
              const onMoveKey = (e: React.KeyboardEvent) => {
                // Keyboard reorder. Rows are keyed by entry id, so the
                // focused element moves with its row.
                if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                moveOption(i, e.key === "ArrowUp" ? i - 1 : i + 1);
              };
              return (
              <div
                key={entryId}
                onDragOver={(e) => {
                  if (dragOptionIndex === null) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  if (dropOptionIndex !== i) setDropOptionIndex(i);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragOptionIndex !== null) moveOption(dragOptionIndex, i);
                  setDragOptionIndex(null);
                  setDropOptionIndex(null);
                }}
                className={cn(
                  "flex items-center gap-1 rounded",
                  dragOptionIndex === i && "opacity-40",
                  // Where it will land: a line on the side it arrives from.
                  dropOptionIndex === i &&
                    dragOptionIndex !== null &&
                    dragOptionIndex !== i &&
                    (dragOptionIndex > i
                      ? "shadow-[inset_0_2px_0_0_var(--primary)]"
                      : "shadow-[inset_0_-2px_0_0_var(--primary)]")
                )}
              >
                <span
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    // Firefox starts no drag without data.
                    e.dataTransfer.setData("text/plain", entryId);
                    const row = e.currentTarget.parentElement;
                    if (row) e.dataTransfer.setDragImage(row, 8, 12);
                    setDragOptionIndex(i);
                  }}
                  onDragEnd={() => {
                    setDragOptionIndex(null);
                    setDropOptionIndex(null);
                  }}
                  title="Drag to reorder (or Alt+↑/↓)"
                  aria-hidden="true"
                  className="shrink-0 cursor-grab rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
                >
                  <GripVertical className="h-3 w-3" />
                </span>
                {isPlaceholder ? (
                  // Not an option: the board's lane for rows with no value.
                  // Focusable so it can be moved from the keyboard too.
                  <div
                    tabIndex={0}
                    onKeyDown={onMoveKey}
                    title="Rows with no value — where their Kanban column goes"
                    aria-label={`${label}: the Kanban column for rows with no value, position ${i + 1} of ${entryIds.length}. Alt+Up or Alt+Down moves it.`}
                    className={cn(
                      fieldClass,
                      "border-dashed bg-transparent italic text-muted-foreground"
                    )}
                  >
                    {label}
                  </div>
                ) : (
                <input
                  value={o!.label}
                  onChange={(e) => updateOption(o!.id, { label: e.target.value })}
                  onKeyDown={onMoveKey}
                  aria-label={`Option ${i + 1} of ${entryIds.length}${label ? `: ${label}` : ""}. Alt+Up or Alt+Down moves it.`}
                  placeholder="Option label"
                  className={fieldClass}
                />
                )}
                {column.type === "status" && !isPlaceholder && (
                  <select
                    value={o!.group ?? "todo"}
                    onChange={(e) =>
                      updateOption(o!.id, { group: e.target.value as StatusGroup })
                    }
                    title="Board group — Canceled closes without finishing"
                    className={cn(fieldClass, "w-24 shrink-0")}
                  >
                    {STATUS_GROUPS.map((g) => (
                      <option key={g} value={g}>
                        {STATUS_GROUP_LABEL[g]}
                      </option>
                    ))}
                  </select>
                )}
                {isPlaceholder ? (
                  // Keeps the row the same width as the option rows.
                  <span aria-hidden="true" className="w-5 shrink-0" />
                ) : (
                <button
                  type="button"
                  onClick={() => removeOption(o!.id)}
                  aria-label={`Remove option ${o!.label || i + 1}`}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                >
                  <X className="h-3 w-3" />
                </button>
                )}
              </div>
              );
            })}
            {options.length === 0 && (
              <p className="text-[10px] italic text-muted-foreground">
                No options yet — cells stay empty until some exist.
              </p>
            )}
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setOptions((cur) => [
                  ...cur,
                  {
                    id: generateColumnKey(),
                    label: "",
                    ...(column.type === "status"
                      ? { group: "todo" as StatusGroup }
                      : {}),
                  },
                ])
              }
              className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Plus className="h-3 w-3" />
              Add option
            </button>
            <button
              type="button"
              onClick={() => setBulkOpen((b) => !b)}
              className="rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              Bulk add…
            </button>
          </div>
          {bulkOpen && (
            <div className="mt-1.5">
              <textarea
                autoFocus
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                rows={4}
                placeholder={"One option per line (commas work too)"}
                className={cn(fieldClass, "resize-none")}
              />
              <div className="mt-1 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setBulkText("");
                    setBulkOpen(false);
                  }}
                  className="rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={addBulk}
                  disabled={!bulkText.trim()}
                  className="rounded bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground disabled:opacity-40"
                >
                  Add all
                </button>
              </div>
            </div>
          )}
          <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
            {column.type === "status"
              ? "Order sets Kanban columns within each group. Removing one keeps cell data."
              : "Order sets Kanban columns. Removing one keeps cell data."}
          </p>

          {labelledOptions.length > 0 && (
            <>
              <label className="mb-1 mt-3 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                {isMultiDefault ? "New rows start with" : "New rows start as"}
              </label>
              {isMultiDefault ? (
                <div
                  role="group"
                  aria-label="Options new rows start with"
                  className="flex max-h-28 flex-wrap gap-1 overflow-y-auto"
                >
                  {labelledOptions.map((o) => {
                    const on = effectiveDefaultIds.includes(o.id);
                    return (
                      <button
                        key={o.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleDefault(o.id)}
                        className={cn(
                          "flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]",
                          on
                            ? "border-primary/60 bg-primary/15 text-foreground"
                            : "border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                        )}
                      >
                        {on && <Check className="h-3 w-3" />}
                        {o.label.trim()}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <select
                  value={effectiveDefaultIds[0] ?? ""}
                  onChange={(e) => setDefaultIds(e.target.value ? [e.target.value] : [])}
                  className={fieldClass}
                >
                  <option value="">No default</option>
                  {labelledOptions.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label.trim()}
                    </option>
                  ))}
                </select>
              )}
              <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
                {isMultiDefault
                  ? effectiveDefaultIds.length === 0
                    ? "None chosen. "
                    : `${effectiveDefaultIds.length} chosen. `
                  : ""}
                New rows only.
              </p>
            </>
          )}
        </>
      )}

      {!locked && (
        <label
          className="mt-3 flex cursor-pointer items-start gap-2 rounded-md border border-border/60 px-2 py-1.5"
          title="Assistants (in chat or connected apps) can't rename, delete, move, re-describe or change the options of this column. Its cells stay writable, and you can still change it yourself."
        >
          <input
            type="checkbox"
            checked={protect}
            onChange={(e) => setProtect(e.target.checked)}
            className="mt-0.5 h-3.5 w-3.5 accent-current"
          />
          <span className="min-w-0">
            <span className="flex items-center gap-1 text-[11px] font-medium text-foreground/90">
              <ShieldCheck className="h-3 w-3" />
              Protect from AI changes
            </span>
            <span className="block text-[10px] leading-snug text-muted-foreground">
              Assistants can&apos;t rename, delete, move or edit this column. Cells stay writable.
            </span>
          </span>
        </label>
      )}

      <div className="mt-3 flex items-center justify-between">
        {column.isPrimary ? (
          <span
            className="text-[10px] text-muted-foreground"
            title="Rows are titled from this column"
          >
            Primary column
          </span>
        ) : locked ? (
          <span
            className="flex items-center gap-1 text-[10px] text-muted-foreground"
            title="Part of the charter's ledger machinery — name, type, options and existence are locked; the description is yours to edit"
          >
            <Lock className="h-3 w-3" />
            System column
          </span>
        ) : (
          <button
            type="button"
            onClick={onDelete}
            className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="h-3 w-3" />
            Delete
          </button>
        )}
        <button
          type="button"
          onClick={save}
          disabled={!name.trim() || busy}
          className="flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground disabled:opacity-40"
        >
          <Check className="h-3 w-3" />
          Save
        </button>
      </div>
    </>
  );
}
