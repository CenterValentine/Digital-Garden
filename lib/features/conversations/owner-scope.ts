/**
 * Whose chat is this? (LIVE-DEMOS-PLAN §7, D5)
 *
 * A Live Demo's assistant stores each prospect's chat as an ordinary
 * `Conversation` owned by the demo's creator, with `demoId` set. Those chats
 * belong to the demo, not to the owner's own chat history: they must never
 * appear in the chat list, chat search, the sidebar's "chats about this
 * note", MCP chat tools, AI context, trash, or the AI-runs inspector, and the
 * owner's chat route must never append to one.
 *
 * ONE predicate, spread into every owner-facing `Conversation` query:
 *
 *   prisma.conversation.findMany({ where: { ownerId, ...OWNER_CONVERSATION } })
 *
 * The demo's own transcript reader (extensions/live-demos/server/transcripts.ts)
 * and the demo sweep are the only readers that select chats WITH a demo.
 * `pnpm demos:gateway:check` fails the build if an owner surface queries
 * conversations without it.
 */

/** Spread into a `Prisma.ConversationWhereInput`: only the owner's own chats. */
export const OWNER_CONVERSATION = { demoId: null } as const;

/** The same rule for a row already loaded. */
export function isOwnerConversation(row: { demoId?: string | null }): boolean {
  return row.demoId === null || row.demoId === undefined;
}
