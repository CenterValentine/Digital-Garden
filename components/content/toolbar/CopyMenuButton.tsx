"use client";

/**
 * CopyMenuButton — the toolbar's one "Copy" affordance.
 *
 *   click          → a small menu with every copy option (Copy link, Copy ID)
 *   press and hold → copies the link straight away, no menu
 *
 * The toolbar used to carry a bare "Copy Link" button. Copying the content ID
 * needed a home too, and a second icon beside it would spend scarce toolbar
 * width on a rarely-used action. Nesting both under one button keeps the
 * toolbar the same size, and the hold gesture keeps the old one-step "copy the
 * link" for people who only ever wanted that (owner request, 2026-12-15).
 *
 * How the hold works: the press is timed, and the copy happens on RELEASE when
 * the press lasted at least HOLD_MS. It is deliberately not a timer that fires
 * mid-press — a clipboard write has to run inside the user's gesture (Safari
 * is strict about it), and the release is the gesture. A timer only flips the
 * icon to a link while the press is still down, so the user can see that
 * letting go will copy the link.
 *
 * Without a copyable content id (a virtual tab, an unsaved placeholder) there
 * is nothing to put in a menu, so the button degrades to a plain "Copy link".
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Copy, Hash, Link2 } from "lucide-react";
import { isUuid } from "@/lib/domain/content/uuid";
import { copyContentIds } from "./copy-content-id";

/** A press at least this long copies the link on release instead of opening the menu. */
const HOLD_MS = 300;

const MENU_WIDTH = 176;

interface CopyMenuButtonProps {
  /** The content this toolbar represents (pane-aware, from ContentToolbar). */
  contentId: string | null;
  /** The existing copy-link handler (the tool registry's `copy-link` execute). */
  onCopyLink: () => void;
  disabled?: boolean;
}

export function CopyMenuButton({ contentId, onCopyLink, disabled }: CopyMenuButtonProps) {
  const copyableId = contentId && isUuid(contentId) ? contentId : null;
  const hasMenu = copyableId !== null;

  const [open, setOpen] = useState(false);
  // True once a press has lasted HOLD_MS — drives the icon only; the copy
  // decision is made from the timestamps on release.
  const [armed, setArmed] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const pressStartRef = useRef<number | null>(null);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A release that copied the link is followed by a click event; swallow it so
  // the menu doesn't also open.
  const swallowClickRef = useRef(false);

  const endPress = useCallback(() => {
    if (armTimerRef.current) {
      clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
    pressStartRef.current = null;
    setArmed(false);
  }, []);

  useEffect(
    () => () => {
      if (armTimerRef.current) clearTimeout(armTimerRef.current);
    },
    [],
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      swallowClickRef.current = false;
      if (e.button !== 0 || !hasMenu || disabled) return;
      pressStartRef.current = performance.now();
      armTimerRef.current = setTimeout(() => setArmed(true), HOLD_MS);
    },
    [hasMenu, disabled],
  );

  const handlePointerUp = useCallback(() => {
    const start = pressStartRef.current;
    const held = start !== null && performance.now() - start >= HOLD_MS;
    endPress();
    if (!held) return;
    swallowClickRef.current = true;
    setOpen(false);
    onCopyLink();
  }, [endPress, onCopyLink]);

  const handleClick = useCallback(() => {
    if (swallowClickRef.current) {
      swallowClickRef.current = false;
      return;
    }
    if (!hasMenu) {
      onCopyLink();
      return;
    }
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) {
      setMenuPos({
        top: rect.bottom + 6,
        left: Math.max(8, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 8)),
      });
    }
    setOpen(true);
  }, [hasMenu, onCopyLink, open]);

  // Dismiss on an outside press (capture phase: pane/drag libraries cancel
  // pointerdown's bubbling), Escape, or a resize that would strand the menu.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onResize = () => setOpen(false);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  // Land keyboard focus on the first option so the menu is usable without a mouse.
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  const closeMenu = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  const handleMenuKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (e.key === "ArrowDown") next = (at + 1) % items.length;
    else if (e.key === "ArrowUp") next = (at - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
  }, []);

  const lit = open || armed;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={endPress}
        onPointerCancel={endPress}
        // A touch long-press raises the OS context menu over this button.
        onContextMenu={(e) => {
          if (pressStartRef.current !== null) e.preventDefault();
        }}
        disabled={disabled}
        aria-haspopup={hasMenu ? "menu" : undefined}
        aria-expanded={hasMenu ? open : undefined}
        title={hasMenu ? "Copy… (hold to copy the link)" : "Copy link"}
        className={`touch-callout-none flex shrink-0 select-none items-center gap-1.5 rounded-md px-1.5 py-1.5 text-sm font-medium transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
          lit ? "bg-muted text-foreground" : "text-muted-foreground"
        }`}
      >
        {armed ? <Link2 className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label="Copy"
            onKeyDown={handleMenuKeyDown}
            style={{ position: "fixed", top: menuPos.top, left: menuPos.left, width: MENU_WIDTH, zIndex: 9999 }}
            className="overflow-hidden rounded-lg border border-border bg-popover p-1 shadow-lg"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCopyLink();
                closeMenu();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
            >
              <Link2 className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span>Copy link</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                void copyContentIds([copyableId]);
                closeMenu();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
            >
              <Hash className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span>Copy ID</span>
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
