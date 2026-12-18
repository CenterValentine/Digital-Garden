"use client";

/**
 * What each item the file tree has loaded LOOKS like (icon facts), so a surface
 * that only knows an item's id — a workspace tab — can draw the same icon and
 * tint the tree draws (lib/domain/content/content-icon.tsx).
 *
 * The tree republishes on every load (like `holder-ids-store`). It MERGES: a
 * scoped tree shows only part of the garden, and a tab can be for an item
 * outside that scope, so an entry survives until the tree sends a newer one.
 * An entry is rewritten only when its facts changed, so a tab re-renders only
 * when its own icon does. Session-lived, never persisted.
 */

import { create } from "zustand";
import {
  iconFactsKey,
  iconFactsOf,
  type ContentIconFacts,
} from "@/lib/domain/content/content-icon-facts";
import type { TreeNode } from "@/lib/domain/content/types";

interface Entry {
  facts: ContentIconFacts;
  key: string;
}

interface ContentIconState {
  byId: Record<string, Entry>;
  setFromTree: (nodes: readonly TreeNode[]) => void;
}

function collect(nodes: readonly TreeNode[], into: Map<string, ContentIconFacts>): void {
  for (const node of nodes) {
    if (!node || typeof node.id !== "string" || node.isShortcutMirror === true) continue;
    into.set(node.id, iconFactsOf(node));
    if (node.children?.length) collect(node.children, into);
    if (node.references?.length) collect(node.references, into);
  }
}

export const useContentIconStore = create<ContentIconState>((set, get) => ({
  byId: {},
  setFromTree: (nodes) => {
    const incoming = new Map<string, ContentIconFacts>();
    collect(nodes, incoming);
    const current = get().byId;
    let next: Record<string, Entry> | null = null;
    for (const [id, facts] of incoming) {
      const key = iconFactsKey(facts);
      if (current[id]?.key === key) continue;
      next ??= { ...current };
      next[id] = { facts, key };
    }
    if (next) set({ byId: next });
  },
}));
