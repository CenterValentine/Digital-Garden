/**
 * "Ask AI" on a reader selection (RESEARCH-READER-PLAN §8 "explain selection"):
 * a new chat on the open book / paper / passage with the quoted text already
 * in the composer, ready to ask about (or send as is). Virtual tabs (a
 * scripture collection) have no node to start a chat on: the chat opens as
 * it is, and the selection reaches the AI through the reader's context.
 */

import { toast } from "sonner";
import { isUuid } from "@/lib/domain/content/uuid";
import { revealRightSidebarTab } from "@/lib/features/content/reveal-right-sidebar";
import { useChatAskStore } from "@/state/chat-ask-store";
import { useReaderSession } from "../state/reader-store";

export function askAiAboutSelection(input: { contentId: string; text: string; title: string; where?: string | null }): void {
  const quote = input.text.trim().replace(/\s+/g, " ").slice(0, 2_000);
  if (!quote) return;
  useReaderSession.getState().setAskedSelection(input.contentId, { text: quote, where: input.where ?? null });
  // The passage is on its way to the chat: drop the page selection so the popover doesn't come back.
  window.getSelection()?.removeAllRanges();
  revealRightSidebarTab(input.contentId, "chat");
  if (isUuid(input.contentId)) {
    const source = `“${input.title}”${input.where ? `, ${input.where}` : ""}`;
    useChatAskStore.getState().request(input.contentId, `Explain this passage from ${source}:\n\n> ${quote}\n\n`);
  } else {
    toast.info("Ask in the chat — it can see your selection");
  }
}
