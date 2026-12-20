/**
 * Panel Layout State
 *
 * Manages panel widths, visibility, and layout persistence.
 * Uses Zustand with localStorage persistence and version-based migration.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { clientLogger } from "@/lib/core/logger/client";

export interface PanelState {
  // Version for migration
  version: number;

  // Left sidebar — width only. Whether it is open is NOT stored here: the one
  // answer is useLeftPanelMode() (lib/domain/content/use-left-panel-mode.ts).
  leftSidebarWidth: number;

  // Right sidebar
  rightSidebarVisible: boolean;
  rightSidebarWidth: number;

  // Status bar
  statusBarVisible: boolean;

  // Actions
  toggleRightSidebar: () => void;
  setLeftSidebarWidth: (width: number) => void;
  setRightSidebarWidth: (width: number) => void;
  toggleStatusBar: () => void;

  // Reset
  resetLayout: () => void;
}

// Incremented to force reset of incorrect 600px values. Do NOT bump to drop a
// field: migrate() below resets every width on any mismatch. A stale persisted
// key (e.g. the removed `leftSidebarVisible`) is inert — it is simply never read.
const CURRENT_VERSION = 3;
const DEFAULT_STATE = {
  version: CURRENT_VERSION,
  leftSidebarWidth: 200, // Narrower default
  rightSidebarVisible: true,
  rightSidebarWidth: 300,
  statusBarVisible: true,
};

export const usePanelStore = create<PanelState>()(
  persist(
    (set) => ({
      ...DEFAULT_STATE,

      toggleRightSidebar: () =>
        set((state) => ({ rightSidebarVisible: !state.rightSidebarVisible })),

      setLeftSidebarWidth: (width) =>
        set({ leftSidebarWidth: Math.max(200, Math.min(600, width)) }),

      setRightSidebarWidth: (width) =>
        set({ rightSidebarWidth: Math.max(200, Math.min(600, width)) }),

      toggleStatusBar: () =>
        set((state) => ({ statusBarVisible: !state.statusBarVisible })),

      resetLayout: () => set(DEFAULT_STATE),
    }),
    {
      name: "notes-panel-layout",
      version: CURRENT_VERSION,
      migrate: (
        persistedState: unknown,
        version: number
      ): Partial<PanelState> => {
        // If stored version doesn't match current version, reset to defaults
        if (version !== CURRENT_VERSION) {
          clientLogger.info({
            layer: "store",
            event: "panel_layout_migrate:promoted",
            summary: "panel layout schema version mismatch — reset to defaults",
            attrs: { from_version: version, to_version: CURRENT_VERSION },
          });
          return DEFAULT_STATE;
        }
        return persistedState as Partial<PanelState>;
      },
    }
  )
);
