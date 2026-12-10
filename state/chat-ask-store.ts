/**
 * "Ask AI about this" requests from anywhere in the app (the reader's
 * selection popover today). A request names the content the new chat binds
 * to and a draft to pre-fill (never auto-sent); RightSidebarContent hands it
 * to the chat sidebar's new-chat seam (`newChatNonce` / `newChatPrefill`)
 * when that content is the one in view.
 */

import { create } from "zustand";

export interface ChatAskRequest {
  nonce: number;
  contentId: string;
  prefill: string;
}

interface ChatAskStore {
  ask: ChatAskRequest | null;
  request: (contentId: string, prefill: string) => void;
}

export const useChatAskStore = create<ChatAskStore>()((set, get) => ({
  ask: null,
  request: (contentId, prefill) => set({ ask: { nonce: (get().ask?.nonce ?? 0) + 1, contentId, prefill } }),
}));
