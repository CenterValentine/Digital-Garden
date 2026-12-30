"use client";

/**
 * What the garden shows: the user's folders, the idea drawing them and its journal.
 * How it arrives on screen is ../openings.
 *
 * The workspace stays mounted beneath it. The scene is built on first opening,
 * paused while the screen is up and thrown away after a while unused.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { DEFAULT_CONCEPT_ID, GARDEN_CONCEPTS, preloadGarden } from "../concepts";
import type { GardenJournal, GardenJournalEntry } from "../journal";
import { GardenScreen } from "../openings/GardenScreen";
import { fetchGardenSnapshot } from "../snapshot";
import { useGardenStore } from "../state/garden-store";
import type { GardenHandle, GardenSnapshot } from "../types";
import { LabPanel, type Readings } from "./LabPanel";

const SLEEP_MS = 5 * 60_000;

/** What the current picture was drawn from; it is shown only while they match. */
interface Drawn {
  snapshot: GardenSnapshot;
  conceptId: string;
  themeKey: number;
}

export function GardenHost({ canEdit, initialJournal }: { canEdit: boolean; initialJournal: GardenJournal }) {
  const open = useGardenStore((s) => s.open);
  const primed = useGardenStore((s) => s.primed);
  const [awake, setAwake] = useState(false);
  const [conceptId, setConceptId] = useState(DEFAULT_CONCEPT_ID);
  const [journal, setJournal] = useState(initialJournal);
  const [snapshot, setSnapshot] = useState<GardenSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [themeKey, setThemeKey] = useState(0);
  const [readings, setReadings] = useState<Readings>({});
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<GardenHandle | null>(null);

  // First opening builds the scene (adjusting state during render, not in an effect).
  if (open && !awake) setAwake(true);

  useEffect(() => {
    const { setAvailable } = useGardenStore.getState();
    setAvailable(true);
    // Fetch the 3D code while the page is quiet, so the first click doesn't wait.
    const idle = window.setTimeout(preloadGarden, 2000);
    return () => {
      window.clearTimeout(idle);
      setAvailable(false);
    };
  }, []);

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

  return (
    <GardenScreen ready={pictureReady || error !== null}>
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
    </GardenScreen>
  );
}
