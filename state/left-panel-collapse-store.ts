/**
 * Left Panel Collapse Store
 *
 * Holds the user's standing preference for the left sidebar: "hidden"
 * (collapsed to the icon rail) or "full". READ it through `useLeftPanelMode()`
 * (lib/domain/content/use-left-panel-mode.ts), which projects viewport and
 * URL arrival over this preference — reading `mode` directly shows the saved
 * preference, not what is drawn.
 *
 * WRITE it only from an explicit user action (toggle, opening the pane from
 * the rail, "show in file tree"). Both writers also `settle`, which ends the
 * session-only "opened from a URL" default for this page load.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getUrlArrivalSnapshot } from "@/lib/domain/content/url-arrival";
import { resolveLeftPanelMode, type PanelMode } from "@/lib/domain/content/left-panel-mode";

export type { PanelMode };

interface LeftPanelCollapseState {
  /** Persisted standing preference. */
  mode: PanelMode;
  /**
   * Session-only (never persisted): the user has made a choice on this page
   * load, so a URL arrival no longer closes the pane for them.
   */
  settled: boolean;
  setMode: (mode: PanelMode) => void;
  /** Flips what is DRAWN (arrival default included), then stores that. */
  toggleMode: () => void;
}

export const useLeftPanelCollapseStore = create<LeftPanelCollapseState>()(
  persist(
    (set) => ({
      mode: "full",
      settled: false,
      setMode: (mode) => set({ mode, settled: true }),
      toggleMode: () =>
        set((state) => {
          const drawn = resolveLeftPanelMode({
            mode: state.mode,
            settled: state.settled,
            urlArrival: getUrlArrivalSnapshot(),
            mobileLayout: false, // the mobile header closes its drawer instead
          });
          return { mode: drawn === "full" ? "hidden" : "full", settled: true };
        }),
    }),
    {
      name: "left-panel-collapse",
      version: 1,
      // Only the preference is stored — `settled` must reset every page load.
      partialize: (state) => ({ mode: state.mode }),
    }
  )
);
