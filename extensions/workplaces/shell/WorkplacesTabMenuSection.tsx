"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Copy } from "lucide-react";
import { toast } from "sonner";
import type { ExtensionShellTabMenuSectionProps } from "@/lib/extensions/types";
import { resolveTabMenuCapabilities } from "@/lib/extensions/client-registry";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import {
  copyTreeItems,
  ensureAltTracker,
} from "@/lib/features/content/tree-clipboard";
import { useTabMoveTargets } from "./use-tab-move-targets";
import { WorkplaceTargetFlyout, type WorkplaceTarget } from "./WorkplaceTargetFlyout";

const ROW_CLASS =
  "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left transition-colors hover:bg-black/5 dark:hover:bg-white/10";

/**
 * Moving a tab to a workplace is a DRAG: drop it on the workplaces control in
 * the nav (extensions/workplaces/shell/WorkspaceDropTarget.tsx; hold to follow
 * it there, Alt to duplicate instead). This menu keeps one "Move to workspace"
 * row for the pointers that cannot drag an HTML5 tab: touch. Mouse users get
 * a one-line hint under the Copy-link header (owner ask, 2026-12-17: drop the
 * duplicated "Move to" / "Duplicate to" flyouts).
 */
function useTouchPointer() {
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(pointer: coarse)");
    const sync = () => setTouch(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return touch;
}

export function WorkplacesTabMenuSection({
  tab,
  closeMenu,
}: ExtensionShellTabMenuSectionProps) {
  const activeWorkspaceId = useWorkspaceStore((state) => state.activeWorkspaceId);
  const moveTabsToWorkspace = useWorkspaceStore(
    (state) => state.moveTabsToWorkspace
  );
  const ensureWorkbench = useWorkspaceStore((state) => state.ensureWorkbench);
  // What this tab's content allows — an extension's virtual tab (the reader's
  // Library, Research, a scripture collection) is not a ContentNode, so a
  // copied link or a move would be a no-op; its owner says what still applies
  // (lib/extensions/types.ts: TabMenuCapabilities).
  const can = resolveTabMenuCapabilities(tab.contentId);
  const touch = useTouchPointer();

  // Alt at Copy-click = strictly the URL — the tracker must be live while
  // the menu is open, before any click lands.
  useEffect(() => {
    ensureAltTracker();
  }, []);

  // The menu section only mounts while the menu is open, so fetching is
  // always on.
  const { groups } = useTabMoveTargets(true);

  const [flyoutAnchor, setFlyoutAnchor] = useState<HTMLElement | null>(null);

  const resolveTarget = async (target: WorkplaceTarget) =>
    target.kind === "workspace"
      ? target.workspaceId
      : (target.bench.workbenchId ??
        (await ensureWorkbench(target.parentWorkspaceId, target.bench.folderId)).id);

  const pick = async (target: WorkplaceTarget) => {
    closeMenu();
    try {
      const workspaceId = await resolveTarget(target);
      await moveTabsToWorkspace(workspaceId, [
        { id: tab.id, contentId: tab.contentId, title: tab.title },
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to move tab");
    }
  };

  return (
    <>
      <div className="flex items-center gap-2 px-2 py-1">
        <span className="min-w-0 flex-1 truncate text-xs text-gray-500">
          {tab.title || "Untitled"}
        </span>
        {can.copyLink && (
        <button
          type="button"
          title="Copy link"
          aria-label="Copy link"
          className="shrink-0 rounded p-1 text-gray-500 transition-colors hover:bg-black/5 hover:text-gray-800 dark:hover:bg-white/10 dark:hover:text-gray-100"
          onClick={() => {
            closeMenu();
            // Same dual-flavor payload as the file tree (owner spec
            // 2026-08-10): URL as text, wiki-link html for note paste,
            // @-mention on chat paste — and tree paste rides along for free.
            void copyTreeItems(
              [
                {
                  id: tab.contentId,
                  title: tab.title || "Untitled",
                  contentType: tab.contentType ?? "note",
                },
              ],
              "copy",
            );
          }}
        >
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        )}
      </div>
      {!touch && can.move ? (
        <p className="px-2 pb-1.5 pt-0.5 text-[11px] leading-snug text-gray-500">
          Drag to a workspace to move · ⌥/Alt-drag duplicates · ⌘/Ctrl-click selects several
        </p>
      ) : null}
      {touch && can.move ? (
        <>
          <div className="my-1 h-px bg-black/10 dark:bg-white/10" />
          <button
            type="button"
            className={`${ROW_CLASS} ${flyoutAnchor ? "bg-black/5 dark:bg-white/10" : ""}`}
            aria-haspopup="menu"
            aria-expanded={flyoutAnchor !== null}
            onClick={(event) => setFlyoutAnchor(event.currentTarget)}
          >
            <span className="flex-1 truncate">Move to workspace</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-400" aria-hidden="true" />
          </button>
        </>
      ) : null}
      {!can.move && !can.copyLink ? (
        <p className="px-2 pb-1.5 pt-1 text-[11px] leading-snug text-gray-500">
          This tab isn&apos;t a file: it can&apos;t be linked or moved as content.
        </p>
      ) : null}
      {flyoutAnchor ? (
        <WorkplaceTargetFlyout
          anchor={flyoutAnchor}
          label="Move to workspace"
          groups={groups}
          activeWorkspaceId={activeWorkspaceId}
          onPointerEnter={() => undefined}
          onPick={(target) => void pick(target)}
        />
      ) : null}
    </>
  );
}
