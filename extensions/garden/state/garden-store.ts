"use client";

import { create } from "zustand";

interface GardenState {
  /** True only while the server has rendered a GardenHost for this user. */
  available: boolean;
  open: boolean;
  /** The pointer has been over the bar: fetch the folders before the click. */
  primed: boolean;
  /** The line has landed and the screen covers the workspace, so the workspace underneath can stop painting. */
  covered: boolean;
  setAvailable: (available: boolean) => void;
  toggle: () => void;
  prime: () => void;
  close: () => void;
  setCovered: (covered: boolean) => void;
}

export const useGardenStore = create<GardenState>((set) => ({
  available: false,
  open: false,
  primed: false,
  covered: false,
  setAvailable: (available) => set(available ? { available } : { available, open: false, covered: false }),
  toggle: () => set((s) => ({ open: !s.open, covered: false })),
  prime: () => set({ primed: true }),
  close: () => set({ open: false, covered: false }),
  setCovered: (covered) => set({ covered }),
}));
