"use client";

/**
 * Board (kanban) renderer — the mode that earns Phase 2.
 *
 * Groups rows by a single-value option column (status or select). Dragging a
 * card between groups IS a cell write: it goes through the same commitCell
 * path as typing in the grid, so it is optimistic, CAS-undoable, and
 * reconciled by the poller like any other edit. No board-specific mutation
 * exists — that is the point.
 *
 * Standalone per the Phase 2 constraint (plan B7): takes (view, columns,
 * rows) and owns no page-level layout, so the same component can later
 * render inside a noteWindow at block width.
 *
 * Windowing note (B8d deviation, recorded): groups render the loaded page
 * (≤100 rows) without per-group virtualization. A board is legible to maybe
 * dozens of cards per column; the grid remains the tool past that, and
 * per-group windowing can land without changing this component's contract.
 */

import { useCallback, useMemo, useState } from "react";
import { Eye, EyeOff, Plus } from "lucide-react";
import { cn } from "@/lib/core/utils";
import {
  cellToDisplayText,
  cellToText,
  sortStatusOptions,
  type DataColumn,
  type DataRow,
  type DataView,
  type SelectOption,
  AUTO_CARD_FIELDS,
  boardLaneOrder,
  resolveBoardGroupColumn,
  planCardFields,
  NO_VALUE_LANE,
  toggleHiddenLane,
  type DataViewConfig,
} from "@/lib/domain/data";

/** The synthetic group for rows whose group cell is absent. */
const UNGROUPED = NO_VALUE_LANE;
/** Checkbox grouping: two synthetic groups. Absent counts as unchecked —
 * same two-state doctrine as the checkbox filter. Exported so the
 * viewer's addRowInGroup can translate the group id to a boolean stamp. */
export const CHECKED_GROUP = "__checked__";
export const UNCHECKED_GROUP = "__unchecked__";

interface DataBoardViewProps {
  view: DataView;
  columns: DataColumn[];
  rows: DataRow[];
  editable: boolean;
  onCommitCell: (rowId: string, columnKey: string, value: unknown) => void;
  onAddRowInGroup: (optionId: string | null) => Promise<void>;
  onOpenRow: (rowId: string) => void;
  /**
   * Save this view's config (hidden lanes) without a table reload. Omitted,
   * or `canArrange` false, = lanes can't be hidden here (read-only, locked).
   */
  onSaveConfig?: (config: DataViewConfig) => void;
  canArrange?: boolean;
}

export function DataBoardView({
  view,
  columns,
  rows,
  editable,
  onCommitCell,
  onAddRowInGroup,
  onOpenRow,
  onSaveConfig,
  canArrange = false,
}: DataBoardViewProps) {
  const [dragRowId, setDragRowId] = useState<string | null>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  /** Click selects (a card should FEEL selectable); double-click opens. */
  const [selectedRowId, setSelectedRowId] = useState<string | null>(null);

  // Shared with the View as panel (board-lanes.ts): the view's choice, else
  // the first Status, then the first Select — so switching a view to board
  // mode works before groupBy is chosen.
  const groupColumn = useMemo(
    () => resolveBoardGroupColumn(columns, view.groupByColumnId),
    [columns, view.groupByColumnId]
  );

  const primary = useMemo(
    () => columns.find((c) => c.isPrimary) ?? columns[0] ?? null,
    [columns]
  );

  /** Up to two non-empty context fields per card, beyond title + group. */
  /** The card's fields: the view's choice, or up to two non-empty. */
  const cardPlan = useMemo(
    () =>
      planCardFields(
        columns,
        view.config.cardFields,
        AUTO_CARD_FIELDS.board,
        groupColumn ? [groupColumn.id] : []
      ),
    [columns, view.config.cardFields, groupColumn]
  );

  const groups = useMemo(() => {
    if (!groupColumn) return [];

    // Checkbox: two fixed synthetic groups rendered through the same
    // pseudo-option shape, so the header/drop/add chrome below needs no
    // per-type branches. Unchecked is a REAL group (it invites dropping
    // and gets a "+ New"), unlike the absent-cell UNGROUPED synthetic.
    if (groupColumn.type === "checkbox") {
      const checked: DataRow[] = [];
      const unchecked: DataRow[] = [];
      for (const row of rows) {
        (row.data[groupColumn.key] === true ? checked : unchecked).push(row);
      }
      return [
        {
          id: CHECKED_GROUP,
          option: { id: CHECKED_GROUP, label: "Checked" } as SelectOption,
          rows: checked,
        },
        {
          id: UNCHECKED_GROUP,
          option: { id: UNCHECKED_GROUP, label: "Unchecked" } as SelectOption,
          rows: unchecked,
        },
      ];
    }

    const options =
      groupColumn.type === "status"
        ? sortStatusOptions(groupColumn.config.options ?? [])
        : (groupColumn.config.options ?? []);

    const byOption = new Map<string, DataRow[]>();
    for (const option of options) byOption.set(option.id, []);
    const ungrouped: DataRow[] = [];

    for (const row of rows) {
      const value = row.data[groupColumn.key];
      if (typeof value === "string" && byOption.has(value)) {
        byOption.get(value)!.push(row);
      } else {
        ungrouped.push(row);
      }
    }

    const result: Array<{
      id: string;
      option: SelectOption | null;
      rows: DataRow[];
    }> = options.map((option) => ({
      id: option.id,
      option,
      rows: byOption.get(option.id) ?? [],
    }));
    // "No <column>" renders only when it has members — an empty synthetic
    // column is noise, unlike an empty real option which invites dropping.
    if (ungrouped.length > 0) {
      result.push({ id: UNGROUPED, option: null, rows: ungrouped });
    }
    // Lane order = option order, with "No <column>" where the column editor
    // placed it (board-lanes.ts).
    const order = boardLaneOrder(
      options.map((o) => o.id),
      groupColumn.config.noValueAfter
    );
    return [...result].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  }, [groupColumn, rows]);

  // Lanes hidden in this view. Their rows still exist — this view just
  // doesn't show them (counted in the "Hidden" control).
  const hiddenIds = useMemo(
    () => new Set(view.config.hiddenGroups ?? []),
    [view.config.hiddenGroups]
  );
  const shownGroups = groups.filter((g) => !hiddenIds.has(g.id));
  const hiddenGroups = groups.filter((g) => hiddenIds.has(g.id));
  const canHide = canArrange && !!onSaveConfig;
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const toggleLane = (laneId: string) => {
    if (!onSaveConfig) return;
    onSaveConfig({
      ...view.config,
      hiddenGroups: toggleHiddenLane(view.config.hiddenGroups, laneId),
    });
  };
  const laneLabel = (group: { option: SelectOption | null }) =>
    group.option?.label ?? `No ${groupColumn?.name ?? "value"}`;

  const handleDrop = useCallback(
    (e: React.DragEvent, groupId: string) => {
      e.preventDefault();
      const rowId = dragRowId;
      setDragRowId(null);
      setDropGroup(null);
      if (!rowId || !groupColumn) return;
      const row = rows.find((r) => r.id === rowId);
      const current = row?.data[groupColumn.key];
      // Checkbox groups translate to booleans; option groups carry the id.
      const next =
        groupColumn.type === "checkbox"
          ? groupId === CHECKED_GROUP
          : groupId === UNGROUPED
            ? undefined
            : groupId;
      if (current === next) return;
      // A card move IS a cell edit — same optimistic write, same undo entry.
      onCommitCell(rowId, groupColumn.key, next);
    },
    [dragRowId, groupColumn, rows, onCommitCell]
  );

  if (!groupColumn) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-center text-sm text-muted-foreground">
        Boards group rows by a Status, Select, or Checkbox column.
        <br />
        Add one to this database to use the board.
      </div>
    );
  }

  return (
    <div className="flex h-full gap-3 overflow-x-auto p-3">
      {shownGroups.map((group) => (
        <div
          key={group.id}
          className={cn(
            "flex w-56 shrink-0 flex-col rounded-lg",
            dropGroup === group.id && "bg-primary-fill/5 ring-1 ring-primary/40"
          )}
          onDragOver={(e) => {
            if (!dragRowId) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropGroup((cur) => (cur === group.id ? cur : group.id));
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
              setDropGroup((cur) => (cur === group.id ? null : cur));
            }
          }}
          onDrop={(e) => handleDrop(e, group.id)}
        >
          <div className="group/lane flex items-center gap-2 px-2 py-1.5">
            <span className="truncate rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium">
              {laneLabel(group)}
            </span>
            <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
              {group.rows.length}
            </span>
            {canHide && (
              <button
                type="button"
                onClick={() => toggleLane(group.id)}
                title="Hide this column in this view"
                aria-label={`Hide ${laneLabel(group)} in this view`}
                className="ml-auto rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover/lane:opacity-100"
              >
                <EyeOff className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="flex min-h-8 flex-col gap-1.5 px-1.5 pb-1.5">
            {group.rows.map((row) => (
              <BoardCard
                key={row.id}
                row={row}
                primary={primary}
                cardColumns={cardPlan.columns}
                cardLimit={cardPlan.limit}
                editable={editable}
                dragging={dragRowId === row.id}
                selected={selectedRowId === row.id}
                onSelect={() => setSelectedRowId(row.id)}
                onOpen={() => onOpenRow(row.id)}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", row.id);
                  setDragRowId(row.id);
                }}
                onDragEnd={() => {
                  setDragRowId(null);
                  setDropGroup(null);
                }}
              />
            ))}
            {editable && group.id !== UNGROUPED && (
              <button
                type="button"
                onClick={() => void onAddRowInGroup(group.option?.id ?? null)}
                className={cn(
                  "flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left",
                  "text-xs text-muted-foreground hover:bg-muted/60"
                )}
              >
                <Plus className="h-3 w-3" />
                New
              </button>
            )}
          </div>
        </div>
      ))}
      {hiddenGroups.length > 0 && (
        <div className="relative shrink-0 self-start">
          <button
            type="button"
            onClick={() => setHiddenOpen((v) => !v)}
            aria-expanded={hiddenOpen}
            className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <EyeOff className="h-3 w-3" />
            Hidden ({hiddenGroups.length})
          </button>
          {hiddenOpen && (
            <ul className="mt-1 w-48 rounded-md border border-border bg-background p-1 shadow-lg">
              {hiddenGroups.map((group) => (
                <li key={group.id}>
                  <button
                    type="button"
                    disabled={!canHide}
                    onClick={() => toggleLane(group.id)}
                    title={canHide ? "Show this column again" : undefined}
                    className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <Eye className="h-3 w-3 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{laneLabel(group)}</span>
                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                      {group.rows.length}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ── Card ─────────────────────────────────────────────────────────────────

interface BoardCardProps {
  row: DataRow;
  primary: DataColumn | null;
  cardColumns: DataColumn[];
  /** Non-empty fields to show, at most (Infinity when the view chose). */
  cardLimit: number;
  editable: boolean;
  dragging: boolean;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragEnd: () => void;
}

function BoardCard({
  row,
  primary,
  cardColumns,
  cardLimit,
  editable,
  dragging,
  selected,
  onSelect,
  onOpen,
  onDragStart,
  onDragEnd,
}: BoardCardProps) {
  const title = primary
    ? cellToText(primary, row.data[primary.key]) || "Untitled"
    : "Untitled";

  const context = cardColumns
    .map((c) => ({ column: c, text: cellToDisplayText(c, row.data[c.key]) }))
    .filter((e) => e.text)
    .slice(0, cardLimit);

  return (
    <div
      draggable={editable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      // Click = select, double-click = open (owner, 2026-08-24). The open
      // affordance moving to dblclick is what makes single-click selection
      // feel safe to use.
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn(
        "rounded-md border bg-background p-2 shadow-sm",
        "cursor-pointer transition-all duration-100",
        "hover:-translate-y-px hover:border-primary/40 hover:shadow-md",
        selected
          ? "border-primary ring-1 ring-primary"
          : "border-border",
        editable && "active:cursor-grabbing",
        dragging && "opacity-40"
      )}
    >
      <div className="text-xs font-medium leading-snug">{title}</div>
      {context.length > 0 && (
        <div className="mt-1 flex flex-col gap-0.5">
          {context.map(({ column, text }) => (
            <div
              key={column.id}
              className="truncate text-[11px] text-muted-foreground"
              title={`${column.name}: ${text}`}
            >
              {text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
