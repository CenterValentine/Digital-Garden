"use client";

/**
 * Ask mode in the Research tab (RESEARCH-READER-PLAN.md §8). When the box
 * holds a question, a line under it offers to research it: search the scope,
 * read the best sources, write a short cited brief into the tree. Runs show
 * here with their progress while they work (they continue if the tab
 * closes) and open their brief when done.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleStop, FileText, Loader2, MessageCircleQuestion, RotateCcw, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { getSurfaceStyles } from "@/lib/design/system";
import { registerPollingTask } from "@/lib/core/polling/scheduler";
import { syncTreeQuietly } from "@/lib/features/content/tree-optimistic";
import { useContentStore } from "@/state/content-store";
import { create } from "zustand";
import { researchApi, type ResearchRunDto } from "../../lib/research-api";
import { currentAddTarget } from "../../lib/use-research";
import { useResearchStore } from "../../state/research-store";
import { ASK_STAGES, askStage, formatRunDuration, type AskStage } from "@/lib/domain/research/ask-core";
import { ACTION, BTN_2, TEXT_2, TEXT_3 } from "./work-labels";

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

function openBrief(noteId: string) {
  useContentStore.getState().setSelectedContentId(noteId, { contentType: "note", pin: true });
}

/**
 * The result of a long job: it stays 30 s (the app's default 5 s is for "Saved"
 * toasts — you may have looked away for a few minutes) and speaks the run
 * card's language: solid surface, check disc, the question, the count, one
 * filled action.
 */
function notifyBriefReady(run: ResearchRunDto, noteId: string) {
  const cited = run.result?.cited?.length ?? 0;
  toast.custom(
    (id) => (
      <div
        role="status"
        className="flex w-[min(92vw,360px)] items-start gap-3 rounded-xl border border-foreground/20 bg-background px-3.5 py-3 text-foreground shadow-lg dark:bg-[color-mix(in_srgb,var(--background)_50%,black)]"
      >
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-emerald-500/15">
          <CheckCircle2 className="h-5 w-5 text-emerald-700 dark:text-emerald-300" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[13px] font-semibold leading-tight">Your brief is ready</p>
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => toast.dismiss(id)}
              className={`-mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${TEXT_2} transition-colors hover:bg-foreground/10 hover:text-foreground`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className={`mt-1 line-clamp-2 text-xs leading-snug ${TEXT_2}`}>{run.question}</p>
          <div className="mt-2.5 flex items-center justify-between gap-3">
            <span className={`text-[11px] ${TEXT_3}`}>
              {cited} source{cited === 1 ? "" : "s"} cited
            </span>
            <button
              type="button"
              onClick={() => {
                openBrief(noteId);
                toast.dismiss(id);
              }}
              className={`${ACTION} inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium`}
            >
              <FileText className="h-3.5 w-3.5" /> Open brief
            </button>
          </div>
        </div>
      </div>
    ),
    { duration: 30_000 }
  );
}

/** Four segments, one per stage; the one in flight fills as far as the server says, or breathes. */
function StageBar({ stage }: { stage: AskStage }) {
  return (
    <div
      role="progressbar"
      aria-label="Research progress"
      aria-valuemin={0}
      aria-valuemax={ASK_STAGES.length}
      aria-valuenow={Math.max(stage.index, 0)}
      className="flex items-center gap-1.5"
    >
      {ASK_STAGES.map((name, index) => {
        const finished = stage.index > index;
        const current = stage.index === index;
        const width = finished ? 100 : current ? Math.round((stage.fraction ?? 0.5) * 100) : 0;
        return (
          <span key={name} title={name} className="h-1.5 flex-1 overflow-hidden rounded-full bg-foreground/15">
            <span
              className={`block h-full rounded-full bg-emerald-600 transition-[width] duration-500 dark:bg-emerald-400 ${
                current && stage.fraction === null ? "motion-safe:animate-pulse" : ""
              }`}
              style={{ width: `${width}%` }}
            />
          </span>
        );
      })}
    </div>
  );
}

export function AskPrompt({ question }: { question: string }) {
  const scope = useResearchStore((state) => state.scope);
  const upsert = useAskRuns((state) => state.upsert);
  const [busy, setBusy] = useState(false);
  return (
    <div
      style={{ background: glass1.background, border: glass1.border }}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-3 py-2"
    >
      <MessageCircleQuestion className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
      <p className={`min-w-0 flex-1 basis-52 text-xs leading-snug ${TEXT_2}`}>
        <span className="font-medium text-foreground">Looks like a question.</span> Search, read the best sources and write a short
        cited brief — a few minutes.
      </p>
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
        className={`${ACTION} inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 text-xs font-medium disabled:opacity-60`}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
        Ask
      </button>
    </div>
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
  const scope = useResearchStore((state) => state.scope);
  const [retrying, setRetrying] = useState<string | null>(null);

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
            notifyBriefReady(next, noteId);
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
        const stage = askStage(run.progress);
        const took =
          run.finishedAt && run.createdAt ? formatRunDuration(new Date(run.finishedAt).getTime() - new Date(run.createdAt).getTime()) : null;
        const cited = run.result?.cited?.length ?? 0;
        const line =
          run.status === "done"
            ? `Brief written — ${cited} source${cited === 1 ? "" : "s"} cited${took ? ` · ${took}` : ""}`
            : run.status === "failed"
              ? run.error ?? "Failed"
              : run.status === "cancelled"
                ? "Stopped"
                : stage.caption;
        const iconBtn = `inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${TEXT_2} transition-colors hover:bg-foreground/10 hover:text-foreground`;
        return (
          <div key={run.id} style={{ background: glass1.background, border: glass1.border }} className="rounded-xl px-3.5 py-2.5 text-xs">
            {/* One centred row: status icon · question and status · actions. */}
            <div className="flex items-center gap-3">
              {active(run) ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-700 dark:text-emerald-300" />
              ) : run.status === "done" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
              ) : run.status === "failed" ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
              ) : (
                <CircleStop className={`h-4 w-4 shrink-0 ${TEXT_2}`} />
              )}
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground">{run.question}</p>
                <p className={`mt-0.5 truncate text-xs ${TEXT_2}`} title={line}>
                  {line}
                </p>
              </div>
              {run.status === "done" && run.result?.noteContentId && (
                <button
                  type="button"
                  onClick={() => openBrief(run.result!.noteContentId!)}
                  className={`${ACTION} inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-medium`}
                >
                  <FileText className="h-3.5 w-3.5" /> Open brief
                </button>
              )}
              {(run.status === "failed" || run.status === "cancelled") && (
                <button
                  type="button"
                  disabled={retrying === run.id}
                  onClick={async () => {
                    setRetrying(run.id);
                    try {
                      upsert(await researchApi.ask(run.question, run.scopeId ?? scope, currentAddTarget().parentId));
                      hide(run.id);
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : "Couldn't start");
                    } finally {
                      setRetrying(null);
                    }
                  }}
                  className={BTN_2}
                >
                  {retrying === run.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                  Try again
                </button>
              )}
              {active(run) ? (
                <button type="button" title="Stop" aria-label="Stop" onClick={async () => upsert(await researchApi.cancelRun(run.id))} className={iconBtn}>
                  <CircleStop className="h-4 w-4" />
                </button>
              ) : (
                <button type="button" title="Dismiss" aria-label="Dismiss" onClick={() => hide(run.id)} className={iconBtn}>
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            {/* Progress sits under the text, aligned with it (icon 16 px + gap 12 px). */}
            {active(run) && (
              <div className="mt-2.5 pl-7">
                <StageBar stage={stage} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
