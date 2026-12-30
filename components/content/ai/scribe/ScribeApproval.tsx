"use client";

/**
 * The yes/no Scribe asks before it moves or renames something. It reads as a
 * question with the names in it; the raw values stay one click away, because
 * a name that fails to load must not leave the user approving blind.
 *
 * The answer itself is handled by the chat's approval card, which owns the
 * state and passes it in.
 */

import type { ReactNode } from "react";
import { cn } from "@/lib/core/utils";
import { useNodeTitle } from "../use-node-title";
import { FOCUS_RING, PRIMARY_BUTTON } from "./scribe-classes";
import styles from "./scribe.module.css";

const NAMES_SHOWN = 4;

function Name({ id }: { id: string }) {
  const title = useNodeTitle(id);
  return <span className="font-medium text-ink-brand">{title ?? "…"}</span>;
}

function question(toolName: string, args: Record<string, unknown>): { text: ReactNode; yes: string; no: string } {
  if (toolName === "move_content" && Array.isArray(args.contentIds)) {
    const ids = args.contentIds.filter((id): id is string => typeof id === "string");
    const destination = args.destinationFolderId;
    const extra = ids.length - NAMES_SHOWN;
    const names = ids.slice(0, NAMES_SHOWN).map((id, i) => (
      <span key={id}>
        {i > 0 && ", "}
        <Name id={id} />
      </span>
    ));
    return {
      text: (
        <>
          {destination === undefined ? "Reorder " : "Move "}
          {names}
          {extra > 0 && ` and ${extra} more`}
          {typeof destination === "string" && (
            <>
              {" into "}
              <Name id={destination} />
            </>
          )}
          {destination === null && " to the top level"}?
        </>
      ),
      yes: "Move it",
      no: "Leave it",
    };
  }
  if (toolName === "rename_note" && typeof args.contentId === "string" && typeof args.title === "string") {
    return {
      text: (
        <>
          Rename <Name id={args.contentId} /> to “{args.title}”?
        </>
      ),
      yes: "Rename it",
      no: "Leave it",
    };
  }
  return { text: `Go ahead with ${toolName.replace(/_/g, " ")}?`, yes: "Approve", no: "Reject" };
}

export function ScribeApproval({
  toolName,
  args,
  details,
  expired,
  responded,
  canRespond,
  onRespond,
}: {
  toolName: string;
  args: unknown;
  /** The raw preview of the call. */
  details: ReactNode;
  expired: boolean;
  responded: "approved" | "rejected" | null;
  canRespond: boolean;
  onRespond: (approved: boolean) => void;
}) {
  const record = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  const { text, yes, no } = question(toolName, record);
  return (
    <div className="space-y-2">
      <p className={cn(styles.serif, "text-[19px] leading-snug text-ink")}>{text}</p>
      <details className="text-xs text-ink-muted">
        <summary className={cn("w-fit cursor-pointer rounded", FOCUS_RING)}>Details</summary>
        <div className="-mx-3 mt-1">{details}</div>
      </details>
      {expired ? (
        <p className="text-xs text-ink-muted">Expired. Nothing happened. Ask again if you still want it.</p>
      ) : responded === null ? (
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => onRespond(true)} disabled={!canRespond} className={PRIMARY_BUTTON}>
            {yes}
          </button>
          <button
            type="button"
            onClick={() => onRespond(false)}
            disabled={!canRespond}
            className={cn("rounded text-[13px] text-ink-brand underline underline-offset-4 disabled:opacity-50", FOCUS_RING)}
          >
            {no}
          </button>
        </div>
      ) : (
        <p className="text-xs text-ink-muted">{responded === "approved" ? "Yes. Carrying on…" : "Left as it was."}</p>
      )}
    </div>
  );
}
