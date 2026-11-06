"use client";

/**
 * ScribeLauncher (SCRIBE-PLAN P8, placement b) — the standout slot in the
 * left sidebar's header icon row, just before Inbox. Filled and accent
 * tinted so it reads as a different kind of control from the view tabs
 * around it: those switch what the sidebar shows; this drops the Scribe
 * sheet over the whole tri-panel.
 *
 * The badge shows an in-flight Scribe turn (Scribe keeps working while the
 * sheet is closed). Keyboard: ⌘J / Ctrl+J, registered by `ScribeSheet`.
 */

import { PenLine } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { useContentStore } from "@/state/content-store";
import { useScribeStore, type ScribeLaunchContext } from "@/state/scribe-store";

/**
 * The content the user is looking at right now (active tab of the active
 * pane) — any content type, since Scribe can be launched from a note, a
 * folder, or a database (P9). Null when nothing is open or the tab has no
 * title to show in the chip.
 */
export function readScribeLaunchContext(): ScribeLaunchContext | null {
  const state = useContentStore.getState();
  const pane = state.panes[state.activePaneId];
  const tab = pane?.activeTabId ? state.tabs[pane.activeTabId] : null;
  if (!tab?.contentId) return null;
  const title = tab.title?.trim();
  if (!title) return null;
  return { contentId: tab.contentId, title };
}

/**
 * Open the sheet as a LAUNCH: every open from the launcher (or ⌘J) carries
 * the viewed content as the session's launch context. Toggling closed
 * leaves the context alone so a reopen mid-session keeps it.
 */
export function toggleScribeSheet(): void {
  const store = useScribeStore.getState();
  if (store.open) {
    store.closeSheet();
    return;
  }
  store.setLaunchedFrom(readScribeLaunchContext());
  store.openSheet();
}

interface ScribeLauncherProps {
  /** Collapsed icon-bar variant (the left rail when the sidebar is hidden). */
  collapsed?: boolean;
  className?: string;
}

export function ScribeLauncher({ collapsed = false, className }: ScribeLauncherProps) {
  const open = useScribeStore((s) => s.open);
  const streaming = useScribeStore((s) => s.scribeStreaming);

  return (
    <button
      type="button"
      onClick={toggleScribeSheet}
      aria-pressed={open}
      aria-label="Scribe"
      title="Scribe (⌘J)"
      className={cn(
        "relative flex shrink-0 items-center justify-center rounded-md border transition-colors",
        collapsed ? "p-2" : "p-1.5",
        open
          ? "border-gold-primary/60 bg-gold-primary/25 text-gold-primary"
          : "border-gold-primary/30 bg-gold-primary/12 text-gold-primary hover:border-gold-primary/50 hover:bg-gold-primary/20",
        className,
      )}
    >
      <PenLine className="h-5 w-5" />
      {streaming && (
        <span
          aria-label="Scribe is working"
          className="absolute -right-0.5 -top-0.5 flex h-2.5 w-2.5"
        >
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gold-primary/60" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-gold-primary" />
        </span>
      )}
    </button>
  );
}
