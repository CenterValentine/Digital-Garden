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
 * Placement is the page's decision, not the shell's: the person's "Where in the
 * app" choice (Settings → Links & Desktop, `settings.links.placement`), read at
 * the moment the link arrives so a change applies to the very next link. The rule
 * that turns it into open options is `placementOpenOptions` (pure, gated).
 */

import { useEffect } from "react";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { placementOpenOptions } from "@/lib/domain/content/open-link-preferences";
import { nativeShellHas, onNativeShellMessage, postToNativeShell } from "@/lib/native-shell/client";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { resolveOppositePane, useContentStore, type WorkspacePaneId } from "@/state/content-store";
import { useSettingsStore } from "@/state/settings-store";

export function useNativeOpenContent(): void {
  useEffect(() => {
    if (!nativeShellHas("open-content")) return;

    const unsubscribe = onNativeShellMessage((message) => {
      if (message.type !== "native:open-content") return;
      const contentId = normalizeContentId(message.contentId);
      if (!contentId) return;
      const { layoutMode, activePaneId } = useContentStore.getState();
      const options = placementOpenOptions(
        useSettingsStore.getState().links?.placement,
        activePaneId,
        resolveOppositePane(layoutMode, activePaneId),
      );
      void useWorkspaceStore.getState().requestOpenContent(contentId, {
        ...options,
        paneId: options.paneId as WorkspacePaneId | undefined,
      });
    });
    postToNativeShell({ type: "web:open-content-ready", ready: true });

    return () => {
      postToNativeShell({ type: "web:open-content-ready", ready: false });
      unsubscribe();
    };
  }, []);
}
