"use client";

/**
 * The garden screen. The top bar's line drops over the workspace, uncovering a
 * sheet in the bar's colour with everything on the garden fading in together; once
 * it fills the screen the colour eases to the garden's own (timings: ../motion.ts).
 *
 * The workspace stays mounted beneath it and stops painting once the screen lands
 * (ConditionalNotesLayout reads `covered`). The scene is built on first opening,
 * paused while the screen is up and thrown away after a while unused.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { getSurfaceStyles } from "@/lib/design/system";
import { DEFAULT_CONCEPT_ID, GARDEN_CONCEPTS, preloadGarden } from "../concepts";
import type { GardenJournal, GardenJournalEntry } from "../journal";
import { GARDEN_ARC, GARDEN_PAGE, gardenOpening, LINE_PX, REVEAL_EASE, RISE_EASE, SETTLE_EASE, GARDEN_WEATHER } from "../motion";
import { GardenFog } from "./GardenFog";
import { GardenHaze } from "./GardenHaze";
import { GardenPage } from "./GardenPage";
import { GardenRain } from "./GardenRain";
import { GardenSlats } from "./GardenSlats";
import { fetchGardenSnapshot } from "../snapshot";
import { useGardenStore } from "../state/garden-store";
import type { GardenHandle, GardenSnapshot } from "../types";
import { GardenLine } from "./GardenLine";
import { LabPanel, type Readings } from "./LabPanel";

const SLEEP_MS = 5 * 60_000;

const REDUCED = "(prefers-reduced-motion: reduce)";
function watchReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** What the current picture was drawn from; it is shown only while they match. */
interface Drawn {
  snapshot: GardenSnapshot;
  conceptId: string;
  themeKey: number;
}

export function GardenHost({ canEdit, initialJournal }: { canEdit: boolean; initialJournal: GardenJournal }) {
  const open = useGardenStore((s) => s.open);
  const primed = useGardenStore((s) => s.primed);
  const landed = useGardenStore((s) => s.covered);
  const revealDue = useGardenStore((s) => s.revealDue);
  const opening = gardenOpening(useGardenStore((s) => s.openingId));
  const reducedMotion = useSyncExternalStore(
    watchReducedMotion,
    () => window.matchMedia(REDUCED).matches,
    () => false,
  );
  const [awake, setAwake] = useState(false);
  const [conceptId, setConceptId] = useState(DEFAULT_CONCEPT_ID);
  const [journal, setJournal] = useState(initialJournal);
  const [snapshot, setSnapshot] = useState<GardenSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [themeKey, setThemeKey] = useState(0);
  const [readings, setReadings] = useState<Readings>({});
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const screenRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<GardenHandle | null>(null);

  // First opening builds the scene (adjusting state during render, not in an effect).
  if (open && !awake) setAwake(true);

  useEffect(() => {
    const { setAvailable } = useGardenStore.getState();
    void useGardenStore.persist.rehydrate();
    setAvailable(true);
    // Fetch the 3D code while the page is quiet, so the first click doesn't wait.
    const idle = window.setTimeout(preloadGarden, 2000);
    return () => {
      window.clearTimeout(idle);
      setAvailable(false);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const reduced = window.matchMedia(REDUCED).matches;
    const { openingId, setCovered, setRevealDue } = useGardenStore.getState();
    const { chargeMs, dropMs, revealDelayMs } = gardenOpening(openingId);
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

  // Re-read the folders on each opening; an unchanged garden isn't rebuilt.
  useEffect(() => {
    if (!open && !primed) return;
    const abort = new AbortController();
    fetchGardenSnapshot(abort.signal)
      .then((next) => {
        setError(null);
        setSnapshot((previous) => (JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
      })
      .catch((cause: unknown) => {
        if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn't load your folders");
      });
    return () => abort.abort();
  }, [open, primed]);

  useEffect(() => {
    const observer = new MutationObserver(() => setThemeKey((k) => k + 1));
    observer.observe(document.documentElement, { attributeFilter: ["data-theme", "data-palette"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const stage = stageRef.current;
    const load = GARDEN_CONCEPTS.find((c) => c.id === conceptId)?.load;
    if (!awake || !snapshot || !stage || !load) return;
    let cancelled = false;
    let handle: GardenHandle | null = null;
    // Each mount gets its own element, so a slow one can't draw into its successor.
    const element = document.createElement("div");
    // No fill of its own: the sheet's colour shows through while it changes.
    element.className = "absolute inset-0 text-foreground";
    stage.appendChild(element);
    const started = performance.now();

    const run = async () => {
      // Let the line start moving before any heavy work begins.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const concept = await load();
      if (cancelled) return;
      handle = await concept.mount(element, snapshot, {
        ready: () => {
          if (cancelled) return;
          setReadings({ firstPictureMs: Math.round(performance.now() - started) });
          requestAnimationFrame(() => {
            if (!cancelled) setDrawn({ snapshot, conceptId, themeKey });
          });
        },
        openNote: (id, title) => {
          useGardenStore.getState().close();
          void useWorkspaceStore.getState().requestOpenContent(id, { title });
        },
      });
      if (cancelled) return handle.dispose();
      handleRef.current = handle;
      if (!useGardenStore.getState().open) handle.pause();
    };
    run().catch((cause: unknown) => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : "The garden couldn't draw");
    });

    return () => {
      cancelled = true;
      handleRef.current = null;
      handle?.dispose();
      element.remove();
    };
  }, [awake, snapshot, conceptId, themeKey]);

  useEffect(() => {
    if (open) {
      handleRef.current?.resume();
      const poll = window.setInterval(() => {
        const stats = handleRef.current?.stats?.();
        if (stats) setReadings((r) => ({ ...r, ...stats }));
      }, 500);
      return () => window.clearInterval(poll);
    }
    handleRef.current?.pause();
    if (!awake) return;
    const sleep = window.setTimeout(() => {
      setAwake(false);
      setDrawn(null);
    }, SLEEP_MS);
    return () => window.clearTimeout(sleep);
  }, [open, awake]);

  const save = useCallback(
    async (entry: GardenJournalEntry) => {
      const next: GardenJournal = { ...journal, entries: { ...journal.entries, [conceptId]: entry } };
      const res = await fetch("/api/admin/platform-settings", {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: "garden.journal", value: next }),
      }).catch(() => null);
      if (!res?.ok) {
        toast.error("Couldn't save the journal");
        return;
      }
      setJournal(next);
      toast.success("Journal saved");
    },
    [journal, conceptId],
  );

  // Everything appears together, and only once the picture is drawn. A failure is
  // shown rather than left blank.
  const pictureReady =
    drawn?.snapshot === snapshot && drawn?.conceptId === conceptId && drawn?.themeKey === themeKey;
  const shown = open && revealDue && (pictureReady || error !== null);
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
  const slats = opening.kind === "slats";
  const page = opening.kind === "page";
  const fog = opening.kind === "fog";
  const rain = opening.kind === "rain";
  // Slats and weather happen where they are: the window never travels.
  const inPlace = slats || fog || rain;
  const weather = fog ? GARDEN_WEATHER.fog : rain ? GARDEN_WEATHER.rain : null;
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
  const lineTransform = slats ? up : posed;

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
          {slats ? (
            <GardenSlats open={open} landed={landed} still={reducedMotion} chargeMs={chargeMs} fill={barFill} />
          ) : (
            <div
              aria-hidden="true"
              className="absolute"
              style={{ ...field, background: barFill, opacity: weather && !open ? 0 : 1, transition: veil }}
            />
          )}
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
            <div className="relative min-w-0 flex-1">
              <div ref={stageRef} className="absolute inset-0" />
              {error ? (
                <p role="alert" className="absolute inset-x-0 top-1/2 text-center text-sm">
                  {error}
                </p>
              ) : null}
            </div>
            {awake ? (
              <LabPanel
                conceptId={conceptId}
                onSelect={setConceptId}
                entry={journal.entries[conceptId]}
                canEdit={canEdit}
                onSave={save}
                readings={readings}
              />
            ) : null}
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
      ) : fog ? (
        <GardenFog open={open} still={reducedMotion} dropMs={dropMs} riseMs={riseMs} />
      ) : rain ? (
        <GardenRain open={open} still={reducedMotion} dropMs={dropMs} riseMs={riseMs} />
      ) : (
        <GardenLine
          windowRef={windowRef}
          fill={barFill}
          box={window_}
          opening={opening}
          open={open}
          landed={landed}
          transform={lineTransform}
          travel={slats ? "none" : travel}
          still={reducedMotion}
        />
      )}
    </section>
  );
}
