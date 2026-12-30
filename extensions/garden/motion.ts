/**
 * The garden's opening and closing, in one place. Tune here.
 *
 * Opening: the top bar's line drops to the bottom, uncovering a sheet in the
 * bar's own colour while the garden fades in on it. Once the sheet fills the
 * screen, the colour eases to the garden's own. Closing runs it backwards.
 *
 * Only `transform` and `opacity` animate. The browser runs those off the main
 * thread, so the line stays smooth while the 3D scene is still being built.
 */

export const GARDEN_MOTION = {
  /** The line's journey from the bar to the bottom of the screen. */
  dropMs: 650,
  /** Gentle start, quick middle, soft landing. */
  dropEase: "cubic-bezier(0.6, 0, 0.2, 1)",
  /** Everything fading in together. A delay of `dropMs` waits for the landing. */
  revealDelayMs: 0,
  revealMs: 750,
  revealEase: "cubic-bezier(0.33, 0, 0.2, 1)",
  /** After landing: the bar's colour easing into the garden's. */
  settleMs: 900,
  settleEase: "ease-in-out",
  /** Closing: the line rises while everything fades out. */
  riseMs: 550,
  concealMs: 400,
} as const;

/** The same brass as the horizon under the logo, fading out at both ends. */
export const GARDEN_LINE = {
  background:
    "linear-gradient(90deg, transparent, color-mix(in srgb, var(--gold-primary) 75%, transparent) 14%, color-mix(in srgb, var(--gold-primary) 75%, transparent) 86%, transparent)",
  boxShadow: "0 0 10px color-mix(in srgb, var(--gold-primary) 35%, transparent)",
} as const;
