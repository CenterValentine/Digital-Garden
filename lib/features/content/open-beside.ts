import { resolveOpenDestinationPane, useContentStore } from "@/state/content-store";
import { useSettingsStore } from "@/state/settings-store";

/**
 * Open content that is windowed inside a note as a workspace TAB (not a
 * browser tab), beside the note by the same rule the file tree uses: the
 * opposite pane in a split, the user's `openDestination` preference honoured,
 * the only pane when there is one. Pinned, so it is a real tab rather than a
 * preview the next open would replace; focus stays on the note so the next
 * open still computes "beside" from here.
 */
export function openContentBeside(
  contentId: string,
  { title, contentType }: { title: string; contentType: string },
): void {
  const { layoutMode, activePaneId, panes, openContentInPane } = useContentStore.getState();
  const destination = resolveOpenDestinationPane(
    layoutMode,
    activePaneId,
    (paneId) => (panes[paneId]?.tabIds.length ?? 0) === 0,
    useSettingsStore.getState().ui?.openDestination,
  );
  openContentInPane(contentId, destination, {
    title,
    contentType,
    pin: true,
    focusPane: destination === activePaneId,
  });
}
