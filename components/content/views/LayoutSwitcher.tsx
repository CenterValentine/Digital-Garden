"use client";

/**
 * The layout switcher — one strip of layout icons shared by everything that
 * can be SEEN in different layouts: a folder's or charter's Contents (its
 * items), and a database (its rows). Same icons, same labels, same strip, so
 * "Kanban" means one thing wherever it appears.
 *
 * Two presentations of the one control:
 *  - inline (folders, charters): the strip itself, as it always was;
 *  - `collapsible` (databases): a single button showing the current
 *    layout's icon; clicking it reveals the same strip. A database already
 *    carries a view bar and a filter bar, so its switcher stays out of the
 *    way until asked for.
 */

import { useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  Columns3,
  LayoutDashboard,
  LayoutGrid,
  List,
  Network,
  Table2,
  type LucideIcon,
} from "lucide-react";
import { useClickAway } from "@/components/content/data/use-click-away";

export type LayoutKind = "grid" | "list" | "gallery" | "kanban" | "dashboard" | "canvas";

export const LAYOUT_META: Record<LayoutKind, { label: string; Icon: LucideIcon }> = {
  grid: { label: "Grid", Icon: Table2 },
  list: { label: "List", Icon: List },
  gallery: { label: "Gallery", Icon: LayoutGrid },
  kanban: { label: "Kanban", Icon: Columns3 },
  dashboard: { label: "Dashboard", Icon: LayoutDashboard },
  canvas: { label: "Canvas", Icon: Network },
};

interface LayoutSwitcherProps {
  options: readonly LayoutKind[];
  /** The layout on screen; null when it isn't one of `options` (e.g. a form). */
  active: LayoutKind | null;
  onPick: (kind: LayoutKind) => void;
  /** Hide the strip behind one button (databases). */
  collapsible?: boolean;
  /** Layouts shown but not pickable here, with the reason as their tooltip. */
  disabled?: Partial<Record<LayoutKind, string>>;
  className?: string;
  /**
   * `collapsible` only: the active layout's settings, shown under the strip
   * (a database's Group by, Cover, card fields). With settings, the popover
   * stays open after a pick, so choosing Kanban flows into what groups it.
   */
  settings?: ReactNode;
}

function Strip({
  options,
  active,
  onPick,
  disabled,
}: Pick<LayoutSwitcherProps, "options" | "active" | "onPick" | "disabled">) {
  return (
    <div
      role="radiogroup"
      aria-label="Layout"
      className="flex items-center gap-1 rounded-md border border-border bg-muted/50 p-1"
    >
      {options.map((kind) => {
        const { label, Icon } = LAYOUT_META[kind];
        const reason = disabled?.[kind];
        const on = active === kind;
        return (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={label}
            disabled={Boolean(reason)}
            onClick={() => onPick(kind)}
            className={`rounded p-1.5 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              on
                ? "bg-primary-fill/20 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
            title={reason ?? `${label} view`}
          >
            <Icon className="h-4 w-4" />
          </button>
        );
      })}
    </div>
  );
}

export function LayoutSwitcher({
  options,
  active,
  onPick,
  collapsible = false,
  disabled,
  className,
  settings,
}: LayoutSwitcherProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  useClickAway(wrapRef, open, () => setOpen(false));

  if (!collapsible) {
    return (
      <div className={className}>
        <Strip options={options} active={active} onPick={onPick} disabled={disabled} />
      </div>
    );
  }

  const ActiveIcon = active ? LAYOUT_META[active].Icon : LayoutGrid;
  return (
    <div
      ref={wrapRef}
      className={`relative ${className ?? ""}`}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="View as"
        title={active ? `Viewing as ${LAYOUT_META[active].label} — change layout` : "View as"}
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-0.5 rounded p-1.5 transition-colors ${
          open
            ? "bg-muted text-foreground"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        }`}
      >
        <ActiveIcon className="h-4 w-4" />
        <ChevronDown className="h-3 w-3" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 flex max-h-[70vh] flex-col rounded-md border border-border bg-background shadow-lg">
          <Strip
            options={options}
            active={active}
            disabled={disabled}
            onPick={(kind) => {
              if (!settings) setOpen(false);
              onPick(kind);
            }}
          />
          {settings && (
            <div className="min-h-0 w-64 overflow-y-auto border-t border-border p-3">{settings}</div>
          )}
        </div>
      )}
    </div>
  );
}
