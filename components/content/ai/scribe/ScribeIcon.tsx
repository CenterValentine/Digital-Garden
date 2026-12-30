"use client";

/**
 * The Scribe mark (owner pick, 2026-12-30): a scroll with a solid quill to
 * its right. Every Scribe surface imports it from here.
 *
 * Still at rest. A new non-zero `play` makes the quill write the two lines
 * once and settle back. It answers a click or an opening, and never idles.
 */

import { useId } from "react";
import { cn } from "@/lib/core/utils";
import styles from "./scribe.module.css";

// The library's scroll, shrunk toward the bottom left with its 2px line kept.
const SCROLL_TRANSFORM = "translate(0.52 5.96) scale(0.74)";
const SCROLL_STROKE = 2.7;
const SHEET = "M19 17V5a2 2 0 0 0-2-2H4";
const ROLL =
  "M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3";

const VANE =
  "M15.09 13.05C12.15 9.21 15.01 4.19 21.36 0.88C23.39 3.47 23.45 6.31 21.85 8.73L18.89 8.49L20.66 10.75C19.79 12.13 17.67 13.1 15.63 13.31z";
const SLOT = "M15.54 10.66L19.47 3.96L20.1 4.27L17.24 11.49z";
const SHAFT = "M13.47 17.06L15.52 12.85";
const NIB = "M13.47 17.06L13.97 13.52L15.95 14.49z";
/** The barrel, run further than it is drawn, to widen the gap near the nib. */
const GAP_BARREL = "M13.47 17.06L17.02 9.78";

export function ScribeIcon({ className, play = 0 }: { className?: string; play?: number }) {
  // A real cut-out, so the gap stays clean on any button color. Each copy
  // needs its own mask id or two on screen borrow each other's.
  const mask = `scribe-mark-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      // Remounting is what restarts the writing.
      key={play}
      viewBox="0 0 24 24"
      width={24}
      height={24}
      overflow="visible"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn("shrink-0 overflow-visible", play > 0 && styles.playing, className)}
    >
      <mask id={mask} maskUnits="userSpaceOnUse" x={-2} y={-2} width={28} height={28}>
        {/* theme-exempt: mask luminance (white keeps, black cuts), never painted */}
        <rect x={-2} y={-2} width={28} height={28} fill="#fff" stroke="none" />
        <g className={styles.quill}>
          {/* theme-exempt: mask luminance, never painted */}
          <path d={VANE} fill="#000" stroke="#000" strokeWidth={2.2} />
          {/* theme-exempt: mask luminance, never painted */}
          <path d={GAP_BARREL} stroke="#000" strokeWidth={4.2} />
        </g>
      </mask>
      <g mask={`url(#${mask})`}>
        <g transform={SCROLL_TRANSFORM} strokeWidth={SCROLL_STROKE}>
          <path d={SHEET} />
          <path d={ROLL} />
        </g>
      </g>
      {/* Outside the cut-out, so both lines stay whole. */}
      <g transform={SCROLL_TRANSFORM} strokeWidth={SCROLL_STROKE}>
        <path d="M10 8h5" pathLength={1} className={styles.firstLine} />
        <path d="M10 12h5" pathLength={1} className={styles.secondLine} />
      </g>
      <g className={styles.quill}>
        <path d={VANE + SLOT} fill="currentColor" stroke="none" fillRule="evenodd" />
        <path d={SHAFT} />
        <path d={NIB} fill="currentColor" stroke="none" />
      </g>
    </svg>
  );
}
