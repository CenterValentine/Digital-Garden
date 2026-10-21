"use client";

/** "Follow" the current search: a node in the tree that shows what's new since you last looked. */

import { useState } from "react";
import { BellPlus, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { syncTreeQuietly } from "@/lib/features/content/tree-optimistic";
import { useContentStore } from "@/state/content-store";
import { researchApi } from "../../lib/research-api";
import { currentAddTarget } from "../../lib/use-research";
import { useResearchStore } from "../../state/research-store";

export function FollowSearchButton() {
  const scope = useResearchStore((state) => state.scope);
  const text = useResearchStore((state) => state.text);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy || !text.trim()}
      title="Follow this search — a node in your tree that shows new results since you last looked (checked when opened, and daily)"
      onClick={async () => {
        setBusy(true);
        const target = currentAddTarget();
        try {
          const follow = await researchApi.followSearch(scope, text, target.parentId);
          syncTreeQuietly();
          toast.success(`Following in ${target.label}`, {
            description: "New results will show on the follow's page.",
            action: { label: "Open", onClick: () => useContentStore.getState().setSelectedContentId(follow.contentId, { contentType: "external", pin: true }) },
          });
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Couldn't follow it");
        } finally {
          setBusy(false);
        }
      }}
      className="inline-flex items-center gap-1 rounded-full border border-black/10 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50 dark:border-white/10"
    >
      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <BellPlus className="h-3 w-3" />}
      Follow
    </button>
  );
}
