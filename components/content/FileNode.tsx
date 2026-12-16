/**
 * FileNode Component
 *
 * Renders individual nodes in the file tree.
 * Supports:
 * - Custom icons and colors
 * - Content type indicators
 * - Multi-selection (Cmd+Click, Shift+Click)
 * - Context menu (right-click)
 * - Keyboard navigation
 *
 * M4: File Tree Completion - Context Menu & Multi-Selection
 */

"use client";

import { useEffect, useRef, useState } from "react";
import { type NodeRendererProps, type NodeApi } from "react-arborist";
import * as LucideIcons from "lucide-react";
import {
  Folder,
  FolderOpen,
  FileText,
  File,
  FileCode,
  Code,
  ExternalLink,
  ChevronRight,
  ChevronDown,
  Network,
  Pencil,
  GitBranch,
  Target,
  BarChart3,
  Table,
  MessageCircle,
  User,
  Users,
  Ban,
  Globe,
  KeyRound,
} from "lucide-react";
import { format } from "date-fns";
import { useLongPress } from "@/components/common/useLongPress";
import { copyContentIds } from "@/components/content/toolbar/copy-content-id";
import { useContextMenuStore } from "@/state/context-menu-store";
import { useContentStore } from "@/state/content-store";
import { useTreeStateStore } from "@/state/tree-state-store";
import { useTreeDragStore } from "@/state/tree-drag-store";
import { useTreeRevealStore } from "@/state/tree-reveal-store";
import { referenceGroupKey } from "@/lib/features/content/reference-group";
import { useFileTreeEditStore } from "@/state/file-tree-edit-store";
import { toast } from "sonner";
import type { TreeNode, ContentType } from "@/lib/domain/content/types";
import { getContentTypeIcon } from "@/lib/domain/content/types";
import { getDisplayExtension, splitFilenameForDisplay } from "@/lib/domain/content/file-extension-utils";
import { FileNameInput } from "@/components/common/FileNameInput";
import { clientLogger } from "@/lib/core/logger/client";
import { prefetchContent } from "@/lib/domain/content/prefetch";
import {
  copyTreeItems,
  pasteTreeClipboard,
  hasTreeClipboard,
  ensureAltTracker,
} from "@/lib/features/content/tree-clipboard";
import {
  contentIdOfRowId,
  shortcutIdOfMirrorRowId,
} from "@/lib/features/content/shortcut-mirror";
import {
  acceptsDropInto,
  dropEdgeAt,
  needsNestDwell,
  NEST_DWELL_MS,
  type DropEdge,
} from "@/lib/features/content/drop-rules";
import { clearDropHover, noteDropEdge } from "@/lib/features/content/drop-edge";
import { documentIconFor, supportsCustomIcon } from "@/lib/domain/content/document-icons";
import { holdsContent } from "@/lib/domain/content/charter-container";
import { useTreeStandInStore } from "@/state/tree-stand-in-store";

/**
 * Row hover tooltip: modified + created, Obsidian-style. Answers "which of
 * these similarly-named files is the one I want?" during a scan of the tree,
 * without opening anything.
 *
 * `TreeNode` types these as `Date`, but the tree arrives over JSON so at
 * runtime they are ISO strings — parse rather than trusting the annotation.
 * A missing or unparseable date drops its line instead of rendering
 * "Invalid Date".
 */
function formatNodeTimestamps(data: TreeNode): string | undefined {
  const lines: string[] = [];

  const addLine = (label: string, value: Date | string | null | undefined) => {
    if (!value) return;
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) return;
    lines.push(`${label}: ${format(parsed, "MMM d, yyyy 'at' h:mm a")}`);
  };

  addLine("Last modified", data.updatedAt);
  addLine("Created", data.createdAt);

  return lines.length > 0 ? lines.join("\n") : undefined;
}

interface FileNodeProps extends NodeRendererProps<TreeNode> {
  onRename?: (id: string, name: string) => Promise<void>;
  onCreate?: (
    parentId: string | null,
    type: "folder" | "note" | "file" | "code" | "html" | "docx" | "xlsx" | "json" | "external" | "shortcut" | "chat" | "visualization" | "data" | "hope" | "workflow"
  ) => Promise<void>;
  onDelete?: (id: string | string[]) => Promise<void>;
  onDuplicate?: (ids: string[]) => Promise<void>;
  onDownload?: (ids: string[]) => Promise<void>;
  onChangeIcon?: (id: string) => void;
  /** Phase 2: Folder view mode switching */
  onSetFolderView?: (id: string, viewMode: "list" | "gallery" | "kanban" | "dashboard" | "canvas") => Promise<void>;
  /** Visualization engine-specific creators */
  onCreateVisualizationMermaid?: (parentId: string | null) => Promise<void>;
  onCreateVisualizationExcalidraw?: (parentId: string | null) => Promise<void>;
  onCreateVisualizationDiagramsNet?: (parentId: string | null) => Promise<void>;
  /**
   * Image generation via the AI image dialog. Opens a modal seeded with
   * the given parentId — does not directly create a file (the dialog
   * does that on submit), so this is wired alongside the visualization
   * creators rather than the generic `onCreate(parentId, type)`.
   */
  onCreateAiImage?: (parentId: string | null) => Promise<void>;
  onAddPeopleTarget?: (parentId: string | null) => Promise<void>;
  /** Mark the next tree selection callback as selection-only (Shift-click). */
  onSelectionOnly?: () => void;
}

export function FileNode({ node, style, dragHandle, onRename, onCreate, onDelete, onDuplicate, onDownload, onChangeIcon, onSetFolderView, onCreateVisualizationMermaid, onCreateVisualizationExcalidraw, onCreateVisualizationDiagramsNet, onCreateAiImage, onAddPeopleTarget, onSelectionOnly }: FileNodeProps) {
  const { data } = node;
  const isFolder = data.contentType === "folder";
  const isPeopleNode = data.treeNodeKind === "peopleGroup" || data.treeNodeKind === "person";
  const isOpen = node.isOpen;

  // Reference block membership. `isNestedReference` is set by FileTree's
  // expandReferences transform, never by the API — a referenced node rendered
  // outside a block (e.g. at tree root, where there's no parent to host a chip)
  // deliberately renders as an ordinary row.
  const isNestedReference = data.isNestedReference === true;
  const referenceCount = data.references?.length ?? 0;
  const referencesExpanded = useTreeStateStore((state) =>
    state.expandedIds.has(referenceGroupKey(data.id)),
  );
  const referencesAtStart = useTreeStateStore((state) =>
    state.referencesAtStartIds.has(data.id),
  );
  // The block is flagged open, but it is only VISIBLE while the row is open
  // too — a row collapsed by its chevron hides it. The chip's look and its
  // placement arrow follow what is on screen, not the flag.
  const referencesOnScreen = referencesExpanded && isOpen;
  /**
   * Whether this row has any content of its own to order the reference block
   * against. Reads the post-transform children: when the block is open its
   * rows are tagged `isNestedReference`, so filtering them leaves exactly the
   * primary children in both the open and closed states.
   *
   * A row whose ONLY children are references has nothing to reorder — the
   * block is the whole list, so it sits at the top either way. Showing a
   * placement control there offers a swap that visibly does nothing, which
   * reads as broken rather than as a no-op.
   */
  const hasPrimaryChildren = (data.children ?? []).some(
    (child) => !child.isNestedReference,
  );

  /**
   * Rows on the "row toggles, double-click or press-and-hold opens" model:
   * anything that nests other rows, whatever its content type — folders,
   * databases, and notes whose references are on screen alike.
   *
   * THE CHEVRON IS THE CONTRACT. This condition is deliberately the same one
   * getChevron renders on, so the gesture always matches what the row visibly
   * offers: a chevron means the row toggles, no chevron means it opens. Keying
   * this on a row's CAPACITY to nest instead would change what a click does
   * based on something the user cannot see — a note with hidden references
   * looks exactly like a leaf, so it must behave like one.
   *
   * It follows that a note joins this model when its reference chip is opened
   * and leaves when it is closed. That is the intended reading, not drift: the
   * chevron appears and disappears with it.
   *
   * People mounts are excluded. They are served with `contentType: "folder"`
   * (tree route) but are synthetic rows that select on single click and expand
   * on double click; they are also a surface this change was never scoped
   * against, so they keep their existing behaviour and a real chevron button.
   */
  /**
   * Shortcut identity. A shortcut row is a pointer: it shows the TARGET's icon
   * (with a corner arrow) and opening it opens the target, so the row reads as
   * "that thing, reachable from here" rather than as a file of its own.
   *
   * Broken splits two ways, and the row has to say which: a trashed target
   * heals if restored, a purged one never will. Both are computed live from
   * the target's row — nothing about brokenness is stored.
   */
  const shortcut = data.contentType === "shortcut" ? data.shortcut : undefined;
  const isShortcut = shortcut !== undefined;
  const shortcutBroken =
    isShortcut && (!shortcut.targetId || shortcut.targetDeleted);
  const shortcutPurged = isShortcut && !shortcut.targetId;

  /** View-only projection inside an expanded folder-shortcut. */
  const isMirrorRow = data.isShortcutMirror === true;

  /**
   * Rows that PROJECT a folder: a healthy folder-shortcut, or a folder inside
   * an expanded mirror.
   *
   * These have nested content to show but no `children` until they are
   * expanded — the mirror transform only builds a level once its row is open.
   * That is a chicken-and-egg: react-arborist shows no chevron for a childless
   * row, and "no chevron means single click opens" would then open the target
   * instead, so the mirror could never be reached. Declaring the capability
   * here breaks the cycle; react-arborist's open() has no leaf guard, so the
   * row opens, the transform runs, and the children exist on the next render.
   */
  const projectsAFolder =
    (isShortcut &&
      !shortcutBroken &&
      shortcut.targetContentType === "folder") ||
    // Window reference rows are excluded even when they point at a folder:
    // the mirror transform only builds children for shortcut rows, so the
    // chevron would open onto nothing. A folder-window row is a flat pointer
    // — clicking it opens the folder itself.
    (isMirrorRow && data.contentType === "folder" && !data.windowRef);

  const hasNestedContent = (node.children?.length ?? 0) > 0 || projectsAFolder;
  const usesRowToggle = hasNestedContent && !isPeopleNode;


  const toggleReferences = useTreeStateStore((state) => state.toggleExpanded);
  const setNodeExpanded = useTreeStateStore((state) => state.setExpanded);
  const nestedShortcutsHidden = useTreeStateStore((state) =>
    state.hiddenNestedShortcutIds.has(data.id),
  );
  const toggleNestedShortcuts = useTreeStateStore(
    (state) => state.toggleNestedShortcuts,
  );
  const toggleReferencePosition = useTreeStateStore(
    (state) => state.toggleReferencePosition,
  );

  const { openMenu } = useContextMenuStore();
  const selectedContentId = useContentStore((state) => state.selectedContentId);
  const openContentIds = useContentStore((state) => state.openContentIds);

  // Inline-rename draft lives in a store so a keystroke re-renders only THIS
  // node — not FileTree — keeping the react-arborist renderer stable so the
  // rename input isn't remounted (which snapped the caret to the end).
  const editingValue = useFileTreeEditStore((s) => s.drafts[data.id]);
  const setEditingDraft = useFileTreeEditStore((s) => s.setDraft);
  const clearEditingDraft = useFileTreeEditStore((s) => s.clearDraft);

  // Three-state selection system:
  // 1. Active: This file is open in the editor (brightest)
  // 2. Selected: This file is selected in tree (medium)
  // 3. Multi-selected: Part of multi-selection (subtle)
  // The gold tones follow the row that STANDS FOR the content (tree-stand-in.ts):
  // opened through a shortcut, the shortcut row is lit — not the original's
  // row elsewhere — so the tree never shows you in two places at once.
  const activeRowId = useTreeStandInStore((state) => state.activeRowId);
  const isActive = (activeRowId ?? selectedContentId) === data.id;
  const isOpenInTab = useTreeStandInStore((state) =>
    openContentIds.some((contentId) => (state.standIns[contentId] ?? contentId) === data.id),
  );
  // External (OS file) drag destination — selector returns a boolean so only
  // the rows whose target status flips re-render as the pointer moves.
  const isExternalDropTarget = useTreeDragStore(
    (state) => state.externalDropTargetId === data.id,
  );
  // "Show in file tree" pulse (state/tree-reveal-store.ts) — boolean
  // selector so only the revealed row re-renders.
  const isRevealHighlighted = useTreeRevealStore(
    (state) => state.highlightId === data.id,
  );
  const isSelected = node.isSelected;
  const tree = node.tree;
  // Drop feedback. react-arborist reports the middle of ANY row as "drop
  // inside it"; a row that takes the drag there (drop-rules.ts) highlights,
  // one that can't shows a line on the half the pointer is in — where
  // FileTree will place the drop, beside this row.
  const [dropEdge, setDropEdge] = useState<DropEdge>("below");
  const hoveredForDrop = node.state.willReceiveDrop;
  // react-arborist marks the row under the pointer whether or not the drop
  // is allowed; `tree.canDrop()` is its verdict (our disableDrop included —
  // drop-rules / FileTree). A drop into the dragged item's own subtree, or
  // anything else it refuses, must never preview a landing: the row shows
  // that it won't go here instead (owner report, 2026-12-02: a note dragged
  // onto its own child previewed a nest that then didn't happen).
  const dropRefusedHere = hoveredForDrop && !tree.canDrop();
  const willReceiveDrop = hoveredForDrop && !dropRefusedHere;
  const dragRows = tree.dragNodes.map((dragNode) => dragNode.data);
  const acceptsHere = willReceiveDrop && acceptsDropInto(data, dragRows);
  // A note that holds nothing yet nests only after the pointer rests on it
  // (drop-rules.ts NEST_DWELL_MS). `hoverSince` is when the pointer arrived
  // on this row (drop-edge.ts — the same clock FileTree's release reads);
  // the timer flips `armedSince` to it once the dwell has passed.
  const waitsToNest = acceptsHere && needsNestDwell(data, dragRows);
  const [hoverSince, setHoverSince] = useState<number | null>(null);
  const [armedSince, setArmedSince] = useState<number | null>(null);
  useEffect(() => {
    if (!waitsToNest || hoverSince === null) return;
    const timer = window.setTimeout(
      () => setArmedSince(hoverSince),
      Math.max(0, hoverSince + NEST_DWELL_MS - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [waitsToNest, hoverSince]);
  const armed = hoverSince !== null && armedSince === hoverSince;
  const takesDropInside = acceptsHere && (!waitsToNest || armed);
  // Arming: the row shows where the drop lands NOW (the beside line) and a
  // fill growing toward "inside", so the switch is never a surprise.
  const nestArming = waitsToNest && !armed;
  const dropBesideEdge: DropEdge | null = willReceiveDrop && !takesDropInside ? dropEdge : null;
  const isMultiSelected = isSelected && tree.selectedNodes && tree.selectedNodes.length > 1;

  // Get display extension for orthodox files
  const displayExtension = getDisplayExtension(data);
  const { basename, extension } = splitFilenameForDisplay(data.title, displayExtension);

  // Seed edit drafts from the current basename, but keep them outside the row
  // component so react-arborist row recycling doesn't wipe in-progress typing.
  useEffect(() => {
    if (node.isEditing && editingValue === undefined) {
      setEditingDraft(data.id, basename);
    }
  }, [basename, data.id, editingValue, node.isEditing, setEditingDraft]);

  const committedRef = useRef(false);

  useEffect(() => {
    if (node.isEditing) {
      committedRef.current = false;
    }
  }, [node.isEditing]);

  const activeEditingValue = editingValue ?? basename;

  const commitEdit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    node.submit(activeEditingValue);
    clearEditingDraft(data.id);
  };

  const cancelEdit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    node.reset();
    clearEditingDraft(data.id);
  };

  // Get icon based on content type or custom icon
  const getIcon = () => {
    const iconSize = "h-4 w-4";
    // A custom icon or colour applies only where the user may set one
    // (document-icons.ts, owner D3b): a document always looks like itself,
    // even if an icon was stored on it before the rule.
    const customizable = supportsCustomIcon(data);
    const iconColor =
      (customizable && data.iconColor) || "text-gray-600 dark:text-gray-400";

    // A shortcut has no content of its own, so it borrows the target's icon —
    // the corner arrow is what marks it as a pointer. A generic icon would
    // make every shortcut look alike and say nothing about what opening it
    // will produce.
    if (isShortcut && !shortcutBroken && shortcut.targetContentType) {
      const TargetIcon = (
        LucideIcons as unknown as Record<
          string,
          React.ComponentType<{ className?: string }> | undefined
        >
      )[getContentTypeIcon(shortcut.targetContentType as ContentType)];
      if (TargetIcon) return <TargetIcon className={`${iconSize} ${iconColor}`} />;
    }
    if (shortcutBroken) {
      return (
        <LucideIcons.Unlink
          className={`${iconSize} text-gray-400 dark:text-gray-600`}
        />
      );
    }

    // Render custom icon if set
    if (customizable && data.customIcon) {
      if (data.customIcon.startsWith("emoji:")) {
        const emoji = data.customIcon.replace("emoji:", "");
        return <span className="text-base">{emoji}</span>;
      } else if (data.customIcon.startsWith("lucide:")) {
        const iconName = data.customIcon.replace("lucide:", "");
        // Dynamically import the Lucide icon
        const LucideIcon = (LucideIcons as unknown as Record<string, React.ComponentType<{ className?: string }> | undefined>)[iconName];
        if (LucideIcon) {
          return <LucideIcon className={`${iconSize} ${iconColor}`} />;
        }
      }
    }

    // Charter (D6 "all distinct", P0a): a charter-marked note/folder gets a
    // full icon swap — ScrollText, indigo accent — an explicit customIcon
    // above still wins. Dual-key: new stamp `charter`, legacy `playbook`.
    if (data.note?.charter || data.note?.playbook) {
      return (
        <LucideIcons.ScrollText
          className={`${iconSize} text-indigo-500 dark:text-indigo-400`}
        />
      );
    }

    if (isFolder) {
      if (data.treeNodeKind === "peopleGroup") {
        return isOpen ? (
          <FolderOpen className={`${iconSize} text-gold-primary`} />
        ) : (
          <Users className={`${iconSize} text-gold-primary`} />
        );
      }

      if (data.treeNodeKind === "person") {
        return <User className={`${iconSize} text-blue-500`} />;
      }

      // A folder's icon is its own (owner D3a, 2026-12-02): a custom icon
      // (above) or the folder glyph — its VIEW no longer picks it. Folders
      // that showed a view icon got it as a custom icon by backfill
      // (scripts/backfill-folder-view-icons.ts).
      return isOpen ? (
        <FolderOpen className={`${iconSize} ${iconColor}`} />
      ) : (
        <Folder className={`${iconSize} ${iconColor}`} />
      );
    }

    switch (data.contentType) {
      case "note":
        return <FileText className={`${iconSize} ${iconColor}`} />;
      case "file": {
        // Every document kind has its own glyph and tint (document-icons.ts).
        const doc = documentIconFor({ mimeType: data.file?.mimeType, fileName: data.file?.fileName });
        const DocIcon =
          (LucideIcons as unknown as Record<string, React.ComponentType<{ className?: string }> | undefined>)[doc.icon] ??
          File;
        return <DocIcon className={`${iconSize} ${doc.tone}`} />;
      }
      case "html":
      case "template":
        return <FileCode className={`${iconSize} ${iconColor}`} />;
      case "code":
        return <Code className={`${iconSize} ${iconColor}`} />;
      case "external":
        return <ExternalLink className={`${iconSize} ${iconColor}`} />;
      case "chat":
        return <MessageCircle className={`${iconSize} ${iconColor}`} />;
      case "data":
        return <Table className={`${iconSize} ${iconColor}`} />;
      // Workflows and goals had no case here at all, so every one of them
      // rendered as a generic document — tree-wide, long before shortcuts.
      // A folder-shortcut mirroring eight workflows is simply the first view
      // that put enough of them side by side to notice.
      case "workflow":
        return <GitBranch className={`${iconSize} ${iconColor}`} />;
      case "demo":
        return <Globe className={`${iconSize} ${iconColor}`} />;
      case "env":
        return <KeyRound className={`${iconSize} ${iconColor}`} />;
      case "hope":
        return <Target className={`${iconSize} ${iconColor}`} />;
      case "visualization":
        // Show engine-specific icon
        const engine = data.visualization?.engine;
        switch (engine) {
          case "diagrams-net":
            return <Network className={`${iconSize} ${iconColor}`} />;
          case "excalidraw":
            return <Pencil className={`${iconSize} ${iconColor}`} />;
          case "mermaid":
            return <GitBranch className={`${iconSize} ${iconColor}`} />;
          default:
            return <BarChart3 className={`${iconSize} ${iconColor}`} />;
        }
      default:
        return <File className={`${iconSize} ${iconColor}`} />;
    }
  };

  // Get chevron for any node with children — folders, databases, and notes
  // whose references display as children (2026-07-16 model).
  //
  // Two behaviours, deliberately different:
  //  - Nesting rows (usesRowToggle): the WHOLE ROW toggles (handleClick), so
  //    the chevron is a pure state indicator with no isolated click zone —
  //    clicks fall through to the row. Nothing is lost by collapsing the two,
  //    because these rows open on double-click or press-and-hold instead.
  //  - People mounts: the chevron keeps its own click zone. They select on
  //    single click, so the chevron is their only way to expand.
  const getChevron = () => {
    // projectsAFolder rows have nothing in `children` until they are opened,
    // but they must still advertise that they open — see its comment.
    if ((!node.children || node.children.length === 0) && !projectsAFolder) {
      return <div className="h-4 w-4" />; // Empty space for alignment
    }

    const glyph = isOpen ? (
      <ChevronDown className="h-4 w-4 text-gray-600 dark:text-gray-400" />
    ) : (
      <ChevronRight className="h-4 w-4 text-gray-600 dark:text-gray-400" />
    );

    if (usesRowToggle) {
      // Indicator only — no handler, no stopPropagation. The row owns the toggle.
      return (
        <span aria-hidden="true" className="h-4 w-4 flex items-center justify-center">
          {glyph}
        </span>
      );
    }

    return (
      <button
        type="button"
        className="h-4 w-4 flex items-center justify-center rounded hover:bg-white/10 transition-colors"
        onClick={(e) => {
          e.stopPropagation(); // Prevent row onClick / onDoubleClick
          node.toggle();       // Expand/collapse only — no selection
        }}
        tabIndex={-1}
        aria-label={isOpen ? "Collapse" : "Expand"}
      >
        {glyph}
      </button>
    );
  };

  // Handle click — modifier keys for multi-selection; files select on single click.
  // Folders do NOT select on single click (use double-click via handleDoubleClick).
  const handleClick = (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault();
      e.stopPropagation();
      // Cmd/ctrl-click is a multi-select GESTURE, not navigation (owner,
      // 2026-09-04) — same selection-only routing shift-click uses, so the
      // tree's onSelect skips opening the content in the main panel.
      onSelectionOnly?.();
      if (node.isSelected) {
        node.deselect();
      } else {
        node.selectMulti();
      }
      return;
    }

    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      onSelectionOnly?.();
      node.selectContiguous();
      return;
    }

    // Leaf rows and people mounts: select on single click (unchanged behaviour)
    if (!usesRowToggle) {
      node.select();
      return;
    }

    // Nesting rows: single click expands/collapses the WHOLE ROW (the chevron
    // is a pure indicator — see getChevron). Double click and press-and-hold
    // open in the main panel.
    //
    // stopPropagation is what actually stops the row opening on one click.
    // react-arborist's DefaultRow wraps every node in
    // `<div onClick={node.handleClick}>`, and node.handleClick runs
    // `select(); activate();` unconditionally — that select fires the tree's
    // onSelect, which is what opens content. This handler sits on a child div,
    // so it runs first but the row's handler still fires unless we stop the
    // event here. Omitting select() ourselves was never enough.
    e.preventDefault();
    e.stopPropagation();

    // The click that ends a press-and-hold must not toggle: the hold already
    // opened the row, and toggling on release would make it jump as the user
    // lets go.
    if (suppressNextToggleRef.current) {
      suppressNextToggleRef.current = false;
      return;
    }

    // `e.detail > 1` is the second click of a double-click: React fires click
    // twice before dblclick, so without this guard a double-click would toggle
    // twice and land back where it started — the row would appear to stay shut
    // while its content opened.
    if (e.detail > 1) return;

    // A single click on a nesting row also SELECTS it (grey), as well as
    // toggling it. The tree's selection is the target for the header "+" and
    // for drops (`resolveCreateParent` reads `selectedIds`), and the owner's
    // rule is "grey = what is selected; gold = what is open" (2026-10-02).
    // Before this the click only toggled, so a clicked folder never became
    // the create target. Selection-only routing (the shift/cmd-click path)
    // keeps it from opening in the main panel — that stays the double-click
    // and press-and-hold gesture.
    if (!node.isSelected) {
      onSelectionOnly?.();
      node.select();
    }
    toggleNesting();
  };

  /**
   * Show or hide what this row nests. Shared by the single click and by the
   * double click that reverses it, so the two can never toggle different
   * things.
   *
   * A folder-projecting row has no children yet, so react-arborist may treat
   * it as a leaf and toggle() can no-op. open()/close() have no leaf guard
   * (the same reason toggleReferenceBlock relies on open()), and
   * setNodeExpanded persists the id the mirror transform actually reads —
   * belt-and-braces, and idempotent.
   */
  function toggleNesting() {
    if (!projectsAFolder) {
      node.toggle();
      return;
    }
    if (isOpen) {
      node.close();
      setNodeExpanded(data.id, false);
    } else {
      node.open();
      setNodeExpanded(data.id, true);
    }
  }

  // Double-click a nesting row: open it in the main panel, leaving expansion
  // exactly as it was.
  //
  // The first click of this double-click already ran handleClick and toggled,
  // so we toggle back. Without that, double-clicking an open row would visibly
  // collapse it on the way to opening — snapping shut under the cursor reads
  // as a glitch rather than a gesture. Reversing gives one rule that holds in
  // both directions: click toggles, double-click opens and leaves expansion
  // alone.
  //
  // preventDefault + stopPropagation keep react-arborist's internal dblclick
  // handler (which starts rename mode) and tree-level handlers out.
  const handleDoubleClick = (e: React.MouseEvent) => {
    if (e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    // People mounts keep the legacy model: double click is their expand
    // gesture (they select on single click, so there is nothing to navigate
    // to here).
    if (isPeopleNode && isFolder) {
      e.preventDefault();
      e.stopPropagation();
      if (isOpen) {
        node.close();
      } else {
        node.open();
      }
      return;
    }

    // Leaf rows already opened on the first click — nothing to add.
    if (!usesRowToggle) return;

    e.preventDefault();
    e.stopPropagation();
    toggleNesting();
    node.select();
  };

  // Press and hold. One hook, two meanings, split by pointer type — a second
  // useLongPress would mean two sets of pointer handlers competing for the
  // same element, where the later spread silently wins.
  //
  // TOUCH → context menu. Touch has no usable `contextmenu` event (iOS
  // long-press raises the native callout instead), so a long press
  // re-dispatches a synthetic contextmenu at the touch point — the same trick
  // FileTree uses for its keyboard-driven create menu. It bubbles into
  // handleContextMenu below, so the menu payload and all 33 actions stay in
  // one place. Pairs with `touch-callout-none` on the row so Apple's callout
  // doesn't cover our menu.
  //
  // MOUSE/PEN on a nesting row → open in the main panel. Those rows toggle on
  // click, so holding is how you say "open" without a double-click's first
  // click flipping the row open or shut on the way. The release that ends the
  // hold must not toggle, hence suppressNextToggleRef.
  //
  // Deliberately no arming hint: the picker tried one and it flashed on every
  // ordinary folder click, which is why press-and-hold was pulled from there
  // (2026-08-15). The gesture was never the problem; the affordance was.
  const suppressNextToggleRef = useRef(false);

  const longPressHandlers = useLongPress(
    (x, y, pointerType) => {
      if (pointerType !== "touch") {
        // Leaf rows already open on a single click — nothing to add.
        if (!usesRowToggle) return;
        suppressNextToggleRef.current = true;
        node.select();
        return;
      }

      const target = document.elementFromPoint(x, y);
      if (!target) return;
      target.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
        }),
      );
    },
    { pointerTypes: ["touch", "mouse", "pen"] },
  );

  const handleContextMenu = (e: React.MouseEvent) => {
    // Modifier key = pass through to browser's native context menu
    if (e.altKey || e.ctrlKey || e.shiftKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();

    // Previously this called `node.select()` when right-clicking a
    // non-selected node — which routed through the tree's `onSelect`,
    // which calls `setSelectedContentId`, which (for folders) navigates
    // the main panel and triggers `FolderView` to fetch the folder's
    // children. Right-clicking a folder shouldn't navigate to it; the
    // user expects ONLY the context menu. We now scope the menu via
    // `clickedId` instead — multi-select menus still work because we
    // honor the EXISTING selection when the click is inside it.
    const tree = node.tree;
    const isInExistingSelection = node.isSelected;
    const selectedIds = isInExistingSelection
      ? tree.selectedNodes?.map((n: NodeApi<TreeNode>) => n.id) || [data.id]
      : [data.id];

    // Tree clipboard (owner spec 2026-08-10): resolve ids to {id,title,type}
    // for the clipboard payload — titles come from the live selection, with
    // the clicked node as fallback. A row inside a shortcut (or a window row)
    // copies the ORIGINAL: its link and paste must reach real content, not a
    // projection id that resolves to nothing.
    ensureAltTracker(); // Alt at Copy-click = strictly the URL
    const clipboardItems = (ids: string[]) => {
      const byId = new Map(
        (tree.selectedNodes ?? []).map((n: NodeApi<TreeNode>) => [n.id, n.data]),
      );
      const seen = new Set<string>();
      return ids.flatMap((id) => {
        const contentId = contentIdOfRowId(id);
        if (seen.has(contentId)) return [];
        seen.add(contentId);
        const d = id === data.id ? data : byId.get(id);
        return [{
          id: contentId,
          title: d?.title ?? "Untitled",
          contentType: d?.contentType ?? "note",
        }];
      });
    };

    // The shortcut a mirror row is seen through — what deleting the row
    // removes, so the menu can name it. Its row is an open ancestor of this
    // one, so the tree has it.
    const mirrorShortcutId = shortcutIdOfMirrorRowId(data.id);
    const mirrorShortcutTitle = mirrorShortcutId
      ? (tree.get(mirrorShortcutId)?.data.title ?? null)
      : null;

    openMenu(
      "file-tree",
      { x: e.clientX, y: e.clientY },
      {
        selectedIds,
        clickedId: data.id,
        clickedNode: {
          id: data.id,
          title: data.title,
          contentType: data.contentType,
          isFolder,
          treeNodeKind: data.treeNodeKind,
          parentId: data.parentId, // Add parentId for sibling creation logic
          referenceCount,
          // Reports whether the block is actually ON SCREEN, not merely
          // flagged on — a row collapsed by its chevron hides an "expanded"
          // block, and the menu label has to say "Show" there because that is
          // what clicking will do.
          referencesExpanded: referencesExpanded && isOpen,
          referencesAtStart,
          // Gates the placement entry the same way the chip's arrow is gated,
          // so the menu never offers a reorder the row can't show.
          hasPrimaryChildren,
          // Shortcut/mirror shape, so the menu can offer removal rather than
          // deletion, and can withhold destructive actions from projections.
          isShortcut,
          isShortcutMirror: isMirrorRow,
          isWindowReference: Boolean(data.windowRef),
          mirrorOf: data.mirrorOf ?? null,
          mirrorShortcutTitle,
          shortcutTargetId: shortcut?.targetId ?? null,
          shortcutTargetTitle: shortcut?.targetTitle ?? null,
          shortcutTargetContentType: shortcut?.targetContentType ?? null,
          shortcutBroken,
          nestedShortcutsHidden,
          externalUrl: data.external?.url, // Phase 2: External link URL
          file: data.file || null, // For supportsCustomIcon check
          isDocxTemplate: data.file?.isDocxTemplate === true,
          // Dual-key read (P0a): new stamp `charter`, legacy `playbook`.
          isCharter:
            data.note?.charter === true || data.note?.playbook === true,
          charterDescription:
            typeof data.note?.charterDescription === "string"
              ? data.note.charterDescription
              : typeof data.note?.playbookDescription === "string"
                ? data.note.playbookDescription
                : "",
        },
        // Pass callbacks to context menu
        onRename: () => {
          // Trigger inline edit mode for this node
          node.edit();
        },
        onDelete: onDelete ? async (ids: string[]) => {
          // Pass all IDs at once for batch delete with single confirmation
          await onDelete(ids);
        } : undefined,
        onDuplicate: onDuplicate ? async (ids: string[]) => {
          await onDuplicate(ids);
        } : undefined,
        // Clipboard (owner spec 2026-08-10). People nodes are synthetic —
        // no content ids to copy or move.
        onCopy: !isPeopleNode ? (ids: string[]) => {
          void copyTreeItems(clipboardItems(ids), "copy");
        } : undefined,
        // A mirror/window row's id is a projection; the id worth copying is the
        // content's own — the same resolution the clipboard uses. Non-content
        // ids (people nodes, virtual tabs) are dropped by copyContentIds.
        onCopyId: !isPeopleNode ? (ids: string[]) => {
          void copyContentIds(ids.map(contentIdOfRowId));
        } : undefined,
        onCut: !isPeopleNode ? (ids: string[]) => {
          void copyTreeItems(clipboardItems(ids), "cut");
        } : undefined,
        onPaste: !isPeopleNode ? async () => {
          await pasteTreeClipboard({
            id: data.id,
            parentId: data.parentId ?? null,
            // A charter takes a paste inside it, as a folder does.
            isFolder: holdsContent(data),
          });
        } : undefined,
        hasClipboard: hasTreeClipboard(),
        onChangeIcon: onChangeIcon ? (id: string) => {
          onChangeIcon(id);
        } : undefined,
        onCreateNote: onCreate ? async (parentId: string | null) => {
          await onCreate(parentId, "note");
        } : undefined,
        onCreateFolder: onCreate ? async (parentId: string | null) => {
          await onCreate(parentId, "folder");
        } : undefined,
        onCreateFile: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "file");
        } : undefined,
        onCreateCode: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "code");
        } : undefined,
        onCreateHtml: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "html");
        } : undefined,
        onCreateDocument: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "docx");
        } : undefined,
        onCreateSpreadsheet: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "xlsx");
        } : undefined,
        onCreateExternal: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "external");
        } : undefined,
        onCreateShortcut: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "shortcut");
        } : undefined,
        // JSON was silently unreachable from the context menu: the shared
        // menu hides items whose callback is absent, and only the header
        // ever supplied this one (audit, 2026-08-27).
        onCreateJson: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "json");
        } : undefined,
        onCreateChat: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "chat");
        } : undefined,
        onCreateAiImage: onCreateAiImage && !isPeopleNode ? async (parentId: string | null) => {
          await onCreateAiImage(parentId);
        } : undefined,
        onAddPeopleTarget: onAddPeopleTarget && !isPeopleNode ? async (parentId: string | null) => {
          await onAddPeopleTarget(parentId);
        } : undefined,
        onCreateVisualizationMermaid: onCreateVisualizationMermaid && !isPeopleNode ? async (parentId: string | null) => {
          await onCreateVisualizationMermaid(parentId);
        } : undefined,
        onCreateVisualizationExcalidraw: onCreateVisualizationExcalidraw && !isPeopleNode ? async (parentId: string | null) => {
          await onCreateVisualizationExcalidraw(parentId);
        } : undefined,
        onCreateVisualizationDiagramsNet: onCreateVisualizationDiagramsNet && !isPeopleNode ? async (parentId: string | null) => {
          await onCreateVisualizationDiagramsNet(parentId);
        } : undefined,
        onCreateData: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "data");
        } : undefined,
        onCreateHope: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "hope");
        } : undefined,
        onCreateWorkflow: onCreate && !isPeopleNode ? async (parentId: string | null) => {
          await onCreate(parentId, "workflow");
        } : undefined,
        onDownload: onDownload ? async (ids: string[]) => {
          await onDownload(ids);
        } : undefined,
        onSetFolderView: onSetFolderView ? async (id: string, viewMode: "list" | "gallery" | "kanban" | "dashboard" | "canvas") => {
          await onSetFolderView(id, viewMode);
        } : undefined,
        onToggleNestedShortcuts: () => toggleNestedShortcuts(data.id),
        onToggleReferences: (_id: string) => {
          // Same one-click reveal as the chip — the menu entry mirrors it
          // rather than reimplementing a half-open state. The id is always
          // this row's, which toggleReferenceBlock already closes over.
          toggleReferenceBlock();
        },
        onToggleReferencePosition: (id: string) => {
          toggleReferencePosition(id);
        },
        onEditExternal: async (id: string) => {
          // Dispatched to LeftSidebarContent via window event so the edit
          // dialog stays owned by the panel that hosts it.
          window.dispatchEvent(new CustomEvent('edit-external-link', { detail: { id } }));
        },
        onCopyExternalUrl: async (_id: string, url: string) => {
          try {
            await navigator.clipboard.writeText(url);
            toast.success("URL copied to clipboard");
          } catch (err) {
            clientLogger.error({
              layer: "ui",
              event: "clipboard:write_failed",
              summary: "copy URL failed",
              attrs: { component: "FileNode" },
              error: err,
            });
            toast.error("Failed to copy URL");
          }
        },
      }
    );
  };

  /**
   * Open the reference block AND the row that holds it, in one click.
   *
   * The block is spliced into this row's `children`, so flipping the block on
   * while the row itself is closed reveals nothing — it only makes the row's
   * chevron appear, leaving the user to click a second time to see anything.
   * Opening the row alongside it collapses those two steps into the one the
   * chip already promises.
   *
   * Collapsing is deliberately NOT symmetric: closing the row too would also
   * hide the primary children, which the user never asked to hide. A row whose
   * only children were references simply loses its chevron again.
   */
  const toggleReferenceBlock = () => {
    // react-arborist's tree.open() has no leaf/children guard, so opening is
    // safe even though the reference rows only land in `children` on the next
    // render. It also fires onToggle, which persists the row's own expansion;
    // setNodeExpanded is belt-and-braces and idempotent.
    const openRow = () => {
      if (node.isOpen) return;
      node.open();
      setNodeExpanded(data.id, true);
    };

    // Block already on, but the row was collapsed by its chevron: the chip
    // reads as active while showing nothing. Treat the click as "reveal"
    // rather than toggling references off — the chip always means "show me
    // these" whenever they aren't actually on screen.
    if (referencesExpanded && !node.isOpen) {
      openRow();
      return;
    }

    const willExpand = !referencesExpanded;
    toggleReferences(referenceGroupKey(data.id));
    if (willExpand) openRow();
  };

  // Reference-block chrome. Separation here is deliberately VISUAL, not
  // structural: these are ordinary tree nodes (same selection, drag and
  // context menu), drawn on a wash with a rail so system-generated
  // attachments read apart from content the user authored.
  const referenceBlockClasses = () => {
    // Shortcut mirrors borrow this chrome deliberately: the wash and rail
    // already read as "this lives somewhere else", which is exactly what a
    // mirrored row is. Reusing it means the two never drift apart visually.
    if (!isNestedReference && !isMirrorRow) return "";
    const edge = data.referenceEdge;
    const corners =
      edge === "only"
        ? "rounded-md"
        : edge === "first"
          ? "rounded-t-md"
          : edge === "last"
            ? "rounded-b-md"
            : "";
    return `bg-black/[0.035] dark:bg-white/[0.045] ${corners}`;
  };

  // Three-state visual styling
  const getBackgroundStyle = () => {
    if (takesDropInside) {
      return "bg-primary/30 ring-1 ring-primary/50"; // Drop target
    }
    if (isExternalDropTarget) {
      return "bg-primary/30 ring-1 ring-primary/50"; // External file drop target
    }
    // Gold = "open in the main panel", in two depths (owner, 2026-10-02):
    // deep gold with a gold rail for the content ACTIVE in the pane (the
    // workspace bar's active tone), light gold for content open in another
    // tab. Grey = "selected in the tree" — single or multi, nested or not —
    // a tree gesture, distinct from what the panel shows.
    if (isActive) {
      return "bg-gold-primary/[0.22] text-gold-primary font-medium shadow-[inset_2px_0_0_0_var(--gold-primary)] dark:bg-gold-primary/[0.28]"; // Active in panel (deepest)
    }
    if (isOpenInTab) {
      return "bg-gold-primary/8 text-gold-primary"; // Open in another tab
    }
    if (isSelected || isMultiSelected) {
      return "bg-black/[0.07] text-gray-800 dark:bg-white/[0.10] dark:text-gray-100"; // Selected in the tree (grey)
    }
    return "hover:bg-black/[0.03] dark:hover:bg-black/[0.03] dark:bg-white/5"; // Default hover
  };

  return (
    <div
      ref={dragHandle}
      style={style}
      // Row identity for pointer hit-testing during external file drags
      // (react-arborist's row wrapper carries no id attribute).
      data-tree-node-id={data.id}
      // Folders toggle from the whole row, so the row (not the chevron)
      // carries the expanded state. Non-folder rows keep it on their
      // chevron button, which is what actually toggles there.
      aria-expanded={usesRowToggle ? isOpen : undefined}
      // Native tooltip rather than a Radix one: this renders per row in a
      // virtualized tree, so a portal-backed tooltip per node would be a
      // real cost for a hover hint. Child badges keep their own `title`
      // (playbook, upload-failed, draft) and win when hovered directly.
      title={formatNodeTimestamps(data)}
      className={`
        touch-callout-none relative
        flex items-center gap-2 px-2 py-1 cursor-pointer
        transition-colors duration-150
        ${referenceBlockClasses()}
        ${getBackgroundStyle()}
        ${node.state.isDragging ? "opacity-50" : ""}
        ${isRevealHighlighted ? "dg-tree-reveal-flash" : ""}
      `}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
      {...longPressHandlers}
      onDragStart={() => {
        // Record the dragged node(s) so out-of-tree drop targets (the chat
        // composer, the workspace tab strips) can read them. People nodes are
        // synthetic and have no content id, so skip them.
        if (isPeopleNode) return;
        // A row inside a shortcut hands over the ORIGINAL (a tab strip or
        // the chat can't open a projection id).
        const primary = {
          id: contentIdOfRowId(node.id),
          title: data.title,
          contentType: data.contentType,
        };
        // Mirror react-arborist's dragIds: a drag that starts on a selected
        // row carries the whole selection (tree order), otherwise just the
        // grabbed row.
        const draggedNodes =
          node.isSelected && tree.selectedNodes && tree.selectedNodes.length > 1
            ? tree.selectedNodes
                .filter(
                  (selected: NodeApi<TreeNode>) =>
                    selected.data.treeNodeKind !== "peopleGroup" &&
                    selected.data.treeNodeKind !== "person"
                )
                .map((selected: NodeApi<TreeNode>) => ({
                  id: contentIdOfRowId(selected.id),
                  title: selected.data.title,
                  contentType: selected.data.contentType,
                }))
            : [primary];
        useTreeDragStore.getState().setDraggingNode(primary, draggedNodes);
      }}
      onDragEnd={() => {
        useTreeDragStore.getState().setDraggingNode(null);
        clearDropHover();
      }}
      onDragOver={(event) => {
        // Which half of this row the pointer is in — where a drop beside it
        // lands (FileTree reads the same value through noteDropEdge).
        const rect = event.currentTarget.getBoundingClientRect();
        const edge = dropEdgeAt(event.clientY, rect.top, rect.height);
        const since = noteDropEdge(data.id, edge);
        if (edge !== dropEdge) setDropEdge(edge);
        if (since !== hoverSince) setHoverSince(since);
      }}
      onPointerEnter={() => {
        // Best-effort prefetch — warms the server-side content cache so
        // the click that follows reads in <1ms. Skipped for synthetic
        // tree entries (people group / person nodes) that don't have a
        // corresponding /api/content/content/[id] route, and for
        // soft-deleted rows where a fresh GET should hit the DB.
        if (isPeopleNode) return;
        if (data.deletedAt) return;
        prefetchContent(contentIdOfRowId(node.id));
      }}
    >
      {dropRefusedHere && (
        <span
          aria-hidden
          className="dg-drop-refused pointer-events-none absolute inset-0 flex items-center justify-end rounded-md pr-2"
        >
          <Ban className="h-3.5 w-3.5 text-red-500 dark:text-red-400" />
        </span>
      )}
      {nestArming && (
        <span
          aria-hidden
          key={hoverSince ?? 0}
          className="dg-nest-arming pointer-events-none absolute inset-0 origin-left rounded-md bg-primary/15"
          style={{ animationDuration: `${NEST_DWELL_MS}ms` }}
        />
      )}
      {dropBesideEdge && (
        <span
          aria-hidden
          className={`pointer-events-none absolute inset-x-1 h-0.5 rounded-full bg-primary ${
            dropBesideEdge === "above" ? "top-0" : "bottom-0"
          }`}
        />
      )}
      <div className="flex items-center gap-1">
        {/* Rail + half-step indent for reference-block rows. A half step (8px
            against the tree's 15px) separates the block without implying a
            parent row that doesn't exist. */}
        {(isNestedReference || isMirrorRow) && (
          <span aria-hidden className="flex h-full w-2 flex-none justify-center">
            <span className="w-px self-stretch bg-black/10 dark:bg-white/15" />
          </span>
        )}
        {getChevron()}
        {/* Corner badges use the OS-alias idiom: a small glyph on the icon's
            corner. Order is precedence: shortcut first (it changes what the
            row IS — a pointer, whose click opens something else), then
            playbook over the referenced marker, since a note that's both is
            more usefully surfaced as a playbook. All share one formatting;
            only the glyph and colour differ. */}
        {isShortcut || isMirrorRow ? (
          <span data-file-icon className="relative inline-flex">
            {getIcon()}
            <span
              aria-hidden
              title={
                data.windowRef
                  ? "Windowed in this note"
                  : shortcutPurged
                    ? "Shortcut target no longer exists"
                    : shortcutBroken
                      ? "Shortcut target was deleted"
                      : `Shortcut to ${shortcut?.targetTitle ?? "another item"}`
              }
              className={`absolute -bottom-0.5 -right-1 flex h-3 w-3 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-black/10 dark:bg-gray-800 dark:ring-white/15 ${
                shortcutBroken
                  ? "text-red-500 dark:text-red-400"
                  : "text-gray-500 dark:text-gray-400"
              }`}
            >
              {data.windowRef ? (
                <LucideIcons.AppWindow className="h-2 w-2" />
              ) : (
                <LucideIcons.ArrowUpRight className="h-2 w-2" />
              )}
            </span>
          </span>
        ) : data.role === "referenced" ? (
          <span data-file-icon className="relative inline-flex">
            {getIcon()}
            {/* Why it sits under its note (tree API `reference`): IN the
                note's text (¶ — it stays with that note) or filed under it
                (link — it can move to another note). */}
            <span
              aria-hidden
              title={
                data.reference?.via === "text" && data.reference.inTextOf
                  ? data.reference.inTextOf.id === data.parentId
                    ? "In this note's text — it stays with this note"
                    : `In “${data.reference.inTextOf.title}”'s text — it stays with that note`
                  : "Filed under this note, not in its text — it can be moved to another note"
              }
              className="absolute -bottom-0.5 -right-1 flex h-3 w-3 items-center justify-center rounded-full bg-white text-gray-500 shadow-sm ring-1 ring-black/10 dark:bg-gray-800 dark:text-gray-400 dark:ring-white/15"
            >
              {data.reference?.via === "text" ? (
                <LucideIcons.Pilcrow className="h-2 w-2" />
              ) : (
                <LucideIcons.Link className="h-2 w-2" />
              )}
            </span>
          </span>
        ) : (
          <span data-file-icon>{getIcon()}</span>
        )}
      </div>
      <span
        className={`
          flex-1 truncate text-sm
          ${node.isSelected ? "font-medium" : ""}
          ${data.deletedAt ? "line-through opacity-50" : ""}
          ${data.role === "referenced" && !data.deletedAt && !node.isSelected ? "text-gray-500 dark:text-gray-400" : ""}
        `}
      >
        {node.isEditing ? (
          <FileNameInput
            value={activeEditingValue}
            extension={extension}
            onChange={(value) => setEditingDraft(data.id, value)}
            onBlur={commitEdit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitEdit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                cancelEdit();
              }
            }}
            autoFocus
            focusBehavior={editingValue === undefined ? "select" : "end"}
            className="w-full bg-transparent border-b border-primary focus:outline-none"
          />
        ) : (
          <>
            <span>{basename}</span>
            {extension && (
              <span className="text-gray-500 dark:text-gray-400">{extension}</span>
            )}
          </>
        )}
      </span>

      {/* Reference count chip — the affordance that opens this row's
          reference block. Allowed to compete for the trailing edge because it
          carries more than the draft dot it displaced. Right-click reaches the
          row's own menu, which grows reference-group actions when count > 0. */}
      {referenceCount > 0 && (
        <span
          className={`
            flex flex-none items-center rounded-full border
            text-[10px] leading-none tabular-nums transition-colors
            ${
              referencesOnScreen
                ? "border-gold-primary/40 bg-gold-primary/15 text-gold-primary"
                : "border-black/10 bg-black/[0.04] text-gray-500 dark:border-white/10 dark:bg-white/[0.06] dark:text-gray-400"
            }
          `}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation(); // never select or open the content itself
              toggleReferenceBlock();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            tabIndex={-1}
            aria-expanded={referencesOnScreen}
            aria-label={
              referencesOnScreen
                ? `Hide ${referenceCount} referenced items`
                : `Show ${referenceCount} referenced items`
            }
            title={`${referenceCount} referenced item${referenceCount === 1 ? "" : "s"}`}
            className="flex items-center gap-1 rounded-full px-1.5 py-px transition-colors hover:text-gray-800 dark:hover:text-gray-200"
          >
            <LucideIcons.Link className="h-2 w-2" />
            {referenceCount}
          </button>

          {/* Placement toggle. Rendered only while the block is ON SCREEN —
              its flag on AND the row open — and the row has primary children
              to order it against. A block flagged on under a collapsed row
              shows nothing, and the arrow used to stay there anyway (owner,
              2026-10-06: "sorting isn't relevant when referenced content is
              not expanded"). */}
          {referencesOnScreen && hasPrimaryChildren && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleReferencePosition(data.id);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
              tabIndex={-1}
              aria-label={
                referencesAtStart
                  ? "Move referenced items below content"
                  : "Move referenced items above content"
              }
              title={
                referencesAtStart
                  ? "Referenced items first — click to move below"
                  : "Referenced items last — click to move above"
              }
              className="flex items-center rounded-full border-l border-gold-primary/30 px-1 py-px transition-opacity hover:opacity-100 opacity-70"
            >
              {/* Where the block sits, not a sort (owner, 2026-10-06: the
                  up-down arrow read as sorting): a list with its start or
                  its end marked. */}
              {referencesAtStart ? (
                <LucideIcons.ListStart className="h-2.5 w-2.5" />
              ) : (
                <LucideIcons.ListEnd className="h-2.5 w-2.5" />
              )}
            </button>
          )}
        </span>
      )}

      {/* Upload status indicator for files */}
      {data.file && data.file.uploadStatus === "uploading" && (
        <div className="h-2 w-2 rounded-full bg-yellow-500 animate-pulse" />
      )}
      {data.file && data.file.uploadStatus === "failed" && (
        <div className="h-2 w-2 rounded-full bg-red-500" title="Upload failed" />
      )}

      {/* Publish status. Silent for the "never published" majority — the old
          dot fired on `!isPublished`, a legacy share-link boolean the
          publishing extension never writes, so it appeared on nearly every row
          and meant nothing. Only live and withdrawn earn a pixel now. */}
      {data.publishState === "live" && (
        <div
          className="h-2 w-2 flex-none rounded-full bg-emerald-500"
          title="Published"
        />
      )}
      {data.publishState === "withdrawn" && (
        <div
          className="h-2 w-2 flex-none rounded-full bg-amber-500"
          title="Unpublished — this was live"
        />
      )}
    </div>
  );
}
