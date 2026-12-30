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

/** Each pair is [share of the time gone, share of the way travelled]. */
type Pace = ReadonlyArray<readonly [number, number]>;

/**
 * A fall that surges and catches its breath. Flat stretches between two points
 * read as hesitation, steep ones as a rush; edit the points to reshape it.
 */
const ALIVE_DROP: Pace = [
  [0, 0],
  [0.16, 0.035], // stirring
  [0.34, 0.27], // first surge
  [0.47, 0.37], // catching its breath
  [0.65, 0.8], // the big surge
  [0.79, 0.92], // easing
  [0.9, 0.975], // nearly there
  [1, 1],
];

const ALIVE_RISE: Pace = [
  [0, 0],
  [0.2, 0.07],
  [0.42, 0.44],
  [0.56, 0.55],
  [0.78, 0.92],
  [1, 1],
];

/**
 * A smooth curve through the points that never runs backwards (each inner slope
 * is the harmonic mean of its neighbours), at rest at both ends.
 */
function paced(points: Pace, samples = 72): string {
  const last = points.length - 1;
  const rise = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const slope = points.map((_, i) => (i === 0 || i === last ? 0 : 2 / (1 / rise[i - 1] + 1 / rise[i])));
  const at = (t: number) => {
    const i = Math.max(0, points.findIndex(([x]) => x >= t) - 1);
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const w = x1 - x0;
    const u = (t - x0) / w;
    return (
      y0 * (1 + 2 * u) * (1 - u) ** 2 +
      slope[i] * w * u * (1 - u) ** 2 +
      y1 * u * u * (3 - 2 * u) +
      slope[i + 1] * w * u * u * (u - 1)
    );
  };
  return `linear(${Array.from({ length: samples + 1 }, (_, i) => Number(at(i / samples).toFixed(4))).join(", ")})`;
}

const ALIVE: GardenOpening = {
  id: "alive",
  label: "Alive",
  feel: "Stirs, surges, catches its breath, surges again and eases home, trailing warm light.",
  chargeMs: 450,
  dropMs: 2200,
  dropEase: paced(ALIVE_DROP),
  revealDelayMs: 900,
  revealMs: 1700,
  settleMs: 1400,
  riseMs: 1250,
  riseEase: paced(ALIVE_RISE),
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
