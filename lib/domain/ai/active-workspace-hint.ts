import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";

/**
 * The workspace the user is in right now, for the chat request body. The server
 * only believes it for a workspace the user owns and an AI may see (a hidden or
 * foreign id reads as none), so this can be a plain read of the store.
 */
export function getActiveWorkspaceIdHint(): string | null {
  return useWorkspaceStore.getState().activeWorkspaceId ?? null;
}
