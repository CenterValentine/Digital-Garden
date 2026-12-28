"use client";

/**
 * One menu for every row of the site map, opened by right-click or by the row's
 * "⋯" button, so nothing in it depends on knowing to right-click.
 */

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/client/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/client/ui/tooltip";
import { cn } from "@/lib/core/utils";
import { absoluteAddress } from "../../lib/client-api";

export interface RowMenuItem {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
}

export function copyAddress(publicUrl: string): void {
  const url = absoluteAddress(publicUrl);
  void navigator.clipboard.writeText(url).then(
    () => toast.success("Address copied", { description: url }),
    () => toast.error("The address couldn't be copied"),
  );
}

export function openAddress(publicUrl: string): void {
  window.open(absoluteAddress(publicUrl), "_blank", "noopener");
}

/** A button that is always shown, in place of the hover-only "⋯". */
export interface MenuTrigger {
  icon: LucideIcon;
  label: string;
  tooltip: string;
}

/** Spread `rowProps` on the row (with the `group` class) and render `menu` inside it. */
export function useRowMenu(title: string, items: RowMenuItem[], trigger?: MenuTrigger) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  const rowProps = {
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      setAt({ x: e.clientX, y: e.clientY });
    },
  };

  const Icon = trigger?.icon ?? MoreHorizontal;
  const button = (
  <button
    ref={buttonRef}
    type="button"
    aria-label={trigger?.label ?? `Actions for ${title}`}
    aria-haspopup="menu"
    aria-expanded={at !== null}
    title={trigger ? undefined : "Actions"}
    // Pressing outside an open menu closes it, so the click must not reopen it.
    onPointerDown={() => {
      wasOpen.current = at !== null;
    }}
    onClick={(e) => {
      const closing = wasOpen.current;
      wasOpen.current = false;
      if (closing) return;
      const box = e.currentTarget.getBoundingClientRect();
      setAt({ x: box.left, y: box.bottom });
    }}
    className={cn(
      "shrink-0 rounded p-1 hover:bg-wash-1",
      "focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      trigger
        ? "text-ink-accent"
        : "text-ink-muted opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100 pointer-coarse:opacity-100",
      at && "opacity-100",
    )}
  >
    <Icon className={trigger ? "h-4 w-4" : "h-3.5 w-3.5"} aria-hidden />
  </button>
  );

  const menu = (
    <>
      {trigger ? (
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>{button}</TooltipTrigger>
            <TooltipContent side="bottom" className="border border-(--edge) surface-chrome text-ink shadow-md">
              {trigger.tooltip}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ) : (
        button
      )}
      {at && (
        <DropdownMenu open modal={false} onOpenChange={(open) => !open && setAt(null)}>
          {/* The menu hangs from this point. On the body, because a panel can shift fixed children. */}
          {createPortal(
            <DropdownMenuTrigger asChild>
              <span aria-hidden className="pointer-events-none fixed" style={{ left: at.x, top: at.y }} />
            </DropdownMenuTrigger>,
            document.body,
          )}
          <DropdownMenuContent
            align="start"
            sideOffset={2}
            aria-label={trigger?.label ?? `Actions for ${title}`}
            onContextMenu={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              // Not when the chosen action has already put the focus somewhere.
              if (document.activeElement === document.body) buttonRef.current?.focus();
            }}
            className="min-w-[200px] rounded-md border border-(--edge) surface-overlay p-1 shadow-lg"
          >
            <DropdownMenuLabel className="max-w-[240px] truncate px-2.5 py-1 text-xs font-medium text-ink-muted">
              {title}
            </DropdownMenuLabel>
            {items.map(({ label, icon: ItemIcon, onSelect }) => (
              <DropdownMenuItem
                key={label}
                onSelect={onSelect}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1 text-sm text-ink focus:bg-primary-fill/10 focus:text-ink-accent"
              >
                <ItemIcon className="h-4 w-4 shrink-0 opacity-70" aria-hidden />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </>
  );

  return { rowProps, menu };
}
