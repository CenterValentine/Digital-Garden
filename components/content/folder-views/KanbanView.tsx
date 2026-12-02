/**
 * Kanban View
 *
 * Drag-and-drop card view for notes organized in columns.
 * Uses @dnd-kit for drag-and-drop functionality.
 * M9 Phase 2: FolderPayload support
 */

"use client";

import { useState, useEffect, useRef } from "react";
import { useContentTreeVersionStore } from "@/state/content-tree-version-store";
import {
  DndContext,
  DragEndEvent,
  DragOverEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
} from "@dnd-kit/core";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { FileText, Plus, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { getSurfaceStyles } from "@/lib/design/system";
import type { FolderViewProps } from "./FolderViewContainer";
import { getDisplayExtension } from "@/lib/domain/content/file-extension-utils";
import { useContentStore, type WorkspacePaneId } from "@/state/content-store";
import { buildContentListUrl } from "./content-query";
import { clientLogger } from "@/lib/core/logger/client";

interface ContentChild {
  id: string;
  title: string;
  contentType: string;
  displayOrder: number;
  note?: {
    searchText: string;
  };
}

interface Column {
  id: string;
  title: string;
  items: ContentChild[];
}

interface KanbanViewPrefs {
  columnTitles?: string[];
  cardAssignments?: Record<string, string>;
  cardOrder?: Record<string, string[]>;
}

function SortableCard({
  item,
  paneId,
}: {
  item: ContentChild;
  paneId: WorkspacePaneId;
}) {
  const glass0 = getSurfaceStyles("glass-0");
  const setSelectedContentId = useContentStore((state) => state.setSelectedContentId);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  // First few lines of the note's text; nothing at all for an empty one
  // (an empty line under the title read as a rendering fault).
  const previewLines = (item.note?.searchText ?? "").split("\n").slice(0, 3).join("\n");
  const displayExtension = getDisplayExtension(item);

  const handleOpenContent = (e: React.MouseEvent) => {
    e.stopPropagation(); // Prevent drag from triggering
    setSelectedContentId(item.id, {
      title: item.title,
      contentType: item.contentType,
      paneId,
    });
  };

  return (
    // The card IS the surface (as in the list, gallery and dashboard views).
    // The glass used to sit on an inner wrapper inside the card's padding,
    // which drew a second, darker box inset within the card's border.
    <div
      ref={setNodeRef}
      style={{
        ...style,
        background: glass0.background,
        backdropFilter: glass0.backdropFilter,
      }}
      {...attributes}
      {...listeners}
      className="p-3 mb-2 rounded-lg border border-border cursor-move hover:border-primary/30 transition-colors"
    >
      <div>
        <div className="flex items-start justify-between gap-2 mb-2">
          <h4 className="text-sm font-medium text-gray-900 dark:text-gray-100 flex-1">
            {item.title}
            {displayExtension && (
              <span className="text-gray-600 dark:text-gray-400">{displayExtension}</span>
            )}
          </h4>
          <button
            onClick={handleOpenContent}
            className="flex-shrink-0 p-1 rounded hover:bg-white/20 transition-colors"
            title="Open in main panel"
          >
            <ExternalLink className="h-3.5 w-3.5 text-gray-600 dark:text-gray-400" />
          </button>
        </div>
        {previewLines.trim() && (
          <p className="text-xs text-gray-600 dark:text-gray-400 line-clamp-3">{previewLines}</p>
        )}
      </div>
    </div>
  );
}

function DroppableColumn({
  column,
  children
}: {
  column: Column;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: column.id,
  });

  const glass0 = getSurfaceStyles("glass-0");

  return (
    <div
      ref={setNodeRef}
      className={`flex-shrink-0 w-80 flex flex-col transition-colors ${
        isOver ? "ring-2 ring-primary" : ""
      }`}
      style={{
        background: glass0.background,
        backdropFilter: glass0.backdropFilter,
      }}
    >
      {children}
    </div>
  );
}

export function KanbanView({
  folderId,
  paneId,
  folderTitle: _folderTitle,
  contentQuery,
  viewPrefs = {},
  onUpdateView,
}: FolderViewProps) {
  const [columns, setColumns] = useState<Column[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const kanbanPrefs = viewPrefs as KanbanViewPrefs;
  const contentQueryKey = JSON.stringify(contentQuery ?? { parentId: folderId });
  // A tree change (rename, create, move, delete anywhere) refetches quietly;
  // "loading" shows only for a different folder or query, never for a refresh
  // of the one on screen (state/content-tree-version-store.ts).
  const treeVersion = useContentTreeVersionStore((s) => s.version);
  const shownQueryRef = useRef<string | null>(null);
  const kanbanPrefsKey = JSON.stringify(kanbanPrefs);

  // Kanban view preferences
  const columnTitles = kanbanPrefs.columnTitles ?? ["To Do", "In Progress", "Done"];

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );

  useEffect(() => {
    loadColumns();
  }, [folderId, contentQueryKey, kanbanPrefsKey, treeVersion]);

  const saveKanbanState = async (updatedColumns: Column[]) => {
    if (!onUpdateView) return;

    try {
      // Build card assignments (card ID -> column ID)
      const cardAssignments: Record<string, string> = {};
      updatedColumns.forEach((col) => {
        col.items.forEach((item) => {
          cardAssignments[item.id] = col.id;
        });
      });

      // Build card order per column
      const cardOrder: Record<string, string[]> = {};
      updatedColumns.forEach((col) => {
        cardOrder[col.id] = col.items.map((item) => item.id);
      });

      await onUpdateView({
        viewPrefs: {
          ...kanbanPrefs,
          cardAssignments,
          cardOrder,
        },
      });
    } catch (error) {
      clientLogger.error({
        layer: "ui",
        event: "kanban_save:caught",
        summary: "kanban state save failed",
        error,
      });
    }
  };

  const handleAddCard = (columnId: string) => {
    // Dispatch custom event to trigger content creation
    window.dispatchEvent(
      new CustomEvent("create-content", {
        detail: {
          parentId: folderId,
          contentType: "note",
          columnId, // Can be used to auto-assign to this column
        },
      })
    );
  };

  const loadColumns = async () => {
    try {
      if (shownQueryRef.current !== contentQueryKey) setLoading(true);
      shownQueryRef.current = contentQueryKey;
      const response = await fetch(
        buildContentListUrl({
          ...(contentQuery ?? { parentId: folderId }),
          type: "note",
        }),
        { credentials: "include" }
      );

      if (!response.ok) {
        throw new Error("Failed to load notes");
      }

      const data = await response.json();
      const notes = data.data?.items || data.items || [];

      // Load saved column assignments from viewPrefs
      const cardAssignments = kanbanPrefs.cardAssignments ?? {};
      const cardOrder = kanbanPrefs.cardOrder ?? {};

      // Distribute notes across columns based on saved assignments
      const newColumns: Column[] = columnTitles.map((title: string, index: number) => {
        const columnId = `column-${index}`;

        // Get items assigned to this column
        let columnItems = notes.filter((note: ContentChild) =>
          cardAssignments[note.id] === columnId
        );

        // Apply saved order if available
        if (cardOrder[columnId]) {
          columnItems = cardOrder[columnId]
            .map((id: string) => columnItems.find((item: ContentChild) => item.id === id))
            .filter(Boolean) as ContentChild[];

          // Add any new items that aren't in the saved order
          const orderedIds = new Set(cardOrder[columnId]);
          const newItems = columnItems.filter((item: ContentChild) => !orderedIds.has(item.id));
          columnItems = [...columnItems, ...newItems];
        }

        return {
          id: columnId,
          title,
          items: columnItems,
        };
      });

      // Add unassigned notes to first column
      const assignedIds = new Set(Object.keys(cardAssignments));
      const unassignedNotes = notes.filter((note: ContentChild) => !assignedIds.has(note.id));
      if (unassignedNotes.length > 0) {
        newColumns[0].items = [...newColumns[0].items, ...unassignedNotes];
      }

      setColumns(newColumns);
    } catch (error) {
      clientLogger.error({
        layer: "ui",
        event: "kanban_load:caught",
        summary: "kanban load notes failed",
        error,
      });
      toast.error("Failed to load kanban board");
    } finally {
      setLoading(false);
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as string);
  };

  const handleDragOver = (event: DragOverEvent) => {
    const { active, over } = event;
    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    // Find which columns contain the active and over items
    const activeColumn = columns.find((col) =>
      col.items.some((item) => item.id === activeId)
    );
    const overColumn = columns.find(
      (col) => col.id === overId || col.items.some((item) => item.id === overId)
    );

    if (!activeColumn || !overColumn) return;

    // If dragging to a different column
    if (activeColumn.id !== overColumn.id) {
      setColumns((prevColumns) => {
        // Create immutable copies to prevent direct mutation
        const activeItems = [...activeColumn.items];
        const overItems = [...overColumn.items];

        const activeIndex = activeItems.findIndex((item) => item.id === activeId);
        const overIndex = overId === overColumn.id ? 0 : overItems.findIndex((item) => item.id === overId);

        const [movedItem] = activeItems.splice(activeIndex, 1);
        overItems.splice(overIndex, 0, movedItem);

        const updatedColumns = prevColumns.map((col) => {
          if (col.id === activeColumn.id) {
            return { ...col, items: activeItems };
          }
          if (col.id === overColumn.id) {
            return { ...col, items: overItems };
          }
          return col;
        });

        // Save state after cross-column move
        setTimeout(() => saveKanbanState(updatedColumns), 500);

        return updatedColumns;
      });
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);

    if (!over) return;

    const activeId = active.id as string;
    const overId = over.id as string;

    // Find which column contains the active item
    const activeColumn = columns.find((col) =>
      col.items.some((item) => item.id === activeId)
    );

    if (!activeColumn) return;

    const activeIndex = activeColumn.items.findIndex((item) => item.id === activeId);
    const overIndex = activeColumn.items.findIndex((item) => item.id === overId);

    // Reorder within same column
    if (activeIndex !== -1 && overIndex !== -1) {
      setColumns((prevColumns) => {
        const updatedColumns = prevColumns.map((col) => {
          if (col.id === activeColumn.id) {
            const newItems = arrayMove(col.items, activeIndex, overIndex);
            return { ...col, items: newItems };
          }
          return col;
        });

        // Save state after reorder
        setTimeout(() => saveKanbanState(updatedColumns), 500);

        return updatedColumns;
      });
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-sm text-gray-600 dark:text-gray-400">Loading kanban board...</div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-x-auto p-6">
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        <div className="flex gap-4 h-full">
          {columns.map((column) => (
            <DroppableColumn key={column.id} column={column}>
              {/* Column header */}
              <div className="p-4 border-b border-border">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100 flex items-center justify-between">
                  {column.title}
                  <span className="text-xs text-gray-500 dark:text-gray-400 ml-2">
                    {column.items.length}
                  </span>
                </h3>
              </div>

              {/* Column content */}
              <div className="flex-1 overflow-y-auto p-4">
                <SortableContext
                  items={column.items.map((item) => item.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {column.items.map((item) => (
                    <SortableCard key={item.id} item={item} paneId={paneId} />
                  ))}
                </SortableContext>

                {column.items.length === 0 && (
                  <div className="flex flex-col items-center justify-center py-8 text-center">
                    <FileText className="h-12 w-12 text-muted-foreground mb-2" />
                    <p className="text-xs text-gray-500 dark:text-gray-400">No cards yet</p>
                  </div>
                )}
              </div>

              {/* Add card button */}
              <div className="p-4 border-t border-border">
                <button
                  onClick={() => handleAddCard(column.id)}
                  className="w-full flex items-center justify-center gap-2 py-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Plus className="h-4 w-4" />
                  Add Card
                </button>
              </div>
            </DroppableColumn>
          ))}
        </div>

        <DragOverlay>
          {activeId ? (
            (() => {
              const activeItem = columns
                .flatMap((col) => col.items)
                .find((item) => item.id === activeId);
              if (!activeItem) return null;

              const preview = activeItem.note?.searchText || "No content";
              const previewLines = preview.split("\n").slice(0, 3).join("\n");

              // Drag preview. Deliberately light in BOTH themes — an opaque
              // white card reads as "lifted" over any background — so the dark
              // text below is correct and needs no dark: companion.
              return (
                <div className="p-3 rounded-lg border border-primary bg-white shadow-lg w-80">
                  <h4 className="text-sm font-medium text-gray-900 mb-2">
                    {activeItem.title}
                  </h4>
                  <p className="text-xs text-muted-foreground line-clamp-3">{previewLines}</p>
                </div>
              );
            })()
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
