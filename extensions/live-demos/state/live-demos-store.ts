"use client";

/**
 * Live Demos client state: the New Live Demo dialog, and one summary per demo
 * shared by the viewer and its sidebar tab (both refresh after any action).
 */

import { create } from "zustand";
import { liveDemosApi, type DemoSummaryDto } from "../lib/api";

interface LiveDemosState {
  /** `session` changes on every open, so the form remounts fresh (no reset effect). */
  dialog: { open: boolean; parentId: string | null; session: number };
  openDialog: (parentId: string | null) => void;
  closeDialog: () => void;

  summaries: Record<string, DemoSummaryDto | undefined>;
  errors: Record<string, string | undefined>;
  refresh: (contentId: string) => Promise<void>;
  setSummary: (contentId: string, summary: DemoSummaryDto) => void;
}

export const useLiveDemos = create<LiveDemosState>()((set) => ({
  dialog: { open: false, parentId: null, session: 0 },
  openDialog: (parentId) => set((state) => ({ dialog: { open: true, parentId, session: state.dialog.session + 1 } })),
  closeDialog: () => set((state) => ({ dialog: { ...state.dialog, open: false } })),

  summaries: {},
  errors: {},
  refresh: async (contentId) => {
    const result = await liveDemosApi.summary(contentId);
    set((state) => ({
      summaries: result.data ? { ...state.summaries, [contentId]: result.data } : state.summaries,
      errors: { ...state.errors, [contentId]: result.error },
    }));
  },
  setSummary: (contentId, summary) =>
    set((state) => ({ summaries: { ...state.summaries, [contentId]: summary }, errors: { ...state.errors, [contentId]: undefined } })),
}));
