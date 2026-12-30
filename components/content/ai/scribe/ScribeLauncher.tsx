"use client";

/**
 * ScribeLauncher (SCRIBE-PLAN P8) — the Scribe control in the top nav bar,
 * beside Notifications. Owner call 2026-11-07: Scribe sits at the highest
 * level of the page, so it lives in the global bar next to the other
 * account-wide controls, not among the left sidebar's view tabs.
 *
 * The nav bar also renders on Settings and Admin, where the sheet is not
 * mounted (it lives in `ConditionalNotesLayout` so ⌘J keeps working when
 * content full screen hides the nav). There the launcher flags the sheet
 * open and goes to the IDE; the sheet reads the flag on mount.
 *
 * The badge shows an in-flight Scribe turn (Scribe keeps working while the
 * sheet is closed). Keyboard: ⌘J / Ctrl+J, registered by `ScribeSheet`.
 */

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { cn } from "@/lib/core/utils";
import { useContentStore } from "@/state/content-store";
import { useScribeStore, type ScribeLaunchContext } from "@/state/scribe-store";
import { ScribeIcon } from "./ScribeIcon";
import { BRAND_ICON, FOCUS_RING, HOVER_WASH } from "./scribe-classes";

/** Where the sheet is mounted: the IDE routes under `/content`. */
const IDE_PATH_PREFIX = "/content";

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
  className?: string;
}

export function ScribeLauncher({ className }: ScribeLauncherProps) {
  const open = useScribeStore((s) => s.open);
  const streaming = useScribeStore((s) => s.scribeStreaming);
  const pathname = usePathname();
  const router = useRouter();
  const sheetMounted = pathname?.startsWith(IDE_PATH_PREFIX) ?? false;
  // The quill writes once each time Scribe opens, by this button or ⌘J.
  const [play, setPlay] = useState(0);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setPlay(play + 1);
  }

  const onClick = () => {
    if (sheetMounted) {
      toggleScribeSheet();
      return;
    }
    // Settings / Admin: the sheet is not on this page. Flag it open (the
    // store is in-memory across client navigation) and go where it mounts.
    const store = useScribeStore.getState();
    store.setLaunchedFrom(readScribeLaunchContext());
    store.openSheet();
    router.push(IDE_PATH_PREFIX);
  };

  return (
    <button
      type="button"
      data-scribe-launcher
      onClick={onClick}
      aria-pressed={open}
      aria-label="Scribe"
      title="Scribe (⌘J)"
      className={cn(
        "relative flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors",
        FOCUS_RING,
        open ? "surface-selected" : HOVER_WASH,
        className,
      )}
    >
      <ScribeIcon play={play} className={cn("h-6 w-6", BRAND_ICON)} />
      {streaming && (
        <span
          role="status"
          aria-label="Scribe is working"
          className="absolute right-0 top-0 flex h-2.5 w-2.5"
        >
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full motion-reduce:animate-none bg-gold-primary/60" />
          <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-gold-primary" />
        </span>
      )}
    </button>
  );
}
