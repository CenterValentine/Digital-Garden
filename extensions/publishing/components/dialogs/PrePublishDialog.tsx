"use client";

import { useState } from "react";
import { Globe, OctagonAlert, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { usePublishStore } from "../../state/publish-store";
import { displayAddress, publishItem } from "../../lib/client-api";
import { primaryBtn, secondaryBtn } from "../form-styles";
import { PublishingDialog } from "./PublishingDialog";

interface ValidationIssue {
  field?: string;
  message: string;
  severity: "warning" | "error";
}

function coerceIssues(raw: unknown[]): ValidationIssue[] {
  return raw
    .filter((i): i is Record<string, unknown> => typeof i === "object" && i !== null)
    .map((i) => ({
      field: typeof i.field === "string" ? i.field : undefined,
      message: typeof i.message === "string" ? i.message : String(i),
      severity: i.severity === "error" ? "error" : "warning",
    }));
}

export function PrePublishDialog({ onRefresh }: { onRefresh: () => void }) {
  const {
    prePublishDialogOpen,
    pendingPublishItemId,
    linkedItems,
    closePrePublishDialog,
  } = usePublishStore();

  const [isPublishing, setIsPublishing] = useState(false);

  if (!prePublishDialogOpen || !pendingPublishItemId) return null;

  const item = linkedItems.find((i) => i.id === pendingPublishItemId);
  if (!item) return null;

  const issues = coerceIssues(item.validationIssues);
  const isBlocked = item.validationStatus === "blocked";
  const hasWarnings = item.validationStatus === "warnings";

  async function handlePublishAnyway() {
    if (!pendingPublishItemId) return;
    setIsPublishing(true);
    try {
      await publishItem(pendingPublishItemId);
      toast.success("It's live.");
      closePrePublishDialog();
      onRefresh();
    } catch {
      toast.error("Could not publish. Try again.");
    } finally {
      setIsPublishing(false);
    }
  }

  return (
    <PublishingDialog
      title={isBlocked ? "Cannot publish" : "Publish with warnings"}
      titleIcon={
        isBlocked ? (
          <OctagonAlert className="w-4 h-4 text-ink-danger" />
        ) : (
          <TriangleAlert className="w-4 h-4 text-ink-brand" />
        )
      }
      onClose={closePrePublishDialog}
    >
      <div className="px-4 py-3">
          <p className="text-xs text-ink-muted mb-3">
            {isBlocked
              ? "Fix this, then choose Publish now under Context → Publish."
              : "This item has warnings. You can still publish, but consider fixing these first."}
          </p>

          {issues.length > 0 ? (
            <ul className="space-y-1.5">
              {issues.map((issue, i) => (
                <li key={i} className="flex items-start gap-2">
                  {issue.severity === "error" ? (
                    <OctagonAlert className="w-3 h-3 mt-0.5 shrink-0 text-ink-danger" />
                  ) : (
                    <TriangleAlert className="w-3 h-3 mt-0.5 shrink-0 text-ink-brand" />
                  )}
                  <span className="text-xs text-ink">
                    {issue.field && (
                      <span className="text-ink-muted mr-1">{issue.field}:</span>
                    )}
                    {issue.message}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-ink-muted italic">No details available.</p>
          )}

          {/* Destination indicator. Always shown — reinforces *where* the
              publish lands, especially valuable for multi-site users.
              The tenant is fixed at PublicItem creation (1:1 model). */}
          {item.publicUrl && (
            <div className="mt-4 pt-3 border-t border-(--edge) flex items-center gap-2 text-xs">
              <Globe className="w-3 h-3 text-ink-muted" />
              <span className="text-ink-muted">Publishing to</span>
              <span className="break-all font-mono text-ink">
                {displayAddress(item.publicUrl)}
              </span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-4 pb-4 pt-2">
          <button
            onClick={closePrePublishDialog}
            className={secondaryBtn}
          >
            {isBlocked ? "Close" : "Cancel"}
          </button>
          {!isBlocked && hasWarnings && (
            <button
              onClick={handlePublishAnyway}
              disabled={isPublishing}
              className={primaryBtn}
            >
              {isPublishing ? "Publishing…" : "Publish anyway"}
            </button>
          )}
        </div>
    </PublishingDialog>
  );
}
