"use client";

/**
 * A counter that ticks whenever the file tree's data changes — a rename,
 * create, move, delete, upload, or a refetch that brought news.
 *
 * Folder views (list, gallery, kanban, dashboard, canvas) fetch their items
 * once, on mount, and had no way to hear about changes made anywhere else:
 * rename a file in the tree and the open folder view kept the old name
 * (owner report, 2026-12-02). The tree's data lives in LeftSidebarContent's
 * local state, so it publishes this tick instead of the data itself; a view
 * adds the version to its fetch deps and refetches quietly.
 *
 * Two ticks per mutation, on purpose: the tree changes OPTIMISTICALLY, so the
 * first tick refetches before the server has the write (measured: a rename's
 * refetch returned ~0.6 s before its PATCH did, and the view kept the old
 * title). Rename, move and delete therefore tick again once the server
 * confirms; create and duplicate already do, through the tree refetch that
 * swaps in the real rows.
 *
 * Session-lived, never persisted.
 */

import { create } from "zustand";

interface ContentTreeVersionState {
  version: number;
  bump: () => void;
}

export const useContentTreeVersionStore = create<ContentTreeVersionState>((set) => ({
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 })),
}));
