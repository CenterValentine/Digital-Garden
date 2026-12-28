import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { useMobileUiStore } from "@/state/mobile-ui-store";
import { revealContextSubTab } from "@/state/context-rail-store";

/** Open a note from the site map, on its Publish view when asked. */
export function openNote(contentNodeId: string, title: string, publishTab: boolean): void {
  useMobileUiStore.getState().closeDrawer();
  if (publishTab) revealContextSubTab(contentNodeId, "publish");
  void useWorkspaceStore.getState().requestOpenContent(contentNodeId, { title });
}
