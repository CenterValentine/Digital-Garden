import { useContentStore } from "@/state/content-store";

/**
 * Rename a chat everywhere it shows. The server renames the chat's content
 * node too, so the file tree and open tabs are told here (they follow content,
 * not conversations); chat surfaces hear it on the conversation event stream.
 * Throws when the rename was not saved.
 */
export async function renameConversation(
  conversationId: string,
  title: string,
): Promise<void> {
  const res = await fetch(
    `/api/conversations/${encodeURIComponent(conversationId)}`,
    {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    },
  );
  if (!res.ok) throw new Error("Rename failed");
  const body = await res.json().catch(() => null);
  const nodeId: string | null = body?.data?.archivedToContentNodeId ?? null;
  if (!nodeId) return;
  window.dispatchEvent(
    new CustomEvent("content-updated", {
      detail: { contentId: nodeId, updates: { title } },
    }),
  );
  // The event only updates the SELECTED tab's title; this node may be open in
  // a tab that isn't selected.
  useContentStore.getState().updateContentTab(nodeId, { title });
}
