import { classic } from "./classic";
import { thinketh } from "./thinketh";
import type { Palette } from "./types";

export type { Palette, PaletteVars } from "./types";

/** Order is the order shown in Settings → Appearance. */
export const PALETTES: Palette[] = [classic, thinketh];

/** Used when `data-palette` is absent or names a palette that no longer exists. */
export const DEFAULT_PALETTE_ID = "classic";

export const PALETTE_IDS = PALETTES.map((p) => p.id);

export function getPalette(id: string | null | undefined): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES.find((p) => p.id === DEFAULT_PALETTE_ID)!;
}
