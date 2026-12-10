"use client";

/**
 * Right sidebar → Live Demo tab (LIVE-DEMOS-PLAN.md §4.4). Status and expiry,
 * releases with rollback, and who has been looking. The viewer claims this
 * tab for the demo it shows.
 */

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Bot, Eye, History, User } from "lucide-react";
import { liveDemosApi } from "../lib/api";
import { useLiveDemos } from "../state/live-demos-store";
import { DemoStatusPill } from "./DemoStatusPill";

function formatWhen(iso: string | null): string {
  if (!iso) return "never";
  const date = new Date(iso);
  const diff = Date.now() - date.getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes >= 0 && minutes < 1) return "just now";
  if (minutes >= 0 && minutes < 60) return `${minutes} min ago`;
  if (minutes >= 0 && minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function formatExpiry(iso: string | null): string {
  if (!iso) return "No expiry";
  const date = new Date(iso);
  const days = Math.ceil((date.getTime() - Date.now()) / (24 * 60 * 60 * 1000));
  const label = date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  if (days <= 0) return `Expired ${label}`;
  return `${label} (${days} day${days === 1 ? "" : "s"} left)`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Keyed by the stored expiry, so it re-initialises when that changes (no sync effect). */
function ExpiryDateInput({ stored, onCommit }: { stored: string | null; onCommit: (date: string) => void }) {
  const initial = stored ? stored.slice(0, 10) : "";
  const [value, setValue] = useState(initial);
  return (
    <input
      type="date"
      className="h-7 rounded-md border border-border bg-background px-2 text-xs"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => {
        if (value && value !== initial) onCommit(value);
      }}
      aria-label="Expiry date"
    />
  );
}

export function LiveDemoSidebarPanel({ contentId }: { contentId: string }) {
  const summary = useLiveDemos((state) => state.summaries[contentId]);
  const refresh = useLiveDemos((state) => state.refresh);
  const setSummary = useLiveDemos((state) => state.setSummary);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!summary) void refresh(contentId);
  }, [contentId, summary, refresh]);

  if (!summary) return <div className="p-4 text-sm text-muted-foreground">Loading…</div>;

  async function update(patch: { expiresAt?: string | null; paused?: boolean }, done: string) {
    setBusy(true);
    const result = await liveDemosApi.update(contentId, patch);
    setBusy(false);
    if (result.data) {
      setSummary(contentId, result.data);
      toast.success(done);
    } else toast.error(result.error ?? "Couldn't update the demo.");
  }

  function extend(days: number) {
    const base = summary?.expiresAt ? Math.max(Date.now(), new Date(summary.expiresAt).getTime()) : Date.now();
    void update({ expiresAt: new Date(base + days * 24 * 60 * 60 * 1000).toISOString() }, `Extended by ${days} days`);
  }

  async function rollback(releaseId: string) {
    setBusy(true);
    const result = await liveDemosApi.rollback(contentId, releaseId);
    setBusy(false);
    if (result.data) {
      setSummary(contentId, result.data);
      toast.success("The live address now serves that release");
    } else toast.error(result.error ?? "Couldn't roll back.");
  }

  const section = "space-y-2 border-b border-border px-4 py-3";
  const heading = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
  const smallButton = "h-7 rounded-md border border-border px-2 text-xs hover:bg-muted disabled:opacity-50";
  const isPublished = Boolean(summary.currentReleaseId);

  return (
    <div className="h-full overflow-y-auto text-sm">
      <div className={section}>
        <div className="flex items-center justify-between">
          <h3 className={heading}>Status</h3>
          <DemoStatusPill status={summary.effectiveStatus} />
        </div>
        <p className="break-all font-mono text-xs text-muted-foreground">{summary.url || "No demo origin configured"}</p>
        {summary.siteRootId && (
          <p className="text-xs text-muted-foreground">
            Site files: {summary.siteRootTitle ? `the folder “${summary.siteRootTitle}”` : "a folder that was deleted"}
          </p>
        )}
        {isPublished && (
          <button
            type="button"
            className={smallButton}
            disabled={busy}
            onClick={() => void update({ paused: summary.status !== "paused" }, summary.status === "paused" ? "Resumed" : "Paused")}
          >
            {summary.status === "paused" ? "Resume" : "Pause"}
          </button>
        )}
      </div>

      <div className={section}>
        <h3 className={heading}>Expiry</h3>
        <p>{formatExpiry(summary.expiresAt)}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={smallButton} disabled={busy} onClick={() => extend(7)}>
            +7 days
          </button>
          <button type="button" className={smallButton} disabled={busy} onClick={() => extend(30)}>
            +30 days
          </button>
          <ExpiryDateInput
            key={summary.expiresAt ?? "none"}
            stored={summary.expiresAt}
            onCommit={(date) => void update({ expiresAt: new Date(`${date}T23:59:59`).toISOString() }, "Expiry updated")}
          />
          {summary.expiresAt && (
            <button type="button" className={smallButton} disabled={busy} onClick={() => void update({ expiresAt: null }, "Expiry removed")}>
              Never
            </button>
          )}
        </div>
      </div>

      <div className={section}>
        <h3 className={`${heading} flex items-center gap-1.5`}>
          <Eye className="h-3.5 w-3.5" /> Activity
        </h3>
        {summary.views.total === 0 ? (
          <p className="text-muted-foreground">No one has opened it yet.</p>
        ) : (
          <ul className="space-y-0.5">
            <li>
              {summary.views.total} page view{summary.views.total === 1 ? "" : "s"} from {summary.views.visitors} visitor
              {summary.views.visitors === 1 ? "" : "s"}
            </li>
            <li className="text-muted-foreground">{summary.views.last7Days} in the last 7 days</li>
            <li className="text-muted-foreground">Last opened {formatWhen(summary.views.last)}</li>
          </ul>
        )}
      </div>

      <div className="space-y-2 px-4 py-3">
        <h3 className={`${heading} flex items-center gap-1.5`}>
          <History className="h-3.5 w-3.5" /> Releases
        </h3>
        {summary.releases.length === 0 ? (
          <p className="text-muted-foreground">Nothing published yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {summary.releases.map((release) => {
              const current = release.id === summary.currentReleaseId;
              const Icon = release.publishedBy === "ai" ? Bot : User;
              return (
                <li key={release.id} className="flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label={release.publishedBy === "ai" ? "Published by AI" : "Published by you"} />
                  <span className="min-w-0 flex-1">
                    <span className="block">{formatWhen(release.publishedAt)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {release.fileCount} files · {formatBytes(release.totalBytes)}
                    </span>
                  </span>
                  {current ? (
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">Current</span>
                  ) : (
                    <button type="button" className={smallButton} disabled={busy} onClick={() => void rollback(release.id)}>
                      Roll back
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
