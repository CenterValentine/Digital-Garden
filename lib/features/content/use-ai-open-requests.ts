"use client";

/**
 * Notes an AI asked to show the user (`garden_open`, MCP-APPS-PLAN §1.5).
 *
 * While the workspace is open and in use, ask the garden whether an AI left a
 * request, and act on it the way the person chose in Settings → Links &
 * Desktop → "When an AI wants to show you a note" (carried with the request, because
 * the answer must not need the database):
 *
 *   always   open it now, through the same router as a file-tree click
 *   ask      a prompt with an Open button; nothing opens until it is pressed
 *
 * Quiet by default: a page that is hidden or idle asks nothing (the scheduler's
 * discipline), so a request waits and is picked up when the person comes back,
 * which is what "Ask" wants. While an AI is working with the garden the server
 * answers "ask again in 3 s", so the wait after the AI's call is short.
 *
 * Mount it ONLY in the workspace (it needs the open router).
 */

import { useEffect } from "react";
import { toast } from "sonner";
import { registerPollingTask } from "@/lib/core/polling/scheduler";
import { normalizeContentId, normalizeWorkspaceRef } from "@/lib/domain/content/open-link";
import { pickLinkWorkspaceId } from "@/lib/domain/workspaces/deep-link-layout";
import { placementOpenOptions } from "@/lib/domain/content/open-link-preferences";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { resolveOppositePane, useContentStore, type WorkspacePaneId } from "@/state/content-store";
import { useSettingsStore } from "@/state/settings-store";

/** The scheduler's tick; each answer says how long to wait before really asking again. */
const SCHEDULER_TICK_MS = 3_000;
/** A prompt nobody answers goes away on its own; the request itself has lapsed by then. */
const PROMPT_MS = 60_000;

interface AiOpenRequest {
  contentId: string;
  title: string;
  client: string;
  mode: "ask" | "always";
  /** The workspace (id or `main`) the AI chose to keep it in; absent = this window's own. */
  workspaceId?: string;
}

/**
 * Also how WebMCP's `open_note` opens an item: one placement rule for every way an
 * AI opens a note.
 *
 * With a workspace (the AI kept related items together), an item meant for a
 * workspace OTHER than the one on screen is sent there as a tab, with the usual
 * "Go there" / Undo toast, instead of landing in whatever this window shows. It
 * never refuses: a workspace that is gone is Main, the same as a link.
 */
export function openNow(contentId: string, workspaceRef?: string | null, title = ""): void {
  const workspaceStore = useWorkspaceStore.getState();
  const ref = normalizeWorkspaceRef(workspaceRef);
  const targetId = ref ? pickLinkWorkspaceId(workspaceStore.workspaces, ref === "main" ? null : ref) : null;
  if (targetId && targetId !== workspaceStore.activeWorkspaceId) {
    void workspaceStore
      .sendContentToWorkspace(targetId, [{ id: contentId, title, contentType: null }])
      .catch((error) => toast.error(error instanceof Error ? error.message : "Couldn't send it to that workspace"));
    return;
  }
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
}

function handle(request: AiOpenRequest): void {
  const contentId = normalizeContentId(request.contentId);
  if (!contentId) return;
  if (request.mode === "always") {
    openNow(contentId, request.workspaceId, request.title);
    return;
  }
  // The title and client come from the garden and the token's name; they are
  // shown as text, never as markup.
  toast(`${request.client} wants to open “${request.title}”`, {
    id: `ai-open:${contentId}`,
    duration: PROMPT_MS,
    action: { label: "Open", onClick: () => openNow(contentId, request.workspaceId, request.title) },
  });
}

export function useAiOpenRequests(): void {
  useEffect(() => {
    let askAgainAt = 0;
    return registerPollingTask({
      id: "garden-ai-open-requests",
      intervalMs: SCHEDULER_TICK_MS,
      run: async () => {
        if (Date.now() < askAgainAt) return;
        // Wait out a failure too, so a server error is not asked about every tick.
        askAgainAt = Date.now() + 60_000;
        const response = await fetch("/api/open-requests", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!response.ok) return;
        const body = (await response.json().catch(() => null)) as {
          data?: { requests?: AiOpenRequest[]; nextPollMs?: number };
        } | null;
        const wait = body?.data?.nextPollMs;
        if (typeof wait === "number" && wait >= SCHEDULER_TICK_MS) askAgainAt = Date.now() + wait;
        for (const request of body?.data?.requests ?? []) handle(request);
      },
    });
  }, []);
}
