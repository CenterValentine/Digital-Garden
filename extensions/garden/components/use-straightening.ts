"use client";

/**
 * Draws a bowed lead out to a nearly straight line as it falls, and lets it bow
 * again on the way back. Every part is keyed to how far the line has travelled:
 * the keyframes sit at shares of the way, and each animation is paced like the
 * window's own movement.
 */

import { useLayoutEffect, useRef, type RefObject } from "react";
import { curveAt, GARDEN_STRAIGHTEN, RISE_EASE, type GardenOpening } from "../motion";

export interface StraighteningParts {
  /** The garden's window, whose lower corners carry the curve. */
  window: RefObject<HTMLElement | null>;
  leftLine: RefObject<SVGSVGElement | null>;
  rightLine: RefObject<SVGSVGElement | null>;
  curvedShadow: RefObject<HTMLElement | null>;
  flatShadow: RefObject<HTMLElement | null>;
  /** The box the sparks ride in, and the light inside each, kept from squashing. */
  orbit: RefObject<HTMLElement | null>;
  downLight: RefObject<HTMLElement | null>;
  upLight: RefObject<HTMLElement | null>;
}

const STEPS = 24;

export function useStraightening(opening: GardenOpening, open: boolean, still: boolean, parts: StraighteningParts) {
  const wasOpen = useRef(open);
  const runs = useRef<Animation[]>([]);
  const { id, straighten, arc: radius = 0, chargeMs, dropMs, dropEase, riseMs, riseEase = RISE_EASE } = opening;

  // The window outlives any one design, so another must not inherit this curve.
  useLayoutEffect(() => () => runs.current.forEach((run) => run.cancel()), [id]);

  useLayoutEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (!straighten || still) return;
    const { left, right } = GARDEN_STRAIGHTEN;

    // Where the line is now, and how curved. Both are read, not assumed, so
    // turning back halfway carries straight on from there.
    const win = parts.window.current;
    if (!win) return;
    const down = 1 + new DOMMatrix(getComputedStyle(win).transform).m42 / win.offsetHeight;
    const bent = (line: Element | null) => (line ? new DOMMatrix(getComputedStyle(line).transform).d : 1);
    const offLeft = bent(parts.leftLine.current) - curveAt(down, left);
    const offRight = bent(parts.rightLine.current) - curveAt(down, right);
    runs.current.forEach((run) => run.cancel());
    runs.current = [];

    // Timed from the window's own movement: the browser shortens one that is
    // reversed partway, so the configured length can be wrong.
    const move = win
      .getAnimations()
      .find((run) => run instanceof CSSTransition && run.transitionProperty === "transform");
    const moving = move?.effect?.getTiming();
    const timing: KeyframeAnimationOptions = {
      duration: typeof moving?.duration === "number" ? moving.duration : open ? dropMs : riseMs,
      delay: moving?.delay ?? (open ? chargeMs : 0),
      easing: open ? dropEase : riseEase,
      fill: "both",
    };
    const play = (element: Element | null, frame: (l: number, r: number) => Keyframe) => {
      if (!element) return;
      const frames = Array.from({ length: STEPS + 1 }, (_, i) => {
        const gone = i / STEPS; // the share of this journey travelled
        const way = open ? down + (1 - down) * gone : down * (1 - gone);
        // Any mismatch at the start melts away over the journey.
        return {
          offset: gone,
          ...frame(curveAt(way, left) + offLeft * (1 - gone), curveAt(way, right) + offRight * (1 - gone)),
        };
      });
      runs.current.push(element.animate(frames, timing));
    };
    const curved = (l: number) => (l - left) / (1 - left);
    const corner = (k: number) => `50% ${(radius * k).toFixed(3)}dvh`;

    play(parts.window.current, (l, r) => ({ borderBottomLeftRadius: corner(l), borderBottomRightRadius: corner(r) }));
    play(parts.leftLine.current, (l) => ({ transform: `scaleY(${l.toFixed(4)})` }));
    play(parts.rightLine.current, (_, r) => ({ transform: `scaleY(${r.toFixed(4)})` }));
    play(parts.curvedShadow.current, (l) => ({ opacity: curved(l) }));
    play(parts.flatShadow.current, (l) => ({ opacity: 1 - curved(l) }));
    play(parts.orbit.current, (l, r) => ({ transform: `scaleY(${((l + r) / 2).toFixed(4)})` }));
    for (const light of [parts.downLight.current, parts.upLight.current]) {
      play(light, (l, r) => ({ transform: `scaleY(${(2 / (l + r)).toFixed(4)})` }));
    }

    // A movement reversed partway can start a frame apart from these; line them up.
    const mine = runs.current;
    move?.ready.then(
      () => {
        if (runs.current !== mine) return;
        // Setting a start on a cancelled animation would bring it back.
        for (const run of mine) if (run.playState !== "idle") run.startTime = move.startTime;
      },
      () => {}, // the movement was itself replaced
    );
  }, [open, still, straighten, radius, chargeMs, dropMs, dropEase, riseMs, riseEase, parts]);
}
