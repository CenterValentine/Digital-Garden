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
