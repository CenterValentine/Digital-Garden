"use client";

/**
 * The line that leaves the top bar and becomes the screen's lower edge. It moves
 * on its own layer, so its light and shadow can spill past the screen.
 */

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { GARDEN_ARC, GLINT_MS, LINE_PX, type GardenOpening } from "../motion";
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

/** A spark riding the lower half of the ellipse the orbit box holds. */
function orbit(box: HTMLElement): Keyframe[] {
  const a = box.offsetWidth / 2;
  const b = box.offsetHeight;
  // From just beyond one edge of the screen to just beyond the other.
  const from = Math.acos(0.7);
  const steps = 32;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const u = i / steps;
    const angle = from + (Math.PI - 2 * from) * u;
    const x = a - a * Math.cos(angle);
    const y = b * Math.sin(angle);
    const lean = Math.atan2(b * Math.cos(angle), a * Math.sin(angle));
    return {
      offset: u,
      opacity: Math.min(1, u / 0.12, (1 - u) / 0.15),
      transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${lean.toFixed(3)}rad)`,
    };
  });
}

/** The curve itself: the lower half of an ellipse filling its box. */
function Arc({ fade, className }: { fade: string; className: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" preserveAspectRatio="none">
      <defs>
        <linearGradient id={fade} gradientUnits="userSpaceOnUse" x1="0" x2="100" y1="0" y2="0">
          <stop offset="0.1" style={{ stopColor: "var(--brass)" }} stopOpacity="0" />
          <stop offset="0.28" style={{ stopColor: "var(--brass)" }} stopOpacity="0.75" />
          <stop offset="0.5" style={{ stopColor: "var(--core)" }} />
          <stop offset="0.72" style={{ stopColor: "var(--brass)" }} stopOpacity="0.75" />
          <stop offset="0.9" style={{ stopColor: "var(--brass)" }} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M0 0 A50 100 0 0 0 100 0" fill="none" stroke={`url(#${fade})`} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

interface GardenLineProps {
  /** Where the screen's window sits, so the lead matches its edge exactly. */
  box: CSSProperties;
  opening: GardenOpening;
  open: boolean;
  landed: boolean;
  /** The same transition the screen uses, so the two never separate. */
  travel: string;
  still: boolean;
}

export function GardenLine({ box, opening, open, landed, travel, still }: GardenLineProps) {
  const edgeRef = useRef<HTMLDivElement>(null);
  const auraRef = useRef<HTMLDivElement>(null);
  const sparksRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  const glintRef = useRef<HTMLSpanElement>(null);
  const flareRef = useRef<HTMLSpanElement>(null);
  const orbitRef = useRef<HTMLDivElement>(null);
  const arc = opening.arc === true;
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
      ...(arc && orbitRef.current
        ? // Once the curve has come far enough into view, and before it leaves.
          play(glintRef.current, orbit(orbitRef.current), {
            duration: dropMs * 0.5,
            delay: chargeMs + dropMs * 0.24,
            easing: "cubic-bezier(0.4, 0.1, 0.5, 0.9)",
          })
        : play(glintRef.current, GLINT, { duration: GLINT_MS, easing: "cubic-bezier(0.45, 0, 0.25, 1)" })),
      ...play(flareRef.current, FLARE, { duration: 1100, delay: chargeMs + dropMs, easing: "ease-out" }),
    ];
  }, [open, still, arc, chargeMs, dropMs]);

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
      className="pointer-events-none absolute will-change-transform"
      style={{
        ...box,
        transform: open ? "translateY(0)" : `translateY(calc(-100% + ${LINE_PX}px))`,
        transition: travel,
      }}
    >
      <div
        ref={edgeRef}
        className={styles.edge}
        data-landed={landed ? "" : undefined}
        style={{ "--arc": GARDEN_ARC.radius } as CSSProperties}
      >
        <div ref={auraRef} className={styles.aura}>
          {opening.glow && !still ? <span className={arc ? styles.arcGlow : styles.glow} /> : null}
          {opening.shadow ? <span className={arc ? styles.arcShadow : styles.shadow} /> : null}
        </div>
        <div ref={lineRef} className={arc ? styles.arcLine : styles.line}>
          {arc ? (
            <>
              <Arc fade="garden-arc" className={styles.arcStroke} />
              <Arc fade="garden-arc-echo" className={styles.arcEcho} />
            </>
          ) : null}
        </div>
        <div ref={sparksRef} className={styles.sparks}>
          {opening.flare && !still ? <span ref={flareRef} className={styles.flare} /> : null}
          {opening.glint !== false && !still ? (
            arc ? (
              <div ref={orbitRef} className={styles.orbit}>
                <span ref={glintRef} className={styles.spark} />
              </div>
            ) : (
              <span ref={glintRef} className={styles.glint} />
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
