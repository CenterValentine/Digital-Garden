/**
 * A studio tool runs in the folder's chat — and only a SAVED chat is kept.
 *
 * The chat route persists a turn only when it carries a conversationId, so a
 * tool that fired into the sidebar's blank "How can I help?" state produced a
 * scratch chat: it streamed, then vanished the moment the user left the chat
 * rail, with no tab to find it again. A typed first message avoids that because
 * the panel creates the conversation first; the studio hand-off skipped that
 * step. This module is that step, done before the hand-off.
 *
 * Pure on purpose (the store and `fetch` come in through `deps`) so
 * `pnpm studio:chat:check` can pin the decision without a browser.
 */

export interface FolderChatDeps {
  /** The folder's chat tabs, freshly fetched (never a stale-empty cache). */
  loadTabs: (folderId: string) => Promise<ReadonlyArray<{ conversationId: string }>>;
  /** Create a saved chat on the folder (snapshot association + tree node). */
  createChat: (folderId: string) => Promise<void>;
  /** The tab list again once the chat exists, so the rail binds to it. */
  reloadTabs: (folderId: string) => Promise<unknown>;
}

/**
 * Make sure the folder has at least one saved chat for the tool's prompt to
 * land in. An existing chat is reused (the prompt joins the conversation the
 * rail opens on, as before); a folder with none gets one.
 */
export async function ensureFolderChat(
  folderId: string,
  deps: FolderChatDeps,
): Promise<"existing" | "created"> {
  const tabs = await deps.loadTabs(folderId);
  if (tabs.length > 0) return "existing";
  await deps.createChat(folderId);
  await deps.reloadTabs(folderId);
  return "created";
}

/** The request body the panel itself sends for a first message on content. */
export function folderChatCreateBody(folderId: string): {
  snapshotContentNodeIds: string[];
  originContentNodeId: string;
} {
  return {
    snapshotContentNodeIds: [folderId],
    // The content this chat is started FROM: the server nests the chat under
    // it in the tree, so it appears there and owns its outputs.
    originContentNodeId: folderId,
  };
}
