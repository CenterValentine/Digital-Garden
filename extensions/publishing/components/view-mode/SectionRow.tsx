"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { useMobileUiStore } from "@/state/mobile-ui-store";
import { useRightPanelCollapseStore } from "@/state/right-panel-collapse-store";
import { useRightSidebarStateStore } from "@/state/right-sidebar-state-store";
import { summarize, type SiteMapArticle, type SiteMapSection, type SiteMapSite } from "../../lib/site-map";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { PUBLISH_STATE_ICON } from "../icons/state-icon-map";
import { openSectionDetails } from "../sidebar/SectionDetails";
import { PublishingPathContextMenu } from "./PublishingPathContextMenu";

const rowCls = "mx-1 flex items-center gap-1 rounded-sm pr-2 text-xs";
const hoverCls = "hover:bg-wash-1";
const focusCls = "focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const indent = (depth: number) => ({ paddingLeft: `${0.25 + depth * 0.75}rem` });

interface SectionRowProps {
  site: SiteMapSite;
  section: SiteMapSection;
  depth: number;
}

export function SectionRow({ site, section, depth }: SectionRowProps) {
  const expanded = usePublishTreeStore((s) => s.expandedPathIds.has(section.id));
  const selected = usePublishTreeStore((s) => s.selectedPathId === section.id);
  const setPathExpanded = usePublishTreeStore((s) => s.setPathExpanded);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const hasContents = section.sections.length + section.articles.length > 0;

  return (
    <li>
      <div
        className={cn(rowCls, hoverCls, selected && "surface-selected")}
        style={indent(depth)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        <button
          type="button"
          className={cn("shrink-0 rounded p-1 text-ink-muted", focusCls, !hasContents && "invisible")}
          aria-expanded={expanded}
          aria-label={`${expanded ? "Collapse" : "Expand"} ${section.title}`}
          onClick={() => setPathExpanded(section.id, !expanded)}
        >
          <ChevronRight className={cn("h-3 w-3 transition-transform", expanded && "rotate-90")} aria-hidden />
        </button>
        <button
          type="button"
          className={cn("min-w-0 flex-1 rounded-sm py-1 text-left", focusCls)}
          aria-current={selected || undefined}
          onClick={() => {
            if (hasContents) setPathExpanded(section.id, true);
            openSectionDetails(section.id);
          }}
        >
          <span className="flex items-baseline gap-1.5">
            <span className="truncate font-medium text-ink">{section.title}</span>
            <span className="truncate font-mono text-[11px] text-ink-muted">/{section.slug}</span>
          </span>
          <span className="block truncate text-[11px] text-ink-muted">{summarize(section)}</span>
        </button>
      </div>
      {menu && (
        <PublishingPathContextMenu site={site} section={section} position={menu} onClose={() => setMenu(null)} />
      )}
      {expanded && hasContents && (
        <ul>
          {section.sections.map((child) => (
            <SectionRow key={child.id} site={site} section={child} depth={depth + 1} />
          ))}
          {section.articles.map((article) => (
            <ArticleRow key={article.id} article={article} depth={depth + 1} />
          ))}
        </ul>
      )}
    </li>
  );
}

function ArticleRow({ article, depth }: { article: SiteMapArticle; depth: number }) {
  const live = article.state === "published";
  const [status, color] =
    article.publicUrl === null
      ? ["Not reachable", "text-ink-brand"]
      : [
          PUBLISH_STATE_ICON[article.state].label,
          live ? "text-ink-accent" : "text-ink-muted",
        ];

  function open() {
    const { contentNodeId } = article;
    const sidebar = useRightSidebarStateStore.getState();
    sidebar.setViewPanelOpen(false);
    usePublishTreeStore.getState().setSelectedPathId(null);
    useMobileUiStore.getState().closeDrawer();
    if (article.publicUrl === null) {
      // Move, which repairs it, is in the note's Publish tab.
      sidebar.setActiveTab(contentNodeId, "publish");
      useRightPanelCollapseStore.getState().setCollapsed(false);
    }
    void useWorkspaceStore.getState().requestOpenContent(contentNodeId, { title: article.title });
  }

  return (
    <li>
      <button
        type="button"
        onClick={open}
        className={cn(rowCls, hoverCls, focusCls, "w-[calc(100%-0.5rem)] py-1 text-left")}
        style={{ paddingLeft: `${1.75 + (depth - 1) * 0.75}rem` }}
        title="Open the note"
      >
        <span className="min-w-0 flex-1 truncate text-ink">{article.title}</span>
        <span className={cn("flex shrink-0 items-center gap-1 text-[11px]", color)}>
          <span
            className={cn("h-1.5 w-1.5 rounded-full border border-current", live && "bg-current")}
            aria-hidden
          />
          {status}
        </span>
      </button>
    </li>
  );
}
