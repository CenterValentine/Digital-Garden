/**
 * File Tree Context Menu Actions
 *
 * Provides context menu actions for the file tree panel.
 * Supports single and multi-selection operations.
 * Uses shared menu configuration from new-content-menu.tsx
 *
 * M4: File Tree Completion - File Tree Context Menu
 */

import {
  PANE_HOTKEY_LEGEND,
  PANE_HOTKEY_SINGLE,
} from "@/lib/features/content/pane-hotkeys";
import {
  Edit,
  Trash2,
  Unlink,
  Copy,
  Hash,
  Scissors,
  Star,
  Palette,
  Share2,
  Download,
  RefreshCw,
  Plus,
  List,
  LayoutGrid,
  Columns3,
  LayoutDashboard,
  Network,
  ArrowUpDown,
  Eye,
  EyeOff,
  ExternalLink,
  FolderInput,
  Captions,
  LampDesk,
  BookUp,
  ScrollText,
  BookMinus,
  Layers,
} from "lucide-react";
import { toast } from "sonner";
import { useImportSkillStore } from "@/state/import-skill-store";

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
import { useCharterDialogStore } from "@/state/charter-dialog-store";
import { useDataFlashcardsDialogStore } from "@/state/data-flashcards-dialog-store";
import {
  findTableLink,
  useDataFlashcardsLinksStore,
} from "@/state/data-flashcards-links-store";
import { FLASHCARDS_EXTENSION_ID } from "@/extensions/flashcards/manifest";
import type { ContextMenuActionProvider, ContextMenuSection, ContextMenuAction } from "./types";
import {
  getNewContentMenuItems,
  type NewContentCallbacks,
  type NewContentMenuItem,
  type PageTemplateMenuData,
} from "@/components/content/menu-items/new-content-menu";
import { getExtensionCreateMenuItems } from "@/lib/extensions/client-registry";
import {
  contentIdOfRowId,
  deleteTargetsOfRowIds,
} from "@/lib/features/content/shortcut-mirror";
import { supportsCustomIcon } from "@/lib/domain/content/file-extension-utils";
import { canHoldContent } from "@/lib/domain/content/containers";
import { withCreateAnchorHint } from "@/lib/features/content/create-anchor-hint";
import { useContentStore } from "@/state/content-store";
import { usePageTemplateStore } from "@/state/page-template-store";
import { useSettingsStore } from "@/state/settings-store";
import { useExtensionActivationStore } from "@/state/extension-activation-store";

/**
 * Context passed to file tree action provider
 */
export interface FileTreeContext {
  /** Selected node IDs */
  selectedIds: string[];
  /** Clicked node ID (may not be selected) */
  clickedId?: string;
  /** Node data for clicked node */
  clickedNode?: {
    id: string;
    title: string;
    contentType: string;
    isFolder: boolean;
    treeNodeKind?: "content" | "peopleGroup" | "person";
    parentId?: string | null;
    /** Count of referenced children, for the reference-block actions. */
    referenceCount?: number;
    /** Whether this row's reference block is currently expanded. */
    referencesExpanded?: boolean;
    /** Whether this row's reference block sits before its primary children. */
    referencesAtStart?: boolean;
    /**
     * Whether the row has content of its own to order references against. A
     * row holding nothing but references has nothing to reorder.
     */
    hasPrimaryChildren?: boolean;
    /** This row is a shortcut (a pointer), not content of its own. */
    isShortcut?: boolean;
    /** This row is a view-only projection inside an expanded folder-shortcut. */
    isShortcutMirror?: boolean;
    /** A note's window row (also a mirror row): derived, nothing to delete. */
    isWindowReference?: boolean;
    /** For a mirror row, the real ContentNode id it stands for. */
    mirrorOf?: string | null;
    /** For a row inside a shortcut, that shortcut's title — what Delete removes. */
    mirrorShortcutTitle?: string | null;
    shortcutTargetId?: string | null;
    shortcutTargetTitle?: string | null;
    shortcutTargetContentType?: string | null;
    shortcutBroken?: boolean;
    /** Whether this shortcut's mirror is currently hiding nested shortcuts. */
    nestedShortcutsHidden?: boolean;
    externalUrl?: string; // Phase 2: External link URL
    file?: { mimeType?: string; fileName?: string } | null; // For supportsCustomIcon check
    /** A .docx already marked as a document template (fill_docx_template). */
    isDocxTemplate?: boolean;
    isCharter?: boolean; // v3.6: note/folder already marked as a playbook
    charterDescription?: string; // v3.6: seeds the edit-description dialog
  };
  /** Callbacks */
  onRename?: (id: string) => void; // Triggers inline edit mode
  onDelete?: (ids: string[]) => Promise<void>;
  onDuplicate?: (ids: string[]) => Promise<void>;
  onCopy?: (ids: string[]) => void;
  /** Copy the selection's content ids (one per line) — see copy-content-id.ts. */
  onCopyId?: (ids: string[]) => void;
  onCut?: (ids: string[]) => void;
  onPaste?: (parentId: string) => Promise<void>;
  onToggleStar?: (ids: string[]) => Promise<void>;
  onChangeIcon?: (id: string) => void;
  onShare?: (ids: string[]) => void;
  onDownload?: (ids: string[]) => Promise<void>;
  onRefresh?: () => Promise<void>;
  /** Phase 2: Folder view mode switching */
  onSetFolderView?: (id: string, viewMode: "list" | "gallery" | "kanban" | "dashboard" | "canvas") => Promise<void>;
  /** Expand/collapse this row's reference block (the count chip's action). */
  onToggleReferences?: (id: string) => void;
  /** Flip this row's reference block between start and end of its children. */
  onToggleReferencePosition?: (id: string) => void;
  /** Show/hide shortcuts nested inside this shortcut's mirror. */
  onToggleNestedShortcuts?: () => void;
  /** Phase 2: Edit external link */
  onEditExternal?: (id: string) => Promise<void>;
  /** Phase 2: Copy external link URL */
  onCopyExternalUrl?: (id: string, url: string) => Promise<void>;
  onCreateNote?: (parentId: string | null) => Promise<void>;
  onCreateFolder?: (parentId: string | null) => Promise<void>;
  onCreateFile?: (parentId: string | null) => Promise<void>;
  onCreateCode?: (parentId: string | null) => Promise<void>;
  onCreateHtml?: (parentId: string | null) => Promise<void>;
  onCreateDocument?: (parentId: string | null) => Promise<void>;
  onCreateSpreadsheet?: (parentId: string | null) => Promise<void>;
  onCreateJson?: (parentId: string | null) => Promise<void>;
  /** Phase 2: New content type creators */
  onCreateExternal?: (parentId: string | null) => Promise<void>;
  onCreateShortcut?: (parentId: string | null) => Promise<void>;
  onCreateChat?: (parentId: string | null) => Promise<void>;
  onCreateAiImage?: (parentId: string | null) => Promise<void>;
  onAddPeopleTarget?: (parentId: string | null) => Promise<void>;
  /** Visualization engine-specific creators */
  onCreateVisualizationMermaid?: (parentId: string | null) => Promise<void>;
  onCreateVisualizationExcalidraw?: (parentId: string | null) => Promise<void>;
  onCreateVisualizationDiagramsNet?: (parentId: string | null) => Promise<void>;
  onCreateData?: (parentId: string | null) => Promise<void>;
  onCreateHope?: (parentId: string | null) => Promise<void>;
  onCreateWorkflow?: (parentId: string | null) => Promise<void>;
  /** Clipboard state */
  hasClipboard?: boolean;
}

/**
 * File tree action provider
 *
 * Adapts menu based on:
 * - Single vs. multi-selection
 * - Folder vs. file
 * - Clipboard state
 */
export const fileTreeActionProvider: ContextMenuActionProvider = (ctx) => {
  const context = ctx as unknown as FileTreeContext;
  const {
    selectedIds = [],
    clickedId,
    clickedNode,
    onRename,
    onDelete,
    onDuplicate,
    onCopy,
    onCopyId,
    onCut,
    onPaste,
    onToggleStar,
    onChangeIcon,
    onShare,
    onDownload,
    onRefresh,
    onSetFolderView,
    onToggleReferences,
    onToggleReferencePosition,
    onToggleNestedShortcuts,
    onEditExternal,
    onCopyExternalUrl,
    onCreateNote,
    onCreateFolder,
    onCreateFile,
    onCreateCode,
    onCreateHtml,
    onCreateDocument,
    onCreateSpreadsheet,
    onCreateExternal,
    onCreateShortcut,
    onCreateJson,
    onCreateChat,
    onCreateAiImage,
    onAddPeopleTarget,
    onCreateVisualizationMermaid,
    onCreateVisualizationExcalidraw,
    onCreateVisualizationDiagramsNet,
    onCreateData,
    onCreateHope,
    onCreateWorkflow,
    hasClipboard = false,
  } = context;

  const sections: ContextMenuSection[] = [];
  const isSingleSelection = selectedIds.length === 1;
  const isMultiSelection = selectedIds.length > 1;
  const isFolder = clickedNode?.isFolder || false;
  // Every note holds content like a folder (containers.ts, 2026-12-02): the
  // Add items create INSIDE it. Folder-only actions still read `isFolder`.
  const holdsContentHere = isFolder || canHoldContent({ contentType: clickedNode?.contentType });
  // The View section is about what an item holds: a folder always offers it,
  // a note only once it holds something (otherwise every note's menu would
  // grow view options for contents it doesn't have).
  const offersContentsView = isFolder || (holdsContentHere && clickedNode?.hasPrimaryChildren === true);
  const isPeopleMount = clickedNode?.treeNodeKind === "peopleGroup" || clickedNode?.treeNodeKind === "person";
  /**
   * A mirrored row is a VIEW of content that lives elsewhere, addressed by a
   * synthetic path-scoped id (inside a shortcut, or a note's window row).
   * Owner rule (2026-10-05): every action that only REFERS to the content is
   * offered and reaches the original — open, open in pane, copy, download,
   * AI context, a deck from a table. Delete removes the shortcut the row is
   * seen through, never the original (`deleteTargetsOfRowIds`). Other edits
   * — rename, icon, add, paste, duplicate, move, view, charter — belong to the
   * content's own row and stay off here: a synthetic id resolves to nothing
   * (how "Delete 0 items (0 total)?" happened), and the real id would edit
   * content from a place the user did not think they were editing.
   */
  const isMirrorRow = clickedNode?.isShortcutMirror === true;
  const contentId = clickedId ? contentIdOfRowId(clickedId) : undefined;
  const contentIds = [...new Set(selectedIds.map(contentIdOfRowId))];
  const { openContentInPane } = useContentStore.getState();

  // Section 1: Create actions (always show for single selection or empty space)
  // Behavior:
  // - Right-click on folder → Create inside folder (as children)
  // - Right-click on file → Create as sibling (same parent as file)
  // - Right-click on empty space → Create at root level
  // Not on a mirror row: creating there would add content to the source
  // folder, an edit the row's own location should make.
  if ((isSingleSelection || !clickedId) && !isMirrorRow) {
    // Determine target parent ID based on what was clicked
    let targetId: string | null;

    if (!clickedId) {
      // Empty space → root level
      targetId = null;
    } else if (holdsContentHere) {
      // Folder or note → create inside it (children)
      targetId = clickedId;
    } else {
      // File → create as sibling (same parent)
      targetId = clickedNode?.parentId || null;
    }

    // Generate menu items from shared configuration
    const callbacks: NewContentCallbacks = {
      onCreateNote,
      onCreateFolder,
      onCreateFile: isPeopleMount ? undefined : onCreateFile,
      onCreateCode: isPeopleMount ? undefined : onCreateCode,
      onCreateHtml: isPeopleMount ? undefined : onCreateHtml,
      onCreateDocument: isPeopleMount ? undefined : onCreateDocument,
      onCreateSpreadsheet: isPeopleMount ? undefined : onCreateSpreadsheet,
      onCreateExternal: isPeopleMount ? undefined : onCreateExternal,
      onCreateShortcut: isPeopleMount ? undefined : onCreateShortcut,
      onCreateJson: isPeopleMount ? undefined : onCreateJson,
      onCreateChat: isPeopleMount ? undefined : onCreateChat,
      onCreateAiImage: isPeopleMount ? undefined : onCreateAiImage,
      onAddPeopleTarget: isPeopleMount ? undefined : onAddPeopleTarget,
      onCreateVisualizationMermaid: isPeopleMount ? undefined : onCreateVisualizationMermaid,
      onCreateVisualizationExcalidraw: isPeopleMount ? undefined : onCreateVisualizationExcalidraw,
      onCreateVisualizationDiagramsNet: isPeopleMount ? undefined : onCreateVisualizationDiagramsNet,
      onCreateData: isPeopleMount ? undefined : onCreateData,
      onCreateHope: isPeopleMount ? undefined : onCreateHope,
      onCreateWorkflow: isPeopleMount ? undefined : onCreateWorkflow,
    };

    // Add on a row that can't hold content creates in its parent; the new
    // item should land right after the row (create-target.ts
    // resolveCreateAnchor). Each Add hands the row along as a one-shot hint.
    const anchorId = clickedId && !holdsContentHere ? clickedId : null;
    if (anchorId) {
      const record = callbacks as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(record)) {
        if (typeof value === "function") {
          record[key] = withCreateAnchorHint(anchorId, value as (...args: unknown[]) => unknown);
        }
      }
    }

    const { categories: ptCategories, templates: ptTemplates } =
      usePageTemplateStore.getState();
    const pageTemplateData: PageTemplateMenuData | undefined =
      ptTemplates.length > 0
        ? {
            categories: ptCategories.map((category) => ({
              id: category.id,
              name: category.name,
              isSystem: category.isSystem,
            })),
          templates: ptTemplates.map((template) => ({
            id: template.id,
            title: template.title,
            categoryId: template.categoryId,
            isSystem: template.isSystem,
            defaultTitle: template.defaultTitle,
          })),
        }
        : undefined;

    if (pageTemplateData) {
      callbacks.onOpenPageTemplate = (templateId: string, title: string) => {
        useContentStore.getState().setSelectedContentId(templateId, {
          title,
          contentType: "page-template",
          pin: true,
        });
      };

      callbacks.onCreateNoteFromTemplate = (
        parentId: string | null,
        templateId: string,
        defaultTitle?: string
      ) => {
        window.dispatchEvent(
          new CustomEvent("dg:create-from-template", {
            detail: { parentId, templateId, defaultTitle },
          })
        );
      };
    }

    const newMenuItems = getNewContentMenuItems(
      callbacks,
      targetId,
      pageTemplateData,
      getExtensionCreateMenuItems()
    );

    sections.push({
      title: "Add",
      actions: [
        {
          id: "create-submenu",
          label: "Add",
          icon: <Plus className="h-4 w-4" />,
          submenu: newMenuItems.map(mapMenuItem),
        },
      ],
    });
    // "Import Skill as Playbook…" moved to the Playbook section below (v3.6).
  }

  if (isPeopleMount) {
    sections.push({
      actions: [
        {
          id: "refresh",
          label: "Refresh Tree",
          icon: <RefreshCw className="h-4 w-4" />,
          onClick: async () => await onRefresh?.(),
          disabled: !onRefresh,
        },
      ],
    });
    return sections;
  }

  // --- Playbook (v3.6; consolidated off the editor context menu) ---
  // Import Skill turns a pasted SKILL.md into a marked playbook note.
  // Mark / Edit / Unmark act on a single note (or folder with a Notes payload);
  // state-aware via clickedNode.isCharter so the menu shows the right verb.
  // Editing details opens a centered modal — a modal never grows the menu past
  // the viewport, unlike an inline input. The file's title is the playbook name
  // and its `##` sections are the phases.
  {
    const playbookActions: ContextMenuAction[] = [];

    if (
      isSingleSelection &&
      clickedId &&
      clickedNode &&
      !isMirrorRow &&
      (clickedNode.contentType === "note" || clickedNode.contentType === "folder")
    ) {
      const playbookTitle = clickedNode.title;
      const contentId = clickedId;
      if (clickedNode.isCharter) {
        playbookActions.push(
          {
            id: "edit-playbook-details",
            label: "Edit Charter Details…",
            icon: <ScrollText className="h-4 w-4" />,
            onClick: () =>
              useCharterDialogStore.getState().openDialog({
                contentId,
                title: playbookTitle,
                description: clickedNode.charterDescription ?? "",
                editing: true,
              }),
          },
          {
            id: "unmark-playbook",
            label: "Unmark Charter",
            icon: <BookMinus className="h-4 w-4" />,
            onClick: async () => {
              try {
                const res = await fetch(
                  `/api/content/charters/mark?contentId=${encodeURIComponent(contentId)}`,
                  { method: "DELETE", credentials: "include" },
                );
                if (!res.ok) throw new Error("request failed");
                window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
                toast.success("Unmarked — removed from the /charter picker");
              } catch {
                toast.error("Failed to unmark charter");
              }
            },
          },
        );
      } else {
        playbookActions.push({
          id: "mark-as-playbook",
          label: "Mark as Charter…",
          icon: <ScrollText className="h-4 w-4" />,
          onClick: () =>
            useCharterDialogStore.getState().openDialog({
              contentId,
              title: playbookTitle,
              editing: false,
            }),
        });
      }
    }

    // Document template toggle — a .docx the user already keeps becomes the
    // layout fill_docx_template fills. Same shape as the charter toggle:
    // the file stays where it is; the mark is a record on its payload.
    if (
      isSingleSelection &&
      clickedId &&
      clickedNode &&
      !isMirrorRow &&
      clickedNode.contentType === "file" &&
      (clickedNode.file?.mimeType === DOCX_MIME_TYPE ||
        clickedNode.file?.fileName?.toLowerCase().endsWith(".docx"))
    ) {
      const contentId = clickedId;
      if (clickedNode.isDocxTemplate) {
        playbookActions.push({
          id: "unmark-docx-template",
          label: "Unmark Document Template",
          icon: <BookMinus className="h-4 w-4" />,
          onClick: async () => {
            try {
              const res = await fetch(
                `/api/content/docx-templates?contentId=${encodeURIComponent(contentId)}`,
                { method: "DELETE", credentials: "include" },
              );
              if (!res.ok) throw new Error("request failed");
              window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
              toast.success("Unmarked — no longer offered as a document template");
            } catch {
              toast.error("Failed to unmark document template");
            }
          },
        });
      } else {
        playbookActions.push({
          id: "mark-docx-template",
          label: "Mark as Document Template",
          icon: <ScrollText className="h-4 w-4" />,
          onClick: async () => {
            const pending = toast.loading("Checking the template's fields…");
            try {
              const res = await fetch("/api/content/docx-templates", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ contentId }),
              });
              const body = (await res.json().catch(() => ({}))) as {
                success?: boolean;
                data?: { summary?: { fieldCount?: number; sectionCount?: number } };
                error?: { message?: string; details?: Array<{ near?: string; part?: string }> };
              };
              toast.dismiss(pending);
              if (!res.ok || !body.success) {
                const near = body.error?.details?.[0]?.near;
                toast.error(body.error?.message ?? "Failed to mark document template", {
                  description: near ? `Near: “${near}”` : undefined,
                  duration: 8000,
                });
                return;
              }
              window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
              const s = body.data?.summary;
              toast.success("Marked as a document template", {
                description: s
                  ? `${s.fieldCount ?? 0} field${s.fieldCount === 1 ? "" : "s"}, ${s.sectionCount ?? 0} repeating section${s.sectionCount === 1 ? "" : "s"}`
                  : undefined,
              });
            } catch {
              toast.dismiss(pending);
              toast.error("Failed to mark document template");
            }
          },
        });
      }
    }

    // Import Skill — available wherever new content can be created (single
    // selection or empty space). Same target rule as the Add submenu:
    // folder/note → into it, any other item → sibling, empty → root.
    if ((isSingleSelection || !clickedId) && !isMirrorRow) {
      const importTarget: string | null = !clickedId
        ? null
        : holdsContentHere
          ? clickedId
          : clickedNode?.parentId ?? null;
      playbookActions.push({
        id: "import-skill-playbook",
        label: "Import Skill as Charter…",
        icon: <BookUp className="h-4 w-4" />,
        onClick: () => useImportSkillStore.getState().openDialog(importTarget),
      });
    }

    if (playbookActions.length > 0) {
      sections.push({ title: "Charter", actions: playbookActions });
    }
  }

  // --- Database → flashcards. First contentType === "data" branch in this
  // menu: converts two columns into a deck (front/back picked in the dialog).
  // Extension-gated via the activation store (manifest default on), same
  // idiom as the studio action below — this provider is a pure function,
  // so the hook form isn't available.
  const flashcardsEnabled =
    useExtensionActivationStore.getState().overrides[FLASHCARDS_EXTENSION_ID] ??
    true;
  if (
    flashcardsEnabled &&
    isSingleSelection &&
    contentId &&
    clickedNode &&
    clickedNode.contentType === "data"
  ) {
    const dataTitle = clickedNode.title;
    // Reads the table and builds the deck elsewhere — a reference action, so
    // it runs from inside a shortcut too, against the original table.
    const dataContentId = contentId;
    // Label tracks reality: a table already linked to a deck gets "Sync",
    // a fresh one gets "Create". The link cache loads lazily — first-ever
    // open may briefly show "Create" until the fetch lands.
    const linksState = useDataFlashcardsLinksStore.getState();
    linksState.ensureLoaded();
    const tableLinked = Boolean(findTableLink(linksState.links, dataContentId));
    sections.push({
      title: "Database",
      actions: [
        {
          id: "data-to-flashcards",
          label: tableLinked ? "Sync Flashcard Deck…" : "Create Flashcard Deck…",
          icon: <Layers className="h-4 w-4" />,
          onClick: () =>
            useDataFlashcardsDialogStore.getState().openDialog({
              contentId: dataContentId,
              title: dataTitle,
            }),
        },
      ],
    });
  }

  // Section 2a: Reference block. Any row that owns referenced children gets
  // this — folders AND notes alike. It's the keyboard/right-click route to the
  // same thing the count chip does, so the chip isn't the only way in.
  // A folder-shortcut's mirror shows whatever that folder holds — including
  // further shortcuts, each of which expands into another mirror. Offered only
  // on shortcuts that actually point at a folder, because that is the only row
  // whose mirror can contain anything.
  if (
    isSingleSelection &&
    clickedId &&
    onToggleNestedShortcuts &&
    clickedNode?.isShortcut &&
    !clickedNode?.shortcutBroken &&
    clickedNode?.shortcutTargetContentType === "folder"
  ) {
    sections.push({
      actions: [
        {
          id: "toggle-nested-shortcuts",
          label: clickedNode?.nestedShortcutsHidden
            ? "Show nested shortcuts"
            : "Hide nested shortcuts",
          icon: clickedNode?.nestedShortcutsHidden ? (
            <Eye className="h-4 w-4" />
          ) : (
            <EyeOff className="h-4 w-4" />
          ),
          onClick: () => onToggleNestedShortcuts(),
        },
      ],
    });
  }

  if (
    isSingleSelection &&
    clickedId &&
    onToggleReferences &&
    (clickedNode?.referenceCount ?? 0) > 0
  ) {
    const referenceCount = clickedNode?.referenceCount ?? 0;
    sections.push({
      actions: [
        {
          id: "toggle-references",
          label: clickedNode?.referencesExpanded
            ? `Hide ${referenceCount} referenced item${referenceCount === 1 ? "" : "s"}`
            : `Show ${referenceCount} referenced item${referenceCount === 1 ? "" : "s"}`,
          icon: clickedNode?.referencesExpanded ? (
            <EyeOff className="h-4 w-4" />
          ) : (
            <Eye className="h-4 w-4" />
          ),
          onClick: () => onToggleReferences(clickedId),
        },
        ...(onToggleReferencePosition && clickedNode?.hasPrimaryChildren
          ? [
              {
                id: "toggle-reference-position",
                label: clickedNode?.referencesAtStart
                  ? "Move referenced items below content"
                  : "Move referenced items above content",
                icon: <ArrowUpDown className="h-4 w-4" />,
                onClick: () => onToggleReferencePosition(clickedId),
              },
            ]
          : []),
      ],
    });
  }

  // Section 2: Contents view mode (folders, and notes that hold content).
  // Stored on the item itself (its FolderPayload), so set from its own row.
  if (isSingleSelection && clickedId && offersContentsView && onSetFolderView && !isMirrorRow) {
    sections.push({
      title: "View",
      actions: [
        {
          id: "set-view",
          label: "Set View",
          icon: <LayoutGrid className="h-4 w-4" />,
          submenu: [
            {
              id: "view-list",
              label: "List",
              icon: <List className="h-4 w-4" />,
              onClick: async () => await onSetFolderView(clickedId, "list"),
            },
            {
              id: "view-gallery",
              label: "Gallery",
              icon: <LayoutGrid className="h-4 w-4" />,
              onClick: async () => await onSetFolderView(clickedId, "gallery"),
            },
            {
              id: "view-kanban",
              label: "Kanban",
              icon: <Columns3 className="h-4 w-4" />,
              onClick: async () => await onSetFolderView(clickedId, "kanban"),
            },
            {
              id: "view-dashboard",
              label: "Dashboard",
              icon: <LayoutDashboard className="h-4 w-4" />,
              onClick: async () => await onSetFolderView(clickedId, "dashboard"),
            },
            {
              id: "view-canvas",
              label: "Canvas",
              icon: <Network className="h-4 w-4" />,
              onClick: async () => await onSetFolderView(clickedId, "canvas"),
            },
          ],
          divider: true,
        },
      ],
    });
  }

  // Section 2.5: External link actions (external links only, single selection)
  if (isSingleSelection && clickedId && clickedNode?.contentType === "external") {
    sections.push({
      title: "External Link",
      actions: [
        {
          id: "edit-external",
          label: "Edit Link",
          icon: <Edit className="h-4 w-4" />,
          shortcut: "⌥R",
          onClick: async () => {
            if (onEditExternal) {
              await onEditExternal(clickedId);
            }
          },
          disabled: !onEditExternal || isMirrorRow,
        },
        {
          id: "copy-url",
          label: "Copy URL",
          icon: <Copy className="h-4 w-4" />,
          onClick: async () => {
            if (onCopyExternalUrl && clickedNode.externalUrl) {
              await onCopyExternalUrl(clickedId, clickedNode.externalUrl);
            }
          },
          disabled: !onCopyExternalUrl || !clickedNode.externalUrl,
          divider: true,
        },
      ],
    });
  }

  // Section 3: Edit actions (single selection only, exclude external links)
  if (
    isSingleSelection &&
    clickedId &&
    contentId &&
    clickedNode &&
    clickedNode.contentType !== "external"
  ) {
    const canCustomizeIcon = clickedNode && supportsCustomIcon(clickedNode);
    const editActions: ContextMenuAction[] = [
      {
        // An explicit, discoverable "open" for every content type. Folders now
        // toggle on click and open on double-click or press-and-hold, and on
        // touch a long press already means "context menu" — so this is the one
        // route to opening a folder that needs no gesture at all. Offered for
        // all content, not just folders, so "open" is never a guess about
        // which gesture this row happens to answer to.
        id: "open",
        label: "Open",
        icon: <ExternalLink className="h-4 w-4" />,
        onClick: () =>
          useContentStore.getState().setSelectedContentId(contentId, {
            title: clickedNode.title,
            contentType: clickedNode.contentType,
          }),
      },
      {
        id: "open-in-pane",
        label: "Open In Pane",
        icon: <ExternalLink className="h-4 w-4" />,
        tooltip: PANE_HOTKEY_LEGEND,
        // The submenu IS the key map — Q W E / A S D / Z X C drawn as what
        // each key means. A pane list gave the left pane three letters and the
        // right pane two, which read as unequal reach; the grid reads as the
        // keyboard. Picking a cell does what holding the key and clicking the
        // file does, including S (collapse to one pane), which had no row.
        customFlyout: {
          kind: "pane-grid",
          onPick: (target) => {
            const meta = {
              title: clickedNode.title,
              contentType: clickedNode.contentType,
            };
            if (target === PANE_HOTKEY_SINGLE) {
              useContentStore.getState().setLayoutMode("single");
              useContentStore.getState().setSelectedContentId(contentId, meta);
              return;
            }
            // A deliberate placement is pinned, as the held-key open is.
            openContentInPane(contentId, target, { ...meta, pin: true });
          },
        },
      },
      {
        id: "rename",
        label: "Rename",
        icon: <Edit className="h-4 w-4" />,
        shortcut: "⌥R",
        onClick: () => onRename?.(clickedId),
        disabled: !onRename || isMirrorRow,
      },
    ];

    // Only show Change Icon for eligible content types (notes, .docx, .xlsx, .json)
    if (canCustomizeIcon) {
      editActions.push({
        id: "change-icon",
        label: "Change Icon",
        icon: <Palette className="h-4 w-4" />,
        onClick: () => onChangeIcon?.(clickedId),
        disabled: !onChangeIcon || isMirrorRow,
      });
    }

    sections.push({
      title: "Edit",
      actions: editActions,
    });
  }

  // Section 4: Clipboard actions
  if (selectedIds.length > 0) {
    const itemLabel = isMultiSelection ? `${selectedIds.length} items` : "item";
    sections.push({
      title: "Clipboard",
      actions: [
        {
          id: "copy",
          label: `Copy ${itemLabel}`,
          icon: <Copy className="h-4 w-4" />,
          shortcut: "⌘C",
          // Row ids: the clipboard builder needs them for titles, and copies
          // each row's ORIGINAL (FileNode's clipboardItems).
          onClick: () => onCopy?.(selectedIds),
          disabled: !onCopy,
        },
        {
          id: "cut",
          label: `Cut ${itemLabel}`,
          icon: <Scissors className="h-4 w-4" />,
          shortcut: "⌘X",
          onClick: () => onCut?.(selectedIds),
          disabled: (!onCut) || isMirrorRow,
        },
        {
          id: "paste",
          label: "Paste",
          shortcut: "⌘V",
          onClick: () => onPaste?.(clickedId || ""),
          disabled: (!onPaste || !hasClipboard) || isMirrorRow,
          divider: true,
        },
        {
          id: "copy-id",
          label: isMultiSelection ? `Copy ${selectedIds.length} IDs` : "Copy ID",
          icon: <Hash className="h-4 w-4" />,
          onClick: () => onCopyId?.(selectedIds),
          disabled: !onCopyId,
        },
      ],
    });
  }

  // Section 5: Organization actions
  if (selectedIds.length > 0) {
    // Duplicate is SINGLE-select only (owner, 2026-09-04), and for chats it
    // reads as "Fork chat" — the server deep-forks the backing conversation
    // so the copy carries the full transcript, never a blank chat.
    const isChat = clickedNode?.contentType === "chat";
    sections.push({
      title: "Organize",
      actions: [
        ...(isSingleSelection
          ? [
              {
                id: "duplicate",
                label: isChat ? "Fork chat" : "Duplicate item",
                shortcut: "⌘D",
                onClick: async () => await onDuplicate?.(selectedIds),
                disabled: (!onDuplicate) || isMirrorRow,
              },
            ]
          : []),
        {
          id: "star",
          label: `Toggle Star`,
          icon: <Star className="h-4 w-4" />,
          onClick: async () => await onToggleStar?.(contentIds),
          disabled: !onToggleStar,
          divider: true,
        },
      ],
    });
  }

  // Section 5.5: Move (folder search now; AI folder assistant in Phase 2).
  // Excludes the items themselves and their current parent as obvious
  // non-targets; the move API is the hard guard against true cycles.
  // Not from a mirror row (dragging one still moves its original — that's
  // the rearranging-in-place the owner asked for; filing it elsewhere is an
  // edit for the content's own row). Hidden, not disabled: a flyout row
  // opens whatever its disabled flag says.
  if (selectedIds.length > 0 && !isPeopleMount && !isMirrorRow) {
    const excludeIds = [
      ...selectedIds,
      ...(clickedNode?.parentId ? [clickedNode.parentId] : []),
    ];
    const aiSettings = useSettingsStore.getState().ai;
    const folderAssistantOn =
      aiSettings?.enabled !== false &&
      aiSettings?.folderAssistant?.enabled !== false;
    // Single "Move" entry whose flyout hosts: Folder assistant (top, when on)
    // → search input → Recents. Consolidates the former two items.
    const moveActions: ContextMenuAction[] = [
      {
        id: "move",
        label: "Move",
        icon: <FolderInput className="h-4 w-4" />,
        customFlyout: {
          kind: "folder-search",
          selectedIds,
          excludeIds,
          folderAssistant: folderAssistantOn,
        },
      },
    ];
    sections.push({ title: "Move", actions: moveActions });
  }

  // Section 6: Share & Export
  if (selectedIds.length > 0) {
    const itemLabel = isMultiSelection ? `${selectedIds.length} items` : "item";
    sections.push({
      title: "Share",
      actions: [
        {
          id: "share",
          label: `Share ${itemLabel}`,
          icon: <Share2 className="h-4 w-4" />,
          onClick: () => onShare?.(selectedIds),
          disabled: (!onShare) || isMirrorRow,
        },
        {
          id: "download",
          label: `Download ${itemLabel}`,
          icon: <Download className="h-4 w-4" />,
          onClick: async () => await onDownload?.(contentIds),
          disabled: !onDownload,
          divider: true,
        },
      ],
    });
  }

  // Section 6.5: AI — transcribe (audio files) + explicit AI-context update.
  const aiActions: ContextMenuAction[] = [];

  // Transcribe an audio file into a sibling note (Phase 5). Single audio
  // file only. Opt-in (explicit click); the speech-to-text route is
  // auto-discovered server-side. Not from a mirror row: the transcript lands
  // beside the original, in a folder the user is not looking at.
  if (
    isSingleSelection &&
    clickedId &&
    !isMirrorRow &&
    clickedNode?.contentType === "file" &&
    clickedNode.file?.mimeType?.startsWith("audio/")
  ) {
    const audioId = clickedId;
    aiActions.push({
      id: "transcribe-audio",
      label: "Transcribe to note",
      icon: <Captions className="h-4 w-4" />,
      onClick: async () => {
        const toastId = toast.loading("Transcribing audio…");
        try {
          const res = await fetch("/api/ai/transcribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ contentId: audioId }),
          });
          const json = (await res.json().catch(() => null)) as {
            success?: boolean;
            error?: string;
            data?: { noteId?: string | null };
          } | null;
          if (!res.ok || !json?.success) {
            throw new Error(json?.error || "Transcription failed");
          }
          toast.success("Transcript note created", { id: toastId });
          await onRefresh?.();
        } catch (error) {
          toast.error("Couldn't transcribe audio", {
            id: toastId,
            description:
              error instanceof Error ? error.message : "Transcription failed",
          });
        }
      },
    });
  }

  // Explicit AI-context update (Folder Studio auto-context) — the manual
  // recovery path for failed/pending ripples. Bypasses the settle debounce
  // and mode gate server-side; a folder drains its subtree, a leaf just
  // itself. Extension-gated via the activation store (manifest default on).
  const studioEnabled =
    useExtensionActivationStore.getState().overrides["studio"] ?? true;
  if (isSingleSelection && contentId && studioEnabled) {
    const targetId = contentId;
    aiActions.push({
      id: "update-ai-context",
      label: "Update AI context",
      icon: <LampDesk className="h-4 w-4" />,
      onClick: async () => {
        try {
          const res = await fetch("/api/studio/context/refresh", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "include",
            body: JSON.stringify({ nodeId: targetId }),
          });
          const json = (await res.json().catch(() => null)) as {
            success?: boolean;
            error?: string;
          } | null;
          if (!res.ok || !json?.success) {
            throw new Error(json?.error || "Could not start the update");
          }
          toast.success("AI context update started", {
            description:
              clickedNode?.contentType === "folder"
                ? "Refreshing stale context in this folder."
                : "Refreshing this item's context.",
          });
        } catch (error) {
          toast.error("Couldn't update AI context", {
            description:
              error instanceof Error ? error.message : "Request failed",
          });
        }
      },
    });
  }

  if (aiActions.length > 0) {
    sections.push({ title: "AI", actions: aiActions });
  }

  // Section 7: Destructive actions
  //
  // What goes is decided per row by `deleteTargetsOfRowIds`, the same rule
  // the sidebar applies to ⌥D: a row inside a shortcut removes the shortcut,
  // a window row removes nothing. The menu only reads it to label the entry
  // truthfully; it still hands over the row ids.
  const deleteTargets = deleteTargetsOfRowIds(selectedIds);
  if (deleteTargets.length > 0) {
    const itemLabel = deleteTargets.length > 1 ? `${deleteTargets.length} items` : "item";
    // From inside a shortcut, the row clicked is NOT what goes — name the
    // shortcut that does, so nobody reads this as "trash the original".
    const removesEnclosingShortcut =
      !isMultiSelection && isMirrorRow && !clickedNode?.isWindowReference;
    // Removing a shortcut deletes a pointer, not content — the target is
    // untouched. Saying "Delete" beside the target's own name reads as an
    // offer to destroy that content, which is the opposite of what happens.
    const removesOnlyAShortcut =
      removesEnclosingShortcut || (!isMultiSelection && clickedNode?.isShortcut);
    const enclosingTitle = clickedNode?.mirrorShortcutTitle;
    sections.push({
      actions: [
        {
          id: "delete",
          label: removesEnclosingShortcut
            ? enclosingTitle
              ? `Remove Shortcut “${enclosingTitle}”`
              : "Remove Shortcut"
            : removesOnlyAShortcut
              ? "Remove Shortcut"
              : `Delete ${itemLabel}`,
          tooltip: removesEnclosingShortcut
            ? "Removes the shortcut this row is shown through. The original stays where it is."
            : undefined,
          icon: removesOnlyAShortcut ? (
            <Unlink className="h-4 w-4" />
          ) : (
            <Trash2 className="h-4 w-4" />
          ),
          shortcut: "⌥D",
          onClick: async () => await onDelete?.(selectedIds),
          disabled: !onDelete,
          // Not destructive styling: nothing is lost, and the red treatment is
          // what makes this read as dangerous when it is not.
          destructive: !removesOnlyAShortcut,
        },
      ],
    });
  }

  // Section 8: View options + Refresh (always available)
  //
  // Both "show/hide referenced content" entries used to live here and in
  // Section 2's Set View submenu. They're gone: references are no longer
  // filtered at all, just nested behind each parent's count chip, so there is
  // nothing global left to toggle.
  {
    sections.push({
      actions: [
        {
          id: "refresh",
          label: "Refresh Tree",
          icon: <RefreshCw className="h-4 w-4" />,
          onClick: async () => await onRefresh?.(),
          disabled: !onRefresh,
        },
      ],
    });
  }

  return sections;
};
  const mapMenuItem = (item: NewContentMenuItem): ContextMenuAction => ({
    id: item.id,
    label: item.label,
    icon: item.icon,
    shortcut: item.shortcut,
    onClick: item.onClick,
    disabled: item.disabled,
    submenu: item.submenu?.map(mapMenuItem),
  });
