"use client";

import { useSettingsStore } from "@/state/settings-store";
import { gardenOpening, type GardenOpening } from "./presets";

/** The opening this user chose in Settings → Garden Canvas. */
export function useGardenOpening(): GardenOpening {
  return gardenOpening(useSettingsStore((s) => s.gardenCanvas?.opening));
}
