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
  /** When the tree last changed (ms epoch; 0 = not this session). */
  changedAt: number;
  bump: () => void;
}

export const useContentTreeVersionStore = create<ContentTreeVersionState>((set) => ({
  version: 0,
  changedAt: 0,
  bump: () => set((s) => ({ version: s.version + 1, changedAt: Date.now() })),
}));

/**
 * The server's content-detail cache (lib/domain/content/content-cache.ts)
 * lives per route module, so a move, view change or reorder made through
 * another route can't clear it: the item re-read with its old parent or old
 * view for up to its 30 s TTL (found smoking #327). The CLIENT knows it just
 * wrote, so for that window its detail reads ask for a fresh copy.
 */
const DETAIL_CACHE_TTL_MS = 30_000;

export function contentDetailUrl(id: string): string {
  const { changedAt } = useContentTreeVersionStore.getState();
  const fresh = changedAt > 0 && Date.now() - changedAt < DETAIL_CACHE_TTL_MS;
  return fresh ? `/api/content/content/${id}?fresh=1` : `/api/content/content/${id}`;
}
