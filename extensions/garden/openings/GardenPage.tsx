"use client";

/**
 * The page turn's leading edge: a curled corner of paper riding the fold, moving
 * in step with the garden's window. The notes are never bent; the curl and its
 * shadow do the work.
 */

import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { GARDEN_PAGE, GLINT_MS, RISE_EASE, type GardenOpening } from "./presets";
import styles from "./GardenPage.module.css";

interface GardenPageProps {
  /** The garden window's box, pose and transition, so the two never separate. */
  box: CSSProperties;
  transform: string;
  travel: string;
  opening: GardenOpening;
  open: boolean;
  landed: boolean;
  still: boolean;
}

/** Nothing at either end of the turn, full in the middle. */
const CURL: Keyframe[] = Array.from({ length: 13 }, (_, i) => ({
  offset: i / 12,
  transform: `scale(${Math.sin((Math.PI * i) / 12).toFixed(3)})`,
}));

/** One pass along the crease. */
const GLINT: Keyframe[] = [
  { transform: "translateY(-100%)", opacity: 0 },
  { opacity: 1, offset: 0.15 },
  { opacity: 1, offset: 0.8 },
  { transform: "translateY(714%)", opacity: 0 },
];

export function GardenPage({ box, transform, travel, opening, open, landed, still }: GardenPageProps) {
  const leafRef = useRef<HTMLDivElement>(null);
  const curlRef = useRef<HTMLSpanElement>(null);
  // One spark for each direction, so turning back never yanks a running one.
  const downRef = useRef<HTMLSpanElement>(null);
  const upRef = useRef<HTMLSpanElement>(null);
  const wasOpen = useRef(open);
  const { dropMs, dropEase, riseMs, riseEase = RISE_EASE } = opening;

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    const leaf = leafRef.current;
    const curl = curlRef.current;
    if (!leaf || !curl || still) return;
    const duration = open ? dropMs : riseMs;
    // Both start from where they are now, so turning back halfway never jumps.
    const size = new DOMMatrix(getComputedStyle(curl).transform).a;
    const faded = Number(getComputedStyle(leaf).opacity);
    [leaf, curl].forEach((element) => element.getAnimations().forEach((run) => run.cancel()));
    // Paced like the window itself, so the curl is always where the fold is.
    curl.animate(size > 0.02 ? [{ transform: `scale(${size})` }, { transform: "scale(0)" }] : CURL, {
      duration,
      easing: open ? dropEase : riseEase,
      fill: "both",
    });
    leaf.animate(
      open
        ? [{ opacity: faded }, { opacity: 1, offset: 0.1 }, { opacity: 1 }]
        : [{ opacity: faded }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }],
      { duration, fill: "both" },
    );
    (open ? downRef : upRef).current?.animate(GLINT, {
      duration: GLINT_MS,
      delay: duration * 0.28,
      easing: "cubic-bezier(0.45, 0, 0.25, 1)",
      fill: "both",
    });
  }, [open, still, dropMs, dropEase, riseMs, riseEase]);

  const depth = GARDEN_PAGE.curl;
  return (
    <div
      aria-hidden="true"
      data-garden-line
      className="pointer-events-none absolute will-change-transform"
      style={{ ...box, transform, transformOrigin: "0 50%", transition: travel }}
    >
      <div ref={leafRef} className={`${styles.leaf} absolute inset-0`} data-landed={landed ? "" : undefined}>
        <span className={styles.cast} />
        <span
          ref={curlRef}
          className={styles.curl}
          style={{ width: depth, height: `calc(${depth} * 2)`, top: `calc(50% - ${depth})` }}
        >
          <svg viewBox="0 0 100 200" preserveAspectRatio="none">
            <defs>
              <linearGradient id="garden-curl" x1="0" x2="1" y1="0" y2="0">
                <stop offset="0" style={{ stopColor: "var(--paper)" }} />
                <stop offset="0.38" style={{ stopColor: "var(--paper-high)" }} />
                <stop offset="0.74" style={{ stopColor: "var(--paper)" }} />
                <stop offset="1" style={{ stopColor: "var(--paper-low)" }} />
              </linearGradient>
            </defs>
            {/* A folded corner with curving sides and a soft tip. */}
            <path
              d="M100 0 C86 40 34 56 7 91 Q0 100 7 109 C34 144 86 160 100 200 Z"
              fill="url(#garden-curl)"
              stroke="var(--brass)"
              strokeOpacity="0.55"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        </span>
        {still ? null : (
          <span className={styles.fold}>
            <span ref={downRef} className={styles.spark} />
            <span ref={upRef} className={styles.spark} />
          </span>
        )}
      </div>
    </div>
  );
}
