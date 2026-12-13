"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loader2, Play, RotateCw, Sparkles, X } from "lucide-react";
import { toast } from "sonner";

import { registerPollingTask } from "@/lib/core/polling/scheduler";

/**
 * Content viewer for a native "n8n Flow" — authored in n8n's own editor
 * (hybrid model). DG owns the run history + inbox gates; authoring is n8n's
 * editor in a frame on `n8n.<the page's own garden domain>`, entered through
 * the gate Worker with a 60-second ticket (N8N-FOR-USERS-PLAN.md §0).
 * Members are signed into their own n8n account automatically; the owner signs
 * in once with their n8n password. Pop out opens the same entry in a full tab.
 */

/** How long the frame may take before the fallback card offers Pop out. */
const FRAME_TIMEOUT_MS = 15_000;

/**
 * How often an open editor checks for an assistant's edit. n8n tells an open
 * editor about saves made in the editor only, never about API (MCP) edits, so
 * without this the user learns of one when n8n refuses their next save.
 */
const AGENT_EDIT_POLL_MS = 15_000;

/** The last assistant edit this viewer has seen vs the newest one, per flow. */
interface AgentEditState {
  contentId: string;
  seen: string | null;
  latest: string | null;
}

type FrameState =
  | { phase: "ticket" }
  | { phase: "loading"; src: string; managed: boolean }
  | { phase: "ready"; src: string; managed: boolean }
  | { phase: "failed"; message: string; canRetry: boolean };

function workflowPath(editorUrl: string): string {
  try {
    return new URL(editorUrl).pathname || "/home/workflows";
  } catch {
    return "/home/workflows";
  }
}
export function N8nFlowView({
  contentId,
  title,
  editorUrl,
}: {
  contentId: string;
  title: string;
  editorUrl: string;
}) {
  const [running, setRunning] = useState(false);
  const [frame, setFrame] = useState<FrameState>({ phase: "ticket" });
  const [attempt, setAttempt] = useState(0);
  const [agentEdit, setAgentEdit] = useState<AgentEditState | null>(null);
  const next = workflowPath(editorUrl);
  const popOutHref = `/n8n/enter?next=${encodeURIComponent(next)}`;
  const editorShowing = frame.phase === "ready";

  // The first answer is the baseline; a later, different stamp is a new edit.
  const checkAgentEdit = useCallback(async () => {
    try {
      const res = await fetch(`/api/workflows/n8n/agent-edit?contentId=${encodeURIComponent(contentId)}`, { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json().catch(() => ({}))) as { stamp?: { at?: unknown } | null };
      const at = typeof json.stamp?.at === "string" ? json.stamp.at : null;
      setAgentEdit((s) => (s && s.contentId === contentId ? { ...s, latest: at } : { contentId, seen: at, latest: at }));
    } catch {
      // Offline or signed out: the next tick tries again.
    }
  }, [contentId]);

  useEffect(() => {
    void checkAgentEdit();
  }, [checkAgentEdit]);

  // Only while the editor is on screen (the task unregisters otherwise), and
  // kept alive while idle: someone editing INSIDE the frame looks idle to this
  // page, and they are exactly who must hear about the edit before they save.
  useEffect(() => {
    if (!editorShowing) return;
    return registerPollingTask({
      id: `n8n-flow-agent-edit:${contentId}`,
      intervalMs: AGENT_EDIT_POLL_MS,
      keepAliveWhile: () => true,
      run: checkAgentEdit,
    });
  }, [editorShowing, contentId, checkAgentEdit]);

  const pendingAgentEdit =
    agentEdit && agentEdit.contentId === contentId && agentEdit.latest && agentEdit.latest !== agentEdit.seen
      ? agentEdit.latest
      : null;
  const acknowledgeAgentEdit = useCallback(() => {
    setAgentEdit((s) => (s ? { ...s, seen: s.latest } : s));
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/workflows/n8n/ticket", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ next }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          enterUrl?: string;
          managed?: boolean;
          error?: { code?: string; message?: string };
        };
        if (cancelled) return;
        if (res.ok && json.enterUrl) {
          setFrame({ phase: "loading", src: json.enterUrl, managed: Boolean(json.managed) });
          return;
        }
        if (json.error?.code === "NO_FRAME_HOST") {
          // Local dev and preview hosts have no gate: show the editor directly.
          setFrame({ phase: "loading", src: editorUrl, managed: false });
          return;
        }
        setFrame({
          phase: "failed",
          message: json.error?.message || "The workflow editor could not be opened.",
          canRetry: res.status !== 403,
        });
      } catch {
        if (!cancelled) {
          setFrame({ phase: "failed", message: "The workflow editor could not be reached.", canRetry: true });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt, editorUrl, next]);

  // A frame that never finishes loading (blocked, offline n8n) gets the fallback card.
  useEffect(() => {
    if (frame.phase !== "loading") return;
    const timer = setTimeout(() => {
      setFrame({
        phase: "failed",
        message:
          "The editor is taking too long to open here. If it keeps happening, contact the garden's admin.",
        canRetry: true,
      });
    }, FRAME_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [frame]);

  const retry = useCallback(() => {
    setFrame({ phase: "ticket" });
    setAttempt((n) => n + 1);
  }, []);

  // A reload needs a fresh ticket: the frame's address holds a spent one.
  const reloadForAgentEdit = useCallback(() => {
    acknowledgeAgentEdit();
    retry();
  }, [acknowledgeAgentEdit, retry]);

  const handleRun = useCallback(async () => {
    setRunning(true);
    try {
      const res = await fetch(`/api/workflows/content/${contentId}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: {} }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to start run");
      }
      toast.success("Run started — watch it in the Workflows panel");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to start run");
    } finally {
      setRunning(false);
    }
  }, [contentId]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-black/10 bg-white/90 px-4 py-2 backdrop-blur dark:border-white/10 dark:bg-gray-950/90">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#ea4b71]/10 text-[#ea4b71]">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden>
              <circle cx="6" cy="12" r="2.4" />
              <circle cx="18" cy="6" r="2.4" />
              <circle cx="18" cy="18" r="2.4" />
              <path d="M8 12 L16 6 M8 12 L16 18" stroke="currentColor" strokeWidth="1.6" fill="none" />
            </svg>
          </span>
          <span className="truncate text-sm font-medium">{title}</span>
          <span className="shrink-0 rounded-full bg-[#ea4b71]/10 px-2 py-0.5 text-xs text-[#ea4b71]">
            n8n
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleRun}
            disabled={running}
            className="inline-flex items-center gap-1.5 rounded-md border border-black/10 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-black/5 disabled:opacity-50 dark:border-white/10 dark:hover:bg-white/10"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Run
          </button>
          <a
            href={popOutHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md border border-black/10 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/10"
            title="Open the n8n editor in a full tab"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Pop out
          </a>
        </div>
      </div>

      {pendingAgentEdit && (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-amber-300/60 bg-amber-50 px-4 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/60 dark:text-amber-100"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            Your assistant changed this flow at{" "}
            {new Date(pendingAgentEdit).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Reload to see
            it — n8n won&apos;t save changes made before the reload.
          </span>
          <button
            type="button"
            onClick={reloadForAgentEdit}
            className="inline-flex shrink-0 items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
          >
            <RotateCw className="h-3 w-3" />
            Reload
          </button>
          <button
            type="button"
            onClick={acknowledgeAgentEdit}
            aria-label="Dismiss"
            className="shrink-0 rounded p-1 hover:bg-amber-200/60 dark:hover:bg-amber-800/60"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <div className="relative flex-1">
        {(frame.phase === "loading" || frame.phase === "ready") && (
          <iframe
            key={frame.src}
            src={frame.src}
            title={`n8n editor — ${title}`}
            className="absolute inset-0 h-full w-full border-0"
            allow="clipboard-read; clipboard-write"
            referrerPolicy="no-referrer"
            onLoad={() =>
              setFrame((f) => (f.phase === "loading" ? { phase: "ready", src: f.src, managed: f.managed } : f))
            }
          />
        )}
        {(frame.phase === "ticket" || frame.phase === "loading") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white/95 text-sm text-gray-500 dark:bg-gray-950/95 dark:text-gray-400">
            <Loader2 className="h-5 w-5 animate-spin" />
            Opening the workflow editor…
          </div>
        )}
        {frame.phase === "failed" && (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="max-w-sm rounded-xl border border-black/10 bg-white p-5 text-sm shadow-sm dark:border-white/10 dark:bg-gray-900">
              <p className="font-medium">The editor didn&apos;t open here</p>
              <p className="mt-1 text-gray-500 dark:text-gray-400">{frame.message}</p>
              <div className="mt-4 flex gap-2">
                {frame.canRetry && (
                  <button
                    type="button"
                    onClick={retry}
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/10 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/10"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                    Try again
                  </button>
                )}
                {frame.canRetry && (
                  <a
                    href={popOutHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/10 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/10 dark:hover:bg-white/10"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open in a new tab
                  </a>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      {(frame.phase === "loading" || frame.phase === "ready") && (
        <p className="border-t border-black/10 px-4 py-1.5 text-[11px] text-gray-500 dark:border-white/10 dark:text-gray-400">
          {frame.managed
            ? "Your own workflow space. The garden owner can see workflows and run history here."
            : "First time here? Sign in once with your n8n owner account."}
        </p>
      )}
    </div>
  );
}
