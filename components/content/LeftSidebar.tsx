/**
 * Left Sidebar - File Tree Navigation (Client Component)
 *
 * Manages shared state between header actions and content.
 * Supports drag-and-drop file upload via LeftSidebarContent.
 */

"use client";

import { createElement, useState, useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { LeftSidebarHeader } from "./headers/LeftSidebarHeader";
import { LeftSidebarContent } from "./content/LeftSidebarContent";
import { LeftSidebarCollapsed } from "./LeftSidebarCollapsed";
import { LeftSidebarExtensions } from "./content/LeftSidebarExtensions";
import { RecentsPanel } from "./RecentsPanel";
import { InboxLeftPanel } from "@/components/client/inbox/InboxLeftPanel";
import { PeopleMountPickerDialog } from "./people/PeopleMountPickerDialog";
import { FileUploadDialog } from "./dialogs/FileUploadDialog";
import { AiImageGenDialog } from "./ai/AiImageGenDialog";
import { useContentStore } from "@/state/content-store";
import { useTreeStateStore } from "@/state/tree-state-store";
import { PEOPLE_VIEW_KEY } from "@/extensions/people/manifest";
import { useLeftPanelCollapseStore } from "@/state/left-panel-collapse-store";
import { useLeftPanelViewStore } from "@/state/left-panel-view-store";
import { useExtensionLeftSidebarPanel } from "@/lib/extensions/client-registry";
import { useWorkspaceStore } from "@/extensions/workplaces/state/workspace-store";
import { clientLogger } from "@/lib/core/logger/client";
import { DataRailPanel } from "./data/DataRailPanel";
import { useOutsideTreeChanges } from "@/lib/features/content/use-outside-tree-changes";

export function LeftSidebar() {
  const { mode } = useLeftPanelCollapseStore();
  const { activeView } = useLeftPanelViewStore();

  // Delay content switch on collapse so the panel width can animate before
  // the content snaps to the icon bar. On expand, show full content immediately.
  const [displayMode, setDisplayMode] = useState(mode);
  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
    if (mode === "hidden") {
      collapseTimerRef.current = setTimeout(() => setDisplayMode("hidden"), 200);
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- audited, see BACKLOG.md
      setDisplayMode("full");
    }
    return () => {
      if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
    };
  }, [mode]);
  const ExtensionPanel = useExtensionLeftSidebarPanel(activeView);
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [createTrigger, setCreateTrigger] = useState<{
    type: "folder" | "note" | "docx" | "xlsx" | "json" | "code" | "html" | "external" | "shortcut" | "chat" | "visualization" | "data" | "hope" | "workflow" | "n8n-workflow";
    timestamp: number;
    engine?: "diagrams-net" | "excalidraw" | "mermaid"; // For visualization type
    dataMode?: "query"; // For data type — query databases (plan Phase 3)
  } | null>(null);
  const [isCreateDisabled, setIsCreateDisabled] = useState(false);

  // Decoupled create entry point for surfaces outside this tree (the mobile
  // bottom nav's "New"). Mirrors the existing `dg:create-from-template` window
  // event rather than lifting createTrigger into a store: same inline-create
  // flow, optimistic node + rename, no duplicated creation logic.
  useEffect(() => {
    const handleCreateNode = (event: Event) => {
      const detail = (event as CustomEvent<{ type?: "folder" | "note" }>).detail;
      setCreateTrigger({ type: detail?.type ?? "note", timestamp: Date.now() });
    };
    window.addEventListener("dg:create-node", handleCreateNode);
    return () => window.removeEventListener("dg:create-node", handleCreateNode);
  }, []);
  const [showFileUpload, setShowFileUpload] = useState(false);
  const [fileUploadParentId, setFileUploadParentId] = useState<string | null>(null);
  // In a view-scoped workspace the view root's own row is gone — its children
  // ARE the top level — so a header-initiated write aimed at "the top" must be
  // remapped onto the view root, exactly as the tree does with
  // `scopedRootParentId` (LeftSidebarContent.tsx:323). Returns null outside a
  // view workspace, i.e. the real vault root.
  //
  // NOTE: the header `+` and the tree's context menu open two *different*
  // FileUploadDialog instances (this one, and LeftSidebarContent's at :2426).
  // That duplication is the root cause of this class of bug — the tree path was
  // fixed in 7497020 and this one was missed. Collapsing the two dialogs onto
  // one owner is the real fix; see the follow-up noted in BACKLOG.md.
  const viewRootParentId = useWorkspaceStore((state) => {
    const ws = state.workspaces.find((w) => w.id === state.activeWorkspaceId);
    return ws?.isView ? (ws.viewRootContentId ?? null) : null;
  });
  const [draggedFiles, setDraggedFiles] = useState<File[] | null>(null);
  const [peopleMountParentId, setPeopleMountParentId] = useState<string | null | undefined>(undefined);
  // AI image-gen dialog state — open from "+ AI → Image Generation".
  const [aiImageDialogOpen, setAiImageDialogOpen] = useState(false);
  const [aiImageDialogParentId, setAiImageDialogParentId] = useState<string | null>(null);
  const [hasGoogleAuth, setHasGoogleAuth] = useState(false);

  // Check if user has Google authentication
  useEffect(() => {
    async function checkGoogleAuth() {
      try {
        const response = await fetch("/api/auth/provider");
        const data = await response.json();
        setHasGoogleAuth(data.success && data.data.hasGoogleAuth);
      } catch (err) {
        clientLogger.error({
          layer: "ui",
          event: "google_auth_check:caught",
          summary: "google auth probe failed (LeftSidebar)",
          error: err,
        });
        setHasGoogleAuth(false);
      }
    }
    checkGoogleAuth();
  }, []);

  // Changes made outside this browser (Finder) arrive as the same quiet refresh.
  useOutsideTreeChanges();

  // Listen for cross-component tree refresh events (e.g. from ChatPanel save)
  useEffect(() => {
    const handler = () => setRefreshTrigger((prev) => prev + 1);
    window.addEventListener("dg:tree-refresh", handler);
    return () => window.removeEventListener("dg:tree-refresh", handler);
  }, []);

  // Callback to receive selection state from content
  const handleSelectionChange = useCallback((hasMultipleSelections: boolean) => {
    setIsCreateDisabled(hasMultipleSelections);
  }, []);

  // Trigger inline creation
  const handleCreateFolder = useCallback(() => {
    setCreateTrigger({ type: "folder", timestamp: Date.now() });
  }, []);

  const handleCreateNote = useCallback(() => {
    setCreateTrigger({ type: "note", timestamp: Date.now() });
  }, []);

  const handleCreateFile = useCallback(() => {
    // Fall back to the view root so the upload lands inside the scope the user
    // is looking at, not at the invisible vault root. Unlike the tree, this
    // can't see the tree's ephemeral `scopeOverride`, so an upload started
    // while the user has temporarily widened the scope to the whole tree still
    // targets the workspace's own view root.
    setFileUploadParentId(viewRootParentId);
    setShowFileUpload(true);
  }, [viewRootParentId]);

  // Trigger inline document creation (same pattern as folders/notes)
  const handleCreateDocument = useCallback(() => {
    setCreateTrigger({ type: "docx", timestamp: Date.now() });
  }, []);

  const handleCreateSpreadsheet = useCallback(() => {
    setCreateTrigger({ type: "xlsx", timestamp: Date.now() });
  }, []);

  const handleCreateJson = useCallback(() => {
    setCreateTrigger({ type: "json", timestamp: Date.now() });
  }, []);

  // Phase 2: New content type handlers (Active types only)
  const handleCreateCode = useCallback(() => {
    setCreateTrigger({ type: "code", timestamp: Date.now() });
  }, []);

  const handleCreateHtml = useCallback(() => {
    setCreateTrigger({ type: "html", timestamp: Date.now() });
  }, []);

  const handleCreateExternal = useCallback(() => {
    setCreateTrigger({ type: "external", timestamp: Date.now() });
  }, []);

  const handleCreateShortcut = useCallback(() => {
    setCreateTrigger({ type: "shortcut", timestamp: Date.now() });
  }, []);

  // Phase 2: Visualization engine-specific handlers
  const handleCreateVisualizationMermaid = useCallback(() => {
    setCreateTrigger({ type: "visualization", engine: "mermaid", timestamp: Date.now() });
  }, []);

  const handleCreateVisualizationExcalidraw = useCallback(() => {
    setCreateTrigger({ type: "visualization", engine: "excalidraw", timestamp: Date.now() });
  }, []);

  const handleCreateVisualizationDiagramsNet = useCallback(() => {
    setCreateTrigger({ type: "visualization", engine: "diagrams-net", timestamp: Date.now() });
  }, []);

  // Chat creation — now active (Sprint 34)
  const handleCreateChat = useCallback(() => {
    setCreateTrigger({ type: "chat", timestamp: Date.now() });
  }, []);

  // Workflow creation — active (workflows Builder + Interpreter)
  const handleCreateWorkflow = useCallback(() => {
    setCreateTrigger({ type: "workflow", timestamp: Date.now() });
  }, []);

  const handleCreateN8nWorkflow = useCallback(() => {
    setCreateTrigger({ type: "n8n-workflow", timestamp: Date.now() });
  }, []);

  // AI image generation — opens the modal dialog. parentId stays
  // `null` (root) when triggered from the header; the file-tree
  // context-menu wiring passes a folder id explicitly.
  const handleCreateAiImage = useCallback((parentId: string | null = null) => {
    setAiImageDialogParentId(parentId);
    setAiImageDialogOpen(true);
  }, []);

  const handleAddPeopleTarget = useCallback((parentId: string | null = null) => {
    setPeopleMountParentId(parentId);
  }, []);

  const handleCreatePeopleNote = useCallback(() => {
    window.dispatchEvent(new CustomEvent("dg:people-create-content", { detail: { type: "note" } }));
  }, []);

  const handleCreatePeopleFolder = useCallback(() => {
    window.dispatchEvent(new CustomEvent("dg:people-create-content", { detail: { type: "folder" } }));
  }, []);

  const handleCreatePeopleContact = useCallback(() => {
    window.dispatchEvent(new CustomEvent("dg:people-open-create-person"));
  }, []);

  const handleCreatePeopleUpload = useCallback(() => {
    window.dispatchEvent(new CustomEvent("dg:people-open-upload"));
  }, []);

  const handleCreatePeopleDocument = useCallback(() => {
    window.dispatchEvent(new CustomEvent("dg:people-create-document", {
      detail: { fileType: "docx" },
    }));
  }, []);

  const handleCreatePeopleSpreadsheet = useCallback(() => {
    window.dispatchEvent(new CustomEvent("dg:people-create-document", {
      detail: { fileType: "xlsx" },
    }));
  }, []);

  const handleCreatePeopleJson = useCallback(() => {
    window.dispatchEvent(new CustomEvent("dg:people-create-document", {
      detail: { fileType: "json" },
    }));
  }, []);

  const handleCreateData = useCallback(() => {
    setCreateTrigger({ type: "data", timestamp: Date.now() });
  }, []);

  const handleCreateDataQuery = useCallback(() => {
    setCreateTrigger({ type: "data", dataMode: "query", timestamp: Date.now() });
  }, []);

  // const handleCreateHope = useCallback(() => {
  //   setCreateTrigger({ type: "hope", timestamp: Date.now() });
  // }, []);

  // const handleCreateWorkflow = useCallback(() => {
  //   setCreateTrigger({ type: "workflow", timestamp: Date.now() });
  // }, []);

  const handleFileUploadSuccess = useCallback((_fileId: string, parentId?: string | null) => {
    setShowFileUpload(false);
    setFileUploadParentId(null);
    setDraggedFiles(null);  // Clear dragged files to prevent re-upload
    // Expand the destination folder so the refreshed tree actually shows the
    // upload instead of hiding it inside a collapsed folder. The store keeps
    // it expanded across remounts; the event opens the live tree now.
    if (parentId) {
      useTreeStateStore.getState().setExpanded(parentId, true);
      window.dispatchEvent(new CustomEvent("dg:tree-expand", { detail: { id: parentId } }));
    }
    // Refresh tree to show new file
    setRefreshTrigger((prev) => prev + 1);
  }, []);

  const handleFileUploadCancel = useCallback(() => {
    setShowFileUpload(false);
    setFileUploadParentId(null);
    setDraggedFiles(null);
  }, []);

  // Handle file drops from LeftSidebarContent. The tree resolves the
  // destination folder from the pointer / selection / open content, so the
  // upload dialog opens pre-targeted instead of defaulting to the root.
  const handleFileDrop = useCallback((files: File[], parentId: string | null) => {
    setDraggedFiles(files);
    setFileUploadParentId(parentId);
    setShowFileUpload(true);
  }, []);

  // If panel is in hidden mode, show only the collapsed icon bar
  if (displayMode === "hidden") {
    return <LeftSidebarCollapsed />;
  }

  // Full mode: show complete sidebar with header and content
  return (
    <>
      {/* min-h-0: allow this flex column to shrink below its content so a
          bounded height cascades to the virtualized tree (otherwise it sizes
          to the tree and the tree can't scroll — the side-panel scroll bug). */}
      {/* data-capture-region: view_screen's "left-sidebar" area (AI-VIEW-SCREEN-PLAN D12). */}
      <div className="flex h-full min-h-0 flex-col" data-capture-region="left-sidebar">
        {/* Header with create actions */}
        <LeftSidebarHeader
          onCreateFolder={activeView === PEOPLE_VIEW_KEY ? handleCreatePeopleFolder : handleCreateFolder}
          onCreateNote={activeView === PEOPLE_VIEW_KEY ? handleCreatePeopleNote : handleCreateNote}
          onCreateFile={activeView === PEOPLE_VIEW_KEY ? handleCreatePeopleUpload : handleCreateFile}
          onCreateDocument={activeView === PEOPLE_VIEW_KEY ? handleCreatePeopleDocument : hasGoogleAuth ? handleCreateDocument : undefined}
          onCreateSpreadsheet={activeView === PEOPLE_VIEW_KEY ? handleCreatePeopleSpreadsheet : hasGoogleAuth ? handleCreateSpreadsheet : undefined}
          onCreateCode={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateCode}
          onCreateHtml={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateHtml}
          onCreateJson={activeView === PEOPLE_VIEW_KEY ? handleCreatePeopleJson : handleCreateJson}
          onCreateExternal={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateExternal}
          onCreateShortcut={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateShortcut}
          onCreateVisualizationMermaid={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateVisualizationMermaid}
          onCreateVisualizationExcalidraw={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateVisualizationExcalidraw}
          onCreateVisualizationDiagramsNet={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateVisualizationDiagramsNet}
          onCreateChat={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateChat}
          onCreateData={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateData}
          onCreateDataQuery={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateDataQuery}
          onCreateWorkflow={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateWorkflow}
          onCreateN8nWorkflow={activeView === PEOPLE_VIEW_KEY ? undefined : handleCreateN8nWorkflow}
          onCreateAiImage={activeView === PEOPLE_VIEW_KEY ? undefined : () => handleCreateAiImage(null)}
          onAddPeopleTarget={activeView === PEOPLE_VIEW_KEY ? handleCreatePeopleContact : () => handleAddPeopleTarget(null)}
          isCreateDisabled={activeView === PEOPLE_VIEW_KEY ? false : isCreateDisabled}
        />

        {/* Content area - conditionally render based on active view */}
        {activeView === "files" && (
          <LeftSidebarContent
            refreshTrigger={refreshTrigger}
            createTrigger={createTrigger}
            onSelectionChange={handleSelectionChange}
            onFileDrop={handleFileDrop}
            onAddPeopleTarget={handleAddPeopleTarget}
            onCreateAiImage={handleCreateAiImage}
          />
        )}

        {activeView === "extensions" && <LeftSidebarExtensions />}

        {activeView === "inbox" && <InboxLeftPanel />}

        {activeView === "databases" && <DataRailPanel />}

        {activeView === "recents" && <RecentsPanel />}

        {ExtensionPanel && createElement(ExtensionPanel)}

        {/* Search view is handled by LeftSidebarContent with isSearchOpen state */}
        {activeView === "search" && (
          <LeftSidebarContent
            refreshTrigger={refreshTrigger}
            createTrigger={createTrigger}
            onSelectionChange={handleSelectionChange}
            onFileDrop={handleFileDrop}
            onAddPeopleTarget={handleAddPeopleTarget}
            onCreateAiImage={handleCreateAiImage}
          />
        )}
      </div>

      {/* File Upload Dialog - Rendered via Portal to escape panel constraints */}
      {showFileUpload && typeof document !== 'undefined' && createPortal(
        <FileUploadDialog
          parentId={fileUploadParentId}
          onSuccess={handleFileUploadSuccess}
          onCancel={handleFileUploadCancel}
          initialFiles={draggedFiles || undefined}
        />,
        document.body
      )}

      {peopleMountParentId !== undefined && typeof document !== "undefined" && createPortal(
        <PeopleMountPickerDialog
          parentId={peopleMountParentId}
          onClose={() => setPeopleMountParentId(undefined)}
          onMounted={() => setRefreshTrigger((prev) => prev + 1)}
        />,
        document.body
      )}

      {/* AI image-gen dialog — opened from "+ AI → Image Generation". */}
      {aiImageDialogOpen && typeof document !== "undefined" && createPortal(
        <AiImageGenDialog
          parentId={aiImageDialogParentId}
          onClose={() => setAiImageDialogOpen(false)}
          onCreated={(contentId) => {
            setRefreshTrigger((prev) => prev + 1);
            useContentStore.getState().setSelectedContentId(contentId);
          }}
        />,
        document.body
      )}
    </>
  );
}
