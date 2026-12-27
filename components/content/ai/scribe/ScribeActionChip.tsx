"use client";

/**
 * Scribe action chip (SCRIBE-PLAN §5): a landing with Undo, a reorganize with
 * Undo, a delegation with Open. States: settled → `reverting` → `reverted`
 * (or stays settled with an inline error; it never flips silently). The undo
 * payload rides in the tool output and is echoed back to
 * /api/ai/scribe/undo; nothing is pending server-side.
 */

import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/core/utils";
import type { ScribeAction } from "@/lib/domain/ai/scribe/receipts";
import { useContentStore } from "@/state/content-store";
import { useScribeStore } from "@/state/scribe-store";
import { DANGER_TEXT, FOCUS_RING } from "./scribe-classes";

const CHIP = "surface-raised inline-flex flex-wrap items-center gap-1.5 rounded-md border border-edge px-2 py-1 text-xs";
const ACTION = `rounded font-semibold text-ink-accent underline underline-offset-2 disabled:opacity-50 ${FOCUS_RING}`;

const items = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export function ScribeActionChip({
  action,
  renderLink,
}: {
  action: ScribeAction;
  /** The transcript's own mention pill, so links here look like links in prose. */
  renderLink: (title: string, contentId: string) => ReactNode;
}) {
  const [state, setState] = useState<"settled" | "reverting" | "reverted">("settled");
  const [error, setError] = useState<string | null>(null);

  const undo = async (payload: Record<string, unknown>) => {
    setState("reverting");
    setError(null);
    try {
      const res = await fetch("/api/ai/scribe/undo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => null)) as { success?: boolean; error?: string } | null;
      if (!res.ok || !json?.success) throw new Error(json?.error ?? `Undo failed (${res.status})`);
      setState("reverted");
      toast.success("Undone");
    } catch (e) {
      setState("settled");
      setError(e instanceof Error ? e.message : "Undo failed");
    } finally {
      // A partial undo moved something too, so the tree refreshes either way.
      window.dispatchEvent(new CustomEvent("dg:tree-refresh"));
    }
  };

  const undoButton = (payload: Record<string, unknown>) =>
    state === "reverted" ? null : (
      <button type="button" disabled={state === "reverting"} onClick={() => void undo(payload)} className={ACTION}>
        {state === "reverting" ? "Undoing…" : "Undo"}
      </button>
    );
  const errorText = error && (
    <span role="alert" className={DANGER_TEXT}>
      {error}
    </span>
  );
  const chipClass = cn(CHIP, state === "reverted" && "text-ink-muted");

  if (action.kind === "rows") {
    const r = action.receipt;
    const rows = items(r.rowIds.length, "row");
    const verb = state === "reverted" ? "Removed" : r.operation === "inserted" ? "Added" : "Updated";
    const where = state === "reverted" ? "from" : "in";
    return (
      <span className={chipClass} title={r.directness}>
        <span>
          {verb} {rows} {where} {renderLink(r.tableTitle, r.tableId)}
        </span>
        {r.operation === "inserted" && undoButton({ kind: "rows", tableId: r.tableId, rowIds: r.rowIds })}
        {errorText}
      </span>
    );
  }

  if (action.kind === "reorganize") {
    const r = action.receipt;
    const moved = items(r.moves.length, "item");
    return (
      <span className={chipClass}>
        <span>
          {state === "reverted" ? (
            `Moved ${moved} back`
          ) : r.destination ? (
            <>
              Moved {moved} to {renderLink(r.destination.title, r.destination.id)}
            </>
          ) : (
            `Moved ${moved} ${r.destination === undefined ? "within their folder" : "to the top level"}`
          )}
        </span>
        {r.undo.length > 0 && undoButton({ kind: "reorganize", undo: r.undo })}
        {errorText}
      </span>
    );
  }

  const r = action.receipt;
  return (
    <span className={chipClass}>
      <span>Chat opened in {renderLink(r.targetTitle, r.targetId)}</span>
      {r.contentNodeId && (
        <button
          type="button"
          onClick={() => {
            useContentStore.getState().setSelectedContentId(r.contentNodeId!);
            // Delegation hands the user over: the sheet would cover the chat.
            useScribeStore.getState().closeSheet();
          }}
          className={ACTION}
        >
          Open
        </button>
      )}
    </span>
  );
}
