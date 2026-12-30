/**
 * The flourish: Scribe's signature line. It draws while Scribe works, stays
 * under a finished reply, and is left off while Scribe waits for a yes. Under
 * the name in the header it writes once as Scribe opens.
 */

import { cn } from "@/lib/core/utils";
import styles from "./scribe.module.css";

const LOOPS =
  "M6 20C14 6 24 8 19 17C14 26 26 24 32 17C40 8 46 9 43 17C39 25 50 24 56 17C64 8 70 9 67 17C63 25 76 23 90 18";
const WITH_TAIL = `${LOOPS}C110 11 132 24 154 12`;

/** `stroke` is in viewBox units, chosen so the drawn line is the same weight. */
const SIZES = {
  title: { width: 72, height: 21, viewBox: "0 0 96 28", d: LOOPS, stroke: 2, offsets: [0] },
  entry: { width: 85, height: 25, viewBox: "0 0 96 28", d: LOOPS, stroke: 1.7, offsets: [0] },
  // Five fine strokes side by side read as one broad nib.
  hero: { width: 300, height: 53, viewBox: "0 0 160 28", d: WITH_TAIL, stroke: 0.8, offsets: [-0.69, -0.35, 0, 0.35, 0.69] },
} as const;

export function ScribeFlourish({
  size = "entry",
  writing = false,
  writeOnce = false,
  className,
}: {
  size?: keyof typeof SIZES;
  writing?: boolean;
  /** Writes itself a single time when it appears, in step with the mark. */
  writeOnce?: boolean;
  className?: string;
}) {
  const shape = SIZES[size];
  return (
    <svg
      aria-hidden
      width={shape.width}
      height={shape.height}
      viewBox={shape.viewBox}
      overflow="visible"
      fill="none"
      stroke="currentColor"
      strokeWidth={shape.stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("max-w-full shrink-0", writing && styles.drawing, writeOnce && styles.writeOnce, className)}
    >
      {shape.offsets.map((offset) => (
        <path key={offset} d={shape.d} pathLength={1} transform={`translate(${offset} ${-offset})`} />
      ))}
    </svg>
  );
}
