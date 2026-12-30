"use client";

import { create } from "zustand";

interface GardenState {
  /** True only while the server has rendered a GardenHost for this user. */
  available: boolean;
  open: boolean;
  /** The pointer has been over the bar: fetch the folders before the click. */
  primed: boolean;
  /** Far enough into the opening for the garden to start fading in. */
  revealDue: boolean;
  /** The screen has arrived and covers the workspace, so the workspace underneath can stop painting. */
  covered: boolean;
  setAvailable: (available: boolean) => void;
  toggle: () => void;
  prime: () => void;
  close: () => void;
  setRevealDue: () => void;
  setCovered: (covered: boolean) => void;
}

const SHUT = { covered: false, revealDue: false } as const;

export const useGardenStore = create<GardenState>()((set) => ({
  available: false,
  open: false,
  primed: false,
  ...SHUT,
  setAvailable: (available) => set(available ? { available } : { available, open: false, ...SHUT }),
  toggle: () => set((s) => ({ open: !s.open, ...SHUT })),
  prime: () => set({ primed: true }),
  close: () => set({ open: false, ...SHUT }),
  setRevealDue: () => set({ revealDue: true }),
  setCovered: (covered) => set({ covered }),
}));
