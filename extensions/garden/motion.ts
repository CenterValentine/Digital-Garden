/**
 * The garden's opening and closing, in one place. Tune here.
 *
 * Every opening tells the same story: the top bar's line drops to the bottom,
 * uncovering a sheet in the bar's own colour while the garden fades in on it;
 * then the colour eases to the garden's own. They differ in pace and in what the
 * line does. Pick between them in the lab panel; to try a new one, copy a block.
 *
 * Only `transform` and `opacity` animate. The browser runs those off the main
 * thread, so the line stays smooth while the 3D scene is still being built.
 */

export interface GardenOpening {
  id: string;
  label: string;
  feel: string;
  /** A beat on the bar, the line lighting from the centre, before it moves. */
  chargeMs: number;
  dropMs: number;
  dropEase: string;
  /** Everything fading in together, timed from the click. */
  revealDelayMs: number;
  revealMs: number;
  /** After landing: the bar's colour easing into the garden's. */
  settleMs: number;
  /** Closing: the line rises while everything fades out. */
  riseMs: number;
  /** How the rise is paced; RISE_EASE when left out. */
  riseEase?: string;
  concealMs: number;
  /** A curved lead, like the path of an orbit, in place of the straight line. */
  arc?: boolean;
  /** Warm light trailing above the line. */
  glow?: boolean;
  /** The screen's shadow on the notes below it. */
  shadow?: boolean;
  /** A bloom of light as it lands. */
  flare?: boolean;
  /** A bright point running along the line. Every design has it; only Plain opts out. */
  glint?: false;
}

/**
 * A heavy screen: gathers speed, arrives still moving, lifts a little and rests.
 * The rebound only goes upward, so nothing ever travels past the bottom.
 */
function weightedFall(landsAt = 0.82, rebound = 0.014, samples = 48): string {
  const points = Array.from({ length: samples + 1 }, (_, i) => {
    const t = i / samples;
    if (t <= landsAt) {
      const u = t / landsAt;
      return u * u * (2.2 - 1.2 * u);
    }
    return 1 - rebound * Math.sin((Math.PI * (t - landsAt)) / (1 - landsAt));
  });
  return `linear(${points.map((p) => Number(p.toFixed(4))).join(", ")})`;
}

/**
 * A speed that swells and eases without a moment you could point to. One smooth
 * hump (gathering from rest, settling into a long landing) is gently raised and
 * lowered by a slow wave, so it never changes gear: there are no joins for the
 * eye to catch. It never runs backwards while `swell` stays under 1.
 *
 * `swell`: how much the speed varies (0 is a plain glide). `waves`: how many
 * times it does. `turn`: where in a wave it starts, which moves the surges.
 */
function glide(swell: number, waves: number, turn: number, samples = 200): string {
  const speed = (t: number) => t ** 2 * (1 - t) ** 2.5 * (1 + swell * Math.sin(2 * Math.PI * (waves * t + turn)));
  const way = [0];
  for (let i = 1; i <= samples; i++) way.push(way[i - 1] + speed((i - 0.5) / samples));
  return `linear(${way.map((w) => Number((w / way[samples]).toFixed(4))).join(", ")})`;
}

const ALIVE: GardenOpening = {
  id: "alive",
  label: "Alive",
  feel: "A slow swell: it gathers, eases and gathers again with no change you can catch, trailing warm light.",
  chargeMs: 450,
  dropMs: 2200,
  dropEase: glide(0.35, 2, 0.75),
  revealDelayMs: 900,
  revealMs: 1700,
  settleMs: 1400,
  riseMs: 1250,
  riseEase: glide(0.25, 1.8, 0.75),
  concealMs: 750,
  glow: true,
  shadow: true,
  flare: true,
};

const SCREEN: GardenOpening = {
  id: "screen",
  label: "Screen",
  feel: "Weight. A projector screen that gathers speed, shades the notes and settles with a small lift.",
  chargeMs: 250,
  dropMs: 1500,
  dropEase: weightedFall(),
  revealDelayMs: 650,
  revealMs: 1100,
  settleMs: 900,
  riseMs: 850,
  concealMs: 500,
  shadow: true,
};

export const GARDEN_OPENINGS: readonly GardenOpening[] = [
  ALIVE,
  {
    ...SCREEN,
    id: "orbit",
    label: "Orbit",
    feel: "Screen's weight behind a curved lead that swells down from the bar, a spark riding its orbit.",
    arc: true,
    glow: true,
  },
  {
    id: "dawn",
    label: "Dawn",
    feel: "Slow. The line lights up, falls like a horizon trailing warm light, and blooms as it lands.",
    chargeMs: 450,
    dropMs: 1800,
    dropEase: "cubic-bezier(0.7, 0, 0.18, 1)",
    revealDelayMs: 800,
    revealMs: 1600,
    settleMs: 1400,
    riseMs: 1000,
    concealMs: 650,
    glow: true,
    shadow: true,
    flare: true,
  },
  SCREEN,
  {
    id: "sharp",
    label: "Sharp",
    feel: "Holds on the bar a beat, then sweeps down fast through the middle.",
    chargeMs: 550,
    dropMs: 1150,
    dropEase: "cubic-bezier(0.83, 0, 0.17, 1)",
    revealDelayMs: 1000,
    revealMs: 900,
    settleMs: 900,
    riseMs: 700,
    concealMs: 450,
    shadow: true,
    flare: true,
  },
  {
    id: "plain",
    label: "Plain",
    feel: "The first version, kept to compare against.",
    chargeMs: 0,
    dropMs: 650,
    dropEase: "cubic-bezier(0.6, 0, 0.2, 1)",
    revealDelayMs: 0,
    revealMs: 750,
    settleMs: 900,
    riseMs: 550,
    concealMs: 400,
    glint: false,
  },
];

export const DEFAULT_OPENING_ID = GARDEN_OPENINGS[0].id;

export function gardenOpening(id: string): GardenOpening {
  return GARDEN_OPENINGS.find((o) => o.id === id) ?? GARDEN_OPENINGS[0];
}

/** The same in every design, so a slow fall doesn't stretch the spark thin. */
export const GLINT_MS = 1700;

export const REVEAL_EASE = "cubic-bezier(0.33, 0, 0.2, 1)";
export const RISE_EASE = "cubic-bezier(0.6, 0, 0.2, 1)";
export const SETTLE_EASE = "ease-in-out";

/**
 * The curved lead: an ellipse wider than the screen, so what shows is a gentle
 * part of it. `sag` is how far the middle hangs below the two edges of the screen.
 */
const ARC_WIDTH = 1.5; // of the screen's width
const ARC_RADIUS_DVH = 56;
export const GARDEN_ARC = {
  width: ARC_WIDTH,
  radius: `${ARC_RADIUS_DVH}dvh`,
  sag: `${(ARC_RADIUS_DVH * (1 - Math.sqrt(1 - 1 / ARC_WIDTH ** 2))).toFixed(2)}dvh`,
} as const;

/** The line's thickness; closed, this much of it rests against the bar. */
export const LINE_PX = 2;
