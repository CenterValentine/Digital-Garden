"use client";

/**
 * Open content handed over by the desktop shell, in place (MCP-APPS-PLAN §1.2).
 *
 * A `digitalgarden://open/<id>` link (from the `/open/<id>` launcher, Finder, the
 * `garden open` CLI) used to reload the whole window at `/content?content=<id>`.
 * While this hook is mounted, the workspace tells the shell it is listening
 * (`web:open-content-ready`), and the shell sends `native:open-content` instead;
 * the item opens through the same open router as a file-tree click
 * (`requestOpenContent`, D1 — never gated).
 *
 * Mount it ONLY in the workspace: a page without the router must not claim to be
 * ready, so a deep link there still loads the workspace.
 *
 * WHICH WORKSPACE. The shell routes a link for a workspace to a window that
 * already shows it (desktop/src/shared/deep-link-routing.ts), so the page tells the
 * shell which workspace it is showing (`web:active-workspace`) for as long as it is
 * listening. If the page has moved on by the time the link arrives, the item is
 * sent to the workspace the link named rather than dropped into the wrong one.
 *
 * Placement is the page's decision, not the shell's: the person's "Where in the
 * app" choice (Settings → Links & Desktop, `settings.links.placement`), read at
 * the moment the link arrives so a change applies to the very next link. The rule
 * that turns it into open options is `placementOpenOptions` (pure, gated).
 */

import { useEffect } from "react";
import { normalizeContentId, normalizeWorkspaceRef } from "@/lib/domain/content/open-link";
import { nativeShellHas, onNativeShellMessage, postToNativeShell } from "@/lib/native-shell/client";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { openNow } from "@/lib/features/content/use-ai-open-requests";

export function useNativeOpenContent(): void {
  useEffect(() => {
    if (!nativeShellHas("open-content")) return;

    // Tell the shell which workspace this window shows, now and whenever it changes.
    const announceWorkspace = () => {
      const { workspaces, activeWorkspaceId } = useWorkspaceStore.getState();
      const active = workspaces.find((workspace) => workspace.id === activeWorkspaceId);
      postToNativeShell({
        type: "web:active-workspace",
        workspace: active ? { id: active.id, isMain: active.isMain } : null,
      });
    };
    announceWorkspace();
    const unwatchWorkspace = useWorkspaceStore.subscribe((state, previous) => {
      if (state.activeWorkspaceId !== previous.activeWorkspaceId || state.workspaces !== previous.workspaces) {
        announceWorkspace();
      }
    });

    const unsubscribe = onNativeShellMessage((message) => {
      if (message.type !== "native:open-content") return;
      const contentId = normalizeContentId(message.contentId);
      if (!contentId) return;
      // `openNow` owns both cases: a workspace other than the one on screen gets the
      // item sent to it; otherwise it opens here with the person's placement choice.
      openNow(contentId, normalizeWorkspaceRef(message.workspace));
    });
    postToNativeShell({ type: "web:open-content-ready", ready: true });

    return () => {
      postToNativeShell({ type: "web:open-content-ready", ready: false });
      postToNativeShell({ type: "web:active-workspace", workspace: null });
      unwatchWorkspace();
      unsubscribe();
    };
  }, []);
}
