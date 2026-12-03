/**
 * Contents Section Store
 *
 * Open/closed state of the "Contents" section — the folder view (list,
 * gallery, kanban, dashboard, canvas) that sits UNDER an item's notes for
 * the two kinds of content that hold other content: folders and notes
 * (lib/domain/content/containers.ts; charters first, every note since
 * 2026-12-02).
 *
 * Per item, because the right answer differs by item: a project folder is
 * opened to see its contents, while a charter is opened to read the charter
 * and only sometimes to look at the work filed under it. Items the user
 * never toggled follow the kind's default (`resolveContentsCollapsed`).
 *
 * A local UI preference (like the notes panel), never synced to the server.
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ContentsSectionKind = "folder" | "note";

interface ContentsSectionStore {
  /** Only items the user toggled. Absent = the kind's default. */
  collapsedById: Record<string, boolean>;
  setCollapsed: (contentId: string, collapsed: boolean) => void;
}

/**
 * Whether the Contents section starts collapsed.
 *
 * - `stored`: the user's own choice for this item, or undefined if they
 *   never toggled it.
 * - `kind`: what holds the contents.
 */
export function resolveContentsCollapsed(
  stored: boolean | undefined,
  kind: ContentsSectionKind,
): boolean {
  if (stored !== undefined) return stored;
  // Owner, 2026-12-02: folders open (you came to see what's in them),
  // notes collapsed (you came to read the note) — charters included (D6).
  return kind === "note";
}

export const useContentsSectionStore = create<ContentsSectionStore>()(
  persist(
    (set) => ({
      collapsedById: {},
      setCollapsed: (contentId, collapsed) =>
        set((s) => ({
          collapsedById: { ...s.collapsedById, [contentId]: collapsed },
        })),
    }),
    {
      name: "dg-contents-section",
      version: 1,
      // Deferred hydration, as the notes panel: the section is below the
      // fold of first paint; defaults render the cold frame and the stored
      // choices load after FCP (lib/features/stores/deferred-store-hydrator.tsx).
      skipHydration: true,
    },
  ),
);

/** The section's state for one item, with its toggle. */
export function useContentsSection(
  contentId: string | null,
  kind: ContentsSectionKind,
): { collapsed: boolean; toggle: () => void } {
  const stored = useContentsSectionStore((s) =>
    contentId ? s.collapsedById[contentId] : undefined,
  );
  const setCollapsed = useContentsSectionStore((s) => s.setCollapsed);
  const collapsed = resolveContentsCollapsed(stored, kind);
  return {
    collapsed,
    toggle: () => {
      if (contentId) setCollapsed(contentId, !collapsed);
    },
  };
}
