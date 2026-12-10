/**
 * Right Sidebar Content (Client Component)
 *
 * Shows outline, backlinks, and AI chat based on active tab.
 * State is managed by parent RightSidebar component.
 *
 * Sprint 41: Outline tab now renders ChatOutlinePanel for chat content types.
 */

"use client";

import { isUuid } from "@/lib/domain/content/uuid";
import { createElement } from "react";
import { OutlinePanel } from "../OutlinePanel";
import { ChatOutlinePanel } from "../ChatOutlinePanel";
import { ModelContextTab } from "@/components/content/ModelContextTab";
import { MultiConversationSidebar } from "../ai/MultiConversationSidebar";
import { PropertiesPanel } from "../blocks/PropertiesPanel";
import { useOutlineStore } from "@/state/outline-store";
import { useContentStore } from "@/state/content-store";
import { useChatAskStore } from "@/state/chat-ask-store";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import {
  useClaimedContentSidebarPanel,
  useExtensionRightSidebarPanel,
} from "@/lib/extensions/client-registry";
import { PublishTab } from "@/extensions/publishing/components/sidebar/PublishTab";
import { StudioTab } from "@/extensions/studio/components/StudioTab";
import { ContextTab } from "@/components/content/ai-context/ContextTab";
import { DataSchemaRail } from "@/components/content/data/DataSchemaRail";
import { TemplateFieldsPanel } from "@/components/content/docx-templates/TemplateFieldsPanel";
import { CommentsTab } from "@/components/content/comments/CommentsTab";
import type { OutlineHeading } from "@/lib/domain/content/outline-extractor";
import type { ChatOutlineEntry } from "@/lib/domain/ai/chat-outline";
import type { RightSidebarTab } from "@/state/right-sidebar-state-store";

interface RightSidebarContentProps {
  activeTab: RightSidebarTab;
}

export function RightSidebarContent({ activeTab }: RightSidebarContentProps) {
  const selectedContentId = useContentStore((s) => s.selectedContentId);
  const chatAsk = useChatAskStore((s) => s.ask);
  const selectedContentTitle = useContentStore((s) =>
    s.selectedContentId ? (s.tabs[`tab:${s.selectedContentId}`]?.title ?? null) : null
  );
  const outline = useOutlineStore((state) =>
    state.getViewState(selectedContentId).outline
  );
  const setActiveHeadingId = useOutlineStore((state) => state.setActiveHeadingId);
  const selectedContentType = useContentStore((s) => s.selectedContentType);
  const activeView = useLeftPanelViewStore((state) => state.activeView);
  const ExtensionRightSidebarPanel = useExtensionRightSidebarPanel(activeView);
  const claimedPanel = useClaimedContentSidebarPanel(selectedContentId);

  // Handle outline heading click — dispatches a CustomEvent that MarkdownEditor listens for
  const handleHeadingClick = (heading: OutlineHeading) => {
    if (!selectedContentId) return;
    setActiveHeadingId(selectedContentId, heading.id);
    window.dispatchEvent(
      new CustomEvent("scroll-to-heading", {
        detail: { position: heading.position, id: heading.id, text: heading.text, level: heading.level },
      })
    );
  };

  // Handle chat outline entry click — dispatches a CustomEvent that ChatViewer listens for
  const handleChatEntryClick = (entry: ChatOutlineEntry) => {
    window.dispatchEvent(
      new CustomEvent("scroll-to-chat-message", {
        detail: { messageIndex: entry.messageIndex, entryId: entry.id },
      })
    );
  };

  const isChat = selectedContentType === "chat";

  if (activeTab === "extension" && claimedPanel && selectedContentId) {
    return (
      <div className="flex-1 overflow-hidden">
        {createElement(claimedPanel.component, { contentId: selectedContentId })}
      </div>
    );
  }

  if (activeTab === "extension" && ExtensionRightSidebarPanel) {
    return (
      <div className="flex-1 overflow-hidden">
        {createElement(ExtensionRightSidebarPanel)}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-hidden">
      {/* Links + Tags live inside the Context tab's subrail since 2026-07-16. */}
      {activeTab === "outline" &&
        (isChat ? (
          <ChatOutlinePanel
            contentId={selectedContentId}
            onEntryClick={handleChatEntryClick}
          />
        ) : (
          <OutlinePanel
            contentId={selectedContentId}
            outline={outline}
            onHeadingClick={handleHeadingClick}
          />
        ))}
      {/* A virtual tab (reader:library) has no node to bind a chat to: the chat runs unbound. */}
      {activeTab === "chat" && (
        <MultiConversationSidebar
          contentId={selectedContentId && isUuid(selectedContentId) ? selectedContentId : null}
          // "Ask AI about this" (reader selections): a fresh chat on this content, the passage pre-filled.
          newChatNonce={chatAsk && chatAsk.contentId === selectedContentId ? chatAsk.nonce : undefined}
          newChatPrefill={chatAsk && chatAsk.contentId === selectedContentId ? chatAsk.prefill : undefined}
        />
      )}
      {activeTab === "properties" && <PropertiesPanel />}
      {activeTab === "publish" && (
        <PublishTab contentId={selectedContentId} contentTitle={selectedContentTitle} />
      )}
      {activeTab === "studio" && <StudioTab />}
      {activeTab === "context" && <ContextTab />}
      {activeTab === "comments" && <CommentsTab contentId={selectedContentId} />}
      {/* Keyed by content id: navigating between databases remounts the
          rail so its loaded schema and expansion state re-seed fresh. */}
      {activeTab === "templateFields" && selectedContentId && (
        <TemplateFieldsPanel contentId={selectedContentId} />
      )}
      {activeTab === "modelContext" && (
        <ModelContextTab contentId={selectedContentId} />
      )}
      {activeTab === "database" && (
        <DataSchemaRail
          key={selectedContentId ?? "none"}
          contentId={selectedContentId}
        />
      )}
    </div>
  );
}
