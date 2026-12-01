"use client";

/**
 * Database context rail — the right-sidebar tab for a `data` node.
 *
 * A flat column list with inline editing, so schema tweaks (rename, options,
 * number formatting, descriptions) don't require hunting through grid header
 * menus one popover at a time. Renders the SAME editor the header popover
 * uses (ColumnEditForm) and the same AddColumnButton, so the two surfaces
 * cannot drift.
 *
 * The rail and the grid are unrelated corners of the tree with no shared
 * store; schema changes travel the DATA_SCHEMA_CHANGED_EVENT seam in both
 * directions (see ./events.ts). Each surface skips its own echo.
 *
 * Editing is gated on accessLevel === "owner" — the columns route enforces
 * `canAlterSchema`, which is deliberately stricter than cell-write access
 * (a bad column change can invalidate every row, plan Phase 6).
 */

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Info, Loader2, RotateCcw, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/core/utils";
import type { DataColumnType, DataTable } from "@/lib/domain/data";
import {
  AI_DELETE_POLICIES,
  AI_DELETE_POLICY_LABELS,
  type AiDeletePolicy,
} from "@/lib/domain/data/ai-policy";
import { TYPE_GLYPH } from "./DataColumnHeader";
import {
  AddColumnButton,
  ColumnEditForm,
  columnTypeLabel,
} from "./DataColumnMenu";
import {
  DATA_SCHEMA_CHANGED_EVENT,
  dispatchDataSchemaChanged,
  type DataSchemaChangedDetail,
} from "./events";

interface DataSchemaRailProps {
  contentId: string | null;
}

interface RailState {
  table: DataTable | null;
  accessLevel: string | null;
  total: number;
  loading: boolean;
  error: string | null;
}

const INITIAL: RailState = {
  table: null,
  accessLevel: null,
  total: 0,
  loading: true,
  error: null,
};

export function DataSchemaRail({ contentId }: DataSchemaRailProps) {
  const [state, setState] = useState<RailState>(INITIAL);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // AI row digests (AI-BULK-ROW-READING-PLAN §5): opt-in switch, manual
  // refresh, and the durable one-line outcome (chips & traceability).
  const [digestBusy, setDigestBusy] = useState(false);
  const [digestLine, setDigestLine] = useState<string | null>(null);
  // Elapsed seconds while a refresh runs — a labeled wait spends patience,
  // a silent one spends trust (owner smoke 2026-09-15: "stuck on refresh").
  const [digestElapsed, setDigestElapsed] = useState(0);
  useEffect(() => {
    if (!digestBusy) {
      setDigestElapsed(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(
      () => setDigestElapsed(Math.floor((Date.now() - started) / 1000)),
      1000
    );
    return () => window.clearInterval(timer);
  }, [digestBusy]);

  const toggleDigests = useCallback(
    async (on: boolean) => {
      if (!contentId) return;
      setDigestBusy(true);
      try {
        const res = await fetch(`/api/content/data/${contentId}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rowDigests: on }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || json?.success === false) {
          throw new Error(json?.error?.message ?? "Could not change AI digests");
        }
        setState((cur) =>
          cur.table ? { ...cur, table: { ...cur.table, rowDigests: on } } : cur
        );
        setDigestLine(on ? "AI digests on — refresh now, or wait for the nightly sweep." : "AI digests off. Existing digests are kept but no longer refreshed.");
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "Could not change AI digests");
      } finally {
        setDigestBusy(false);
      }
    },
    [contentId]
  );

  // AI deletion policy (MCP-DATABASE-REACH-PLAN §2.8): the table owner
  // decides whether the assistant may delete rows at all, and whether it
  // must ask first. Same PATCH as the digests switch, one key in the bag.
  const [policyBusy, setPolicyBusy] = useState(false);
  const setDeletePolicy = useCallback(
    async (next: AiDeletePolicy) => {
      if (!contentId) return;
      setPolicyBusy(true);
      try {
        const res = await fetch(`/api/content/data/${contentId}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ aiPolicy: { delete: next } }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || json?.success === false) {
          throw new Error(json?.error?.message ?? "Could not change the AI deletion policy");
        }
        setState((cur) =>
          cur.table
            ? { ...cur, table: { ...cur.table, aiPolicy: { ...cur.table.aiPolicy, delete: next } } }
            : cur
        );
      } catch (err) {
        setNotice(err instanceof Error ? err.message : "Could not change the AI deletion policy");
      } finally {
        setPolicyBusy(false);
      }
    },
    [contentId]
  );

  const refreshDigests = useCallback(async () => {
    if (!contentId) return;
    setDigestBusy(true);
    setDigestLine("Refreshing digests — batches of 20 rows, one model call each; the outcome line replaces this when done.");
    try {
      const res = await fetch(`/api/content/data/${contentId}/digests`, {
        method: "POST",
        credentials: "include",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.success === false) {
        throw new Error(json?.error?.message ?? "Could not refresh digests");
      }
      setDigestLine(typeof json?.data?.line === "string" ? json.data.line : "Digests refreshed.");
    } catch (err) {
      setDigestLine(null);
      setNotice(err instanceof Error ? err.message : "Could not refresh digests");
    } finally {
      setDigestBusy(false);
    }
  }, [contentId]);

  const load = useCallback(async () => {
    if (!contentId) return;
    try {
      const res = await fetch(`/api/content/data/${contentId}`, {
        credentials: "include",
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json?.error?.message ?? "Could not load this database");
      }
      setState({
        table: json.data.table as DataTable,
        accessLevel: (json.data.accessLevel as string) ?? null,
        total: (json.data.total as number) ?? 0,
        loading: false,
        error: null,
      });
    } catch (err) {
      setState((cur) => ({
        ...cur,
        loading: false,
        error:
          err instanceof Error ? err.message : "Could not load this database",
      }));
    }
  }, [contentId]);

  // Fresh node = fresh rail: the mount site keys this component by
  // contentId, so navigation remounts it and state re-seeds from INITIAL —
  // no reset effect, per react-hooks/set-state-in-effect.
  useEffect(() => {
    void load();
  }, [load]);

  // Schema changes from other surfaces (grid, AI proposal card) → refetch.
  // Own echoes are skipped: the rail already reloads after its mutations.
  useEffect(() => {
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<DataSchemaChangedDetail>).detail;
      if (detail?.tableId !== contentId || detail.source === "rail") return;
      void load();
    };
    window.addEventListener(DATA_SCHEMA_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DATA_SCHEMA_CHANGED_EVENT, onChanged);
  }, [contentId, load]);

  const columnRequest = useCallback(
    async (method: "POST" | "PATCH" | "DELETE", body: unknown) => {
      if (!contentId) return false;
      const res = await fetch(`/api/content/data/${contentId}/columns`, {
        method,
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setNotice(json?.error?.message ?? "Could not update columns");
        return false;
      }
      setNotice(null);
      await load();
      dispatchDataSchemaChanged(contentId, "rail");
      return true;
    },
    [contentId, load]
  );

  // Soft-deleted columns, for restore (an assistant's delete has no toast
  // Undo in this tab). Loaded on demand when the section opens.
  const [deletedOpen, setDeletedOpen] = useState(false);
  const [deleted, setDeleted] = useState<Array<{ id: string; name: string; type: string; deletedAt: string }> | null>(null);
  const loadDeleted = useCallback(async () => {
    if (!contentId) return;
    const res = await fetch(`/api/content/data/${contentId}/columns?deleted=1`, { credentials: "include" });
    const json = await res.json().catch(() => null);
    setDeleted(res.ok && json?.success ? (json.data.columns as Array<{ id: string; name: string; type: string; deletedAt: string }>) : []);
  }, [contentId]);
  const restore = useCallback(
    async (columnId: string) => {
      if (await columnRequest("DELETE", { columnId, restore: true })) await loadDeleted();
    },
    [columnRequest, loadDeleted]
  );

  const columns =
    state.table?.columns.filter((c) => !c.deletedAt) ?? [];
  const canEditSchema = state.accessLevel === "owner";
  const isQuery = state.table?.mode === "query";

  if (!contentId) return null;

  if (state.loading) {
    return (
      <p className="px-4 py-6 text-xs text-muted-foreground">Loading…</p>
    );
  }

  if (state.error || !state.table) {
    return (
      <p className="px-4 py-6 text-xs text-muted-foreground">
        {state.error ?? "Could not load this database"}
      </p>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="border-b border-border/60 px-4 py-3">
        <p className="truncate text-sm font-medium" title={state.table.title}>
          {state.table.title}
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {columns.length} {columns.length === 1 ? "column" : "columns"} ·{" "}
          {state.total} {state.total === 1 ? "row" : "rows"}
          {isQuery && " · query"}
        </p>
      </div>

      {notice && (
        <p className="border-b border-border/60 bg-destructive/10 px-4 py-2 text-[11px] text-destructive">
          {notice}
        </p>
      )}

      <div className="flex-1">
        {columns.map((column) => {
          const expanded = expandedId === column.id;
          return (
            <div key={column.id} className="border-b border-border/40">
              <button
                type="button"
                onClick={() =>
                  setExpandedId((cur) => (cur === column.id ? null : column.id))
                }
                className={cn(
                  "flex w-full items-center gap-2 px-4 py-2 text-left text-xs",
                  "hover:bg-muted/50",
                  expanded && "bg-muted/40"
                )}
              >
                {expanded ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" />
                )}
                <span
                  aria-hidden="true"
                  className="w-5 shrink-0 font-mono text-[10px] text-muted-foreground"
                >
                  {column.config?.isBacklink
                    ? "⇠"
                    : column.type === "file" && column.config?.imageOnly
                      ? "▣"
                      : (TYPE_GLYPH[column.type as DataColumnType] ?? "·")}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium text-foreground/90">
                  {column.name}
                </span>
                {column.config?.protected === true && (
                  <ShieldCheck
                    className="h-3 w-3 shrink-0 text-muted-foreground"
                    aria-label="Protected from AI changes"
                  />
                )}
                {column.description && !expanded && (
                  <Info
                    className="h-3 w-3 shrink-0 text-primary/70"
                    aria-label={column.description}
                  />
                )}
                <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
                  {columnTypeLabel(column)}
                </span>
              </button>

              {expanded &&
                (canEditSchema && !isQuery ? (
                  // The outer key={column.id} remounts this form per column,
                  // so its draft state always seeds from the right column.
                  <div className="border-t border-border/40 bg-muted/20 px-4 py-3">
                    <ColumnEditForm
                      column={column}
                      autoFocus={false}
                      onSave={async (patch) => {
                        await columnRequest("PATCH", {
                          columnId: column.id,
                          ...patch,
                        });
                      }}
                      onDelete={async () => {
                        const done = await columnRequest("DELETE", {
                          columnId: column.id,
                        });
                        if (done) {
                          setExpandedId(null);
                          setNotice(null);
                        }
                      }}
                      onClose={() => setExpandedId(null)}
                    />
                  </div>
                ) : (
                  <div className="border-t border-border/40 bg-muted/20 px-4 py-3">
                    {column.description ? (
                      <p className="text-[11px] leading-snug text-muted-foreground">
                        {column.description}
                      </p>
                    ) : (
                      <p className="text-[11px] italic text-muted-foreground">
                        No description.
                      </p>
                    )}
                    <p className="mt-1.5 text-[10px] text-muted-foreground">
                      {isQuery
                        ? "Query tables synthesize their columns — nothing to edit."
                        : "Only the database owner can change its columns."}
                    </p>
                  </div>
                ))}
            </div>
          );
        })}
        {columns.length === 0 && (
          <p className="px-4 py-6 text-xs text-muted-foreground">
            No columns yet.
          </p>
        )}
      </div>

      {!isQuery && state.table && (
        <div className="border-t border-border/60 px-3 py-1.5">
          <div className="flex items-center justify-between">
            <span
              className="text-[11px] text-muted-foreground"
              title="One AI-written line per row, refreshed in the background when rows change. query_database reads them with digests: true."
            >
              AI digests
            </span>
            <div className="flex items-center gap-2">
              {state.table.rowDigests && canEditSchema && (
                <button
                  type="button"
                  disabled={digestBusy}
                  onClick={() => void refreshDigests()}
                  className="rounded-md border border-border/60 px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent disabled:opacity-50"
                >
                  {digestBusy ? (
                    <span className="inline-flex items-center gap-1">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Refreshing… {digestElapsed}s
                    </span>
                  ) : (
                    "Refresh now"
                  )}
                </button>
              )}
              <button
                type="button"
                role="switch"
                aria-checked={state.table.rowDigests}
                disabled={!canEditSchema || digestBusy}
                onClick={() => void toggleDigests(!state.table?.rowDigests)}
                className={`relative h-4 w-7 rounded-full transition-colors disabled:opacity-50 ${state.table.rowDigests ? "bg-emerald-500" : "bg-muted-foreground/30"}`}
                title={canEditSchema ? "Turn AI digests on or off for this database" : "Only the owner can change this"}
              >
                <span
                  className={`absolute top-0.5 h-3 w-3 rounded-full bg-white transition-transform ${state.table.rowDigests ? "translate-x-3.5" : "translate-x-0.5"}`}
                />
              </button>
            </div>
          </div>
          {digestLine && (
            <p className="mt-1 text-[10px] leading-snug text-muted-foreground">{digestLine}</p>
          )}
        </div>
      )}

      {!isQuery && state.table && (
        <div className="border-t border-border/60 px-3 py-1.5">
          <div className="flex items-center justify-between">
            <label
              htmlFor={`ai-delete-policy-${contentId}`}
              className="text-[11px] text-muted-foreground"
              title="Whether the assistant may delete rows in this database, and whether it must ask you first. Rows the assistant inserted itself never need the ask. Deleted rows restore from Undo."
            >
              AI deletes rows
            </label>
            <select
              id={`ai-delete-policy-${contentId}`}
              value={state.table.aiPolicy.delete}
              disabled={!canEditSchema || policyBusy}
              onChange={(e) => void setDeletePolicy(e.target.value as AiDeletePolicy)}
              className="rounded-md border border-border/60 bg-transparent px-1.5 py-0.5 text-[11px] text-foreground disabled:opacity-50"
              title={canEditSchema ? "Change what the assistant may delete here" : "Only the owner can change this"}
            >
              {AI_DELETE_POLICIES.map((p) => (
                <option key={p} value={p}>
                  {AI_DELETE_POLICY_LABELS[p].label}
                </option>
              ))}
            </select>
          </div>
          <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
            {AI_DELETE_POLICY_LABELS[state.table.aiPolicy.delete].hint}
          </p>
        </div>
      )}

      {canEditSchema && !isQuery && (
        <div className="border-t border-border/60 px-3 py-1.5">
          <button
            type="button"
            onClick={() => {
              const next = !deletedOpen;
              setDeletedOpen(next);
              if (next) void loadDeleted();
            }}
            className="flex w-full items-center gap-1 text-left text-[11px] text-muted-foreground hover:text-foreground"
          >
            {deletedOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            Deleted columns
          </button>
          {deletedOpen && (
            <div className="mt-1">
              {deleted === null ? (
                <p className="py-1 text-[10px] text-muted-foreground">Loading…</p>
              ) : deleted.length === 0 ? (
                <p className="py-1 text-[10px] text-muted-foreground">None — nothing to restore.</p>
              ) : (
                deleted.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 py-0.5">
                    <span className="min-w-0 truncate text-[11px] text-foreground/80" title={`Deleted ${new Date(c.deletedAt).toLocaleString()}`}>
                      {c.name} <span className="text-[10px] text-muted-foreground">· {c.type}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void restore(c.id)}
                      className="flex shrink-0 items-center gap-1 rounded-md border border-border/60 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Restore
                    </button>
                  </div>
                ))
              )}
              <p className="mt-1 text-[10px] leading-snug text-muted-foreground">Values were kept; restoring brings the column back with them.</p>
            </div>
          )}
        </div>
      )}

      {canEditSchema && !isQuery && (
        <div className="flex items-center justify-between border-t border-border/60 px-3 py-1.5">
          <span className="text-[11px] text-muted-foreground">Add a column</span>
          <AddColumnButton
            tableId={contentId}
            columns={columns}
            onAdd={async (input) => {
              await columnRequest("POST", input);
            }}
          />
        </div>
      )}
    </div>
  );
}
