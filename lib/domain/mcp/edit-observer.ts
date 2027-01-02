/**
 * Who wants to hear that a chat used an item. The MCP route listens, to note
 * which chat it was (CHAT-PROVENANCE-PLAN). The server only announces: AI chat
 * code imports the server (Scribe runs its tools in-process), and no AI code may
 * be able to reach the chat-link module (`chat-provenance:check`).
 */
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * "write": the AI changed the item. "start": the chat made the note for the person
 * to write in (the note editor). "open": the chat showed it, in a card, in the
 * editor or as a link the person asked for, and changed nothing.
 */
export type ItemUse = "write" | "start" | "open";

export interface ItemEdit {
  userId: string;
  contentId: string;
  clientName: string;
  use: ItemUse;
}

const observers = new AsyncLocalStorage<(edit: ItemEdit) => void>();

export function runWithEditObserver<T>(observer: (edit: ItemEdit) => void, fn: () => T): T {
  return observers.run(observer, fn);
}

export function announceItemEdit(edit: ItemEdit): void {
  observers.getStore()?.(edit);
}
