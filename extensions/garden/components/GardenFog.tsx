"use client";

/**
 * Fog arriving in patches, after the notes have begun to blur: pale clouds that
 * gather one after another, merge, and thin out the same way. The blur is
 * GardenHaze's and the even sheet behind them is GardenHost's.
 */

import { useLayoutEffect, useRef } from "react";
import { restart, scatter } from "./weather";
import styles from "./GardenWeather.module.css";

/** A ragged cloud used as a stencil: fractal noise, fading out inside an oval. */
function cloud(seed: number): string {
  const svg =
    "<svg xmlns='http://www.w3.org/2000/svg' width='480' height='320'>" +
    "<radialGradient id='g'><stop offset='0.4' stop-color='#fff'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient>" +
    "<filter id='n' x='0' y='0' width='100%' height='100%' color-interpolation-filters='sRGB'>" +
    `<feTurbulence type='fractalNoise' baseFrequency='0.011 0.017' numOctaves='5' seed='${seed}'/>` +
    "<feColorMatrix values='0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  3.6 0 0 0 -1.25'/>" +
    "<feComposite in2='SourceGraphic' operator='in'/>" +
    "</filter><ellipse cx='240' cy='160' rx='240' ry='160' fill='url(#g)' filter='url(#n)'/></svg>";
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

const CLOUDS = [3, 11, 19, 27, 41];

/**
 * Many small patches, each gathering in its own time, so the notes are covered a
 * piece at a time with clear air between. One to each cell of a 4 by 4 grid,
 * knocked well off centre; positions and sizes are in % of the screen.
 */
const PATCHES = Array.from({ length: 16 }, (_, i) => ({
  x: ((i % 4) + 0.5) * 25 + (scatter(i, 34) - 0.5) * 20,
  y: (Math.floor(i / 4) + 0.5) * 25 + (scatter(i, 35) - 0.5) * 20,
  w: 22 + scatter(i, 36) * 24,
  h: 26 + scatter(i, 37) * 26,
  cloud: CLOUDS[(i * 3) % CLOUDS.length],
  /** Which way it slides as it goes, in vw. */
  drift: (scatter(i, 38) < 0.5 ? -1 : 1) * (4 + scatter(i, 31) * 9),
  comes: scatter(i, 32),
  stays: scatter(i, 33),
}));

interface GardenFogProps {
  open: boolean;
  still: boolean;
  dropMs: number;
  riseMs: number;
}

export function GardenFog({ open, still, dropMs, riseMs }: GardenFogProps) {
  const patches = useRef<(HTMLSpanElement | null)[]>([]);
  const wasOpen = useRef(open);

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (still) return;
    const whole = open ? dropMs : riseMs;
    patches.current.forEach((element, i) => {
      if (!element) return;
      const { drift, comes, stays } = PATCHES[i];
      // Shares of the journey. Opening, none arrives before the blur is under way.
      const from = open ? 0.06 + comes * 0.44 : 0.02 + comes * 0.36;
      const full = from + 0.13;
      const thins = open ? 0.68 + stays * 0.14 : 0.56 + stays * 0.2;
      const gone = 0.82 + stays * 0.18;
      const share = (at: number) => (at - from) / (gone - from);
      const way = open ? 1 : -1;
      const at = (shift: number, scale: number) => `translateX(${(drift * shift * way).toFixed(1)}vw) scale(${scale})`;
      restart(
        element,
        [
          { opacity: 0, transform: at(-0.6, 0.72) },
          { opacity: 1, transform: at(-0.1, 1), offset: share(full) },
          { opacity: 0.95, transform: at(0.2, 1.08), offset: share(thins) },
          { opacity: 0, transform: at(0.9, 1.22) },
        ],
        { duration: (gone - from) * whole, delay: from * whole, easing: "ease-in-out" },
      );
    });
  }, [open, still, dropMs, riseMs]);

  return (
    <div aria-hidden="true" data-garden-fog className="pointer-events-none absolute inset-0 overflow-hidden">
      {PATCHES.map((p, i) => {
        const stencil = cloud(p.cloud);
        return (
          <span
            key={i}
            ref={(element) => {
              patches.current[i] = element;
            }}
            className={styles.patch}
            style={{
              left: `${p.x - p.w / 2}%`,
              top: `${p.y - p.h / 2}%`,
              width: `${p.w}%`,
              height: `${p.h}%`,
              maskImage: stencil,
              WebkitMaskImage: stencil,
              opacity: 0,
            }}
          />
        );
      })}
    </div>
  );
}
