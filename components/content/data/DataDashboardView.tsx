"use client";

/**
 * Dashboard renderer — the folder dashboard, with rows in place of files.
 *
 * Each row is a tile you can drag (by its header) and resize; where the
 * tiles sit is saved on the VIEW (`config.dashboardLayout`), so a dashboard
 * is just another saved view with its own filters and sort. Rows the saved
 * layout doesn't know (new rows, the next loaded page) are placed after the
 * saved tiles rather than dropped on top of them.
 *
 * Standalone like the other renderers: (view, columns, rows) in, no page
 * layout of its own.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import GridLayout, { type Layout, verticalCompactor } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Maximize2 } from "lucide-react";
import {
  AUTO_CARD_FIELDS,
  cellDisplayValue,
  planCardFields,
  deriveRowTitle,
  type DashboardTile,
  type DataColumn,
  type DataRow,
  type DataView,
  type DataViewConfig,
} from "@/lib/domain/data";

const COLS = 12;
const TILE_W = 4;
const TILE_H = 2;

interface DataDashboardViewProps {
  rows: DataRow[];
  columns: DataColumn[];
  view: DataView;
  /** Whether this viewer may save the arrangement (write access, not locked). */
  canArrange: boolean;
  onOpenRow: (rowId: string) => void;
  onSaveConfig: (config: DataViewConfig) => void;
}

/**
 * The saved tiles for rows still on screen, then a default slot for every
 * row the saved layout doesn't know — appended below, three to a line.
 */
export function placeTiles(rowIds: string[], saved: DashboardTile[] | undefined): DashboardTile[] {
  const onScreen = new Set(rowIds);
  const kept = (saved ?? []).filter((t) => onScreen.has(t.i));
  const known = new Set(kept.map((t) => t.i));
  const bottom = kept.reduce((max, t) => Math.max(max, t.y + t.h), 0);
  const added: DashboardTile[] = [];
  let slot = 0;
  for (const id of rowIds) {
    if (known.has(id)) continue;
    const perLine = COLS / TILE_W;
    added.push({
      i: id,
      x: (slot % perLine) * TILE_W,
      y: bottom + Math.floor(slot / perLine) * TILE_H,
      w: TILE_W,
      h: TILE_H,
    });
    slot++;
  }
  return [...kept, ...added];
}

export function DataDashboardView({
  rows,
  columns,
  view,
  canArrange,
  onOpenRow,
  onSaveConfig,
}: DataDashboardViewProps) {
  // Fill the pane: measure it rather than assume a width.
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // A tile's fields: the view's choice, or up to four non-empty.
  const cardPlan = useMemo(
    () => planCardFields(columns, view.config.cardFields, AUTO_CARD_FIELDS.dashboard),
    [columns, view.config.cardFields]
  );

  const layout = useMemo(
    () => placeTiles(rows.map((r) => r.id), view.config.dashboardLayout),
    [rows, view.config.dashboardLayout]
  );

  // Save only what the user moved: react-grid-layout also reports a layout
  // on mount and when rows arrive, which must not write the view.
  const userMovedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const configRef = useRef(view.config);
  useEffect(() => {
    configRef.current = view.config;
  }, [view.config]);
  useEffect(
    () => () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    },
    []
  );

  const handleLayoutChange = useCallback(
    (next: Layout) => {
      if (!canArrange || !userMovedRef.current) return;
      userMovedRef.current = false;
      const tiles: DashboardTile[] = next.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        onSaveConfig({ ...configRef.current, dashboardLayout: tiles });
      }, 400);
    },
    [canArrange, onSaveConfig]
  );
  const markMoved = useCallback(() => {
    userMovedRef.current = true;
  }, []);

  if (rows.length === 0) {
    return (
      <p className="px-4 py-6 text-xs text-muted-foreground">No rows match this view.</p>
    );
  }

  return (
    <div ref={wrapRef} className="p-4">
      {width > 0 && (
        <GridLayout
          className="layout"
          layout={layout}
          width={width}
          gridConfig={{
            cols: COLS,
            rowHeight: 72,
            margin: [12, 12],
            containerPadding: [0, 0],
            maxRows: Infinity,
          }}
          dragConfig={{
            enabled: canArrange,
            handle: ".dg-tile-handle",
            bounded: false,
            threshold: 3,
          }}
          resizeConfig={{ enabled: canArrange }}
          compactor={verticalCompactor}
          onDragStop={markMoved}
          onResizeStop={markMoved}
          onLayoutChange={handleLayoutChange}
        >
          {rows.map((row) => {
            const title = deriveRowTitle(columns, row.data) || "Untitled";
            const fields = cardPlan.columns
              .map((col) => ({ col, text: cellDisplayValue(row, col) }))
              .filter((f) => f.text.trim())
              .slice(0, cardPlan.limit);
            return (
              <div
                key={row.id}
                className="flex flex-col overflow-hidden rounded-lg border border-border bg-background shadow-sm transition-colors hover:border-primary/30"
                onDoubleClick={() => onOpenRow(row.id)}
              >
                <div
                  className={`dg-tile-handle flex items-center gap-2 border-b border-border bg-muted/50 px-3 py-1.5 ${
                    canArrange ? "cursor-move" : ""
                  }`}
                >
                  <h4 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                    {title}
                  </h4>
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenRow(row.id);
                    }}
                    className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    title="Open row"
                    aria-label={`Open ${title}`}
                  >
                    <Maximize2 className="h-3 w-3" />
                  </button>
                </div>
                <dl className="min-h-0 flex-1 space-y-1 overflow-hidden px-3 py-2">
                  {fields.map(({ col, text }) => (
                    <div key={col.id} className="flex min-w-0 gap-2 text-xs">
                      <dt className="shrink-0 text-muted-foreground">{col.name}</dt>
                      <dd className="min-w-0 truncate text-foreground">{text}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
        </GridLayout>
      )}
    </div>
  );
}
