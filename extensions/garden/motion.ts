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
  /** How the screen arrives: dropping (left out), on a hinge, slat by slat, as a turned page, or as weather. */
  kind?: "unfold" | "slats" | "page" | "fog" | "rain";
  /** Draws the lead in the screen's own colours, without brass. */
  tone?: "canvas";
  /** Curves the lead: the ellipse's vertical radius, in % of screen height. */
  arc?: number;
  /** A curved lead that relaxes to a nearly straight line on the way down. */
  straighten?: boolean;
  /** A second, fainter ring outside a curved lead. */
  echo?: boolean;
  /** A projector screen's roller on the lead, thinning as it pays out. */
  roller?: boolean;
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

/** Alive's movement, apart from its looks, so other shapes can share it. */
const ALIVE_PACE = {
  chargeMs: 450,
  dropMs: 2200,
  dropEase: glide(0.35, 2, 0.75),
  revealDelayMs: 900,
  revealMs: 1700,
  settleMs: 1400,
  riseMs: 1250,
  riseEase: glide(0.25, 1.8, 0.75),
  concealMs: 750,
};

const ALIVE: GardenOpening = {
  id: "alive",
  label: "Alive",
  feel: "A slow swell: it gathers, eases and gathers again with no change you can catch, trailing warm light.",
  ...ALIVE_PACE,
  glow: true,
  shadow: true,
  flare: true,
};

/**
 * The page turns from its bottom right corner. The fold lies at 45° and travels
 * to the top left corner; every length here is one CSS can work out.
 */
const PAGE_H = "(100dvh - 56px)";
/** Corner to corner, measured square to the fold: (width + height) × cos 45°. */
const PAGE_TRAVEL = `(100vw + ${PAGE_H}) * 0.7071`;
export const GARDEN_PAGE = {
  angle: 45,
  screenH: `calc${PAGE_H}`,
  /** Half the leaning window's length, enough to reach past both far corners. */
  reach: "72vmax",
  travel: `calc(${PAGE_TRAVEL} + 16px)`,
  turned: `calc(${PAGE_TRAVEL} * -1 - 8px)`,
  flat: "2px",
  /** The curl's depth at its fullest. At travel / π it starts as an exact fold. */
  curl: `calc(${PAGE_TRAVEL} * 0.3183)`,
} as const;

/**
 * Where a straightening lead gives up its curve, as shares of the way down, and
 * how much curve it keeps on each side. The two sides differ on purpose: a line
 * that is nearly straight, not ruled.
 */
export const GARDEN_STRAIGHTEN = { from: 0.34, by: 0.68, left: 0.24, right: 0.08 } as const;

/** The share of its curve a side has at a given share of the way down. */
export function curveAt(way: number, kept: number): number {
  const { from, by } = GARDEN_STRAIGHTEN;
  const u = Math.min(1, Math.max(0, (way - from) / (by - from)));
  return 1 - (1 - kept) * u * u * (3 - 2 * u);
}

export const GARDEN_RAIN = { far: 50, mid: 40, near: 14, beads: 75, runners: 12 } as const;

/**
 * Weather stays where it is. The notes blur first, then the sheet thickens over
 * them between two shares of the way, and on the way back thins between two more.
 */
export const GARDEN_WEATHER = {
  blurPx: 7,
  fog: { blurBy: 0.18, sheetIn: [0.52, 0.78], sheetOut: [0.4, 0.72] },
  rain: { blurBy: 0.36, sheetIn: [0.36, 0.68], sheetOut: [0.28, 0.64] },
} as const;

export const GARDEN_SLATS = { count: 10, turnMs: 650, staggerMs: 75, closeDelayMs: 150 } as const;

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

const BOW: GardenOpening = {
  ...SCREEN,
  id: "bow",
  label: "Bow",
  feel: "Screen's weight behind a bowed line that draws nearly straight on the way down.",
  arc: 14,
  straighten: true,
};

export const GARDEN_OPENINGS: readonly GardenOpening[] = [
  BOW,
  {
    ...BOW,
    id: "bow-soft",
    label: "Soft",
    feel: "Shallower, on one smooth swell, coming to rest with no lift.",
    arc: 9,
    dropMs: 1600,
    dropEase: glide(0, 1, 0),
    riseMs: 1000,
    riseEase: glide(0, 1, 0),
  },
  {
    ...BOW,
    id: "bow-deep",
    label: "Deep",
    feel: "More give in the line, with the same weight.",
    arc: 24,
  },
  {
    ...BOW,
    id: "bow-warm",
    label: "Warm",
    feel: "Slower and gently swelling, with warm light trailing the curve.",
    chargeMs: 400,
    dropMs: 1900,
    dropEase: glide(0.25, 2, 0.75),
    revealDelayMs: 800,
    revealMs: 1500,
    settleMs: 1400,
    riseMs: 1200,
    riseEase: glide(0, 1, 0),
    concealMs: 700,
    glow: true,
  },
  {
    ...BOW,
    ...ALIVE_PACE,
    id: "bow-alive",
    label: "Alive bow",
    feel: "Bow, moving at Alive's swelling pace.",
  },
  {
    ...BOW,
    ...ALIVE_PACE,
    id: "bow-deep-alive",
    label: "Deep bow",
    feel: "More give in the line, so the sides have further to catch up while the pace swells.",
    arc: 24,
  },
  {
    ...BOW,
    ...ALIVE_PACE,
    id: "bow-lit-alive",
    label: "Lit bow",
    feel: "Alive in full: its pace, its trailing warm light and its bloom on landing, on a bowed line.",
    glow: true,
    flare: true,
  },
  ALIVE,
  {
    ...SCREEN,
    id: "orbit",
    label: "Orbit",
    feel: "Screen's weight behind a curved lead that swells down from the bar, a spark riding its orbit.",
    arc: 56,
    echo: true,
    glow: true,
  },
  {
    id: "page",
    label: "Page",
    feel: "The corner curls up and the notes turn over like a page, onto the garden beneath.",
    kind: "page",
    chargeMs: 0,
    dropMs: 1700,
    dropEase: glide(0, 1, 0),
    revealDelayMs: 0,
    revealMs: 700,
    settleMs: 900,
    riseMs: 1200,
    riseEase: glide(0, 1, 0),
    concealMs: 1200,
  },
  {
    id: "unfold",
    label: "Unfold",
    feel: "Swings down from the bar on a hinge, catching the light as it comes to face you.",
    kind: "unfold",
    chargeMs: 0,
    dropMs: 1400,
    dropEase: glide(0, 1, 0),
    revealDelayMs: 150,
    revealMs: 1100,
    settleMs: 900,
    riseMs: 1000,
    riseEase: glide(0, 1, 0),
    concealMs: 800,
    shadow: true,
  },
  {
    id: "slats",
    label: "Slats",
    feel: "Bands turn closed one after another from the top, like a blind, and open again from the bottom.",
    kind: "slats",
    chargeMs: 150,
    dropMs: GARDEN_SLATS.turnMs + (GARDEN_SLATS.count - 1) * GARDEN_SLATS.staggerMs,
    dropEase: "linear",
    revealDelayMs: 1000,
    revealMs: 900,
    settleMs: 900,
    riseMs: GARDEN_SLATS.closeDelayMs + GARDEN_SLATS.turnMs + (GARDEN_SLATS.count - 1) * GARDEN_SLATS.staggerMs,
    concealMs: 350,
  },
  {
    ...SCREEN,
    id: "scroll",
    label: "Scroll",
    feel: "A projector screen paying out from a roll of its own canvas, which thins as it goes.",
    chargeMs: 300,
    dropMs: 1700,
    riseMs: 1000,
    roller: true,
    tone: "canvas",
  },
  {
    id: "fog",
    label: "Fog",
    feel: "The notes soften, pale clouds gather over them in patches, and the garden shows through as they thin.",
    kind: "fog",
    chargeMs: 0,
    dropMs: 3200,
    dropEase: "linear",
    revealDelayMs: 2300,
    revealMs: 1400,
    settleMs: 1200,
    riseMs: 2400,
    concealMs: 700,
  },
  {
    id: "rain",
    label: "Rain",
    feel: "Rain beads on the glass and the notes blur behind it; the garden comes through as the drops run off.",
    kind: "rain",
    chargeMs: 0,
    dropMs: 2600,
    dropEase: "linear",
    revealDelayMs: 1700,
    revealMs: 1300,
    settleMs: 1100,
    riseMs: 2200,
    concealMs: 600,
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

/**
 * The verdicts so far. Winners are the ones a settings option would offer; what
 * is in neither list is set aside, and kept to compare against.
 */
export const GARDEN_WINNERS = ["bow-deep-alive", "bow-lit-alive", "alive", "orbit", "page", "unfold", "screen", "scroll", "rain"];
export const GARDEN_TRIALS = ["fog"];

export const DEFAULT_OPENING_ID = GARDEN_WINNERS[0];

export function gardenOpening(id: string): GardenOpening {
  const find = (wanted: string) => GARDEN_OPENINGS.find((o) => o.id === wanted);
  return find(id) ?? find(DEFAULT_OPENING_ID) ?? GARDEN_OPENINGS[0];
}

/** One short pass as it sets off, each way: enough to say "moving". */
export const GLINT_MS = 800;

/**
 * On a straightening lead the pass is quicker, and starts once the line has come
 * this share of its way, so it is seen on the seam as the movement begins.
 */
export const SEAM_GLINT = { ms: 650, after: 0.03 } as const;

/** The share of a journey covered at a share of its time, for the easings above. */
export function progressAt(easing: string, time: number): number {
  const t = Math.min(1, Math.max(0, time));
  const values = easing.slice(easing.indexOf("(") + 1, -1).split(",").map(Number);
  if (easing.startsWith("linear(")) {
    const at = t * (values.length - 1);
    const i = Math.min(values.length - 2, Math.floor(at));
    return values[i] + (values[i + 1] - values[i]) * (at - i);
  }
  if (easing.startsWith("cubic-bezier(")) {
    const [x1, y1, x2, y2] = values;
    const bezier = (p: number, q: number, s: number) => 3 * p * s * (1 - s) ** 2 + 3 * q * s * s * (1 - s) + s ** 3;
    let low = 0;
    let high = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (low + high) / 2;
      if (bezier(x1, x2, mid) < t) low = mid;
      else high = mid;
    }
    return bezier(y1, y2, low);
  }
  return t;
}

/** The share of its time at which a journey first covers a share of its way. */
export function timeAt(easing: string, way: number): number {
  let time = 0;
  while (time < 1 && progressAt(easing, time) < way) time += 0.005;
  return time;
}

export const REVEAL_EASE = "cubic-bezier(0.33, 0, 0.2, 1)";
export const RISE_EASE = "cubic-bezier(0.6, 0, 0.2, 1)";
export const SETTLE_EASE = "ease-in-out";

/**
 * A curved lead is part of an ellipse wider than the screen. `sag` is how far its
 * middle hangs below the two edges of the screen, for a given vertical radius.
 */
const ARC_WIDTH = 1.5; // of the screen's width
export const GARDEN_ARC = {
  width: ARC_WIDTH,
  sag: (radius: number) => `${(radius * (1 - Math.sqrt(1 - 1 / ARC_WIDTH ** 2))).toFixed(2)}dvh`,
} as const;

/** The line's thickness; closed, this much of it rests against the bar. */
export const LINE_PX = 2;
