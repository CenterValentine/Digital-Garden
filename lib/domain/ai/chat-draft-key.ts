/** Where a chat's unsent text is kept in localStorage. */
export function chatDraftKey({
  conversationId,
  draftScope,
  contentId,
}: {
  conversationId?: string | null;
  /** One of several unsent chats on the same content, e.g. `block:<blockId>`. */
  draftScope?: string | null;
  contentId?: string | null;
}): string | null {
  if (conversationId) return `dg:chat-draft:conv:${conversationId}`;
  if (draftScope) return `dg:chat-draft:${draftScope}`;
  return contentId ? `dg:chat-draft:content:${contentId}` : null;
}
