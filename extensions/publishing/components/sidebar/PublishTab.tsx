"use client";

import { useEffect, useCallback, useState } from "react";
import { Globe, Loader2, Plus, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { usePublishStore } from "../../state/publish-store";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import { fetchLinkedPublicItems } from "../../lib/client-api";
import { PUBLISHING_VIEW_ID } from "../../manifest";
import { PublishItemRow } from "./PublishItemRow";
import { PrePublishDialog } from "../dialogs/PrePublishDialog";
import { PublishDialog } from "../dialogs/PublishDialog";

interface PublishTabProps {
  contentId: string | null;
  contentTitle?: string | null;
}

export function PublishTab({ contentId, contentTitle }: PublishTabProps) {
  const {
    linkedItems,
    setLinkedItems,
    isLoadingLinkedItems,
    setIsLoadingLinkedItems,
  } = usePublishStore();
  const setActiveView = useLeftPanelViewStore((s) => s.setActiveView);
  const [showCreateDialog, setShowCreateDialog] = useState(false);

  const load = useCallback(async () => {
    if (!contentId) {
      setLinkedItems([]);
      return;
    }
    setIsLoadingLinkedItems(true);
    try {
      const items = await fetchLinkedPublicItems(contentId);
      setLinkedItems(items);
    } catch {
      toast.error("Could not load publish status");
    } finally {
      setIsLoadingLinkedItems(false);
    }
  }, [contentId, setLinkedItems, setIsLoadingLinkedItems]);

  useEffect(() => {
    load();
  }, [load]);

  const handleChanged = useCallback(async () => {
    usePublishTreeStore.getState().refresh();
    await load();
  }, [load]);

  if (!contentId) {
    return (
      <div className="flex flex-col items-center gap-2 py-10 px-4 text-center">
        <Globe className="w-6 h-6 text-ink-muted" />
        <p className="text-xs text-ink">No content selected.</p>
        <p className="text-[11px] text-ink-muted">Open a note to manage publishing.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full">
      <PrePublishDialog onRefresh={handleChanged} />
      {showCreateDialog && (
        <PublishDialog
          contentNodeId={contentId}
          contentTitle={contentTitle ?? null}
          onClose={() => setShowCreateDialog(false)}
          onChanged={handleChanged}
        />
      )}

      {/* Header — structure mirrors the People companion panel
          (components/content/people/PeoplePanel.tsx) so the right-sidebar
          surfaces feel like siblings. Heading + subtitle on the left,
          action buttons on the right. */}
      <div className="border-b border-(--edge) px-3 py-3 shrink-0">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-ink">
              {linkedItems.length > 0 ? "Published as" : "Publish"}
            </h3>
            <p className="mt-1 text-xs text-ink-muted">
              {linkedItems.length > 0
                ? "Where this content lives publicly"
                : "Publish this content to a site"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              onClick={() => setShowCreateDialog(true)}
              className="rounded p-1.5 text-ink-muted transition-colors hover:bg-wash-1 hover:text-ink"
              title={linkedItems.length > 0 ? "Publish to another section" : "Publish"}
              aria-label={linkedItems.length > 0 ? "Publish to another section" : "Publish"}
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {isLoadingLinkedItems ? (
          <div className="flex items-center justify-center py-8 text-ink-muted">
            <Loader2 className="w-4 h-4 animate-spin" />
          </div>
        ) : linkedItems.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-10 px-4 text-center">
            <Globe className="w-6 h-6 text-ink-muted" />
            <div>
              <p className="text-xs font-medium text-ink">Not yet published</p>
              <p className="mt-0.5 text-[11px] text-ink-muted">
                Choose a section of your site, and it gets an address.
              </p>
            </div>
            <button
              onClick={() => setShowCreateDialog(true)}
              className="mt-1 px-3 py-1.5 rounded-md text-xs font-medium border border-(--edge) bg-wash-1 text-ink transition-colors hover:bg-wash-2"
            >
              Publish…
            </button>
          </div>
        ) : (
          <div className="py-1">
            {linkedItems.map((item) => (
              <PublishItemRow
                key={item.id}
                item={item}
                onRefresh={handleChanged}
              />
            ))}
          </div>
        )}
      </div>

      {/* Footer: link to publishing view */}
      {linkedItems.length > 0 && (
        <div className="shrink-0 border-t border-(--edge) px-3 py-2">
          <button
            onClick={() => setActiveView(PUBLISHING_VIEW_ID)}
            className="flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink transition-colors"
          >
            <ExternalLink className="w-3 h-3" />
            Open publishing workspace
          </button>
        </div>
      )}
    </div>
  );
}
