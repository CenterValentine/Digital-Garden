"use client";

/**
 * One grid column header: type glyph, name, and — only when the column has
 * one — a description affordance.
 *
 * The `ⓘ` appears exclusively on columns that carry a description (plan D9).
 * Rendering it always would train people to ignore it, which defeats the
 * point of having descriptions at all.
 */

import { ArrowDown, ArrowUp, ChevronDown, Info, ListFilter, Lock, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { usePressHold } from "./use-press-hold";
import type { DataColumn, DataColumnType } from "@/lib/domain/data";

/** Compact type marks. Mono glyphs read at 11px where an icon would not. */
export const TYPE_GLYPH: Partial<Record<DataColumnType, string>> = {
  text: "Aa",
  longText: "¶",
  number: "#",
  checkbox: "☑",
  date: "▤",
  select: "◉",
  multiSelect: "◎",
  status: "◈",
  url: "↗",
  email: "@",
  phone: "☎",
  person: "☺",
  relation: "⇄",
  contentLink: "⇢",
  file: "▢",
  formula: "ƒ",
  rollup: "Σ",
  lookup: "⌕",
};

const currencySymbolCache = new Map<string, string>();

/**
 * The currency's own mark ($, €, kr, R$) — or ¤, the generic currency sign,
 * when the narrow symbol is the bare code (CHF) and would not fit the glyph
 * slot. Intl does the lookup, so every ISO code the format picker offers
 * gets its real symbol without a table to keep in sync.
 */
function currencyGlyph(code: string | undefined): string {
  const key = code || "USD";
  const hit = currencySymbolCache.get(key);
  if (hit) return hit;
  let symbol = "¤";
  try {
    const part = new Intl.NumberFormat("en", {
      style: "currency",
      currency: key,
      currencyDisplay: "narrowSymbol",
    })
      .formatToParts(0)
      .find((p) => p.type === "currency")?.value;
    if (part && part.length <= 2) symbol = part;
  } catch {
    // Unknown code (config is a Json bag) — keep the generic sign.
  }
  currencySymbolCache.set(key, symbol);
  return symbol;
}

/**
 * The mark a column shows beside its name — the header, the schema rail and
 * the hidden-columns list all read THIS, so a config specialization (a
 * backlink, an Images column, a currency or percent number) reads the same
 * everywhere.
 */
export function columnGlyph(column: Pick<DataColumn, "type" | "config">): string {
  const config = column.config;
  if (config?.isBacklink) return "⇠";
  if (column.type === "file" && config?.imageOnly) return "▣";
  if (column.type === "number") {
    if (config?.numberFormat === "currency") return currencyGlyph(config.currencyCode);
    if (config?.numberFormat === "percent") return "%";
  }
  return TYPE_GLYPH[column.type] ?? "·";
}

export const DEFAULT_COLUMN_WIDTH = 180;

interface DataColumnHeaderProps {
  column: DataColumn;
  width?: number;
  editable?: boolean;
  menuOpen?: boolean;
  /**
   * Single click (owner, 2026-10-09): select the whole column, like a
   * spreadsheet. Works on read-only tables too — selecting is for copying.
   */
  onSelectColumn?: (columnId: string, mods?: { shift?: boolean }) => void;
  /** Double-click or click-and-hold: open the column editor. */
  onOpenMenu?: (columnId: string) => void;
  /** Right-click: insert left/right, delete (DataColumnContextMenu). */
  onContextMenu?: (e: React.MouseEvent, columnId: string) => void;
  /** True while THIS column is being dragged — dims it in place. */
  isDragSource?: boolean;
  /** Which edge shows the insertion line while another column hovers here. */
  dropIndicator?: "left" | "right" | null;
  onColumnDragStart?: (e: React.DragEvent, columnId: string) => void;
  onColumnDragOver?: (e: React.DragEvent, columnId: string) => void;
  onColumnDrop?: (e: React.DragEvent, columnId: string) => void;
  onColumnDragEnd?: () => void;
  /** Present = a resize grip renders on the right edge. */
  onResizeStart?: (e: React.PointerEvent, columnId: string) => void;
  /** Checkbox columns: one-click check/uncheck of every loaded row. */
  onBulkToggle?: () => void;
  /** Every loaded row checked — flips the toggle's state and meaning. */
  allChecked?: boolean;
  /** At least one row checked — drives the indeterminate (dash) state. */
  someChecked?: boolean;
  /**
   * The ⌄ button (owner, 2026-12-01): opens the column menu — sort, filter,
   * insert, hide, delete — anchored under the button. The plain click stays
   * "select the column", so spreadsheet selection is untouched.
   */
  onOpenActions?: (anchor: { x: number; y: number }, columnId: string) => void;
  /** This column's sort in the view, shown as an arrow beside the name. */
  sortDirection?: "asc" | "desc" | null;
  /** 1-based position among the view's sorts — shown only when there are several. */
  sortOrder?: number | null;
  /** The view filters on this column. */
  filtered?: boolean;
  /** Rendered by the parent so the popover is not clipped by this cell. */
  children?: React.ReactNode;
}

export function DataColumnHeader({
  column,
  width = DEFAULT_COLUMN_WIDTH,
  editable = false,
  menuOpen = false,
  onSelectColumn,
  onOpenMenu,
  onContextMenu,
  isDragSource = false,
  dropIndicator = null,
  onColumnDragStart,
  onColumnDragOver,
  onColumnDrop,
  onColumnDragEnd,
  onResizeStart,
  onBulkToggle,
  allChecked = false,
  someChecked = false,
  onOpenActions,
  sortDirection = null,
  sortOrder = null,
  filtered = false,
  children,
}: DataColumnHeaderProps) {
  const glyph = columnGlyph(column);

  const canOpen = editable && !!onOpenMenu;
  const hold = usePressHold<string>((columnId) => onOpenMenu?.(columnId));

  return (
    <div
      className={cn(
        "group/header relative flex shrink-0 select-none items-center gap-2 border-r border-border/60 px-3 py-2",
        "text-xs font-medium text-muted-foreground",
        onSelectColumn && "cursor-pointer hover:bg-muted/60",
        menuOpen && "bg-muted/60",
        isDragSource && "opacity-40"
      )}
      style={{ width }}
      title={canOpen ? "Click to select the column (⇧-click to span) · double-click or hold to edit · right-click for more" : undefined}
      // Native HTML5 drag: a completed drag suppresses the click, so these
      // stay safe without a movement threshold; a drag also cancels a hold.
      onClick={onSelectColumn ? (e) => onSelectColumn(column.id, { shift: e.shiftKey }) : undefined}
      onContextMenu={onContextMenu ? (e) => onContextMenu(e, column.id) : undefined}
      onDoubleClick={canOpen ? () => onOpenMenu?.(column.id) : undefined}
      onPointerDown={canOpen ? (e) => hold.start(e, column.id) : undefined}
      onPointerMove={canOpen ? hold.move : undefined}
      onPointerUp={canOpen ? hold.cancel : undefined}
      onPointerLeave={canOpen ? hold.cancel : undefined}
      draggable={editable && !!onColumnDragStart}
      onDragStart={
        onColumnDragStart
          ? (e) => {
              hold.cancel();
              onColumnDragStart(e, column.id);
            }
          : undefined
      }
      onDragOver={
        onColumnDragOver ? (e) => onColumnDragOver(e, column.id) : undefined
      }
      onDrop={onColumnDrop ? (e) => onColumnDrop(e, column.id) : undefined}
      onDragEnd={onColumnDragEnd}
    >
      {dropIndicator && (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-0 w-0.5 bg-primary-fill",
            dropIndicator === "left" ? "left-0" : "right-0"
          )}
        />
      )}
      {/* Checkbox columns: a REAL checkbox that applies to every loaded
          row, LEADING the header so it lines up with the column of cell
          checkboxes beneath it (owner, 2026-08-31 — the right-aligned
          subtle icon read as decoration). Tri-state: dash when only some
          rows are checked. The draggable wrapper cancels drag initiation
          so grabbing it never reorders the column; stopPropagation keeps
          the menu closed. */}
      {onBulkToggle ? (
        <span
          draggable
          onDragStart={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="flex shrink-0 items-center"
        >
          <input
            type="checkbox"
            checked={allChecked}
            ref={(el) => {
              if (el) el.indeterminate = !allChecked && someChecked;
            }}
            onChange={() => onBulkToggle()}
            title={allChecked ? "Uncheck all rows" : "Check all rows"}
            aria-label={allChecked ? "Uncheck all rows" : "Check all rows"}
            className="h-3.5 w-3.5 cursor-pointer accent-current"
          />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className="font-mono text-[10px] leading-none opacity-60"
        >
          {glyph}
        </span>
      )}
      <span className="truncate text-foreground/80" title={column.name}>
        {column.name}
      </span>
      {/* The view's sort and filter, where they act — not only in the bar. */}
      {sortDirection && (
        <span
          className="flex shrink-0 items-center text-primary"
          title={`Sorted ${sortDirection === "asc" ? "ascending" : "descending"}${sortOrder ? ` (sort ${sortOrder})` : ""}`}
          aria-label={`${column.name}: sorted ${sortDirection === "asc" ? "ascending" : "descending"}`}
        >
          {sortDirection === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />}
          {sortOrder && <span className="font-mono text-[9px] leading-none">{sortOrder}</span>}
        </span>
      )}
      {filtered && (
        <span
          className="shrink-0 text-primary"
          title="The view filters on this column"
          aria-label={`${column.name}: filtered`}
        >
          <ListFilter className="h-3 w-3" />
        </span>
      )}
      {/* Only on columns that HAVE a description — showing it always would
          train people to ignore it, defeating the point (plan D9). */}
      {column.description && (
        <span
          className="ml-auto shrink-0 text-primary/70"
          title={column.description}
          aria-label={`${column.name}: ${column.description}`}
        >
          <Info className="h-3 w-3" />
        </span>
      )}
      {column.config?.system === true && (
        <span
          className="shrink-0 text-muted-foreground/70"
          title="System column — part of the charter's ledger machinery; name, type and options are locked"
          aria-label={`${column.name}: system column, schema locked`}
        >
          <Lock className="h-3 w-3" />
        </span>
      )}
      {column.config?.protected === true && column.config?.system !== true && (
        <span
          className="shrink-0 text-muted-foreground/70"
          title="Protected from AI changes — assistants can't rename, delete, move or edit this column"
          aria-label={`${column.name}: protected from AI changes`}
        >
          <ShieldCheck className="h-3 w-3" />
        </span>
      )}
      {column.isPrimary && <span className="sr-only">(primary column)</span>}
      {onOpenActions && (
        // Hover-revealed; always visible on touch (no hover) and when focused
        // by keyboard. Its own press never selects, drags or press-holds
        // the header.
        <button
          type="button"
          aria-label={`${column.name}: edit, sort, filter and more`}
          title="Edit, sort, filter and more"
          draggable
          onDragStart={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            onOpenActions({ x: r.left, y: r.bottom }, column.id);
          }}
          className={cn(
            "shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground",
            "opacity-0 group-hover/header:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
            !column.description && "ml-auto"
          )}
        >
          <ChevronDown className="h-3 w-3" />
        </button>
      )}
      {children}
      {/* Resize grip. The header cell is itself `draggable` for reorder, so
          the grip is ALSO draggable with a cancelled dragstart — a draggable
          child claims drag initiation before the parent can, and cancelling
          it leaves only the pointer-based resize. stopPropagation on click
          keeps the menu toggle from firing when a resize ends in place. */}
      {onResizeStart && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${column.name} column`}
          draggable
          onDragStart={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onResizeStart(e, column.id);
          }}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className={cn(
            "absolute inset-y-0 -right-[3px] z-10 w-1.5 cursor-col-resize",
            "hover:bg-primary-fill/50 active:bg-primary-fill"
          )}
        />
      )}
    </div>
  );
}
