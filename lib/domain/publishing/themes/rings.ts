/**
 * Growth Rings' drawing: one ring for each article, the oldest at the center,
 * a longer read making a wider ring. Pure geometry.
 */

/** Past this many, the oldest stay in the core and the newest are drawn. */
export const MAX_RINGS = 30;

export const RINGS_CENTER = { x: 330, y: 370 };
const CORE = 26;
const OUTER = 324;
const WIDEST = 70;

/** One irregular outline, scaled per ring, so rings never cross. */
export function ringPath(cx: number, cy: number, r: number, drift = 0.09): string {
  let d = "";
  for (let i = 0; i <= 90; i += 1) {
    const a = (i / 90) * Math.PI * 2;
    const k =
      1 + 0.05 * Math.sin(2 * a + 0.7) + 0.028 * Math.sin(3 * a + 2.1) + 0.011 * Math.sin(5 * a + 4) + 0.004 * Math.sin(11 * a);
    const x = cx + r * drift + Math.cos(a) * r * k;
    const y = cy - r * drift * 0.6 + Math.sin(a) * r * k * 0.95;
    d += `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  return `${d}Z`;
}

/** A radius for each article, oldest first, always growing and always inside the drawing. */
export function ringRadii(minutes: number[]): number[] {
  const count = minutes.length;
  if (!count) return [];
  const room = OUTER - CORE;
  const gap = Math.min(8, (room * 0.3) / count);
  const total = minutes.reduce((sum, m) => sum + Math.max(1, m), 0);
  const shared = room - gap * count;
  let r = CORE;
  return minutes.map((m) => {
    r += Math.min(WIDEST, gap + (Math.max(1, m) / total) * shared);
    return r;
  });
}

/** The small emblem beside a section: as many rings as it has articles, up to seven. */
export function markRings(articles: number): number[] {
  const count = Math.min(7, Math.max(1, articles));
  return Array.from({ length: count }, (_, i) => 4 + (i + 1) * (28 / Math.max(count, 5)));
}
