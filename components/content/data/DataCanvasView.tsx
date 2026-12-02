"use client";

/**
 * Canvas renderer — the folder canvas, with rows in place of files.
 *
 * Each row is a node you can place freely; positions are saved on the VIEW
 * (`config.canvasPositions`). Where a row's relation column points at
 * another row ON THIS CANVAS (a table related to itself: tasks → blocked
 * by, people → reports to), that link is drawn as an edge, so the canvas
 * shows how the rows connect. Links to other tables have nothing here to
 * land on and are left out.
 *
 * Double-click a node (or its open button) to open the row.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import ReactFlow, {
  Background,
  Handle,
  Panel,
  useReactFlow,
  MarkerType,
  Position,
  type NodeProps,
  useEdgesState,
  useNodesState,
  type Edge,
  type Node,
  type NodeDragHandler,
} from "reactflow";
import "reactflow/dist/style.css";
import { Maximize2, Minus, Plus, Scan } from "lucide-react";
import {
  deriveRowTitle,
  type DataColumn,
  type DataRow,
  type DataView,
  type DataViewConfig,
} from "@/lib/domain/data";

interface DataCanvasViewProps {
  rows: DataRow[];
  columns: DataColumn[];
  view: DataView;
  /** Whether this viewer may save positions (write access, not locked). */
  canArrange: boolean;
  onOpenRow: (rowId: string) => void;
  onSaveConfig: (config: DataViewConfig) => void;
}

/**
 * Default slot for a row with no saved position: a loose grid, 3 across,
 * with room between nodes for an edge and its label. (4 across in a side
 * pane fit-zoomed the text to unreadable, and side-by-side neighbours left
 * no room for the line between them.)
 */
function defaultPosition(index: number): { x: number; y: number } {
  return { x: (index % 2) * 290, y: Math.floor(index / 2) * 150 + (index % 2) * 50 };
}

interface RowNodeData {
  title: string;
  onOpen: () => void;
}

/**
 * A row on the canvas. A custom node rather than reactflow's "default" so it
 * owns its look outright: theme tokens instead of reactflow's white card
 * (wrong in dark mode — the folder canvas has that bug), and invisible
 * handles, because connecting is off and the dots were noise.
 */
function RowNode({ data }: NodeProps<RowNodeData>) {
  return (
    <div className="flex w-[220px] items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-foreground shadow-sm">
      <Handle type="target" position={Position.Top} isConnectable={false} style={{ opacity: 0 }} />
      <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">{data.title}</span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          data.onOpen();
        }}
        className="nodrag shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        title="Open row"
        aria-label={`Open ${data.title}`}
      >
        <Maximize2 className="h-3 w-3" />
      </button>
      <Handle type="source" position={Position.Bottom} isConnectable={false} style={{ opacity: 0 }} />
    </div>
  );
}

/**
 * Zoom in / out / fit, in the app's own buttons: reactflow v11's Controls
 * paint white from a stylesheet that outranks theme utilities, which left
 * white boxes on the dark canvas.
 */
function CanvasControls() {
  const { zoomIn, zoomOut, fitView } = useReactFlow();
  const button =
    "flex h-7 w-7 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";
  return (
    <Panel position="bottom-left">
      <div className="flex flex-col overflow-hidden rounded-md border border-border bg-background shadow-sm">
        <button type="button" className={button} onClick={() => zoomIn()} aria-label="Zoom in" title="Zoom in">
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button type="button" className={`${button} border-y border-border`} onClick={() => zoomOut()} aria-label="Zoom out" title="Zoom out">
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className={button}
          onClick={() => fitView({ padding: 0.2, maxZoom: 1 })}
          aria-label="Fit to view"
          title="Fit to view"
        >
          <Scan className="h-3.5 w-3.5" />
        </button>
      </div>
    </Panel>
  );
}

/** Stable identity — reactflow warns (and remounts) when nodeTypes changes. */
const NODE_TYPES = { row: RowNode };

/**
 * Edges for relation links between rows that are both on the canvas.
 * One edge per (source, target, column); a pair's backlink half is
 * skipped so a two-way relation draws one line, not two.
 */
export function relationEdges(
  rows: DataRow[],
  columns: DataColumn[],
  only?: readonly string[]
): Edge[] {
  const onCanvas = new Set(rows.map((r) => r.id));
  const relations = columns.filter(
    (c) =>
      c.type === "relation" &&
      !c.deletedAt &&
      !c.config?.isBacklink &&
      // The view's "Lines from" choice; absent = every relation.
      (!only || only.includes(c.id))
  );
  const edges: Edge[] = [];
  for (const row of rows) {
    for (const col of relations) {
      for (const link of row.links?.[col.id] ?? []) {
        if (link.restricted || !onCanvas.has(link.rowId) || link.rowId === row.id) continue;
        edges.push({
          id: `${col.id}:${row.id}->${link.rowId}`,
          source: row.id,
          target: link.rowId,
          label: col.name,
          markerEnd: { type: MarkerType.ArrowClosed },
          style: { stroke: "var(--muted-foreground)" },
          labelStyle: { fill: "var(--muted-foreground)", fontSize: 11 },
          labelBgStyle: { fill: "var(--background)" },
        });
      }
    }
  }
  return edges;
}

export function DataCanvasView({
  rows,
  columns,
  view,
  canArrange,
  onOpenRow,
  onSaveConfig,
}: DataCanvasViewProps) {
  const saved = view.config.canvasPositions;

  const builtNodes = useMemo<Node[]>(
    () =>
      rows.map((row, index) => {
        const title = deriveRowTitle(columns, row.data) || "Untitled";
        return {
          id: row.id,
          position: saved?.[row.id] ?? defaultPosition(index),
          draggable: canArrange,
          type: "row",
          data: { title, onOpen: () => onOpenRow(row.id) },
        };
      }),
    [rows, columns, saved, canArrange, onOpenRow]
  );
  const lineColumns = view.config.canvasRelationColumnIds;
  const builtEdges = useMemo(
    () => relationEdges(rows, columns, lineColumns),
    [rows, columns, lineColumns]
  );

  const [nodes, setNodes, onNodesChange] = useNodesState(builtNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(builtEdges);
  useEffect(() => setNodes(builtNodes), [builtNodes, setNodes]);
  useEffect(() => setEdges(builtEdges), [builtEdges, setEdges]);

  // Positions are saved from the nodes as they stand after a drag, merged
  // over what was saved — rows filtered out of this view keep their spot.
  const configRef = useRef(view.config);
  useEffect(() => {
    configRef.current = view.config;
  }, [view.config]);
  const nodesRef = useRef(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const handleDragStop = useCallback<NodeDragHandler>(() => {
    if (!canArrange) return;
    const positions = { ...(configRef.current.canvasPositions ?? {}) };
    for (const node of nodesRef.current) {
      positions[node.id] = { x: Math.round(node.position.x), y: Math.round(node.position.y) };
    }
    onSaveConfig({ ...configRef.current, canvasPositions: positions });
  }, [canArrange, onSaveConfig]);

  if (rows.length === 0) {
    return (
      <p className="px-4 py-6 text-xs text-muted-foreground">No rows match this view.</p>
    );
  }

  return (
    <div className="h-full w-full">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeDragStop={handleDragStop}
        onNodeDoubleClick={(_, node) => onOpenRow(node.id)}
        nodesConnectable={false}
        edgesFocusable={false}
        fitView
        // Never zoom IN past 1:1 to fill a big pane, nor out past legible.
        fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
        minZoom={0.2}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} size={1} />
        <CanvasControls />
      </ReactFlow>
    </div>
  );
}
