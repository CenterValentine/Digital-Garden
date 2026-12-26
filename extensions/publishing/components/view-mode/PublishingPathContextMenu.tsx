"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FolderPlus, Pencil, Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { absoluteAddress } from "../../lib/client-api";
import type { SiteMapSection, SiteMapSite } from "../../lib/site-map";
import { openSectionDetails } from "../sidebar/SectionDetails";
import { CreatePublicPathDialog } from "../dialogs/CreatePublicPathDialog";

interface MenuPosition { x: number; y: number }

interface PublishingPathContextMenuProps {
  site: SiteMapSite;
  section: SiteMapSection;
  position: MenuPosition;
  onClose: () => void;
}

export function PublishingPathContextMenu({
  site,
  section,
  position,
  onClose,
}: PublishingPathContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [creating, setCreating] = useState(false);

  // Adjust position to keep menu in viewport
  const [adjustedPos, setAdjustedPos] = useState(position);
  useEffect(() => {
    if (!menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let { x, y } = position;
    if (x + rect.width > vw - 8) x = vw - rect.width - 8;
    if (y + rect.height > vh - 8) y = vh - rect.height - 8;
    setAdjustedPos({ x, y });
  }, [position]);

  // Close on outside click or Escape
  useEffect(() => {
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") onClose(); }
    function onDown(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [onClose]);

  function copyUrl() {
    if (section.publicUrl === null) return;
    const url = absoluteAddress(section.publicUrl);
    void navigator.clipboard.writeText(url).then(() => toast.success("Address copied", { description: url }));
    onClose();
  }

  // Dialogs render above the context menu overlay
  if (creating) {
    return <CreatePublicPathDialog site={site} parent={section} onClose={onClose} />;
  }

  const menu = (
    <div
      ref={menuRef}
      data-context-menu
      className="fixed z-[200] min-w-[200px] rounded-md border border-white/20 bg-white/95 shadow-lg backdrop-blur-sm dark:bg-gray-900/95 overflow-hidden"
      style={{ left: adjustedPos.x, top: adjustedPos.y }}
    >
      {/* Path label (subtle title on top, matches file-tree section-label vibe) */}
      <div className="px-2.5 pt-1.5 pb-1 text-[10px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400 truncate border-b border-gray-200/60 dark:border-gray-700/60">
        {section.title}
      </div>

      <div className="px-1.5 py-1">
        <MenuItem icon={<FolderPlus className="h-4 w-4" />} onClick={() => setCreating(true)}>
          New section inside
        </MenuItem>

        <MenuItem icon={<Pencil className="h-4 w-4" />} onClick={() => { openSectionDetails(section.id); onClose(); }}>
          Edit
        </MenuItem>

        <MenuItem icon={<Copy className="h-4 w-4" />} onClick={copyUrl}>
          Copy address
        </MenuItem>

        <MenuItem
          icon={<ExternalLink className="h-4 w-4" />}
          onClick={() => {
            if (section.publicUrl !== null) window.open(section.publicUrl, "_blank", "noopener");
            onClose();
          }}
        >
          Open in browser
        </MenuItem>
      </div>
    </div>
  );

  return createPortal(menu, document.body);
}

/**
 * Item styling mirrors the file-tree ContextMenu in
 * components/content/context-menu/ContextMenu.tsx so the two surfaces
 * feel like the same affordance. Future: extract into a shared
 * MenuItem primitive used by both (see BACKLOG: context-menu unification).
 */
function MenuItem({
  icon,
  children,
  onClick,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-2 px-2.5 py-1 text-left text-sm rounded-sm transition-colors text-gray-900 hover:bg-primary-fill/10 hover:text-primary dark:text-gray-100"
    >
      <span className="shrink-0 text-current opacity-70">{icon}</span>
      <span className="truncate">{children}</span>
    </button>
  );
}
