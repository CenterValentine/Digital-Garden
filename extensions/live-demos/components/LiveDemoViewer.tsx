"use client";

/**
 * The Live Demo viewer (LIVE-DEMOS-PLAN.md §4.4): the site itself, in an
 * iframe on the DEMO origin (never srcdoc on DG's origin), under a secondary
 * toolbar for demo-only actions. Settings, releases and activity live in the
 * right-sidebar tab this viewer claims.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Copy, ExternalLink, Laptop, Loader2, RotateCw, Smartphone, Tablet, UploadCloud } from "lucide-react";
import type { ExtensionContentViewerProps } from "@/lib/extensions/types";
import { useContentSidebarClaims } from "@/lib/extensions/content-sidebar";
import { liveDemosApi } from "../lib/api";
import type { DemoPreflightIssue } from "../lib/preflight";
import { LIVE_DEMOS_EXTENSION_ID } from "../manifest";
import { useLiveDemos } from "../state/live-demos-store";
import { DemoStatusPill } from "./DemoStatusPill";

type Width = "desktop" | "tablet" | "phone";
type Source = "draft" | "live";

const WIDTHS: Record<Width, string> = { desktop: "100%", tablet: "820px", phone: "390px" };
/** Re-mint the draft address when it has less than this left (tokens last 2h). */
const PREVIEW_REMINT_MARGIN_MS = 10 * 60 * 1000;

export function LiveDemoViewer({ selectedContentId }: ExtensionContentViewerProps) {
  const contentId = selectedContentId ?? "";
  const summary = useLiveDemos((state) => state.summaries[contentId]);
  const loadError = useLiveDemos((state) => state.errors[contentId]);
  const refresh = useLiveDemos((state) => state.refresh);
  const setSummary = useLiveDemos((state) => state.setSummary);

  const [width, setWidth] = useState<Width>("desktop");
  const [source, setSource] = useState<Source>("draft");
  const [draft, setDraft] = useState<{ url: string; expiresAt: number } | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const [publishing, setPublishing] = useState(false);
  const [blocking, setBlocking] = useState<DemoPreflightIssue[] | null>(null);
  const draftRequest = useRef(0);

  // The right sidebar follows this demo (lib/extensions/content-sidebar.ts).
  useEffect(() => {
    if (!contentId) return;
    const { claim, release } = useContentSidebarClaims.getState();
    claim(contentId, LIVE_DEMOS_EXTENSION_ID);
    return () => release(contentId, LIVE_DEMOS_EXTENSION_ID);
  }, [contentId]);

  useEffect(() => {
    if (contentId) void refresh(contentId);
  }, [contentId, refresh]);

  const ensureDraft = useCallback(async () => {
    if (!contentId) return;
    if (draft && draft.expiresAt - Date.now() > PREVIEW_REMINT_MARGIN_MS) return;
    const seq = ++draftRequest.current;
    const result = await liveDemosApi.preview(contentId);
    if (seq !== draftRequest.current) return;
    if (result.data) setDraft({ url: result.data.url, expiresAt: new Date(result.data.expiresAt).getTime() });
    else if (result.error) toast.error(result.error);
  }, [contentId, draft]);

  // Start (or renew) the draft preview while the Draft view is showing.
  useEffect(() => {
    if (source !== "draft" || !summary?.originConfigured || !contentId) return;
    if (draft && draft.expiresAt - Date.now() > PREVIEW_REMINT_MARGIN_MS) return;
    let cancelled = false;
    void liveDemosApi.preview(contentId).then((result) => {
      if (cancelled) return;
      if (result.data) setDraft({ url: result.data.url, expiresAt: new Date(result.data.expiresAt).getTime() });
      else if (result.error) toast.error(result.error);
    });
    return () => {
      cancelled = true;
    };
  }, [source, summary?.originConfigured, contentId, draft]);

  async function reload() {
    if (source === "draft") await ensureDraft();
    setFrameKey((key) => key + 1);
  }

  async function publish() {
    if (!contentId) return;
    setPublishing(true);
    setBlocking(null);
    const result = await liveDemosApi.publish(contentId);
    setPublishing(false);
    if (result.data?.published) {
      await refresh(contentId);
      setSource("live");
      setFrameKey((key) => key + 1);
      toast.success(`Published ${result.data.fileCount ?? 0} files`, {
        description: result.data.url,
        action: result.data.url ? { label: "Open", onClick: () => window.open(result.data?.url, "_blank", "noopener") } : undefined,
      });
      return;
    }
    if (result.data?.preflight) {
      setBlocking(result.data.preflight.issues.filter((issue) => issue.severity === "block"));
      return;
    }
    toast.error(result.error ?? "Couldn't publish.");
  }

  async function unpublish() {
    if (!contentId) return;
    const result = await liveDemosApi.unpublish(contentId);
    if (result.data) {
      setSummary(contentId, result.data);
      setSource("draft");
      toast.success("Unpublished. The address now shows nothing.");
    } else toast.error(result.error ?? "Couldn't unpublish.");
  }

  if (!summary) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
        {loadError ? loadError : <Loader2 className="h-4 w-4 animate-spin" />}
      </div>
    );
  }

  const isLive = summary.status === "live" || summary.status === "paused";

  /**
   * Open what the viewer shows as a real page. Live → the public address.
   * Draft → a fresh private draft address (its own 2-hour token). The tab is
   * opened synchronously, then pointed at the address once it's minted, so a
   * popup blocker doesn't swallow it.
   */
  async function openInTab() {
    if (!summary) return;
    if (source === "live") {
      window.open(summary.url, "_blank", "noopener,noreferrer");
      return;
    }
    const tab = window.open("about:blank", "_blank");
    const result = await liveDemosApi.preview(contentId);
    if (!result.data) {
      tab?.close();
      toast.error(result.error ?? "Couldn't open the draft.");
      return;
    }
    if (tab) {
      tab.opener = null;
      tab.location.href = result.data.url;
    } else {
      toast.error("Your browser blocked the new tab. Allow pop-ups for this site and try again.");
    }
  }
  const frameUrl = source === "live" ? (summary.currentReleaseId ? summary.url : null) : draft?.url ?? null;
  const iconButton = "inline-flex h-7 w-7 items-center justify-center rounded-md hover:bg-muted disabled:opacity-40";

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Secondary toolbar: demo-only affordances (CLAUDE.md toolbar rule). */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5 text-sm">
        <DemoStatusPill status={summary.effectiveStatus} />
        <span
          className="min-w-0 truncate font-mono text-xs text-muted-foreground"
          title={summary.currentReleaseId ? summary.url : `${summary.url} — the public address shows nothing until you publish`}
        >
          {summary.url ? summary.url.replace(/^https?:\/\//, "") : "No demo origin configured"}
        </span>
        {summary.url && !summary.currentReleaseId && (
          // The draft has no shareable address: say so beside the public one.
          <span className="shrink-0 text-xs text-muted-foreground/80">· not published yet</span>
        )}
        <button
          type="button"
          className={iconButton}
          title="Copy address"
          disabled={!summary.url}
          onClick={() => {
            void navigator.clipboard.writeText(summary.url);
            toast.success("Address copied");
          }}
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className={iconButton}
          title={
            source === "draft"
              ? "Open the draft as a full page in a new tab (private to you, for 2 hours)"
              : summary.currentReleaseId && isLive
                ? "Open the live site"
                : "Publish first: the public address shows nothing yet"
          }
          disabled={!summary.originConfigured || (source === "live" && !(summary.currentReleaseId && isLive))}
          onClick={() => void openInTab()}
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </button>

        <div className="ml-auto flex items-center gap-1">
          <div className="flex rounded-md border border-border p-0.5" role="group" aria-label="Preview width">
            {(["desktop", "tablet", "phone"] as Width[]).map((option) => {
              const Icon = option === "desktop" ? Laptop : option === "tablet" ? Tablet : Smartphone;
              return (
                <button
                  key={option}
                  type="button"
                  className={`inline-flex h-6 w-7 items-center justify-center rounded ${width === option ? "bg-muted" : ""}`}
                  title={option[0].toUpperCase() + option.slice(1)}
                  onClick={() => setWidth(option)}
                >
                  <Icon className="h-3.5 w-3.5" />
                </button>
              );
            })}
          </div>
          <div className="flex rounded-md border border-border p-0.5 text-xs" role="group" aria-label="Show">
            {(["draft", "live"] as Source[]).map((option) => (
              <button
                key={option}
                type="button"
                disabled={option === "live" && !summary.currentReleaseId}
                className={`h-6 rounded px-2 capitalize disabled:opacity-40 ${source === option ? "bg-muted" : ""}`}
                onClick={() => setSource(option)}
              >
                {option}
              </button>
            ))}
          </div>
          <button type="button" className={iconButton} title="Reload preview" onClick={() => void reload()}>
            <RotateCw className="h-3.5 w-3.5" />
          </button>
          {isLive && (
            <button type="button" className="h-7 rounded-md px-2 text-xs hover:bg-muted" onClick={() => void unpublish()}>
              Unpublish
            </button>
          )}
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-primary-fill px-3 text-xs font-medium text-primary-foreground disabled:opacity-50"
            disabled={publishing || !summary.originConfigured}
            onClick={() => void publish()}
          >
            {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UploadCloud className="h-3.5 w-3.5" />}
            {summary.currentReleaseId ? "Republish" : "Publish"}
          </button>
        </div>
      </div>

      {blocking && blocking.length > 0 && (
        <div className="border-b border-red-500/30 bg-red-500/5 px-4 py-2 text-sm">
          <p className="font-medium text-red-700 dark:text-red-300">Not published. Fix these first:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-red-700/90 dark:text-red-300/90">
            {blocking.map((issue, index) => (
              <li key={`${issue.code}-${index}`}>{issue.message}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex min-h-0 flex-1 justify-center overflow-auto bg-muted/30 p-3">
        {!summary.originConfigured ? (
          <p className="self-center text-sm text-muted-foreground">
            Set <code className="font-mono">LIVE_DEMOS_ORIGIN</code> to preview and publish demos.
          </p>
        ) : frameUrl ? (
          <iframe
            key={`${frameUrl}-${frameKey}`}
            src={frameUrl}
            title={`${summary.title} (${source})`}
            className="h-full rounded-md border border-border bg-white shadow-sm"
            style={{ width: WIDTHS[width], maxWidth: "100%" }}
          />
        ) : (
          <p className="self-center text-sm text-muted-foreground">
            {source === "live" ? "Nothing is published yet." : "Starting the draft preview…"}
          </p>
        )}
      </div>
    </div>
  );
}
