"use client";

/**
 * Fog rolls in over the notes, and thins to show the garden. The banks are still
 * pictures that only drift and fade; the sheet they hide is GardenHost's.
 */

import { useLayoutEffect, useRef } from "react";
import styles from "./GardenWeather.module.css";

/**
 * Where each bank thickens (its centre, in % of the screen), its size, the way it
 * drifts (vw) and whether it is one of the shaded ones. Light over shade is what
 * gives the fog a shape once the page is hidden.
 */
const BANKS = [
  { x: 14, y: 26, w: 70, h: 62, drift: -34, shade: true },
  { x: 84, y: 20, w: 64, h: 58, drift: 32, shade: false },
  { x: 50, y: 44, w: 72, h: 66, drift: -20, shade: false },
  { x: 6, y: 78, w: 68, h: 64, drift: 28, shade: false },
  { x: 90, y: 72, w: 72, h: 68, drift: -30, shade: true },
  { x: 36, y: 92, w: 80, h: 52, drift: 18, shade: true },
  { x: 62, y: 8, w: 76, h: 46, drift: -24, shade: true },
  { x: 28, y: 52, w: 46, h: 40, drift: 38, shade: false },
  { x: 70, y: 70, w: 50, h: 38, drift: -40, shade: false },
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
          className={b.shade ? `${styles.fog} ${styles.shaded}` : styles.fog}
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
