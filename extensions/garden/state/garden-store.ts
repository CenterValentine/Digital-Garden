"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { DEFAULT_OPENING_ID, gardenOpening } from "../motion";

interface GardenState {
  /** True only while the server has rendered a GardenHost for this user. */
  available: boolean;
  open: boolean;
  /** The pointer has been over the bar: fetch the folders before the click. */
  primed: boolean;
  /** Far enough into the opening for the garden to start fading in. */
  revealDue: boolean;
  /** The line has landed and the screen covers the workspace, so the workspace underneath can stop painting. */
  covered: boolean;
  /** Which opening animation is being tried. */
  openingId: string;
  setAvailable: (available: boolean) => void;
  toggle: () => void;
  prime: () => void;
  close: () => void;
  /**
   * Close and open again, to watch the animation. With `next`, the current design
   * closes itself first and the new one opens.
   */
  replay: (next?: string) => void;
  setRevealDue: () => void;
  setCovered: (covered: boolean) => void;
}

const SHUT = { covered: false, revealDue: false } as const;

export const useGardenStore = create<GardenState>()(
  persist(
    (set, get) => ({
      available: false,
      open: false,
      primed: false,
      openingId: DEFAULT_OPENING_ID,
      ...SHUT,
      setAvailable: (available) => set(available ? { available } : { available, open: false, ...SHUT }),
      toggle: () => set((s) => ({ open: !s.open, ...SHUT })),
      prime: () => set({ primed: true }),
      close: () => set({ open: false, ...SHUT }),
      replay: (next) => {
        const { riseMs } = gardenOpening(get().openingId);
        set({ open: false, ...SHUT });
        window.setTimeout(() => {
          if (next) set({ openingId: next });
          // Long enough for the new design to settle, unseen, into its closed pose.
          window.setTimeout(() => set({ open: true }), next ? gardenOpening(next).riseMs + 80 : 350);
        }, riseMs);
      },
      setRevealDue: () => set({ revealDue: true }),
      setCovered: (covered) => set({ covered }),
    }),
    {
      name: "garden-lab",
      version: 1,
      partialize: (s) => ({ openingId: s.openingId }),
      // Read after mounting, so the first render matches the server's.
      skipHydration: true,
    },
  ),
);
