import { useMemo } from "react";
import { create } from "zustand";
import { useConversationCacheStore } from "./conversation-cache-store";

/**
 * Which chats the user left with a reply they never saw.
 *
 * The chat panel unmounts when another rail tab is picked, so a reply that was
 * still arriving is cut off from the screen the moment the user looks away. That
 * is how a Folder Studio run goes unnoticed: start it, move on, forget it. This
 * store remembers it, and the rail shows a dot until the chat is looked at again.
 *
 * Set when a conversation stops being viewed while its turn is still running;
 * cleared when it is next viewed. There is no timestamp to compare against the
 * server's clock on purpose: "left it mid-reply" is something only this browser
 * knows, and it is the case that otherwise leaves no trace at all.
 *
 * IN MEMORY ONLY. Browser storage is shared by every account that signs in on
 * this browser, and a conversation id has no business outliving the session.
 * `forgetChatUnreadBrowserState` is wired into `forgetAccountBrowserState`.
 */

interface ChatUnreadState {
  /** conversationId → true while the chat has a reply the user hasn't seen. */
  unread: Record<string, true>;
  markUnread: (conversationId: string) => void;
  markRead: (conversationId: string) => void;
}

export const useChatUnreadStore = create<ChatUnreadState>((set) => ({
  unread: {},
  markUnread: (conversationId) =>
    set((s) =>
      s.unread[conversationId]
        ? s
        : { unread: { ...s.unread, [conversationId]: true } },
    ),
  markRead: (conversationId) =>
    set((s) => {
      if (!s.unread[conversationId]) return s;
      const { [conversationId]: _seen, ...rest } = s.unread;
      return { unread: rest };
    }),
}));

/** Sign-out and sign-up call this (via `forgetAccountBrowserState`). */
export function forgetChatUnreadBrowserState(): void {
  useChatUnreadStore.setState({ unread: {} });
}

/** Does any of these chat tabs carry an unseen reply? */
export function hasUnreadChat(
  tabs: ReadonlyArray<{ conversationId: string }> | undefined,
  unread: Readonly<Record<string, true>>,
): boolean {
  return Boolean(tabs?.some((t) => unread[t.conversationId]));
}

/** One conversation's flag, for its tab in the chat rail. */
export function useIsChatUnread(conversationId: string): boolean {
  return useChatUnreadStore((s) => Boolean(s.unread[conversationId]));
}

/**
 * Does the content's chat rail hold an unseen reply? Reads the tab cache the
 * chat rail already keeps (no request of its own), so it is exact for any
 * content whose chat has been opened this session — which is every chat that
 * could have been left mid-reply.
 */
export function useHasUnreadChat(contentId: string | null | undefined): boolean {
  const tabs = useConversationCacheStore((s) =>
    contentId ? s.tabsByContent[contentId] : undefined,
  );
  const unread = useChatUnreadStore((s) => s.unread);
  return useMemo(() => hasUnreadChat(tabs, unread), [tabs, unread]);
}
