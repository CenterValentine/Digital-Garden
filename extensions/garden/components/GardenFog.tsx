"use client";

/**
 * Fog rolls in over the notes, and thins to show the garden. The banks are still
 * pictures that only drift and fade; the sheet they hide is GardenHost's.
 */

import { useLayoutEffect, useRef } from "react";
import styles from "./GardenWeather.module.css";

/** Where each bank thickens (its centre, in % of the screen), its size, and the way it drifts (vw). */
const BANKS = [
  { x: 12, y: 24, w: 80, h: 70, drift: -34 },
  { x: 86, y: 18, w: 76, h: 66, drift: 32 },
  { x: 48, y: 46, w: 90, h: 78, drift: -20 },
  { x: 8, y: 80, w: 84, h: 72, drift: 28 },
  { x: 92, y: 74, w: 82, h: 74, drift: -30 },
  { x: 40, y: 96, w: 100, h: 64, drift: 18 },
  { x: 62, y: 6, w: 92, h: 56, drift: -24 },
];

interface GardenFogProps {
  open: boolean;
  still: boolean;
  dropMs: number;
  riseMs: number;
}

export function GardenFog({ open, still, dropMs, riseMs }: GardenFogProps) {
  const banks = useRef<(HTMLSpanElement | null)[]>([]);
  const wasOpen = useRef(open);

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (still) return;
    banks.current.forEach((bank, i) => {
      if (!bank) return;
      const { drift } = BANKS[i];
      // Opening, a bank arrives from one side and leaves by the other; closing
      // runs the same path back. It starts from wherever it is, so nothing jumps.
      const at = (share: number, scale: number) => `translateX(${(drift * share).toFixed(1)}vw) scale(${scale})`;
      const now = getComputedStyle(bank);
      const from = { opacity: now.opacity, transform: now.transform };
      bank.getAnimations().forEach((run) => run.cancel());
      bank.animate(
        [
          { ...from, offset: 0 },
          { opacity: 1, transform: at(0, 1.08), offset: 0.46 },
          { opacity: 0.85, transform: at(open ? -0.15 : 0.15, 1.12), offset: 0.58 },
          { opacity: 0, transform: at(open ? -1 : 1, 1.3), offset: 1 },
        ],
        { duration: open ? dropMs : riseMs, easing: "cubic-bezier(0.4, 0, 0.5, 1)", fill: "both" },
      );
    });
  }, [open, still, dropMs, riseMs]);

  return (
    <div aria-hidden="true" data-garden-fog className="pointer-events-none absolute inset-0 overflow-hidden">
      {BANKS.map((b, i) => (
        <span
          key={i}
          ref={(element) => {
            banks.current[i] = element;
          }}
          className={styles.fog}
          style={{
            left: `${b.x - b.w / 2}%`,
            top: `${b.y - b.h / 2}%`,
            width: `${b.w}%`,
            height: `${b.h}%`,
            opacity: 0,
            transform: `translateX(${b.drift}vw) scale(1)`,
          }}
        />
      ))}
    </div>
  );
}
