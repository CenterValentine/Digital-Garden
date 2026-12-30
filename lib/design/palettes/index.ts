import { classic } from "./classic";
import { thinkethEmber } from "./thinketh";
import { thinkethBrass, thinkethMist, thinkethSage, thinkethSilver } from "./thinketh-accents";
import { treeRings } from "./tree-rings";
import type { Palette } from "./types";

export type { Palette, PaletteVars } from "./types";

/**
 * Every palette. Order is the order shown in Settings → Appearance, and the first palette
 * of a family is that family's default (Thinketh's is Brass, id `thinketh`).
 */
export const PALETTES: Palette[] = [
  classic,
  thinkethBrass,
  thinkethSage,
  thinkethMist,
  thinkethSilver,
  thinkethEmber,
  treeRings,
];

/** Used when `data-palette` is absent or names a palette that no longer exists. */
export const DEFAULT_PALETTE_ID = "classic";

export const PALETTE_IDS = PALETTES.map((p) => p.id);

export function getPalette(id: string | null | undefined): Palette {
  return PALETTES.find((p) => p.id === id) ?? PALETTES.find((p) => p.id === DEFAULT_PALETTE_ID)!;
}

/**
 * A family is one look the person picks, with its accents listed under it. Palettes without
 * a `family` are a family of one, so Classic shows no accent row.
 */
export interface PaletteFamily {
  id: string;
  label: string;
  description: string;
  /** In display order. The first is what choosing the family selects. */
  palettes: Palette[];
}

const FAMILY_TEXT: Record<string, { label: string; description: string }> = {
  classic: { label: "Classic", description: "The original slate and gold garden." },
  thinketh: {
    label: "Thinketh",
    description: "Warm near-black and cream. Light mode is paper and ink. Pick an accent below.",
  },
  "tree-rings": {
    label: "Tree Rings",
    description: "Umber heartwood and tan sapwood, with a honey accent. One ring for every year.",
  },
};

export const PALETTE_FAMILIES: PaletteFamily[] = (() => {
  const families: PaletteFamily[] = [];
  for (const p of PALETTES) {
    const id = p.family ?? p.id;
    let f = families.find((x) => x.id === id);
    if (!f) {
      const text = FAMILY_TEXT[id] ?? { label: p.label, description: p.description };
      f = { id, ...text, palettes: [] };
      families.push(f);
    }
    f.palettes.push(p);
  }
  return families;
})();

/** The family a palette id belongs to; an unknown id resolves like `getPalette` does. */
export function getPaletteFamily(id: string | null | undefined): PaletteFamily {
  const p = getPalette(id);
  return PALETTE_FAMILIES.find((f) => f.id === (p.family ?? p.id))!;
}
