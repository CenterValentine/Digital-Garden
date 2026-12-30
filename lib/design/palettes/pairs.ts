/**
 * Which variables are used as text on which backgrounds.
 *
 * Every palette is judged on exactly these pairs, in both modes. "Content" text
 * must clear WCAG 4.5:1 and APCA |Lc| 45; "fine" print clears 4.5:1 and Lc 30.
 * A text variable that is not listed here is a variable nobody has checked, so
 * add its pair when a new one is introduced.
 *
 * Translucent values are composited the way the browser does it: a background
 * over the page `--background`, then the text over that background.
 */
import type { ContrastTier } from "./contrast";

export interface TextPair {
  fg: string;
  bg: string;
  tier: ContrastTier;
}

const on = (fg: string, bgs: string[], tier: ContrastTier = "content"): TextPair[] =>
  bgs.map((bg) => ({ fg, bg, tier }));

export const TEXT_PAIRS: TextPair[] = [
  ...on("foreground", ["background", "card", "popover", "muted"]),
  ...on("card-foreground", ["card"]),
  ...on("popover-foreground", ["popover"]),
  ...on("muted-foreground", ["background", "card", "popover", "muted"]),
  ...on("primary-foreground", ["primary-fill"]),
  ...on("secondary-foreground", ["secondary"]),
  ...on("accent-foreground", ["accent"]),
  ...on("destructive-foreground", ["destructive-fill"]),
  // `text-primary` / `text-destructive` (167 + 29 call sites) are INK, not fills.
  ...on("primary", ["background", "card", "popover"]),
  ...on("destructive", ["background", "card", "popover"]),
  ...on("text-primary", ["background", "card"]),
  ...on("text-secondary", ["background", "card"]),
  ...on("text-tertiary", ["background", "card"], "fine"),
];

/** The page and the panels a ramp color may be read on as text. */
const RAMP_GROUNDS = ["background", "card", "popover", "muted", "secondary"];
const RAMP = ["gold-primary", "gold-dark", "gold-light", "leaf-primary", "leaf-light", "leaf-bright"];

/**
 * The brand ramps (`gold-*`, `leaf-*`, `shale-*`) are read as TEXT by older code, about 350
 * call sites (`text-gold-light` alone is 146), on the page AND on tinted panels. A ramp that
 * is also a fill can't be both, so each palette's values must clear the floor as text on every
 * ground above. `shale-mid` and `shale-dark` are fills in dark mode (nothing reads them as
 * text on a dark page), so only light mode checks them.
 *
 * Applied to every palette except Classic: its ramps are not readable text, and that debt is
 * measured by the census (so it can only shrink) instead of being listed here.
 */
export const RAMP_TEXT_PAIRS: Record<"light" | "dark", TextPair[]> = {
  light: [...RAMP, "shale-light", "shale-mid"].flatMap((fg) => on(fg, RAMP_GROUNDS)),
  dark: [...RAMP, "shale-light"].flatMap((fg) => on(fg, RAMP_GROUNDS)),
};

/**
 * `on-gold` is the label on a gold-ramp fill (a button, a badge). It replaces `text-shale-dark`
 * there, which on a dark ramp (paper mode) was dark on dark. All three stops are checked because
 * a hover or gradient steps through them. Classic is checked too: its label used to be 2.99:1.
 */
export const RAMP_FILL_PAIRS: TextPair[] = on("on-gold", ["gold-primary", "gold-dark", "gold-light"]);
