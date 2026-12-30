"use client";

/**
 * The line that leaves the top bar and becomes the screen's lower edge. It moves
 * on its own layer, so its light and shadow can spill past the screen.
 */

import { useLayoutEffect, useMemo, useRef, type CSSProperties, type RefObject } from "react";
import { curveAt, GARDEN_STRAIGHTEN, GLINT_MS, progressAt, SEAM_GLINT, timeAt, type GardenOpening } from "../motion";
import styles from "./GardenLine.module.css";
import { readJourney, useStraightening } from "./use-straightening";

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

/**
 * A spark riding the lower half of the ellipse the orbit box holds. `bend` is
 * the share of its curve a side has at a moment of the pass, so the spark stays
 * on a line that is straightening under it.
 */
function orbit(box: HTMLElement, bend: (u: number, left: boolean) => number): Keyframe[] {
  const a = box.offsetWidth / 2;
  const b = box.offsetHeight;
  // From just beyond one edge of the screen to just beyond the other.
  const from = Math.acos(0.7);
  const steps = 32;
  return Array.from({ length: steps + 1 }, (_, i) => {
    const u = i / steps;
    // It eases along the line here, so the animation itself can run evenly and
    // `u` stays a true share of the time.
    const angle = from + (Math.PI - 2 * from) * u * u * (3 - 2 * u);
    const depth = bend(u, angle < Math.PI / 2);
    const x = a - a * Math.cos(angle);
    const y = b * (1 - depth * (1 - Math.sin(angle)));
    const lean = Math.atan2(depth * b * Math.cos(angle), a * Math.sin(angle));
    return {
      offset: u,
      opacity: Math.min(1, u / 0.12, (1 - u) / 0.15),
      transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${lean.toFixed(3)}rad)`,
    };
  });
}

/** Brass, brightest in the middle and gone before either end. */
function ArcFade({ id }: { id: string }) {
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="100" y1="0" y2="0">
      <stop offset="0.1" style={{ stopColor: "var(--brass)" }} stopOpacity="0" />
      <stop offset="0.28" style={{ stopColor: "var(--brass)" }} stopOpacity="0.75" />
      <stop offset="0.5" style={{ stopColor: "var(--core)" }} />
      <stop offset="0.72" style={{ stopColor: "var(--brass)" }} stopOpacity="0.75" />
      <stop offset="0.9" style={{ stopColor: "var(--brass)" }} stopOpacity="0" />
    </linearGradient>
  );
}

/** The curve itself: the lower half of an ellipse filling its box. */
function Arc({ fade, className }: { fade: string; className: string }) {
  return (
    <svg className={className} viewBox="0 0 100 100" preserveAspectRatio="none">
      <defs>
        <ArcFade id={fade} />
      </defs>
      <path d="M0 0 A50 100 0 0 0 100 0" fill="none" stroke={`url(#${fade})`} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** One side of the curve, so each can relax by its own amount. */
function ArcHalf({ side, lineRef }: { side: "left" | "right"; lineRef: RefObject<SVGSVGElement | null> }) {
  const left = side === "left";
  const fade = `garden-arc-${side}`;
  return (
    <svg
      ref={lineRef}
      className={left ? styles.arcLeft : styles.arcRight}
      viewBox={left ? "0 0 50 100" : "50 0 50 100"}
      preserveAspectRatio="none"
    >
      <defs>
        <ArcFade id={fade} />
      </defs>
      <path
        d={left ? "M0 0 A50 100 0 0 0 50 100" : "M50 100 A50 100 0 0 0 100 0"}
        fill="none"
        stroke={`url(#${fade})`}
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

interface GardenLineProps {
  /** The garden's window, for a lead that changes the shape of its edge. */
  windowRef: RefObject<HTMLDivElement | null>;
  /** The screen's colour, for a lead made of the same canvas. */
  fill: string;
  /** Where the screen's window sits, so the lead matches its edge exactly. */
  box: CSSProperties;
  opening: GardenOpening;
  open: boolean;
  landed: boolean;
  /** The same pose and transition the screen uses, so the two never separate. */
  transform: string;
  travel: string;
  still: boolean;
}

export function GardenLine({ windowRef, fill, box, opening, open, landed, transform, travel, still }: GardenLineProps) {
  const edgeRef = useRef<HTMLDivElement>(null);
  const auraRef = useRef<HTMLDivElement>(null);
  const sparksRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<HTMLDivElement>(null);
  // One spark for each direction, so turning back never yanks a running one.
  const downRef = useRef<HTMLSpanElement>(null);
  const upRef = useRef<HTMLSpanElement>(null);
  const tubeRef = useRef<HTMLSpanElement>(null);
  const leftLineRef = useRef<SVGSVGElement>(null);
  const rightLineRef = useRef<SVGSVGElement>(null);
  const curvedShadowRef = useRef<HTMLSpanElement>(null);
  const flatShadowRef = useRef<HTMLSpanElement>(null);
  const wasOpen = useRef(open);
  const flareRef = useRef<HTMLSpanElement>(null);
  const orbitRef = useRef<HTMLDivElement>(null);
  const arc = opening.arc !== undefined;
  const unfold = opening.kind === "unfold";
  const runs = useRef<Animation[]>([]);
  const fades = useRef<Animation[]>([]);
  // Once down, the light is below the screen where it can't be seen, so the way
  // back can gather it from nothing again.
  const wasDown = useRef(false);
  useLayoutEffect(() => {
    if (landed) wasDown.current = true;
  }, [landed]);
  const { chargeMs, dropMs, riseMs } = opening;
  const straighten = opening.straighten === true;

  // One-off effects, played on each opening. Closing leaves them running and
  // fades them with `sparks` below, so none is ever cut off.
  useLayoutEffect(() => {
    if (!open || still) return;
    runs.current.forEach((run) => run.cancel());
    const play = (element: Element | null, frames: Keyframe[], timing: KeyframeAnimationOptions) =>
      element ? [element.animate(frames, { fill: "both", ...timing })] : [];
    runs.current = [
      ...(chargeMs ? play(lineRef.current, IGNITE, { duration: chargeMs, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" }) : []),
      ...play(flareRef.current, FLARE, { duration: 1100, delay: chargeMs + dropMs, easing: "ease-out" }),
    ];
  }, [open, still, chargeMs, dropMs]);

  // A single glimmer as it sets off, each way.
  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    const spark = (open ? downRef : upRef).current;
    if (!spark || still) return;
    spark.getAnimations().forEach((run) => run.cancel());
    const box = orbitRef.current;
    const win = windowRef.current;
    const timing: KeyframeAnimationOptions = { fill: "both", easing: "linear" };
    if (arc && box && win && opening.straighten) {
      const { duration, delay, easing, wayAt } = readJourney(win, opening, open);
      const wait = delay + duration * timeAt(easing, SEAM_GLINT.after);
      const frames = orbit(box, (u, left) => {
        const gone = progressAt(easing, (wait + SEAM_GLINT.ms * u - delay) / duration);
        return curveAt(wayAt(gone), left ? GARDEN_STRAIGHTEN.left : GARDEN_STRAIGHTEN.right);
      });
      spark.animate(frames, { ...timing, duration: SEAM_GLINT.ms, delay: wait });
    } else if (arc && box) {
      // A deep curve has to come into view first.
      const wait = open ? chargeMs + dropMs * 0.22 : riseMs * 0.1;
      spark.animate(orbit(box, () => 1), { ...timing, duration: GLINT_MS, delay: wait });
    } else {
      // A hinged panel has to tilt enough to see.
      const wait = open && unfold ? dropMs * 0.3 : 0;
      spark.animate(GLINT, { duration: GLINT_MS, delay: wait, easing: "cubic-bezier(0.45, 0, 0.25, 1)", fill: "both" });
    }
  }, [open, still, arc, unfold, chargeMs, dropMs, riseMs, opening, windowRef]);

  // The roller is fat with screen on the bar and thin once it has paid it all out.
  useLayoutEffect(() => {
    const tube = tubeRef.current;
    if (!tube || still) return;
    const now = getComputedStyle(tube).transform;
    tube.getAnimations().forEach((run) => run.cancel());
    tube.animate(
      [{ transform: now === "none" ? "scaleY(1.9)" : now }, { transform: open ? "scaleY(1)" : "scaleY(1.9)" }],
      { duration: open ? dropMs : riseMs, delay: open ? chargeMs : 0, easing: "ease-in-out", fill: "both" },
    );
  }, [open, still, chargeMs, dropMs, riseMs, opening.roller]);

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

  const parts = useMemo(
    () => ({
      window: windowRef,
      leftLine: leftLineRef,
      rightLine: rightLineRef,
      curvedShadow: curvedShadowRef,
      flatShadow: flatShadowRef,
    }),
    [windowRef],
  );
  useStraightening(opening, open, still, parts);

  return (
    <div
      aria-hidden="true"
      data-garden-line
      className="pointer-events-none absolute will-change-transform"
      style={{
        ...box,
        transform,
        transformOrigin: "top",
        transition: travel,
      }}
    >
      <div
        ref={edgeRef}
        className={styles.edge}
        data-landed={landed ? "" : undefined}
        data-tone={opening.tone}
        style={{ "--arc": `${opening.arc ?? 0}dvh`, "--canvas": fill } as CSSProperties}
      >
        <div ref={auraRef} className={styles.aura}>
          {opening.glow && !still ? <span className={arc && !straighten ? styles.arcGlow : styles.glow} /> : null}
          {opening.shadow ? <span ref={curvedShadowRef} className={arc ? styles.arcShadow : styles.shadow} /> : null}
          {/* Takes over as the curve goes: a shadow can't be bent cheaply, so two trade places. */}
          {opening.shadow && straighten ? <span ref={flatShadowRef} className={`${styles.shadow} opacity-0`} /> : null}
        </div>
        <div ref={lineRef} className={arc ? styles.arcLine : styles.line}>
          {straighten ? (
            <>
              <ArcHalf side="left" lineRef={leftLineRef} />
              <ArcHalf side="right" lineRef={rightLineRef} />
            </>
          ) : arc ? (
            <>
              <Arc fade="garden-arc" className={styles.arcStroke} />
              {opening.echo ? <Arc fade="garden-arc-echo" className={styles.arcEcho} /> : null}
            </>
          ) : null}
        </div>
        {opening.roller ? (
          <span className={styles.roller}>
            <span ref={tubeRef} className={styles.tube} />
          </span>
        ) : null}
        <div ref={sparksRef} className={styles.sparks}>
          {opening.flare && !still ? <span ref={flareRef} className={styles.flare} /> : null}
        </div>
        {opening.glint !== false && !still ? (
          arc ? (
            <div ref={orbitRef} className={styles.orbit}>
              <span ref={downRef} className={styles.spark} />
              <span ref={upRef} className={styles.spark} />
            </div>
          ) : (
            <>
              <span ref={downRef} className={styles.glint} />
              <span ref={upRef} className={styles.glint} />
            </>
          )
        ) : null}
      </div>
    </div>
  );
}
