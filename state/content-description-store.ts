/**
 * The descriptions of the items on screen. One store, so the line under a
 * title and the Overview panel show and edit the same text.
 */

import { create } from "zustand";
import { toast } from "sonner";
import { cleanDescription } from "@/lib/domain/content/description";
import { isUuid } from "@/lib/domain/content/uuid";

interface DescriptionState {
  /** No entry means not loaded, or not yours to describe: offer nothing. */
  byId: Record<string, { value: string | null } | undefined>;
  /** Which editor is open, as `<place>:<contentId>`. */
  editing: string | null;
  load: (id: string) => Promise<void>;
  save: (id: string, text: string) => Promise<void>;
  edit: (key: string | null) => void;
}

const url = (id: string) => `/api/content/content/${id}/description`;

const loading = new Set<string>();
/** Counts saves per item, so a slow load can't undo a newer edit. */
const writes = new Map<string, number>();

export const useContentDescriptionStore = create<DescriptionState>()((set, get) => ({
  byId: {},
  editing: null,
  edit: (editing) => set({ editing }),

  load: async (id) => {
    if (!isUuid(id) || loading.has(id)) return;
    loading.add(id);
    const before = writes.get(id) ?? 0;
    try {
      const res = await fetch(url(id), { credentials: "include" });
      if (!res.ok || (writes.get(id) ?? 0) !== before) return;
      const data = (await res.json()) as { description: string | null };
      set((state) => ({ byId: { ...state.byId, [id]: { value: data.description } } }));
    } catch {
      // Offline: keep whatever is already shown.
    } finally {
      loading.delete(id);
    }
  },

  save: async (id, text) => {
    const previous = get().byId[id]?.value ?? null;
    const next = cleanDescription(text);
    if (next === previous) return;
    writes.set(id, (writes.get(id) ?? 0) + 1);
    const show = (value: string | null) =>
      set((state) => ({ byId: { ...state.byId, [id]: { value } } }));
    show(next);
    try {
      const res = await fetch(url(id), {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: next }),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      show(previous);
      toast.error("The description wasn't saved.");
    }
  },
}));
