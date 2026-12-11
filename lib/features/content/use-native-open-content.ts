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
 * Placement is the page's decision, not the shell's: today "a new tab" (a pinned
 * tab rather than replacing the preview tab); §1.6's "Where in the app"
 * preference replaces the constant when it lands.
 */

import { useEffect } from "react";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { nativeShellHas, onNativeShellMessage, postToNativeShell } from "@/lib/native-shell/client";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";

export function useNativeOpenContent(): void {
  useEffect(() => {
    if (!nativeShellHas("open-content")) return;

    const unsubscribe = onNativeShellMessage((message) => {
      if (message.type !== "native:open-content") return;
      const contentId = normalizeContentId(message.contentId);
      if (!contentId) return;
      void useWorkspaceStore.getState().requestOpenContent(contentId, { pin: true });
    });
    postToNativeShell({ type: "web:open-content-ready", ready: true });

    return () => {
      postToNativeShell({ type: "web:open-content-ready", ready: false });
      unsubscribe();
    };
  }, []);
}
