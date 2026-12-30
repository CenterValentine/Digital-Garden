/**
 * Folders → skeleton. Pure maths, no rendering: every branch knows its folder and
 * every leaf knows its item, which is what makes the picture clickable.
 *
 * Stability: randomness is seeded from ids and placement uses a child's index, so
 * adding an item adds a leaf without reshuffling the plant.
 */

import type { GardenBranch, GardenLeaf, GardenSnapshot } from "../../types";
import { chooseSpecies, type PlantMetrics, type Species } from "./species";

export type Vec = [number, number, number];

export interface Segment {
  from: Vec;
  to: Vec;
  radius: number;
  plantId: string;
  folderId: string;
  title: string;
}

export interface Leaf {
  at: Vec;
  dir: Vec;
  size: number;
  plantId: string;
  /** Null for a seedling's first two leaves, which stand for nothing yet. */
  noteId: string | null;
  title: string;
}

export interface Plant {
  id: string;
  title: string;
  species: Species;
  base: Vec;
  /** Footprint and height, used to place the plant and frame the camera. */
  radius: number;
  height: number;
  segments: Segment[];
  leaves: Leaf[];
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const PHI = 0.6180339887;

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const norm = (a: Vec): Vec => scale(a, 1 / (Math.hypot(...a) || 1));
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Deterministic random numbers from an id (FNV-1a into mulberry32). */
function seeded(id: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A direction `tilt` radians away from `dir`, turned `azimuth` around it. */
function divert(dir: Vec, tilt: number, azimuth: number): Vec {
  const u = norm(cross(dir, Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const v = cross(dir, u);
  const side = add(scale(u, Math.cos(azimuth)), scale(v, Math.sin(azimuth)));
  return norm(add(scale(dir, Math.cos(tilt)), scale(side, Math.sin(tilt))));
}

export function countLeaves(b: GardenBranch): number {
  return b.leaves.length + b.branches.reduce((n, c) => n + countLeaves(c), 0);
}

const depthOf = (b: GardenBranch): number =>
  b.branches.length === 0 ? 0 : 1 + Math.max(...b.branches.map(depthOf));

const newestEdit = (b: GardenBranch): number =>
  Math.max(0, ...b.leaves.map((l) => Date.parse(l.updatedAt) || 0), ...b.branches.map(newestEdit));

export function measure(b: GardenBranch, now: number): PlantMetrics {
  const newest = newestEdit(b);
  return {
    notes: countLeaves(b),
    subfolders: b.branches.length,
    depth: depthOf(b),
    daysSinceTouched: newest ? (now - newest) / 86_400_000 : 0,
  };
}

/** Leonardo's rule: a limb's cross-section equals the sum of what it carries. */
function radiusOf(b: GardenBranch): number {
  const leaf = 0.02;
  const sum = b.leaves.length * leaf * leaf + b.branches.reduce((n, c) => n + radiusOf(c) ** 2, 0);
  return Math.max(0.018, Math.sqrt(sum));
}

interface Growing {
  plantId: string;
  segments: Segment[];
  leaves: Leaf[];
}

const segment = (g: Growing, b: GardenBranch, from: Vec, to: Vec, radius: number) =>
  g.segments.push({ from, to, radius, plantId: g.plantId, folderId: b.id, title: b.title });

/** Leaves cluster around a point, each a golden-angle turn from the last. */
function cluster(g: Growing, leaves: GardenLeaf[], center: Vec, spread: number) {
  leaves.forEach((leaf, k) => {
    const y = 1 - 2 * ((k * PHI + 0.1) % 1);
    const ring = Math.sqrt(Math.max(0, 1 - y * y));
    const dir: Vec = [ring * Math.cos(k * GOLDEN_ANGLE), y, ring * Math.sin(k * GOLDEN_ANGLE)];
    const reach = spread * Math.cbrt(k + 1);
    g.leaves.push({
      at: add(center, scale(dir, reach)),
      dir: norm(add(dir, [0, 0.4, 0])),
      size: 0.14,
      plantId: g.plantId,
      noteId: leaf.id,
      title: leaf.title,
    });
  });
}

/** One limb for a folder: its subfolders fork from it, its items crown its tip. */
function limb(g: Growing, b: GardenBranch, from: Vec, dir: Vec, length: number, depth: number) {
  const random = seeded(b.id);
  const bend = divert(dir, 0.12, random() * Math.PI * 2);
  const to = add(from, scale(bend, length));
  segment(g, b, from, to, radiusOf(b));
  cluster(g, b.leaves, to, 0.13);
  b.branches.forEach((child, i) => {
    const t = 0.55 + 0.45 * ((i * PHI + 0.35) % 1);
    const start = add(from, scale(bend, length * t));
    const out = divert(bend, 0.75 + random() * 0.25, i * GOLDEN_ANGLE);
    limb(g, child, start, norm(add(out, [0, 0.35, 0])), length * (depth > 2 ? 0.7 : 0.78), depth + 1);
  });
}

function tree(g: Growing, b: GardenBranch) {
  const height = 0.8 + 0.22 * Math.log2(1 + countLeaves(b));
  const top: Vec = [0, height, 0];
  segment(g, b, [0, 0, 0], top, radiusOf(b) * 1.15);
  cluster(g, b.leaves, add(top, [0, 0.25, 0]), 0.14);
  const random = seeded(b.id);
  b.branches.forEach((child, i) => {
    const start: Vec = [0, height * (0.6 + 0.4 * ((i * PHI + 0.5) % 1)), 0];
    const out = divert([0, 1, 0], 0.7 + random() * 0.3, i * GOLDEN_ANGLE);
    limb(g, child, start, out, height * 0.62, 1);
  });
}

function shrub(g: Growing, b: GardenBranch, crooked: number) {
  const random = seeded(b.id);
  b.branches.forEach((child, i) => {
    const out = divert([0, 1, 0], 0.3 + random() * 0.45 + crooked, i * GOLDEN_ANGLE);
    limb(g, child, [0, 0, 0], out, 0.75, 2);
  });
  // Loose items grow as short shoots from the crown of the root.
  const stem: Vec = [0, 0.35, 0];
  if (b.leaves.length > 0) {
    segment(g, b, [0, 0, 0], stem, 0.04);
    cluster(g, b.leaves, stem, 0.14);
  }
}

/** A tuft: one blade per item, set out like seeds in a flower head (Vogel). */
function grass(g: Growing, b: GardenBranch) {
  const random = seeded(b.id);
  b.leaves.forEach((leaf, k) => {
    const r = 0.07 * Math.sqrt(k + 0.5);
    const a = k * GOLDEN_ANGLE;
    const root: Vec = [r * Math.cos(a), 0, r * Math.sin(a)];
    const lean: Vec = [Math.cos(a), 0, Math.sin(a)];
    const height = 0.45 + seeded(leaf.id)() * 0.4;
    const knee = add(root, add([0, height * 0.65, 0], scale(lean, 0.05 + random() * 0.05)));
    const tip = add(knee, add([0, height * 0.35, 0], scale(lean, 0.14)));
    segment(g, b, root, knee, 0.012);
    segment(g, b, knee, tip, 0.008);
    g.leaves.push({ at: tip, dir: norm(add(lean, [0, 1, 0])), size: 0.11, plantId: g.plantId, noteId: leaf.id, title: leaf.title });
  });
}

/** Neglected material: the same items, on crooked zigzag stalks. */
function weed(g: Growing, b: GardenBranch) {
  if (b.branches.length > 0) {
    shrub(g, b, 0.45);
    return;
  }
  const random = seeded(b.id);
  b.leaves.forEach((leaf, k) => {
    const a = k * GOLDEN_ANGLE;
    let from: Vec = [0, 0, 0];
    for (let step = 0; step < 3; step++) {
      const jag = (step % 2 === 0 ? 1 : -1) * (0.08 + random() * 0.08);
      const to = add(from, [Math.cos(a) * 0.09 + jag * Math.sin(a), 0.11 + random() * 0.06, Math.sin(a) * 0.09 - jag * Math.cos(a)]);
      segment(g, b, from, to, 0.011);
      from = to;
    }
    g.leaves.push({ at: from, dir: norm([Math.cos(a), 0.15, Math.sin(a)]), size: 0.085, plantId: g.plantId, noteId: leaf.id, title: leaf.title });
  });
}

function seedling(g: Growing, b: GardenBranch) {
  const top: Vec = [0, 0.22, 0];
  segment(g, b, [0, 0, 0], top, 0.016);
  for (const side of [-1, 1]) {
    g.leaves.push({ at: add(top, [side * 0.07, 0.02, 0]), dir: [side, 0.3, 0], size: 0.1, plantId: g.plantId, noteId: null, title: b.title });
  }
}

const GROWERS: Record<Species, (g: Growing, b: GardenBranch) => void> = {
  tree,
  shrub: (g, b) => shrub(g, b, 0),
  grass,
  weed,
  seedling,
};

function growPlant(folder: GardenBranch, now: number): Plant {
  const species = chooseSpecies(measure(folder, now));
  const g: Growing = { plantId: folder.id, segments: [], leaves: [] };
  GROWERS[species](g, folder);
  const points = [...g.segments.map((s) => s.to), ...g.leaves.map((l) => l.at)];
  const radius = Math.max(0.35, ...points.map((p) => Math.hypot(p[0], p[2])));
  const height = Math.max(0.4, ...points.map((p) => p[1]));
  return { id: folder.id, title: folder.title, species, base: [0, 0, 0], radius, height, segments: g.segments, leaves: g.leaves };
}

/**
 * Automatic placement: rows, tallest at the back so nothing hides behind a tree.
 * Arranging by hand is still open, so a position is data the plant carries, not
 * something baked into its shape.
 */
function place(plants: Plant[]): Plant[] {
  const ordered = [...plants].sort((a, b) => b.height - a.height || a.id.localeCompare(b.id));
  const perRow = Math.max(1, Math.ceil(Math.sqrt(ordered.length * 1.8)));
  const rows: Plant[][] = [];
  ordered.forEach((p, i) => (rows[Math.floor(i / perRow)] ??= []).push(p));

  let z = 0;
  let previousDepth = 0;
  const placed: Plant[] = [];
  rows.forEach((row, r) => {
    const depth = Math.max(...row.map((p) => p.radius));
    if (r > 0) z += previousDepth + depth + 0.5;
    previousDepth = depth;
    const width = row.reduce((w, p) => w + p.radius * 2 + 0.4, -0.4);
    let x = -width / 2;
    for (const p of row) {
      placed.push({ ...p, base: [x + p.radius, 0, z] });
      x += p.radius * 2 + 0.4;
    }
  });
  const middle = z / 2;
  return placed.map((p) => {
    const base: Vec = [p.base[0], 0, p.base[2] - middle];
    return {
      ...p,
      base,
      segments: p.segments.map((s) => ({ ...s, from: add(s.from, base), to: add(s.to, base) })),
      leaves: p.leaves.map((l) => ({ ...l, at: add(l.at, base) })),
    };
  });
}

export function growGarden(snapshot: GardenSnapshot, now = Date.now()): Plant[] {
  return place(snapshot.plants.map((folder) => growPlant(folder, now)));
}
