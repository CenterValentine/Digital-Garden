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
 * when its own icon does.
 *
 * The facts a tab could NOT work out for itself (a custom icon or colour, a charter, a
 * person, a drawing's engine, a shortcut) are remembered in localStorage, so a cold
 * load draws them right away instead of grey-then-recoloured once the tree arrives.
 * Everything a type alone decides is left out (`baseTintFor`), and a file's glyph
 * comes from the name its tab carries. Forgotten on sign-out like the tab titles.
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

const STORAGE_KEY = "dg:content-icons:v1";
const MAX_REMEMBERED = 300;

/** True when the facts say more than the content type and file name already do. */
function worthRemembering(facts: ContentIconFacts): boolean {
  return !!(
    facts.customIcon ||
    facts.iconColor ||
    facts.charter ||
    (facts.treeNodeKind && facts.treeNodeKind !== "content") ||
    facts.vizEngine ||
    facts.shortcut
  );
}

function readRemembered(): Record<string, Entry> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, Entry> = {};
    for (const [id, facts] of Object.entries(parsed as Record<string, ContentIconFacts>)) {
      if (facts && typeof facts.contentType === "string") out[id] = { facts, key: iconFactsKey(facts) };
    }
    return out;
  } catch {
    return {};
  }
}

function remember(byId: Record<string, Entry>): void {
  if (typeof window === "undefined") return;
  try {
    const kept = Object.entries(byId)
      .filter(([, entry]) => worthRemembering(entry.facts))
      .slice(-MAX_REMEMBERED);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept.map(([id, entry]) => [id, entry.facts]))));
  } catch {
    // Storage blocked or full: the icon just arrives with the tree.
  }
}

/** Sign-out / sign-up: the next account here must not inherit this one's icons. */
export function forgetContentIconBrowserState(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing persisted to forget.
  }
  useContentIconStore.setState({ byId: {} });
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
  byId: readRemembered(),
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
    if (next) {
      set({ byId: next });
      remember(next);
    }
  },
}));
