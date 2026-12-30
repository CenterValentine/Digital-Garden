"use client";

/** The sheet as a blind: bands that turn closed from the top, and open from the bottom. */

import { GARDEN_SLATS } from "../motion";
import styles from "./GardenLine.module.css";

interface GardenSlatsProps {
  open: boolean;
  landed: boolean;
  still: boolean;
  chargeMs: number;
  fill: string;
}

export function GardenSlats({ open, landed, still, chargeMs, fill }: GardenSlatsProps) {
  const { count, turnMs, staggerMs, closeDelayMs } = GARDEN_SLATS;
  return (
    <div aria-hidden="true" className="absolute inset-0">
      {Array.from({ length: count }, (_, i) => {
        const delay = open ? chargeMs + i * staggerMs : closeDelayMs + (count - 1 - i) * staggerMs;
        return (
          <div
            key={i}
            className="absolute inset-x-0 will-change-transform"
            style={{
              top: `${(i * 100) / count}%`,
              // A pixel of overlap, so no hairline shows between bands at rest.
              height: `calc(${100 / count}% + 1px)`,
              background: fill,
              transformOrigin: "top",
              transform: `perspective(900px) rotateX(${open ? 0 : -90}deg)`,
              transition: still ? "none" : `transform ${turnMs}ms cubic-bezier(0.45, 0, 0.2, 1) ${delay}ms`,
            }}
          >
            {/* Shade while a band is turned away, so it reads against a pale page. */}
            <span
              className={styles.slatShade}
              style={{ opacity: open ? 0 : 1, transition: still ? "none" : `opacity ${turnMs}ms ease-in ${delay}ms` }}
            />
            {/* Each band's lit edge, gone once the blind is shut. */}
            <span className={styles.slatEdge} style={{ opacity: open && landed ? 0 : 1 }} />
          </div>
        );
      })}
    </div>
  );
}
