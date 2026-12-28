"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { SiteMapSite } from "../lib/site-map";

interface PublishTreeState {
  /** Null until the first load. */
  sites: SiteMapSite[] | null;
  failed: boolean;
  /** Loads the site map. The one on screen stays until the new one arrives. */
  load: () => Promise<void>;
  /** Reload after a change made elsewhere, if the panel has been opened. */
  refresh: () => void;

  expandedPathIds: Set<string>;
  setPathExpanded: (id: string, expanded: boolean) => void;

  /** The section whose details show in the right sidebar. */
  selectedPathId: string | null;
  setSelectedPathId: (id: string | null) => void;
  /** The section whose form should take the cursor. The form clears it. */
  editPathId: string | null;
  setEditPathId: (id: string | null) => void;
}

let latestLoad = 0;

export const usePublishTreeStore = create<PublishTreeState>()(
  persist(
    (set, get) => ({
      sites: null,
      failed: false,
      load: async () => {
        const load = ++latestLoad;
        try {
          const res = await fetch("/api/publishing/site-map");
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const { sites } = (await res.json()) as { sites: SiteMapSite[] };
          if (load === latestLoad) set({ sites, failed: false });
        } catch {
          if (load === latestLoad) set({ failed: true });
        }
      },
      refresh: () => {
        if (get().sites !== null) void get().load();
      },

      expandedPathIds: new Set(),
      setPathExpanded: (id, expanded) =>
        set((s) => {
          const next = new Set(s.expandedPathIds);
          if (expanded) next.add(id);
          else next.delete(id);
          return { expandedPathIds: next };
        }),

      selectedPathId: null,
      setSelectedPathId: (id) => set({ selectedPathId: id }),
      editPathId: null,
      setEditPathId: (id) => set({ editPathId: id }),
    }),
    {
      name: "publishing-tree-state",
      version: 1,
      partialize: (s) => ({ expandedPathIds: Array.from(s.expandedPathIds) }),
      merge: (persisted: unknown, current) => ({
        ...current,
        expandedPathIds: new Set(
          (persisted as { expandedPathIds?: string[] })?.expandedPathIds ?? []
        ),
      }),
    }
  )
);
