"use client";

import { useState } from "react";
import { ChevronRight, Copy, ExternalLink, FileText, FolderPlus, Globe, Pencil } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { useMobileUiStore } from "@/state/mobile-ui-store";
import { useRightPanelCollapseStore } from "@/state/right-panel-collapse-store";
import { useRightSidebarStateStore } from "@/state/right-sidebar-state-store";
import { summarize, type SiteMapArticle, type SiteMapSection, type SiteMapSite } from "../../lib/site-map";
import { usePublishTreeStore } from "../../state/publish-tree-store";
import { PUBLISH_STATE_ICON } from "../icons/state-icon-map";
import { editSection, openSectionDetails } from "../sidebar/SectionDetails";
import { CreatePublicPathDialog } from "../dialogs/CreatePublicPathDialog";
import { copyAddress, openAddress, useRowMenu, type RowMenuItem } from "./RowMenu";

const rowCls = "group mx-1 flex items-center gap-1 rounded-sm pr-1 text-xs hover:bg-wash-1";
const focusCls = "focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

interface SectionRowProps {
  site: SiteMapSite;
  section: SiteMapSection;
}

export function SectionRow({ site, section }: SectionRowProps) {
  const expanded = usePublishTreeStore((s) => s.expandedPathIds.has(section.id));
  const selected = usePublishTreeStore((s) => s.selectedPathId === section.id);
  const setPathExpanded = usePublishTreeStore((s) => s.setPathExpanded);
  const [creating, setCreating] = useState(false);
  const hasContents = section.sections.length + section.articles.length > 0;
  const { publicUrl } = section;

  const items: RowMenuItem[] = [
    { label: "Edit", icon: Pencil, onSelect: () => editSection(section.id) },
    { label: "New section inside", icon: FolderPlus, onSelect: () => setCreating(true) },
  ];
  if (publicUrl !== null) {
    items.push(
      { label: "Copy address", icon: Copy, onSelect: () => copyAddress(publicUrl) },
      { label: "Open in browser", icon: ExternalLink, onSelect: () => openAddress(publicUrl) },
    );
  }
  const { rowProps, menu } = useRowMenu(section.title, items);

  return (
    <li>
      <div className={cn(rowCls, "pl-1", selected && "surface-selected")} {...rowProps}>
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
          className={cn("flex min-w-0 flex-1 items-baseline gap-2 rounded-sm py-1.5 text-left", focusCls)}
          // The path alone says where it is; the name is one hover away.
          title={section.title}
          aria-label={`${section.title}, /${section.slug}, ${summarize(section)}`}
          aria-current={selected || undefined}
          onClick={() => {
            if (hasContents) setPathExpanded(section.id, true);
            openSectionDetails(section.id);
          }}
        >
          <span className="min-w-0 flex-1 truncate font-mono text-ink">/{section.slug}</span>
          <span className="max-w-[50%] shrink-0 truncate text-[11px] text-ink-muted">{summarize(section)}</span>
        </button>
        {menu}
      </div>
      {creating && <CreatePublicPathDialog site={site} parent={section} onClose={() => setCreating(false)} />}
      {expanded && hasContents && (
        // The line runs down from the arrow, so what is inside reads as one group.
        <ul className="ml-[1.0625rem] border-l border-(--edge)">
          {section.sections.map((child) => (
            <SectionRow key={child.id} site={site} section={child} />
          ))}
          {section.articles.map((article) => (
            <ArticleRow key={article.id} article={article} />
          ))}
        </ul>
      )}
    </li>
  );
}

function ArticleRow({ article }: { article: SiteMapArticle }) {
  const { publicUrl } = article;
  const live = article.state === "published";
  const [status, color] =
    publicUrl === null
      ? ["Not reachable", "text-ink-brand"]
      : [
          PUBLISH_STATE_ICON[article.state].label,
          live ? "text-ink-accent" : "text-ink-muted",
        ];

  function open(publishTab: boolean) {
    const { contentNodeId } = article;
    const sidebar = useRightSidebarStateStore.getState();
    sidebar.setViewPanelOpen(false);
    usePublishTreeStore.getState().setSelectedPathId(null);
    useMobileUiStore.getState().closeDrawer();
    if (publishTab) {
      sidebar.setActiveTab(contentNodeId, "publish");
      useRightPanelCollapseStore.getState().setCollapsed(false);
    }
    void useWorkspaceStore.getState().requestOpenContent(contentNodeId, { title: article.title });
  }

  const items: RowMenuItem[] = [
    { label: "Open the note", icon: FileText, onSelect: () => open(false) },
    { label: "Publish settings", icon: Globe, onSelect: () => open(true) },
  ];
  if (publicUrl !== null && live) {
    items.push(
      { label: "Copy address", icon: Copy, onSelect: () => copyAddress(publicUrl) },
      { label: "Open in browser", icon: ExternalLink, onSelect: () => openAddress(publicUrl) },
    );
  }
  const { rowProps, menu } = useRowMenu(article.title, items);

  return (
    <li>
      <div className={cn(rowCls, "pl-7")} {...rowProps}>
        <button
          type="button"
          // Move, which repairs an unreachable article, is in the note's Publish tab.
          onClick={() => open(publicUrl === null)}
          className={cn("flex min-w-0 flex-1 items-center gap-1 rounded-sm py-1 text-left", focusCls)}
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
        {menu}
      </div>
    </li>
  );
}
