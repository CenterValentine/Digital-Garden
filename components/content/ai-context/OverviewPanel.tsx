/**
 * Overview — the first view of the Context tab: what an item is (its
 * description) and what is in it (a note's headings, a chat's messages).
 */

"use client";

import { AddDescriptionButton, DescriptionText } from "@/components/content/description/Description";
import { ChatOutlinePanel } from "@/components/content/ChatOutlinePanel";
import { OutlinePanel } from "@/components/content/OutlinePanel";
import { isUuid } from "@/lib/domain/content/uuid";
import { useContentStore } from "@/state/content-store";
import { useOutlineStore } from "@/state/outline-store";
import type { ChatOutlineEntry } from "@/lib/domain/ai/chat-outline";
import type { OutlineHeading } from "@/lib/domain/content/outline-extractor";

export function OverviewPanel({ contentId }: { contentId: string }) {
  const contentType = useContentStore((s) => s.selectedContentType);
  const outline = useOutlineStore((s) => s.getViewState(contentId).outline);
  const setActiveHeadingId = useOutlineStore((s) => s.setActiveHeadingId);

  // MarkdownEditor and ChatViewer listen for these and scroll.
  const handleHeadingClick = (heading: OutlineHeading) => {
    setActiveHeadingId(contentId, heading.id);
    window.dispatchEvent(
      new CustomEvent("scroll-to-heading", {
        detail: { position: heading.position, id: heading.id, text: heading.text, level: heading.level },
      })
    );
  };
  const handleChatEntryClick = (entry: ChatOutlineEntry) => {
    window.dispatchEvent(
      new CustomEvent("scroll-to-chat-message", {
        detail: { messageIndex: entry.messageIndex, entryId: entry.id },
      })
    );
  };

  return (
    <div className="flex h-full flex-col">
      {isUuid(contentId) && (
        <div className="shrink-0 px-3 pb-3 pt-2">
          <p className="mb-1 text-xs font-medium text-ink-muted">Description</p>
          <DescriptionText contentId={contentId} place="overview" />
          <AddDescriptionButton contentId={contentId} place="overview" className="-ml-2" />
        </div>
      )}
      <div className="min-h-0 flex-1">
        {contentType === "chat" ? (
          <ChatOutlinePanel contentId={contentId} onEntryClick={handleChatEntryClick} />
        ) : contentType === "note" ? (
          <OutlinePanel contentId={contentId} outline={outline} onHeadingClick={handleHeadingClick} />
        ) : null}
      </div>
    </div>
  );
}
