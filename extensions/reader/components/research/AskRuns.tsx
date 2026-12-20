"use client";

/**
 * Ask mode in the Research tab (RESEARCH-READER-PLAN.md §8). When the box
 * holds a question, a line under it offers to research it: search the scope,
 * read the best sources, write a short cited brief into the tree. Runs show
 * here with their progress while they work (they continue if the tab
 * closes) and open their brief when done.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { CircleStop, FileText, Loader2, MessageCircleQuestion, X } from "lucide-react";
import { toast } from "sonner";
import { getSurfaceStyles } from "@/lib/design/system";
import { registerPollingTask } from "@/lib/core/polling/scheduler";
import { syncTreeQuietly } from "@/lib/features/content/tree-optimistic";
import { useContentStore } from "@/state/content-store";
import { create } from "zustand";
import { researchApi, type ResearchRunDto } from "../../lib/research-api";
import { currentAddTarget } from "../../lib/use-research";
import { useResearchStore } from "../../state/research-store";

const glass1 = getSurfaceStyles("glass-1");

interface AskState {
  runs: ResearchRunDto[];
  hidden: string[];
  loaded: boolean;
  setRuns: (runs: ResearchRunDto[]) => void;
  upsert: (run: ResearchRunDto) => void;
  hide: (id: string) => void;
}

const useAskRuns = create<AskState>()((set) => ({
  runs: [],
  hidden: [],
  loaded: false,
  setRuns: (runs) => set({ runs, loaded: true }),
  upsert: (run) => set((state) => ({ runs: [run, ...state.runs.filter((other) => other.id !== run.id)] })),
  hide: (id) => set((state) => ({ hidden: [...state.hidden, id] })),
}));

const active = (run: ResearchRunDto) => run.status === "queued" || run.status === "running";

export function AskPrompt({ question }: { question: string }) {
  const scope = useResearchStore((state) => state.scope);
  const upsert = useAskRuns((state) => state.upsert);
  const [busy, setBusy] = useState(false);
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
      <MessageCircleQuestion className="h-3.5 w-3.5 text-primary" />
      Looks like a question.
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            upsert(await researchApi.ask(question, scope, currentAddTarget().parentId));
          } catch (error) {
            toast.error(error instanceof Error ? error.message : "Couldn't start");
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-medium text-primary hover:bg-primary/15 disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
        Ask
      </button>
      — search, read the best sources and write a short cited brief (a few minutes).
    </p>
  );
}

export function AskRuns() {
  const runs = useAskRuns((state) => state.runs);
  const hidden = useAskRuns((state) => state.hidden);
  const loaded = useAskRuns((state) => state.loaded);
  const setRuns = useAskRuns((state) => state.setRuns);
  const upsert = useAskRuns((state) => state.upsert);
  const hide = useAskRuns((state) => state.hide);
  const finishedRef = useRef(new Set<string>());

  useEffect(() => {
    if (loaded) return;
    void researchApi
      .runs()
      .then((result) => {
        // Finished before this visit: shown, but no "ready" toast.
        for (const run of result.runs) if (!active(run)) finishedRef.current.add(run.id);
        setRuns(result.runs);
      })
      .catch(() => setRuns([]));
  }, [loaded, setRuns]);

  const poll = useCallback(async () => {
    for (const run of useAskRuns.getState().runs.filter(active)) {
      try {
        const next = await researchApi.run(run.id);
        upsert(next);
        if (!active(next) && !finishedRef.current.has(next.id)) {
          finishedRef.current.add(next.id);
          if (next.status === "done" && next.result?.noteContentId) {
            syncTreeQuietly();
            const noteId = next.result.noteContentId;
            toast.success("Your brief is ready", {
              description: next.question,
              action: { label: "Open", onClick: () => useContentStore.getState().setSelectedContentId(noteId, { contentType: "note", pin: true }) },
            });
          }
        }
      } catch {
        // try again next tick
      }
    }
  }, [upsert]);

  const anyActive = runs.some(active);
  useEffect(() => {
    if (!anyActive) return;
    // The shared scheduler: no ticks while the tab is hidden (the run keeps
    // going on the server), and a catch-up as soon as it's visible again.
    // keepAliveWhile: someone watching a progress card without touching the
    // mouse is at their most attentive, so idle must not freeze it (the same
    // rule as Studio's runs panel). It goes quiet the moment the run ends.
    const unregister = registerPollingTask({
      id: "research-ask-runs",
      intervalMs: 2_500,
      keepAliveWhile: () => useAskRuns.getState().runs.some(active),
      run: poll,
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unregister();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [anyActive, poll]);

  // The server lists what's working and what finished in the last day.
  const shown = runs.filter((run) => !hidden.includes(run.id)).slice(0, 4);
  if (!shown.length) return null;

  return (
    <div className="mb-3 space-y-2">
      {shown.map((run) => {
        const last = run.progress[run.progress.length - 1];
        return (
          <div key={run.id} style={{ background: glass1.background, border: glass1.border }} className="rounded-lg px-3 py-2 text-xs">
            <div className="flex items-start gap-2">
              {active(run) ? <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-primary" /> : <MessageCircleQuestion className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 font-medium">{run.question}</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {run.status === "done"
                    ? `Brief written — ${run.result?.cited?.length ?? 0} sources cited`
                    : run.status === "failed"
                      ? run.error ?? "Failed"
                      : run.status === "cancelled"
                        ? "Stopped"
                        : `${last?.label ?? "Starting"}${last?.detail ? ` — ${last.detail}` : ""}`}
                </p>
              </div>
              {run.status === "done" && run.result?.noteContentId && (
                <button
                  type="button"
                  onClick={() => useContentStore.getState().setSelectedContentId(run.result!.noteContentId!, { contentType: "note", pin: true })}
                  className="inline-flex shrink-0 items-center gap-1 rounded bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground"
                >
                  <FileText className="h-3 w-3" /> Open brief
                </button>
              )}
              {active(run) ? (
                <button
                  type="button"
                  title="Stop"
                  onClick={async () => upsert(await researchApi.cancelRun(run.id))}
                  className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
                >
                  <CircleStop className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button type="button" title="Dismiss" onClick={() => hide(run.id)} className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground">
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
