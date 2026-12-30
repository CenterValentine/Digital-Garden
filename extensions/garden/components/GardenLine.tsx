"use client";

/**
 * The line that leaves the top bar and becomes the screen's lower edge. It moves
 * on its own layer, so its light and shadow can spill past the screen.
 */

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { LINE_PX, type GardenOpening } from "../motion";
import styles from "./GardenLine.module.css";

interface GardenLineProps {
  opening: GardenOpening;
  open: boolean;
  landed: boolean;
  /** The same transition the screen uses, so the two never separate. */
  travel: string;
  still: boolean;
}

export function GardenLine({ opening, open, landed, travel, still }: GardenLineProps) {
  const timing = {
    "--charge": `${opening.chargeMs}ms`,
    "--land": `${opening.chargeMs + opening.dropMs}ms`,
  } as CSSProperties;
  const edgeRef = useRef<HTMLDivElement>(null);
  const auraRef = useRef<HTMLDivElement>(null);
  const fades = useRef<Animation[]>([]);
  // Once down, the light is below the screen where it can't be seen, so the way
  // back can gather it from nothing again.
  const wasDown = useRef(false);
  useLayoutEffect(() => {
    if (landed) wasDown.current = true;
  }, [landed]);
  const { chargeMs, dropMs, riseMs } = opening;

  // Nothing about the light switches on or off: each fade starts from whatever
  // strength it has at that moment, so turning back halfway never jumps.
  useLayoutEffect(() => {
    const edge = edgeRef.current;
    const aura = auraRef.current;
    if (!edge || !aura || still) return;
    const edgeNow = Number(getComputedStyle(edge).opacity);
    const auraNow = !open && wasDown.current ? 0 : Number(getComputedStyle(aura).opacity);
    wasDown.current = false;
    fades.current.forEach((fade) => fade.cancel());
    fades.current = open
      ? [
          edge.animate([{ opacity: edgeNow }, { opacity: 1 }], { duration: 250, fill: "both" }),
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
      <div
        ref={edgeRef}
        className={styles.edge}
        data-open={open && !still ? "" : undefined}
        data-landed={landed ? "" : undefined}
        style={timing}
      >
        <div ref={auraRef} className={styles.aura}>
          {opening.glow && !still ? <span className={styles.glow} /> : null}
          {opening.shadow ? <span className={styles.shadow} /> : null}
        </div>
        <span className={styles.line} />
        {opening.flare && !still ? <span className={styles.flare} /> : null}
        {opening.glint && !still ? <span className={styles.glint} /> : null}
      </div>
    </div>
  );
}
