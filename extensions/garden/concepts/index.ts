/** Every garden idea. Concepts never import each other; see ../README.md. */

import type { GardenConcept } from "../types";

export const GARDEN_CONCEPTS: GardenConcept[] = [
  {
    id: "growing-species",
    title: "Growing species",
    engine: "three",
    question:
      "If a plant's species follows its folder as it grows, does the garden tell you something true at a glance?",
    load: () => import("./growing-species/mount"),
  },
  {
    id: "vine-links",
    title: "Vines as links",
    engine: "three",
    question: "Can a vine climbing between trees show links that cross folders?",
  },
];

export const DEFAULT_CONCEPT_ID = GARDEN_CONCEPTS[0].id;

/** Fetch the 3D code before the click lands. */
export function preloadGarden(): void {
  void GARDEN_CONCEPTS[0].load?.();
}
