/** Shared by the weather openings. */

/**
 * A repeatable scatter between 0 and 1. Whole-number mixing, so neighbours are
 * unrelated and every engine gets the same answer.
 */
export function scatter(i: number, salt: number): number {
  let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** How long something left over from the other direction takes to go. */
const CLEAR_MS = 250;

/**
 * Start an element's movement afresh. Whatever it was showing fades away first,
 * so turning back halfway never switches anything off. The element's own style
 * holds it invisible until its turn comes.
 */
export function restart(element: Element, frames: Keyframe[], timing: KeyframeAnimationOptions) {
  const now = getComputedStyle(element);
  const { opacity, transform } = now;
  element.getAnimations().forEach((run) => run.cancel());
  const showing = Number(opacity) > 0.01;
  if (showing) {
    element.animate([{ opacity, transform }, { opacity: 0, transform }], { duration: CLEAR_MS, fill: "forwards" });
  }
  element.animate(frames, {
    ...timing,
    fill: "forwards",
    delay: Math.max(showing ? CLEAR_MS : 0, timing.delay ?? 0),
  });
}
