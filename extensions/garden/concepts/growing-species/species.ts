/**
 * THE SPECIES RULE — which plant a top-level folder becomes.
 *
 * It is recomputed every time the garden opens, so a plant changes species as its
 * folder changes: grass gains a subfolder and becomes a shrub, a shrub nests
 * deeper and becomes a tree. Rules are checked top to bottom; first match wins.
 *
 * These thresholds are a first guess and are meant to be rewritten.
 */

export type Species = "seedling" | "weed" | "tree" | "shrub" | "grass";

export interface PlantMetrics {
  /** Every item anywhere inside the folder. */
  notes: number;
  /** Direct subfolders. */
  subfolders: number;
  /** 0 = only notes, 1 = has subfolders, 2 = subfolders inside subfolders, ... */
  depth: number;
  /** Days since anything inside was last edited. */
  daysSinceTouched: number;
}

export function chooseSpecies(plant: PlantMetrics): Species {
  if (plant.notes === 0) return "seedling";
  if (plant.daysSinceTouched > 180) return "weed";
  if (plant.depth >= 2) return "tree";
  if (plant.subfolders > 0) return "shrub";
  return "grass";
}
