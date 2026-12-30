"use client";

/**
 * The line that leaves the top bar and becomes the screen's lower edge. It moves
 * on its own layer, so its light and shadow can spill past the screen.
 */

import { useLayoutEffect, useRef } from "react";
import { GLINT_MS, LINE_PX, type GardenOpening } from "../motion";
import styles from "./GardenLine.module.css";

/** The line lighting from its centre. */
const IGNITE: Keyframe[] = [
  { transform: "scaleX(0)", opacity: 0 },
  { transform: "scaleX(1)", opacity: 1 },
];
/** A spark running the length of the line. */
const GLINT: Keyframe[] = [
  { transform: "translateX(-100%)", opacity: 0 },
  { opacity: 1, offset: 0.12 },
  { opacity: 1, offset: 0.8 },
  { transform: "translateX(625%)", opacity: 0 },
];
/** A bloom of light where the line lands. */
const FLARE: Keyframe[] = [
  { transform: "scaleX(0.25)", opacity: 0 },
  { opacity: 1, offset: 0.22 },
  { transform: "scaleX(1.15)", opacity: 0 },
];

interface GardenLineProps {
  opening: GardenOpening;
  open: boolean;
  landed: boolean;
  /** The same transition the screen uses, so the two never separate. */
  travel: string;
  still: boolean;
}

export function GardenLine({ opening, open, landed, travel, still }: GardenLineProps) {
  const edgeRef = useRef<HTMLDivElement>(null);
  const auraRef = useRef<HTMLDivElement>(null);
  const sparksRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLSpanElement>(null);
  const glintRef = useRef<HTMLSpanElement>(null);
  const flareRef = useRef<HTMLSpanElement>(null);
  const runs = useRef<Animation[]>([]);
  const fades = useRef<Animation[]>([]);
  // Once down, the light is below the screen where it can't be seen, so the way
  // back can gather it from nothing again.
  const wasDown = useRef(false);
  useLayoutEffect(() => {
    if (landed) wasDown.current = true;
  }, [landed]);
  const { chargeMs, dropMs, riseMs } = opening;

  // One-off effects, played on each opening. Closing leaves them running and
  // fades them with `sparks` below, so none is ever cut off.
  useLayoutEffect(() => {
    if (!open || still) return;
    runs.current.forEach((run) => run.cancel());
    const play = (element: Element | null, frames: Keyframe[], timing: KeyframeAnimationOptions) =>
      element ? [element.animate(frames, { fill: "both", ...timing })] : [];
    runs.current = [
      ...(chargeMs ? play(lineRef.current, IGNITE, { duration: chargeMs, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" }) : []),
      ...play(glintRef.current, GLINT, { duration: GLINT_MS, easing: "cubic-bezier(0.45, 0, 0.25, 1)" }),
      ...play(flareRef.current, FLARE, { duration: 1100, delay: chargeMs + dropMs, easing: "ease-out" }),
    ];
  }, [open, still, chargeMs, dropMs]);

  // Nothing about the light switches on or off: each fade starts from whatever
  // strength it has at that moment, so turning back halfway never jumps.
  useLayoutEffect(() => {
    const edge = edgeRef.current;
    const aura = auraRef.current;
    const sparks = sparksRef.current;
    if (!edge || !aura || !sparks || still) return;
    const edgeNow = Number(getComputedStyle(edge).opacity);
    const auraNow = !open && wasDown.current ? 0 : Number(getComputedStyle(aura).opacity);
    wasDown.current = false;
    const sparksNow = Number(getComputedStyle(sparks).opacity);
    fades.current.forEach((fade) => fade.cancel());
    fades.current = open
      ? [
          edge.animate([{ opacity: edgeNow }, { opacity: 1 }], { duration: 250, fill: "both" }),
          sparks.animate([{ opacity: sparksNow }, { opacity: 1 }], { duration: 120, fill: "both" }),
          aura.animate([{ opacity: auraNow }, { opacity: 1 }], {
            delay: chargeMs,
            duration: dropMs * 0.6,
            easing: "ease-in-out",
            fill: "both",
          }),
        ]
      : [
          // Fades into the bar as it arrives, where the bar's own border returns.
          edge.animate([{ opacity: edgeNow }, { opacity: edgeNow, offset: 0.75 }, { opacity: 0 }], {
            duration: riseMs,
            fill: "both",
          }),
          sparks.animate([{ opacity: sparksNow }, { opacity: 0 }], { duration: 250, easing: "ease-out", fill: "both" }),
          aura.animate([{ opacity: auraNow }, { opacity: 1, offset: 0.4 }, { opacity: 0.9, offset: 0.6 }, { opacity: 0 }], {
            duration: riseMs,
            easing: "ease-in-out",
            fill: "both",
          }),
        ];
  }, [open, still, chargeMs, dropMs, riseMs]);

  return (
    <div
      aria-hidden="true"
      data-garden-line
      className="pointer-events-none absolute inset-0 will-change-transform"
      style={{ transform: open ? "translateY(0)" : `translateY(calc(-100% + ${LINE_PX}px))`, transition: travel }}
    >
      <div ref={edgeRef} className={styles.edge} data-landed={landed ? "" : undefined}>
        <div ref={auraRef} className={styles.aura}>
          {opening.glow && !still ? <span className={styles.glow} /> : null}
          {opening.shadow ? <span className={styles.shadow} /> : null}
        </div>
        <span ref={lineRef} className={styles.line} />
        <div ref={sparksRef} className={styles.sparks}>
          {opening.flare && !still ? <span ref={flareRef} className={styles.flare} /> : null}
          {opening.glint !== false && !still ? <span ref={glintRef} className={styles.glint} /> : null}
        </div>
      </div>
    </div>
  );
}
