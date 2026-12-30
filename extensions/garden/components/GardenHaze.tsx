"use client";

/**
 * The notes going soft behind the weather: a blur that gathers before the sheet
 * does and clears after it. It sits under the sheet, so the garden is never blurred.
 */

import { useLayoutEffect, useRef } from "react";
import { GARDEN_WEATHER } from "../motion";

interface GardenHazeProps {
  open: boolean;
  still: boolean;
  dropMs: number;
  riseMs: number;
  /** The share of the opening by which the blur is at its fullest. */
  blurBy: number;
  /** When the sheet thickens and thins, as shares of each journey. */
  sheetIn: readonly [number, number];
  sheetOut: readonly [number, number];
}

export function GardenHaze({ open, still, dropMs, riseMs, blurBy, sheetIn, sheetOut }: GardenHazeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(open);
  const inEnd = sheetIn[1];
  const outEnd = sheetOut[1];

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    const haze = ref.current;
    if (!haze || still) return;
    const now = getComputedStyle(haze).opacity;
    haze.getAnimations().forEach((run) => run.cancel());
    // Gone once the sheet hides it: a blur nobody can see still costs.
    const frames = open
      ? [
          { opacity: now },
          { opacity: 1, offset: blurBy },
          { opacity: 1, offset: inEnd },
          { opacity: 0, offset: Math.min(0.99, inEnd + 0.12) },
          { opacity: 0 },
        ]
      : [{ opacity: now }, { opacity: 1, offset: 0.12 }, { opacity: 1, offset: outEnd }, { opacity: 0 }];
    haze.animate(frames, { duration: open ? dropMs : riseMs, easing: "ease-in-out", fill: "both" });
  }, [open, still, dropMs, riseMs, blurBy, inEnd, outEnd]);

  const blur = `blur(${GARDEN_WEATHER.blurPx}px)`;
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-garden-haze
      className="pointer-events-none absolute inset-0"
      style={{ opacity: 0, backdropFilter: blur, WebkitBackdropFilter: blur }}
    />
  );
}
