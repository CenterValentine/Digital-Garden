"use client";

/**
 * ScribeSessionRail (SCRIBE-PLAN P2/P8) — the thin session list on the
 * sheet's left: every `kind: scribe` conversation newest-first, grouped
 * Today / Yesterday / This week / Earlier, with a debounced search that
 * re-fetches with `q=` (PR 3 upgrades the server side to trigram
 * search over `textCache`; the rail's contract does not change).
 *
 * Refresh is driven by `useScribeStore.sessionsVersion` — bumped by the
 * sheet when it creates a session, when a session is auto-titled, and when
 * a turn finishes (so ordering follows `lastMessageAt`). There is no
 * conversation SSE subscription to reuse: `conversation-cache-store` only
 * patches its content-keyed tab lists, so the rail refetches instead.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { formatRelativeTime } from "@/lib/core/format-relative-time";
import { useScribeStore } from "@/state/scribe-store";

/** The summary fields the rail reads from `GET /api/conversations?kind=scribe`. */
export interface ScribeSessionSummary {
  id: string;
  title: string | null;
  kind?: string;
  parentConversationId?: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

const SEARCH_DEBOUNCE_MS = 250;
const LIST_LIMIT = 100;

export async function fetchScribeSessions(search?: string): Promise<ScribeSessionSummary[]> {
  const params = new URLSearchParams({ kind: "scribe", limit: String(LIST_LIMIT) });
  // The list route's text match is `?q=` (title / message text).
  if (search && search.trim()) params.set("q", search.trim());
  const res = await fetch(`/api/conversations?${params.toString()}`, {
    credentials: "include",
  });
  if (!res.ok) return [];
  const body = (await res.json()) as {
    success?: boolean;
    data?: { items?: ScribeSessionSummary[] };
  };
  const items = body?.data?.items ?? [];
  return [...items].sort(
    (a, b) =>
      new Date(b.lastMessageAt ?? b.updatedAt).getTime() -
      new Date(a.lastMessageAt ?? a.updatedAt).getTime(),
  );
}

type GroupKey = "today" | "yesterday" | "week" | "earlier";
const GROUP_LABEL: Record<GroupKey, string> = {
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  earlier: "Earlier",
};
const GROUP_ORDER: GroupKey[] = ["today", "yesterday", "week", "earlier"];

function groupFor(iso: string, now: number): GroupKey {
  const when = new Date(iso);
  const nowDate = new Date(now);
  const startOfToday = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
  const t = when.getTime();
  if (t >= startOfToday) return "today";
  if (t >= startOfToday - 24 * 60 * 60 * 1000) return "yesterday";
  if (t >= startOfToday - 6 * 24 * 60 * 60 * 1000) return "week";
  return "earlier";
}

interface ScribeSessionRailProps {
  activeSessionId: string | null;
  onSelect: (id: string) => void;
  onNewSession: () => void;
  /** Fires after a session was deleted on the server (the sheet reconciles the active one). */
  onDeleted: (id: string) => void;
  busy?: boolean;
}

export function ScribeSessionRail({
  activeSessionId,
  onSelect,
  onNewSession,
  onDeleted,
  busy = false,
}: ScribeSessionRailProps) {
  const sessionsVersion = useScribeStore((s) => s.sessionsVersion);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sessions, setSessions] = useState<ScribeSessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  // Clock held in state so relative times render pure (React Compiler rule).
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  const requestSeq = useRef(0);
  useEffect(() => {
    const seq = ++requestSeq.current;
    let live = true;
    setLoading(true);
    void fetchScribeSessions(debouncedQuery).then((items) => {
      if (!live || seq !== requestSeq.current) return;
      setSessions(items);
      setNow(Date.now());
      setLoading(false);
    });
    return () => {
      live = false;
    };
  }, [debouncedQuery, sessionsVersion]);

  // Relative times drift; refresh the clock each minute while mounted.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const grouped = useMemo(() => {
    const buckets: Record<GroupKey, ScribeSessionSummary[]> = {
      today: [],
      yesterday: [],
      week: [],
      earlier: [],
    };
    for (const s of sessions) buckets[groupFor(s.lastMessageAt ?? s.updatedAt, now)].push(s);
    return GROUP_ORDER.filter((k) => buckets[k].length > 0).map((k) => ({
      key: k,
      label: GROUP_LABEL[k],
      items: buckets[k],
    }));
  }, [sessions, now]);

  // Per-row two-step delete: first click arms, second deletes; 3 s auto-disarm.
  const [armedId, setArmedId] = useState<string | null>(null);
  useEffect(() => {
    if (!armedId) return;
    const t = setTimeout(() => setArmedId(null), 3000);
    return () => clearTimeout(t);
  }, [armedId]);

  const deleteSession = useCallback(
    async (id: string) => {
      setArmedId(null);
      // Optimistic: drop the row now, reconcile on the next refetch.
      setSessions((prev) => prev.filter((s) => s.id !== id));
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
          method: "DELETE",
          credentials: "include",
        });
        if (!res.ok) throw new Error("Delete failed");
        onDeleted(id);
      } catch {
        // Put it back — the server still has it.
        useScribeStore.getState().bumpSessions();
      }
    },
    [onDeleted],
  );

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
          Sessions
        </span>
        <button
          type="button"
          onClick={onNewSession}
          disabled={busy}
          title="New session"
          className="inline-flex items-center gap-1 rounded-md border border-gold-primary/30 bg-gold-primary/10 px-2 py-1 text-[11px] font-medium text-gold-primary transition-colors hover:bg-gold-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus className="h-3 w-3" />
          New session
        </button>
      </div>

      <div className="px-3 pb-2">
        <div className="flex items-center gap-1.5 rounded-md border border-black/10 bg-white/60 px-2 py-1 dark:border-white/10 dark:bg-white/5">
          <Search className="h-3.5 w-3.5 shrink-0 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search sessions"
            aria-label="Search Scribe sessions"
            className="w-full bg-transparent text-xs text-gray-800 placeholder:text-gray-400 focus:outline-none dark:text-gray-100"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="rounded p-0.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {loading && sessions.length === 0 ? (
          <p className="px-2 py-3 text-[11px] text-gray-400">Loading…</p>
        ) : sessions.length === 0 ? (
          <p className="px-2 py-3 text-[11px] text-gray-400">
            {debouncedQuery ? "No sessions match." : "No sessions yet."}
          </p>
        ) : (
          grouped.map((group) => (
            <div key={group.key} className="mb-2">
              <div className="px-2 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wider text-gray-400 dark:text-gray-500">
                {group.label}
              </div>
              {group.items.map((session) => {
                const active = session.id === activeSessionId;
                const armed = armedId === session.id;
                const stamp = new Date(session.lastMessageAt ?? session.updatedAt).getTime();
                return (
                  <div
                    key={session.id}
                    className={cn(
                      "group flex items-center gap-1 rounded-md pr-1",
                      active
                        ? "bg-gold-primary/15 text-gray-900 dark:text-gray-50"
                        : "text-gray-700 hover:bg-black/[0.04] dark:text-gray-300 dark:hover:bg-white/5",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => onSelect(session.id)}
                      aria-current={active ? "true" : undefined}
                      className="flex min-w-0 flex-1 flex-col items-start px-2 py-1.5 text-left"
                    >
                      <span className={cn("w-full truncate text-xs", active && "font-medium")}>
                        {session.title?.trim() || "Untitled session"}
                      </span>
                      <span className="text-[10px] text-gray-400 dark:text-gray-500">
                        {Number.isFinite(stamp) ? formatRelativeTime(stamp, now) : ""}
                      </span>
                    </button>
                    {armed ? (
                      <button
                        type="button"
                        onClick={() => void deleteSession(session.id)}
                        title="Confirm delete (auto-cancels in 3s)"
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-red-500/30 bg-red-500/15 px-1.5 py-0.5 text-[10px] font-medium text-red-700 hover:bg-red-500/25 dark:bg-red-500/20 dark:text-red-300"
                      >
                        <Trash2 className="h-3 w-3" />
                        Delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setArmedId(session.id)}
                        title="Delete session"
                        aria-label={`Delete session ${session.title ?? ""}`.trim()}
                        className="shrink-0 rounded p-1 text-gray-400 opacity-0 transition-opacity hover:text-red-500 focus:opacity-100 group-hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
