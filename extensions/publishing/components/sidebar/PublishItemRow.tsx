"use client";

import { useState } from "react";
import { ExternalLink, Loader2, CalendarClock, Copy, X } from "lucide-react";
import { PublishItemMenu } from "./PublishItemMenu";
import { ArticleDetailsDialog } from "../dialogs/ArticleDetailsDialog";
import { copyAddress } from "../view-mode/RowMenu";
import { toast } from "sonner";
import { cn } from "@/lib/core/utils";
import {
  PUBLISH_STATE_ICON,
  PENDING_CHANGES_ICON,
  VALIDATION_ICON,
} from "../icons/state-icon-map";
import { canPublish, hasPendingChanges, isMisplaced } from "../../lib/predicates";
import { displayAddress, unpublishItem, scheduleItem, validateAndPublish } from "../../lib/client-api";
import { usePublishStore, type PublishItemSummary } from "../../state/publish-store";

interface PublishItemRowProps {
  item: PublishItemSummary;
  onRefresh: () => Promise<void>;
}

/**
 * Compact "x ago" formatter. Inlined here because we have one callsite
 * and don't yet have a relative-time utility in lib/core/. If a second
 * caller needs this, extract to lib/core/relative-time.ts.
 */
function relativeTime(iso: string | null): string | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffMs = now - then;
  if (diffMs < 0) return null; // future date — caller's job to handle
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 7) return `${day}d ago`;
  // For older items show the date — "ago" stops being useful past a week.
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

async function fetchDescription(contentNodeId: string): Promise<string | null> {
  const res = await fetch(`/api/content/content/${contentNodeId}/description`).catch(() => null);
  if (!res?.ok) return null;
  return ((await res.json()) as { description: string | null }).description;
}

export function PublishItemRow({ item, onRefresh }: PublishItemRowProps) {
  const [isActing, setIsActing] = useState(false);
  const [showScheduler, setShowScheduler] = useState(false);
  const [scheduledValue, setScheduledValue] = useState("");
  /** The note's description, while asking whether it should introduce the article. */
  const [offer, setOffer] = useState<string | null>(null);
  const { openPrePublishDialog } = usePublishStore();

  const stateIcon = PUBLISH_STATE_ICON[item.state];
  const validationIcon =
    item.validationStatus !== "unchecked" && item.validationStatus !== "ok"
      ? VALIDATION_ICON[item.validationStatus]
      : null;
  const pendingChanges = hasPendingChanges(item);

  /** Where "leave it out" is remembered, so it is asked once per description. */
  const declinedKey = `dg:intro-declined:${item.id}`;

  async function handlePublish() {
    if (!canPublish(item)) return;
    // A live article shows a description only once its owner adds it here.
    if (item.state === "published" && item.payloadType === "blog_post" && !item.introduction) {
      const description = await fetchDescription(item.contentNodeId);
      if (description && localStorage.getItem(declinedKey) !== description) {
        setOffer(description);
        return;
      }
    }
    await publish();
  }

  async function publish() {
    setIsActing(true);
    try {
      const outcome = await validateAndPublish(item.id);
      await onRefresh();
      if (outcome === "published") toast.success("It's live.");
      else openPrePublishDialog(item.id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not publish. Try again.");
    } finally {
      setIsActing(false);
    }
  }

  async function handleUnpublish() {
    setIsActing(true);
    try {
      await unpublishItem(item.id);
      toast.success("Unpublished.");
      onRefresh();
    } catch {
      toast.error("Could not unpublish. Try again.");
    } finally {
      setIsActing(false);
    }
  }

  async function handleSchedule() {
    if (!scheduledValue) return;
    const scheduledFor = new Date(scheduledValue).toISOString();
    const isFuture = new Date(scheduledFor) > new Date();
    setIsActing(true);
    try {
      await scheduleItem(item.id, scheduledFor);
      toast.success(isFuture ? "Scheduled for publish." : "Publish date set.");
      setShowScheduler(false);
      setScheduledValue("");
      onRefresh();
    } catch {
      toast.error("Could not set schedule. Try again.");
    } finally {
      setIsActing(false);
    }
  }

  const misplaced = isMisplaced(item);

  return (
    <div className="group flex items-start gap-2 px-3 py-2 hover:bg-wash-1 transition-colors">
      {/* State icon */}
      <div className="shrink-0 mt-0.5">
        {pendingChanges && item.state === "published" ? (
          <span title={PENDING_CHANGES_ICON.label}>
            <PENDING_CHANGES_ICON.Icon
              className={cn("w-3.5 h-3.5", PENDING_CHANGES_ICON.color)}
            />
          </span>
        ) : (
          <span title={stateIcon.label}>
            <stateIcon.Icon
              className={cn("w-3.5 h-3.5", stateIcon.color)}
            />
          </span>
        )}
      </div>

      {/* Main content */}
      <div className="flex-1 min-w-0">
        {/* Title + options button */}
        <div className="flex items-start justify-between gap-1">
          <span className="text-xs text-ink truncate">
            {item.publicTitle ?? item.slug}
          </span>
          {isActing ? (
            <Loader2 className="w-3 h-3 animate-spin text-ink-muted shrink-0" />
          ) : (
            <PublishItemMenu item={item} onRefresh={onRefresh} />
          )}
        </div>

        {/* Where it lives, as an address. */}
        {item.publicUrl ? (
          <div className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-ink-muted">
            {/* Only a live address opens: a draft's would be a missing page. */}
            {item.state === "published" ? (
              <a
                href={item.publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-w-0 truncate hover:text-ink hover:underline"
                title={`Open ${displayAddress(item.publicUrl)}`}
              >
                {displayAddress(item.publicUrl)}
              </a>
            ) : (
              <span className="min-w-0 truncate" title={item.publicUrl}>
                {displayAddress(item.publicUrl)}
              </span>
            )}
            <button
              type="button"
              onClick={() => copyAddress(item.publicUrl as string)}
              className="shrink-0 rounded p-0.5 hover:bg-wash-2 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Copy address"
              aria-label="Copy address"
            >
              <Copy className="h-3 w-3" aria-hidden />
            </button>
          </div>
        ) : (
          <p className="mt-0.5 text-[10px] text-ink-brand">
            Not reachable: its section is on a different site. Use the menu to
            move it to a section.
          </p>
        )}

        {/* State label + validation icons + relative time */}
        <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
          <span className={cn("text-[10px]", stateIcon.color)}>
            {pendingChanges && item.state === "published"
              ? PENDING_CHANGES_ICON.label
              : stateIcon.label}
          </span>
          {item.state === "published" && item.lastPublishedAt && (
            <span
              className="text-[10px] text-ink-muted"
              title={new Date(item.lastPublishedAt).toLocaleString()}
            >
              · {relativeTime(item.lastPublishedAt)}
            </span>
          )}
          {item.scheduledFor && (
            <span className="text-[10px] text-ink">
              · {new Date(item.scheduledFor).toLocaleDateString()}
            </span>
          )}
          {validationIcon && (
            <span title={validationIcon.label}>
              <validationIcon.Icon
                className={cn("w-3 h-3 shrink-0", validationIcon.color)}
              />
            </span>
          )}
        </div>

        {/* Actions */}
        <div className="flex items-center gap-1 mt-1.5 flex-wrap">
          {item.state !== "published" && canPublish(item) && (
            <button
              onClick={handlePublish}
              disabled={isActing}
              className="rounded px-1.5 py-0.5 text-[10px] font-medium text-ink-accent hover:bg-wash-2 transition-colors disabled:opacity-40"
            >
              Publish now
            </button>
          )}
          {item.state !== "published" && !misplaced && (
            <button
              onClick={() => { setShowScheduler((v) => !v); setScheduledValue(""); }}
              disabled={isActing}
              className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-ink hover:bg-wash-2 transition-colors disabled:opacity-40"
            >
              <CalendarClock className="w-2.5 h-2.5" />
              Schedule
            </button>
          )}
          {item.state === "published" && (
            <>
              <button
                onClick={handlePublish}
                disabled={isActing || misplaced}
                className={cn(
                  "rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors disabled:opacity-40",
                  pendingChanges
                    ? "text-ink-brand hover:bg-wash-2"
                    : "text-ink-muted hover:bg-wash-2 hover:text-ink"
                )}
              >
                {pendingChanges ? "Update" : "Re-publish"}
              </button>
              <button
                onClick={handleUnpublish}
                disabled={isActing}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-ink-muted hover:bg-wash-2 hover:text-ink transition-colors disabled:opacity-40"
              >
                Unpublish
              </button>
              {item.publicUrl && (
                <a
                  href={item.publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-ink-muted hover:bg-wash-2 hover:text-ink transition-colors"
                >
                  <ExternalLink className="w-2.5 h-2.5" />
                  View
                </a>
              )}
            </>
          )}
        </div>

        {offer !== null && (
          <ArticleDetailsDialog
            item={item}
            offer={offer}
            onClose={() => setOffer(null)}
            onDecline={() => {
              localStorage.setItem(declinedKey, offer);
              setOffer(null);
              void publish();
            }}
            onSaved={() => {
              setOffer(null);
              void publish();
            }}
          />
        )}

        {/* Inline scheduler */}
        {showScheduler && (
          <div className="mt-2 flex items-center gap-1.5">
            <input
              type="datetime-local"
              value={scheduledValue}
              onChange={(e) => setScheduledValue(e.target.value)}
              className="flex-1 rounded border border-(--edge) px-1.5 py-0.5 text-[10px] surface-base focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <button
              onClick={handleSchedule}
              disabled={!scheduledValue || isActing}
              className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-primary-fill text-primary-foreground hover:brightness-90 transition-colors disabled:opacity-40"
            >
              Set
            </button>
            <button
              onClick={() => { setShowScheduler(false); setScheduledValue(""); }}
              className="rounded p-0.5 text-ink-muted hover:text-ink transition-colors"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
