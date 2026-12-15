"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CHARTER_STEPS } from "./data";
import { usePrefersReducedMotion } from "../use-reduced-motion";
import { useSeenOnce } from "./use-seen";

const STEP_MS = 1600;
const HOLD_MS = 3400;
const REST_MS = 900;

/**
 * The animated charter: "Run now" presses, a coral rail runs down the steps
 * one by one (spinner → ✓), the header reads "done · next run fri", then it
 * rests and loops. `active` is the running step; -1 before the first, and
 * CHARTER_STEPS.length once all are done.
 */
export function CharterRun() {
  const reduced = usePrefersReducedMotion();
  const [ref, seen] = useSeenOnce<HTMLDivElement>(0.72);
  const [active, setActive] = useState(-1);
  const [lap, setLap] = useState(0);
  const rows = useRef<Array<HTMLDivElement | null>>([]);
  const rail = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (reduced || !seen) return;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    timers.push(setTimeout(() => setActive(0), 500));
    for (let i = 1; i <= CHARTER_STEPS.length; i++) timers.push(setTimeout(() => setActive(i), 500 + i * STEP_MS));
    const end = 500 + CHARTER_STEPS.length * STEP_MS + HOLD_MS;
    timers.push(setTimeout(() => setActive(-1), end));
    timers.push(setTimeout(() => setLap((n) => n + 1), end + REST_MS));
    return () => timers.forEach(clearTimeout);
  }, [reduced, seen, lap]);

  // Rail from the first row's middle to the running row's middle.
  useLayoutEffect(() => {
    const r = rail.current;
    const first = rows.current[0];
    if (!r || !first) return;
    const top0 = first.offsetTop + first.offsetHeight / 2;
    const target = rows.current[Math.min(active, CHARTER_STEPS.length - 1)];
    r.style.top = `${top0}px`;
    r.style.opacity = active < 0 ? "0" : "1";
    r.style.height = active < 0 || !target ? "0px" : `${Math.max(0, target.offsetTop + target.offsetHeight / 2 - top0)}px`;
  }, [active]);

  const done = active >= CHARTER_STEPS.length;
  const status = active < 0 ? "" : done ? "done · next run fri" : "running";

  return (
    <div className="tl-charter" ref={ref} data-reveal="" data-charter="">
      <div className="tl-charter-head">
        <span>Charter · weekly review</span>
        <span className="tl-charter-status" data-done={done ? "true" : "false"}>
          {status}
        </span>
      </div>
      <div className="tl-charter-body">
        <span ref={rail} className="tl-rail" aria-hidden="true" />
        {CHARTER_STEPS.map((text, i) => {
          const st = active < 0 ? (reduced ? "done" : "idle") : i < active ? "done" : i === active ? "run" : "idle";
          return (
            <div
              key={text}
              ref={(el) => {
                rows.current[i] = el;
              }}
              className="tl-cstep"
              data-st={reduced ? "static" : st}
            >
              <span className="tl-cnum">0{i + 1}</span>
              <span className="tl-cstep-text">{text}</span>
              <span className="tl-cstat">
                {st === "run" ? (
                  <>
                    <span className="tl-spin" aria-hidden="true" />
                    running
                  </>
                ) : st === "done" && !reduced ? (
                  <span className="tl-green">✓</span>
                ) : null}
              </span>
            </div>
          );
        })}
        <div className="tl-pills tl-charter-actions">
          <span className="tl-pill-btn tl-crun" data-st={active === 0 ? "press" : done ? "done" : ""}>
            Run now
          </span>
          <span className="tl-pill-btn">Every Friday, 4pm</span>
          <span className="tl-pill-btn">Share</span>
        </div>
      </div>
    </div>
  );
}
