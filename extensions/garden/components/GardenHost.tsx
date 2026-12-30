"use client";

/**
 * The garden screen: drops from under the top bar over the workspace.
 *
 * The workspace stays mounted beneath it and stops painting once the screen lands
 * (ConditionalNotesLayout reads `covered`). The scene is built on first opening,
 * paused while the screen is up and thrown away after a while unused.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { DEFAULT_CONCEPT_ID, GARDEN_CONCEPTS } from "../concepts";
import type { GardenJournal, GardenJournalEntry } from "../journal";
import { fetchGardenSnapshot } from "../snapshot";
import { useGardenStore } from "../state/garden-store";
import type { GardenHandle, GardenSnapshot } from "../types";
import { LabPanel, type Readings } from "./LabPanel";

const DROP_MS = 450;
const SLEEP_MS = 5 * 60_000;

export function GardenHost({ canEdit, initialJournal }: { canEdit: boolean; initialJournal: GardenJournal }) {
  const open = useGardenStore((s) => s.open);
  const [awake, setAwake] = useState(false);
  const [conceptId, setConceptId] = useState(DEFAULT_CONCEPT_ID);
  const [journal, setJournal] = useState(initialJournal);
  const [snapshot, setSnapshot] = useState<GardenSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [themeKey, setThemeKey] = useState(0);
  const [readings, setReadings] = useState<Readings>({});
  const screenRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<GardenHandle | null>(null);

  // First opening builds the scene (adjusting state during render, not in an effect).
  if (open && !awake) setAwake(true);

  useEffect(() => {
    const { setAvailable } = useGardenStore.getState();
    setAvailable(true);
    return () => setAvailable(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    screenRef.current?.focus({ preventScroll: true });
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const landed = window.setTimeout(() => useGardenStore.getState().setCovered(true), reduced ? 0 : DROP_MS);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      if (target.matches("textarea, input, select")) target.blur();
      else useGardenStore.getState().close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(landed);
      window.removeEventListener("keydown", onKey);
      previous?.focus({ preventScroll: true });
    };
  }, [open]);

  // Re-read the folders on each opening; an unchanged garden isn't rebuilt.
  useEffect(() => {
    if (!open) return;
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
  }, [open]);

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
    element.className = "absolute inset-0 bg-card text-foreground";
    stage.appendChild(element);
    const started = performance.now();

    const run = async () => {
      const concept = await load();
      if (cancelled) return;
      handle = await concept.mount(element, snapshot, {
        ready: () => {
          if (!cancelled) setReadings({ firstPictureMs: Math.round(performance.now() - started) });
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
    const sleep = window.setTimeout(() => setAwake(false), SLEEP_MS);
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

  return (
    <section
      ref={screenRef}
      tabIndex={-1}
      aria-label="Garden"
      inert={!open}
      data-garden-screen={open ? "open" : "closed"}
      className={`fixed inset-x-0 top-[56px] z-[90] flex h-[calc(100dvh-56px)] border-b border-border bg-card text-foreground shadow-xl outline-none transition-[transform,visibility] duration-[450ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
        open ? "visible translate-y-0" : "invisible -translate-y-[101%]"
      }`}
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
    </section>
  );
}
