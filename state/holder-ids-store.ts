"use client";

/**
 * Which items in the loaded tree HOLD content right now (2026-12-02: every
 * note can — lib/domain/content/containers.ts).
 *
 * The main panel shows a note's Contents section only once the note holds
 * something; an empty section under every note would be clutter. The tree is
 * the live truth — a drop updates it optimistically before any refetch — so
 * LeftSidebarContent republishes this on every tree change, and the panel
 * reads it. `known` says whether the tree has the item at all: an item the
 * scoped tree doesn't show falls back to the count its content response
 * carries.
 *
 * Session-lived, never persisted.
 */

import { create } from "zustand";

interface HolderIdsState {
  /** Every content id the tree currently has. */
  known: Set<string>;
  /** Ids with at least one live child in the tree (references excluded). */
  holders: Set<string>;
  setFromTree: (nodes: readonly unknown[]) => void;
}

function walk(nodes: readonly unknown[], known: Set<string>, holders: Set<string>): void {
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const n = node as { id?: unknown; isShortcutMirror?: unknown; children?: unknown[] };
    if (typeof n.id !== "string" || n.isShortcutMirror === true) continue;
    known.add(n.id);
    // The tree API partitions referenced items out of `children` (into
    // `references`), so what remains is what the item holds.
    if (Array.isArray(n.children) && n.children.length > 0) {
      holders.add(n.id);
      walk(n.children, known, holders);
    }
  }
}

export const useHolderIdsStore = create<HolderIdsState>((set) => ({
  known: new Set<string>(),
  holders: new Set<string>(),
  setFromTree: (nodes) => {
    const known = new Set<string>();
    const holders = new Set<string>();
    walk(nodes, known, holders);
    set({ known, holders });
  },
}));
