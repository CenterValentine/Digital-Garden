"use client";

/**
 * Refresh the file tree when it changed outside this browser — today, from Finder.
 *
 * The tree already refreshes after its own writes; what it can't see is a rename, move or
 * trash made in Finder (FILE-PROVIDER-SYNC-API D10). Finder's write routes bump a per-user
 * signal (lib/domain/sync/tree-signal.ts); this hook reads it and, when it moved, fires the
 * tree's ordinary quiet refresh (`dg:tree-refresh` — no skeleton, place kept).
 *
 * Polling discipline (scripts/validate-polling.ts): registered with the shared scheduler,
 * so it pauses while the tab is hidden or the user is idle, and checks once more the
 * moment they come back. Each check is one Redis read on the server.
 */

import { useEffect } from "react";
import { registerPollingTask, runPollingTaskNow } from "@/lib/core/polling/scheduler";

const TASK_ID = "outside-tree-changes";
/** While someone is actively using the app. Coming back to the tab checks at once. */
const INTERVAL_MS = 30_000;

export function useOutsideTreeChanges(): void {
  useEffect(() => {
    // The first answer is a baseline, not a change: a signal bumped before this page
    // loaded is already reflected in the tree it loaded.
    let seen: string | null | undefined = undefined;

    const check = async () => {
      const res = await fetch("/api/content/tree-signal", { cache: "no-store" });
      if (!res.ok) return;
      const { signal } = (await res.json()) as { signal: string | null };
      if (seen !== undefined && signal !== seen) {
        window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
      }
      seen = signal;
    };

    const unregister = registerPollingTask({ id: TASK_ID, intervalMs: INTERVAL_MS, run: check });
    // Back to the tab after working in Finder: look now rather than at the next tick.
    const onReturn = () => {
      if (document.visibilityState === "visible") runPollingTaskNow(TASK_ID);
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    void check(); // baseline

    return () => {
      unregister();
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, []);
}
