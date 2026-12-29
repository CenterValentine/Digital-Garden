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
    linkedVersion,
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
  }, [load, linkedVersion]);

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

      {/* The Context tab names this view; an unpublished note has its own button below. */}
      {linkedItems.length > 0 && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-(--edge) px-3 pb-2 pt-1">
          <p className="text-xs text-ink-muted">Where this content lives publicly</p>
          <button
            onClick={() => setShowCreateDialog(true)}
            className="shrink-0 rounded p-1.5 text-ink-muted transition-colors hover:bg-wash-1 hover:text-ink"
            title="Publish to another section"
            aria-label="Publish to another section"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
      )}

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
