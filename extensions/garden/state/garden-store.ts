"use client";

import { create } from "zustand";

interface GardenState {
  /** True only while the server has rendered a GardenHost for this user. */
  available: boolean;
  open: boolean;
  /** The screen has finished landing, so the workspace underneath can stop painting. */
  covered: boolean;
  setAvailable: (available: boolean) => void;
  toggle: () => void;
  close: () => void;
  setCovered: (covered: boolean) => void;
}

export const useGardenStore = create<GardenState>((set) => ({
  available: false,
  open: false,
  covered: false,
  setAvailable: (available) => set(available ? { available } : { available, open: false, covered: false }),
  toggle: () => set((s) => ({ open: !s.open, covered: false })),
  close: () => set({ open: false, covered: false }),
  setCovered: (covered) => set({ covered }),
}));
