/**
 * Right Sidebar Content (Client Component)
 *
 * Shows the Context tab, AI chat and the other tabs based on active tab.
 * State is managed by parent RightSidebar component.
 */

"use client";

import { isUuid } from "@/lib/domain/content/uuid";
import { createElement } from "react";
import { ModelContextTab } from "@/components/content/ModelContextTab";
import { MultiConversationSidebar } from "../ai/MultiConversationSidebar";
import { PropertiesPanel } from "../blocks/PropertiesPanel";
import { useContentStore } from "@/state/content-store";
import { useChatAskStore } from "@/state/chat-ask-store";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import {
  useClaimedContentSidebarPanel,
  useExtensionRightSidebarPanel,
} from "@/lib/extensions/client-registry";
import { StudioTab } from "@/extensions/studio/components/StudioTab";
import { ContextTab } from "@/components/content/ai-context/ContextTab";
import { DataSchemaRail } from "@/components/content/data/DataSchemaRail";
import { TemplateFieldsPanel } from "@/components/content/docx-templates/TemplateFieldsPanel";
import { CommentsTab } from "@/components/content/comments/CommentsTab";
import type { RightSidebarTab } from "@/state/right-sidebar-state-store";

interface RightSidebarContentProps {
  activeTab: RightSidebarTab;
}

export function RightSidebarContent({ activeTab }: RightSidebarContentProps) {
  const selectedContentId = useContentStore((s) => s.selectedContentId);
  const chatAsk = useChatAskStore((s) => s.ask);
  const activeView = useLeftPanelViewStore((state) => state.activeView);
  const ExtensionRightSidebarPanel = useExtensionRightSidebarPanel(activeView);
  const claimedPanel = useClaimedContentSidebarPanel(selectedContentId);

  if (activeTab === "extension" && claimedPanel && selectedContentId) {
    return (
      <div className="flex-1 overflow-hidden">
        {createElement(claimedPanel.component, { contentId: selectedContentId })}
      </div>
    );
  }

  if (activeTab === "view" && ExtensionRightSidebarPanel) {
    return (
      <div className="flex-1 overflow-hidden">
        {createElement(ExtensionRightSidebarPanel)}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-hidden">
      {/* Outline, links, tags and publishing live inside the Context tab. */}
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
