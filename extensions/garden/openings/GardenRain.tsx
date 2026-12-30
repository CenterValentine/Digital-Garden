"use client";

/**
 * Rain on a pane of glass: streaks falling at three depths, beads landing and
 * catching the light, and a few heavier drops running down and leaving trails.
 * The notes blur behind it (GardenHaze) while the sheet comes in (GardenHost).
 */

import { useLayoutEffect, useRef } from "react";
import { GARDEN_RAIN } from "./presets";
import { restart, scatter } from "./weather";
import styles from "./GardenWeather.module.css";

/** Far rain is fine, faint and slow; near rain is broad, long and quick. */
const DEPTHS = [
  { count: GARDEN_RAIN.far, width: 1, length: 3, opacity: 0.35, fallMs: 900 },
  { count: GARDEN_RAIN.mid, width: 1.5, length: 6, opacity: 0.55, fallMs: 650 },
  { count: GARDEN_RAIN.near, width: 2.5, length: 11, opacity: 0.45, fallMs: 420 },
];

const STREAKS = DEPTHS.flatMap((depth, d) =>
  Array.from({ length: depth.count }, (_, i) => {
    const n = d * 200 + i;
    return {
      ...depth,
      left: scatter(n, 1) * 112,
      size: depth.length * (0.7 + scatter(n, 2) * 0.6),
      wait: scatter(n, 3),
      pace: depth.fallMs * (0.85 + scatter(n, 4) * 0.3),
    };
  }),
);

/** Mostly small, a few large, as beads on a window are. */
const BEADS = Array.from({ length: GARDEN_RAIN.beads }, (_, i) => ({
  left: scatter(i, 11) * 99,
  top: scatter(i, 12) * 97,
  size: 4 + scatter(i, 13) ** 2.4 * 18,
  /** How stretched by its own weight. */
  sag: 1 + scatter(i, 14) * 0.25,
  lands: scatter(i, 15),
  lasts: scatter(i, 16),
}));

const RUNNERS = Array.from({ length: GARDEN_RAIN.runners }, (_, i) => ({
  left: 3 + ((i + scatter(i, 21)) / GARDEN_RAIN.runners) * 94,
  top: scatter(i, 22) * 45,
  /** In % of the screen's height. */
  run: 28 + scatter(i, 23) * 50,
  size: 11 + scatter(i, 24) * 8,
  starts: scatter(i, 25),
  stick: scatter(i, 26),
}));

interface GardenRainProps {
  open: boolean;
  still: boolean;
  dropMs: number;
  riseMs: number;
}

export function GardenRain({ open, still, dropMs, riseMs }: GardenRainProps) {
  const streaks = useRef<(HTMLSpanElement | null)[]>([]);
  const beads = useRef<(HTMLSpanElement | null)[]>([]);
  const rings = useRef<(HTMLSpanElement | null)[]>([]);
  const runners = useRef<(HTMLSpanElement | null)[]>([]);
  const trails = useRef<(HTMLSpanElement | null)[]>([]);
  const wasOpen = useRef(open);

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (still) return;
    const whole = open ? dropMs : riseMs;
    // Opening, the last drops dry off after the garden has arrived; closing,
    // everything has to be gone by the time the screen is.
    const dry = open ? dropMs * 1.3 : riseMs;

    STREAKS.forEach((s, i) => {
      const drop = streaks.current[i];
      if (!drop) return;
      const iterations = Math.max(1, Math.round((whole * 0.6) / s.pace));
      restart(
        drop,
        [
          { transform: "translate(0, 0) rotate(8deg)", opacity: 0 },
          { opacity: s.opacity, offset: 0.15 },
          { opacity: s.opacity, offset: 0.85 },
          { transform: "translate(-17vh, 122vh) rotate(8deg)", opacity: 0 },
        ],
        { duration: s.pace, delay: s.wait * whole * 0.3, iterations, easing: "linear" },
      );
    });

    BEADS.forEach((b, i) => {
      const bead = beads.current[i];
      const ring = rings.current[i];
      if (!bead) return;
      const lands = b.lands * whole * (open ? 0.55 : 0.4);
      const life = Math.max(300, dry * (0.72 + b.lasts * 0.28) - lands);
      // It hits, spreads wider than it will sit, and draws itself together.
      restart(
        bead,
        [
          { opacity: 0, transform: "scale(1.7, 1.5)" },
          { opacity: 1, transform: "scale(0.92, 0.95)", offset: Math.min(0.2, 90 / life) },
          { opacity: 1, transform: "scale(1)", offset: Math.min(0.3, 200 / life) },
          { opacity: 1, transform: "scale(1)", offset: 0.75 },
          { opacity: 0, transform: "scale(0.8)" },
        ],
        { duration: life, delay: lands },
      );
      // The bigger ones throw a ring as they land.
      if (ring) {
        restart(
          ring,
          [
            { opacity: 0.7, transform: "scale(0.5)" },
            { opacity: 0, transform: "scale(2.6)" },
          ],
          { duration: 380, delay: lands, easing: "ease-out" },
        );
      }
    });

    RUNNERS.forEach((r, i) => {
      const drop = runners.current[i];
      const trail = trails.current[i];
      if (!drop || !trail) return;
      const starts = (open ? 0.15 : 0.08) * whole + r.starts * whole * 0.35;
      const duration = Math.max(500, dry - starts);
      // A drop on glass sticks, slips, and sticks again.
      const hold = 0.12 + r.stick * 0.12;
      const way: [number, number][] = [
        [0, 0],
        [hold, 0.05],
        [hold + 0.16, 0.38],
        [hold + 0.34, 0.43],
        [0.92, 0.96],
        [1, 1],
      ];
      const opacity = (at: number) => (at === 0 || at === 1 ? 0 : at > 0.8 ? 0.7 : 1);
      restart(
        drop,
        way.map(([at, gone]) => ({
          offset: at,
          opacity: opacity(at),
          transform: `translateY(${(r.run * gone).toFixed(1)}vh)`,
        })),
        { duration, delay: starts, easing: "ease-in-out" },
      );
      restart(
        trail,
        way.map(([at, gone]) => ({ offset: at, opacity: opacity(at) * 0.8, transform: `scaleY(${gone.toFixed(3)})` })),
        { duration, delay: starts, easing: "ease-in-out" },
      );
    });
  }, [open, still, dropMs, riseMs]);

  return (
    <div aria-hidden="true" data-garden-rain className={`${styles.rain} pointer-events-none absolute inset-0 overflow-hidden`}>
      {STREAKS.map((s, i) => (
        <span
          key={i}
          ref={(element) => {
            streaks.current[i] = element;
          }}
          className={styles.streak}
          style={{ left: `${s.left.toFixed(2)}%`, width: s.width, height: `${s.size.toFixed(2)}rem` }}
        />
      ))}
      {RUNNERS.map((r, i) => (
        <span key={i}>
          <span
            ref={(element) => {
              trails.current[i] = element;
            }}
            className={styles.trail}
            style={{
              left: `calc(${r.left.toFixed(2)}% + ${(r.size * 0.28).toFixed(1)}px)`,
              top: `calc(${r.top.toFixed(2)}% + ${(r.size * 0.5).toFixed(1)}px)`,
              width: r.size * 0.44,
              height: `${r.run.toFixed(2)}vh`,
            }}
          />
          <span
            ref={(element) => {
              runners.current[i] = element;
            }}
            className={styles.bead}
            style={{ left: `${r.left.toFixed(2)}%`, top: `${r.top.toFixed(2)}%`, width: r.size, height: r.size * 1.3 }}
          />
        </span>
      ))}
      {BEADS.map((b, i) => {
        const place = { left: `${b.left.toFixed(2)}%`, top: `${b.top.toFixed(2)}%`, width: b.size, height: b.size * b.sag };
        return (
          <span key={i}>
            <span
              ref={(element) => {
                beads.current[i] = element;
              }}
              className={styles.bead}
              style={place}
            />
            {b.size > 11 ? (
              <span
                ref={(element) => {
                  rings.current[i] = element;
                }}
                className={styles.ring}
                style={place}
              />
            ) : null}
          </span>
        );
      })}
    </div>
  );
}
