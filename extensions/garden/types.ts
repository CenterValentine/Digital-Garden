/**
 * The garden lab's contract (docs/notes-feature/work-tracking/GARDEN-CANVAS-PLAN.md §5).
 * The shell owns the screen, the data and note opening. A concept only draws.
 */

export interface GardenLeaf {
  id: string;
  title: string;
  updatedAt: string;
}

/** A folder. A top-level one is a plant; nested ones are branches; its items are leaves. */
export interface GardenBranch {
  id: string;
  title: string;
  branches: GardenBranch[];
  leaves: GardenLeaf[];
}

export interface GardenSnapshot {
  plants: GardenBranch[];
}

export interface GardenEvents {
  openNote(id: string, title: string): void;
  /** Call once, after the first picture is on screen. */
  ready(): void;
}

export interface GardenStats {
  drawCalls: number;
  triangles: number;
  /** Frame rate during the last camera movement; null until the camera has moved. */
  fps: number | null;
  /** Which graphics path the engine ended up on, e.g. "WebGPU" or "WebGL 2". */
  backend?: string;
}

export interface GardenHandle {
  pause(): void;
  resume(): void;
  dispose(): void;
  stats?(): GardenStats;
}

export interface GardenConceptModule {
  mount(el: HTMLElement, garden: GardenSnapshot, on: GardenEvents): Promise<GardenHandle>;
}

export interface GardenConcept {
  id: string;
  title: string;
  engine: "three" | "babylon" | "2d";
  /** The question this idea exists to answer. */
  question: string;
  /** Absent while the idea is only planned. */
  load?: () => Promise<GardenConceptModule>;
}
