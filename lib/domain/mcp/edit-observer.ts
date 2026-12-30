/**
 * Who wants to hear that an AI edited an item. The MCP route listens, to note
 * which chat did it (CHAT-PROVENANCE-PLAN). The server only announces: AI chat
 * code imports the server (Scribe runs its tools in-process), and no AI code may
 * be able to reach the chat-link module (`chat-provenance:check`).
 */
import { AsyncLocalStorage } from "node:async_hooks";

export interface ItemEdit {
  userId: string;
  contentId: string;
  clientName: string;
}

const observers = new AsyncLocalStorage<(edit: ItemEdit) => void>();

export function runWithEditObserver<T>(observer: (edit: ItemEdit) => void, fn: () => T): T {
  return observers.run(observer, fn);
}

export function announceItemEdit(edit: ItemEdit): void {
  observers.getStore()?.(edit);
}
