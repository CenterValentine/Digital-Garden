"use client";

/**
 * The active layout's settings, under the "View as" strip (owner,
 * 2026-12-02): each layout picks the column that DRIVES it, offering only
 * the column types that can — Kanban groups by a Status / Select / Checkbox
 * column, Gallery takes its cover from a File / URL column, Canvas draws
 * lines from Relation columns — and Kanban, Gallery and Dashboard choose
 * which fields their cards show, in what order.
 *
 * Everything here is VIEW config: it shapes how this saved view shows the
 * rows and never touches the data. Group by reloads (it decides which lane
 * a row sits in); the rest saves in place.
 */

import { useState } from "react";
import { GripVertical } from "lucide-react";
import { cn } from "@/lib/core/utils";
import {
  AUTO_CARD_FIELDS,
  moveEntry,
  planCardFields,
  resolveBoardGroupColumn,
  type DataColumn,
  type DataView,
  type DataViewConfig,
} from "@/lib/domain/data";
import { columnTypeLabel } from "./DataColumnMenu";
import type { ViewPatch } from "./DataViewBar";

const fieldClass = cn(
  "w-full rounded-md border border-border bg-background px-2 py-1.5",
  "text-xs outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
);
const headingClass =
  "mb-1 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground";

interface DataLayoutSettingsProps {
  view: DataView;
  columns: DataColumn[];
  /** Write access and the view isn't locked. */
  canEdit: boolean;
  onUpdate: (viewId: string, patch: ViewPatch) => Promise<void>;
  onSaveConfig: (config: DataViewConfig) => void;
}

const live = (columns: DataColumn[]) => columns.filter((c) => !c.deletedAt);
/** "Stage · Select" — the type is the point of the list. */
const withType = (c: DataColumn) => `${c.name} · ${columnTypeLabel(c)}`;

export function DataLayoutSettings({
  view,
  columns,
  canEdit,
  onUpdate,
  onSaveConfig,
}: DataLayoutSettingsProps) {
  const mode = view.mode;
  const cards = mode === "board" || mode === "gallery" || mode === "dashboard";

  if (!cards && mode !== "canvas") {
    return (
      <p className="text-[11px] text-muted-foreground">
        This layout has no settings. Filter and Sort are above the rows.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {!canEdit && (
        <p className="text-[11px] text-muted-foreground">
          {view.access === "locked" ? "This view is locked." : "You can't change this view."}
        </p>
      )}

      {mode === "board" && (
        <label className="block">
          <span className={headingClass}>Group by</span>
          <select
            value={view.groupByColumnId ?? ""}
            disabled={!canEdit}
            onChange={(e) =>
              void onUpdate(view.id, { groupByColumnId: e.target.value || null })
            }
            className={fieldClass}
          >
            <option value="">Auto (first Status, then Select)</option>
            {live(columns)
              .filter((c) => c.type === "status" || c.type === "select" || c.type === "checkbox")
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {withType(c)}
                </option>
              ))}
          </select>
        </label>
      )}

      {mode === "gallery" && (
        <label className="block">
          <span className={headingClass}>Cover</span>
          <select
            value={view.config.coverColumnId ?? ""}
            disabled={!canEdit}
            onChange={(e) =>
              onSaveConfig({ ...view.config, coverColumnId: e.target.value || undefined })
            }
            className={fieldClass}
          >
            <option value="">Auto (first File, then image URL)</option>
            {live(columns)
              .filter((c) => c.type === "file" || c.type === "url")
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {withType(c)}
                </option>
              ))}
          </select>
        </label>
      )}

      {mode === "canvas" && <CanvasLines view={view} columns={columns} canEdit={canEdit} onSaveConfig={onSaveConfig} />}

      {cards && (
        <CardFields
          view={view}
          columns={columns}
          canEdit={canEdit}
          onSaveConfig={onSaveConfig}
        />
      )}
    </div>
  );
}

// ── Canvas: which relations draw lines ───────────────────────────────────

function CanvasLines({
  view,
  columns,
  canEdit,
  onSaveConfig,
}: Omit<DataLayoutSettingsProps, "onUpdate">) {
  const relations = live(columns).filter(
    (c) => c.type === "relation" && !c.config?.isBacklink
  );
  const chosen = view.config.canvasRelationColumnIds;
  const isOn = (id: string) => !chosen || chosen.includes(id);
  return (
    <div>
      <span className={headingClass}>Lines from</span>
      {relations.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">
          No Relation columns. A relation to rows of this table draws a line.
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          {relations.map((c) => (
            <li key={c.id}>
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={isOn(c.id)}
                  onChange={() => {
                    const current = chosen ?? relations.map((r) => r.id);
                    const next = isOn(c.id)
                      ? current.filter((id) => id !== c.id)
                      : [...current, c.id];
                    onSaveConfig({ ...view.config, canvasRelationColumnIds: next });
                  }}
                />
                <span className="truncate">{c.name}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Card fields: which, and in what order ────────────────────────────────

function CardFields({
  view,
  columns,
  canEdit,
  onSaveConfig,
}: Omit<DataLayoutSettingsProps, "onUpdate">) {
  const mode = view.mode as "board" | "gallery" | "dashboard";
  const auto = view.config.cardFields === undefined;
  // A board's grouping column is the lane, not a line on every card.
  const grouping = mode === "board" ? resolveBoardGroupColumn(columns, view.groupByColumnId) : null;
  const exclude = grouping ? [grouping.id] : [];
  const all = planCardFields(columns, undefined, 0, exclude).columns;
  const plan = planCardFields(columns, view.config.cardFields, AUTO_CARD_FIELDS[mode], exclude);
  // Shown first and checked: the chosen fields in their order; then the rest.
  const chosenIds = auto ? [] : plan.columns.map((c) => c.id);
  const ordered = [
    ...plan.columns.filter((c) => chosenIds.includes(c.id)),
    ...all.filter((c) => !chosenIds.includes(c.id)),
  ];
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const save = (next: string[]) => onSaveConfig({ ...view.config, cardFields: next });
  const toggle = (id: string) =>
    save(chosenIds.includes(id) ? chosenIds.filter((x) => x !== id) : [...chosenIds, id]);
  const move = (from: number, to: number) => {
    // Only chosen fields have an order; unchosen ones stay below them.
    if (from >= chosenIds.length || to >= chosenIds.length) return;
    save(moveEntry(chosenIds, from, to));
  };

  const label = mode === "dashboard" ? "Tile fields" : "Card fields";
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className={cn(headingClass, "mb-0")}>{label}</span>
        {!auto && canEdit && (
          <button
            type="button"
            onClick={() => {
              const { cardFields: _drop, ...rest } = view.config;
              onSaveConfig(rest);
            }}
            className="text-[10px] text-muted-foreground hover:text-foreground"
          >
            Automatic
          </button>
        )}
      </div>
      <p className="mb-1.5 text-[11px] text-muted-foreground">
        {auto
          ? `Automatic: the first ${AUTO_CARD_FIELDS[mode]} with a value. Tick fields to choose.`
          : "Title, then these — empty ones are skipped."}
      </p>
      <ul className="flex flex-col">
        {ordered.map((c, i) => {
          const checked = chosenIds.includes(c.id);
          return (
            <li
              key={c.id}
              onDragOver={(e) => {
                if (dragIndex === null || !checked) return;
                e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null) move(dragIndex, i);
                setDragIndex(null);
              }}
              className={cn(
                "flex items-center gap-1.5 rounded px-1 py-0.5 text-xs",
                dragIndex === i && "opacity-40"
              )}
            >
              <span
                draggable={canEdit && checked}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", c.id);
                  setDragIndex(i);
                }}
                onDragEnd={() => setDragIndex(null)}
                aria-hidden="true"
                className={cn(
                  "shrink-0 text-muted-foreground",
                  canEdit && checked ? "cursor-grab" : "invisible"
                )}
              >
                <GripVertical className="h-3 w-3" />
              </span>
              <label className="flex min-w-0 flex-1 items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={checked}
                  onChange={() => toggle(c.id)}
                  onKeyDown={(e) => {
                    // Keyboard reorder of a chosen field.
                    if (!checked || !e.altKey) return;
                    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                    e.preventDefault();
                    move(i, e.key === "ArrowUp" ? i - 1 : i + 1);
                  }}
                  aria-label={`Show ${c.name} on cards${checked ? ". Alt+Up or Alt+Down moves it." : ""}`}
                />
                <span className="min-w-0 flex-1 truncate">{c.name}</span>
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {columnTypeLabel(c)}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
