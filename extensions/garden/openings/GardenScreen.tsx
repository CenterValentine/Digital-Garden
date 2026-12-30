"use client";

/**
 * The screen the garden arrives on, and every way it can arrive and leave (the
 * user's choice: Settings → Garden Canvas). It knows nothing about what it shows.
 *
 * Once it covers the workspace it says so, and the workspace underneath stops
 * painting (ConditionalNotesLayout reads `covered`).
 */

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { getSurfaceStyles } from "@/lib/design/system";
import { useSettingsStore } from "@/state/settings-store";
import { useGardenStore } from "../state/garden-store";
import { GardenFog } from "./GardenFog";
import { GardenHaze } from "./GardenHaze";
import { GardenLine } from "./GardenLine";
import { GardenPage } from "./GardenPage";
import { GardenRain } from "./GardenRain";
import {
  GARDEN_ARC,
  GARDEN_PAGE,
  GARDEN_WEATHER,
  gardenOpening,
  LINE_PX,
  REVEAL_EASE,
  RISE_EASE,
  SETTLE_EASE,
} from "./presets";
import { useGardenOpening } from "./use-garden-opening";

const REDUCED = "(prefers-reduced-motion: reduce)";
function watchReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

interface GardenScreenProps {
  /** There is something to show (a picture, or why not), so it may fade in. */
  ready: boolean;
  children: ReactNode;
}

export function GardenScreen({ ready, children }: GardenScreenProps) {
  const open = useGardenStore((s) => s.open);
  const landed = useGardenStore((s) => s.covered);
  const revealDue = useGardenStore((s) => s.revealDue);
  const opening = useGardenOpening();
  const reducedMotion = useSyncExternalStore(
    watchReducedMotion,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
  const screenRef = useRef<HTMLElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const reduced = window.matchMedia(REDUCED).matches;
    const { setCovered, setRevealDue } = useGardenStore.getState();
    const { chargeMs, dropMs, revealDelayMs } = gardenOpening(useSettingsStore.getState().gardenCanvas?.opening);
    const reveal = window.setTimeout(setRevealDue, reduced ? 0 : revealDelayMs);
    const landing = window.setTimeout(() => setCovered(true), reduced ? 0 : chargeMs + dropMs);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      if (target.matches("textarea, input, select")) target.blur();
      else useGardenStore.getState().close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(reveal);
      window.clearTimeout(landing);
      window.removeEventListener("keydown", onKey);
      previous?.focus({ preventScroll: true });
    };
  }, [open]);

  // Focus waits for the landing: a screen still invisible can't take it.
  useEffect(() => {
    if (landed) screenRef.current?.focus({ preventScroll: true });
  }, [landed]);

  const shown = open && revealDue && ready;
  const settled = open && landed;

  const { chargeMs, dropMs, dropEase, riseMs, riseEase = RISE_EASE, concealMs, revealMs, settleMs } = opening;
  const travel = reducedMotion
    ? "none"
    : open
      ? `transform ${dropMs}ms ${dropEase} ${chargeMs}ms`
      : `transform ${riseMs}ms ${riseEase}`;
  const up = `translateY(calc(-100% + ${LINE_PX}px))`;
  const down = `translateY(calc(100% - ${LINE_PX}px))`;
  // A curved lead needs a window wider and taller than the screen. It comes to
  // rest with the curve just below the screen, its two ends at the bottom corners.
  const sag = opening.arc ? GARDEN_ARC.sag(opening.arc) : "0px";
  const span = opening.arc ? GARDEN_ARC.width : 1;
  const sides = `${((1 - span) / 2) * 100}%`;
  const window_ = { top: 0, left: sides, right: sides, bottom: `calc(-1 * ${sag})` };
  const screenBox = {
    top: 0,
    left: `${((span - 1) / 2 / span) * 100}%`,
    width: `${100 / span}%`,
    height: `calc(100% - ${sag})`,
  };
  const corner = opening.arc ? `50% ${opening.arc}dvh` : undefined;
  // The top bar's colour: its glass tint over the page.
  const barTint = getSurfaceStyles("glass-0").background;
  const barFill = `linear-gradient(${barTint}, ${barTint}), var(--background)`;
  const unfold = opening.kind === "unfold";
  const page = opening.kind === "page";
  const weather =
    opening.kind === "fog" || opening.kind === "rain" || opening.kind === "blur" ? GARDEN_WEATHER[opening.kind] : null;
  // Weather happens where it is: the window never travels.
  const inPlace = weather !== null;
  // In weather the sheet has no edge to travel: it thickens, and thins, in place.
  const [from, to] = weather ? (open ? weather.sheetIn : weather.sheetOut) : [0, 0];
  const whole = open ? dropMs : riseMs;
  const veil =
    weather && !reducedMotion ? `opacity ${whole * (to - from)}ms ease-in-out ${whole * from}ms` : "none";
  const hinge = (angle: number) => `perspective(1800px) rotateX(${angle}deg)`;
  const fold = open ? GARDEN_PAGE.turned : GARDEN_PAGE.flat;
  const posed = page
    ? `rotate(${GARDEN_PAGE.angle}deg) translateX(${fold})`
    : unfold
      ? hinge(open ? 0 : -90)
      : open
        ? "translateY(0)"
        : up;
  // What's inside the window makes the opposite move, so it holds still.
  const countered = page
    ? `translateX(calc(-1 * ${fold})) rotate(${-GARDEN_PAGE.angle}deg)`
    : open || opening.kind
      ? "none"
      : down;
  const origin = page ? "0 50%" : "top";
  // A turning page needs a window of its own: leaning, hinged on the bottom right
  // corner of the screen, and long enough to sweep across all of it.
  const pageFrame = {
    left: "100%",
    top: `calc(${GARDEN_PAGE.screenH} - ${GARDEN_PAGE.reach})`,
    width: GARDEN_PAGE.travel,
    height: `calc(${GARDEN_PAGE.reach} * 2)`,
  };
  const windowBox = page ? pageFrame : window_;
  const inner = page
    ? {
        left: "-100vw",
        top: `calc(${GARDEN_PAGE.reach} - ${GARDEN_PAGE.screenH})`,
        width: "100vw",
        height: GARDEN_PAGE.screenH,
      }
    : screenBox;
  const field = page ? inner : { inset: 0 };
  const surfaceTransform = inPlace ? "none" : posed;

  return (
    <section
      ref={screenRef}
      tabIndex={-1}
      aria-label="Garden"
      inert={!open}
      data-garden-screen={open ? "open" : "closed"}
      className="fixed inset-x-0 top-[56px] z-[90] h-[calc(100dvh-56px)] overflow-hidden text-foreground outline-none"
      style={{
        visibility: open ? "visible" : "hidden",
        // Stay visible until the line is back up.
        transition: open || reducedMotion ? "none" : `visibility 0s linear ${riseMs}ms`,
      }}
    >
      {weather ? (
        <GardenHaze
          open={open}
          still={reducedMotion}
          dropMs={dropMs}
          riseMs={riseMs}
          blurBy={weather.blurBy}
          sheetIn={weather.sheetIn}
          sheetOut={weather.sheetOut}
        />
      ) : null}
      {/* A window that drops from the bar; the line below travels with its lower edge. */}
      <div
        ref={windowRef}
        data-garden-surface
        className="absolute overflow-hidden will-change-transform"
        style={{
          ...windowBox,
          borderBottomLeftRadius: corner,
          borderBottomRightRadius: corner,
          transform: surfaceTransform,
          transformOrigin: origin,
          transition: inPlace ? "none" : travel,
        }}
      >
        {/* Moves the opposite way by the same amount, so what's inside holds still
            and the window uncovers it. */}
        <div
          className="absolute inset-0 will-change-transform"
          style={{ transform: countered, transformOrigin: origin, transition: opening.kind && !page ? "none" : travel }}
        >
          <div
            aria-hidden="true"
            className="absolute"
            style={{ ...field, background: barFill, opacity: weather && !open ? 0 : 1, transition: veil }}
          />
          {/* The garden's own colour, eased in once the sheet has landed. */}
          <div
            aria-hidden="true"
            data-garden-paper
            className="absolute bg-card"
            style={{
              ...field,
              opacity: settled ? 1 : 0,
              transition: `opacity ${settled ? settleMs : concealMs}ms ${SETTLE_EASE}`,
            }}
          />
          <div
            data-garden-content
            className="absolute flex pb-px"
            style={{
              ...inner,
              opacity: shown ? 1 : 0,
              transition: shown ? `opacity ${revealMs}ms ${REVEAL_EASE}` : `opacity ${concealMs}ms ease-in`,
            }}
          >
            {children}
          </div>
          {/* A panel facing the floor is in shade until it swings round. */}
          {unfold ? (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-black"
              style={{ opacity: open ? 0 : 0.18, transition: travel.replace("transform", "opacity") }}
            />
          ) : null}
        </div>
      </div>
      {page ? (
        <GardenPage
          box={pageFrame}
          transform={posed}
          travel={travel}
          opening={opening}
          open={open}
          landed={landed}
          still={reducedMotion}
        />
      ) : weather ? (
        <>
          {opening.kind === "fog" ? <GardenFog open={open} still={reducedMotion} dropMs={dropMs} riseMs={riseMs} /> : null}
          {opening.kind === "rain" ? <GardenRain open={open} still={reducedMotion} dropMs={dropMs} riseMs={riseMs} /> : null}
        </>
      ) : (
        <GardenLine
          windowRef={windowRef}
          fill={barFill}
          box={window_}
          opening={opening}
          open={open}
          landed={landed}
          transform={posed}
          travel={travel}
          still={reducedMotion}
        />
      )}
    </section>
  );
}
