/**
 * Notes Panel Store
 *
 * Tracks the universal open/closed state and position of the notes accordion
 * that appears on non-note content (folders, files, external links, etc.).
 *
 * Intentionally separate from UserSettings — this is a local UI preference
 * that doesn't need backend synchronisation.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { readStoredNotesHeight } from "@/lib/domain/content/notes-pane-size";

export type NotesPanelPosition = "above" | "below";

interface NotesPanelStore {
  isExpanded: boolean;
  position: NotesPanelPosition;
  /**
   * The drawer body's height in px, set by dragging its handle. null = never
   * resized: the drawer sizes to its note up to the 35vh default. One value for
   * every content type, like `isExpanded` and `position` — how much room you
   * give a note is a habit, not a per-item setting.
   */
  height: number | null;
  toggleExpanded: () => void;
  setExpanded: (expanded: boolean) => void;
  setPosition: (position: NotesPanelPosition) => void;
  togglePosition: () => void;
  setHeight: (height: number) => void;
  resetHeight: () => void;
}

export const useNotesPanelStore = create<NotesPanelStore>()(
  persist(
    (set, get) => ({
      isExpanded: false,
      position: "below",
      height: null,

      toggleExpanded: () => set((s) => ({ isExpanded: !s.isExpanded })),
      setExpanded: (expanded) => set({ isExpanded: expanded }),
      setPosition: (position) => set({ position }),
      togglePosition: () =>
        set((s) => ({ position: s.position === "below" ? "above" : "below" })),
      setHeight: (height) => set({ height: readStoredNotesHeight(height) }),
      resetHeight: () => set({ height: null }),
    }),
    {
      name: "dg-notes-panel",
      // Still 1: the new field is additive. A v1 blob has no `height`, persist
      // merges it over the defaults (null), and a bad stored value is rejected
      // by `merge` below, so no migration is needed.
      version: 1,
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<NotesPanelStore>;
        return { ...current, ...saved, height: readStoredNotesHeight(saved.height) };
      },
      // Deferred hydration: notes panel state isn't visible on first
      // paint. Defaults work for cold render; real values load after
      // FCP via lib/features/stores/deferred-store-hydrator.tsx.
      skipHydration: true,
    }
  )
);
