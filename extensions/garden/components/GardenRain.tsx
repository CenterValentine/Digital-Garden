"use client";

/**
 * Rain starts over the notes and the sheet comes down with it, in runs of
 * different speeds; closing, the runs drain away off the bottom.
 */

import { useLayoutEffect, useRef } from "react";
import { GARDEN_RAIN } from "../motion";
import styles from "./GardenWeather.module.css";

/**
 * A repeatable scatter between 0 and 1. Whole-number mixing, so neighbours are
 * unrelated and every engine gets the same answer.
 */
function scatter(i: number, salt: number): number {
  let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

interface SheetProps {
  open: boolean;
  still: boolean;
  chargeMs: number;
  fill: string;
}

export function GardenRainSheet({ open, still, chargeMs, fill }: SheetProps) {
  const runs = useRef<(HTMLDivElement | null)[]>([]);
  const wasOpen = useRef(open);
  const { count, staggerMs, fallMs, closeDelayMs } = GARDEN_RAIN;

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (still) return;
    runs.current.forEach((element, i) => {
      if (!element) return;
      const now = new DOMMatrix(getComputedStyle(element).transform).m42 / element.offsetHeight;
      // One that has drained away, or never fallen, starts again from above.
      const from = open && Math.abs(now) > 0.99 ? -1 : now;
      element.getAnimations().forEach((run) => run.cancel());
      element.animate([{ transform: `translateY(${from * 100}%)` }, { transform: `translateY(${open ? 0 : 100}%)` }], {
        duration: fallMs,
        delay: (open ? chargeMs : closeDelayMs) + scatter(i, 1) * staggerMs,
        easing: open ? "cubic-bezier(0.55, 0, 0.35, 1)" : "cubic-bezier(0.6, 0, 0.8, 0.7)",
        fill: "both",
      });
    });
  }, [open, still, chargeMs, fallMs, staggerMs, closeDelayMs]);

  return (
    <div aria-hidden="true" className="absolute inset-0">
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          ref={(element) => {
            runs.current[i] = element;
          }}
          className={styles.run}
          style={{
            left: `${(i * 100) / count}%`,
            // A pixel of overlap, so no hairline shows between runs at rest.
            width: `calc(${100 / count}% + 1px)`,
            // The shade rounds off each run's leading end; at rest it is below the screen.
            background: `linear-gradient(to top, rgb(0 0 0 / 0.11), transparent 3rem), ${fill}`,
            transform: still && open ? "translateY(0)" : "translateY(-100%)",
          }}
        />
      ))}
    </div>
  );
}

export function GardenRainDrops({ open, still }: { open: boolean; still: boolean }) {
  const drops = useRef<(HTMLSpanElement | null)[]>([]);
  const wasOpen = useRef(open);

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (still) return;
    drops.current.forEach((drop, i) => {
      if (!drop) return;
      drop.getAnimations().forEach((run) => run.cancel());
      // Two falls each, spread out, so the shower gathers and passes by itself.
      drop.animate(
        [
          { transform: "translate(0, 0) rotate(7deg)", opacity: 0 },
          { opacity: 0.4 + scatter(i, 4) * 0.6, offset: 0.2 },
          { opacity: 0.4 + scatter(i, 4) * 0.6, offset: 0.8 },
          { transform: "translate(-14vh, 120vh) rotate(7deg)", opacity: 0 },
        ],
        {
          duration: 480 + scatter(i, 2) * 320,
          delay: scatter(i, 3) * GARDEN_RAIN.staggerMs,
          iterations: 2,
          easing: "linear",
        },
      );
    });
  }, [open, still]);

  return (
    <div aria-hidden="true" data-garden-rain className="pointer-events-none absolute inset-0 overflow-hidden">
      {Array.from({ length: GARDEN_RAIN.drops }, (_, i) => (
        <span
          key={i}
          ref={(element) => {
            drops.current[i] = element;
          }}
          className={styles.drop}
          style={{ left: `${(scatter(i, 5) * 112).toFixed(2)}%`, height: `${(3 + scatter(i, 6) * 6).toFixed(2)}rem` }}
        />
      ))}
    </div>
  );
}
