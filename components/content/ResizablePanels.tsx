/**
 * Resizable Panels (Client Component)
 *
 * Handles ONLY the resizing logic with Allotment.
 * Does not render content - that's done by the server layout.
 * M6: Added a global keyboard shortcut for the search toggle. It was Cmd+/
 * until 2026-10-12; that chord is the editor's "comment out prose" toggle
 * (private content, the universal toggle-comment binding in every code
 * editor), and the two fired together whenever the editor had focus. Search
 * now lives on Cmd+Shift+F — Obsidian's "search in all files" and VS Code's
 * "find in files" — which nothing else in the app or the browser claims.
 */

"use client";

import { useEffect, useRef, useState } from "react";
import { Allotment } from "allotment";
import "allotment/dist/style.css";
import { usePanelStore } from "@/state/panel-store";
import { useSearchStore } from "@/state/search-store";
import { useLeftPanelCollapseStore } from "@/state/left-panel-collapse-store";
import { useLeftPanelMode } from "@/lib/domain/content/use-left-panel-mode";
import { useRightPanelCollapseStore } from "@/state/right-panel-collapse-store";
import { ContextMenu } from "./context-menu/ContextMenu";
import { fileTreeActionProvider } from "./context-menu/file-tree-actions";
import { editorActionProvider } from "./context-menu/editor-actions";
import { FolderAssistantDialog } from "./dialogs/FolderAssistantDialog";
import { ImportSkillDialog } from "./dialogs/ImportSkillDialog";
import { CharterDescriptionDialog } from "./dialogs/CharterDescriptionDialog";
import { DataToFlashcardsDialog } from "./dialogs/DataToFlashcardsDialog";
import { ImagePreviewHost } from "./viewer/ImagePreviewHost";

interface ResizablePanelsProps {
  children: [
    React.ReactElement, // left panel
    React.ReactElement, // main panel
    React.ReactElement, // right panel
  ];
}

export function ResizablePanels({ children }: ResizablePanelsProps) {
  const {
    leftSidebarWidth,
    rightSidebarVisible,
    rightSidebarWidth,
    setLeftSidebarWidth,
    setRightSidebarWidth,
  } = usePanelStore();

  const toggleSearch = useSearchStore((state) => state.toggleSearch);
  // What is DRAWN (preference + URL arrival), not the stored preference.
  const panelMode = useLeftPanelMode();
  const setPanelMode = useLeftPanelCollapseStore((state) => state.setMode);
  const togglePanelCollapse = useLeftPanelCollapseStore((state) => state.toggleMode);
  const { isCollapsed: isRightPanelCollapsed, setCollapsed: setRightPanelCollapsed } = useRightPanelCollapseStore();

  const [isMounted, setIsMounted] = useState(false);

  // Auto-collapse the right panel when the viewport is too narrow for it.
  // Only collapses — never auto-expands — so the user's manual toggle is respected.
  useEffect(() => {
    const COLLAPSE_THRESHOLD_PX = 960;
    const check = () => {
      if (window.innerWidth < COLLAPSE_THRESHOLD_PX) {
        setRightPanelCollapsed(true);
      }
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [setRightPanelCollapsed]);

  // Track panel mode changes to enable CSS transitions only during toggle,
  // not during drag (which would make dragging feel laggy).
  const [isPanelTransitioning, setIsPanelTransitioning] = useState(false);
  const prevPanelMode = useRef(panelMode);
  useEffect(() => {
    if (prevPanelMode.current !== panelMode) {
      prevPanelMode.current = panelMode;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- audited, see BACKLOG.md
      setIsPanelTransitioning(true);
      const timer = setTimeout(() => setIsPanelTransitioning(false), 280);
      return () => clearTimeout(timer);
    }
  }, [panelMode]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsMounted(true);
    }, 100);
    return () => clearTimeout(timer);
  }, []);

  // Global keyboard shortcut: Cmd+Shift+F to toggle search and expand panel
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd+Shift+F (Mac) or Ctrl+Shift+F (Windows/Linux). With Shift held,
      // `key` arrives upper-cased on most layouts, so compare case-folded.
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        // Ensure panel is expanded when toggling search
        if (panelMode === "hidden") {
          setPanelMode("full");
        }
        toggleSearch();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleSearch, panelMode, setPanelMode]);

  // Global keyboard shortcut: Cmd+Shift+L to toggle left panel collapse
  // Avoids: Cmd+B (TipTap bold), Cmd+/ (editor: comment out prose),
  // Cmd+Shift+F (search), Cmd+K (editor: link dialog)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Check for Cmd+Shift+L (Mac) or Ctrl+Shift+L (Windows/Linux)
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === "l") {
        e.preventDefault();
        togglePanelCollapse();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [togglePanelCollapse]);

  const [leftPanel, mainPanel, rightPanel] = children;

  // Calculate left panel size based on collapse mode
  // Hidden mode: 48px (w-12), Full mode: saved width
  const effectiveLeftWidth = panelMode === "hidden" ? 48 : leftSidebarWidth;
  const leftPanelMinSize = panelMode === "hidden" ? 48 : 200;
  const leftPanelMaxSize = panelMode === "hidden" ? 48 : 600;

  return (
    <>
    <div
      className="contents"
      data-panel-transitioning={isPanelTransitioning || undefined}
    >
    <Allotment
      onDragEnd={(sizes) => {
        if (!isMounted) return;
        // Only save width changes when in full mode
        if (panelMode === "full" && sizes[0] !== leftSidebarWidth) {
          setLeftSidebarWidth(sizes[0]);
        }
      }}
    >
      <Allotment.Pane
        minSize={leftPanelMinSize}
        maxSize={leftPanelMaxSize}
        preferredSize={effectiveLeftWidth}
      >
        {leftPanel}
      </Allotment.Pane>

      <Allotment.Pane>
        <Allotment
          vertical={false}
          onDragEnd={(sizes) => {
            if (!isMounted) return;
            if (rightSidebarVisible && !isRightPanelCollapsed) {
              const newWidth = sizes[1];
              if (newWidth !== rightSidebarWidth) {
                setRightSidebarWidth(newWidth);
              }
            }
          }}
        >
          <Allotment.Pane>{mainPanel}</Allotment.Pane>

          {rightSidebarVisible && (
            <Allotment.Pane
              minSize={isRightPanelCollapsed ? 0 : 200}
              maxSize={isRightPanelCollapsed ? 0 : 600}
              preferredSize={isRightPanelCollapsed ? 0 : rightSidebarWidth}
            >
              {rightPanel}
            </Allotment.Pane>
          )}
        </Allotment>
      </Allotment.Pane>
    </Allotment>
    </div>

    {/* Global context menu */}
    <ContextMenu
      actionProviders={{
        "file-tree": fileTreeActionProvider,
        "main-editor": editorActionProvider,
      }}
    />

    {/* Folder Assistant dialog (opened from the file-tree Move menu) */}
    <FolderAssistantDialog />

    {/* Import Skill as Playbook dialog (opened from the file-tree context menu) */}
    <ImportSkillDialog />
      <CharterDescriptionDialog />
      <DataToFlashcardsDialog />

    {/* Global image preview lightbox (chat images) */}
    <ImagePreviewHost />
  </>
  );
}
