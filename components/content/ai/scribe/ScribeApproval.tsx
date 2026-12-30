"use client";

/**
 * The yes/no Scribe asks before it acts.
 *
 * Everything on the card comes from the server's record of the call
 * (GET /api/conversations/[id]/scribe-call), never from the arguments the
 * browser holds. A yes is recorded by the server (POST /api/approvals/[id])
 * before the chat is told to carry on, and the server runs the call only if it
 * finds that record. So this component can't approve anything by itself.
 */

import { useCallback, useEffect, useState } from "react";
import { cn } from "@/lib/core/utils";
import { FOCUS_RING, PRIMARY_BUTTON } from "./scribe-classes";
import styles from "./scribe.module.css";

interface ServerCard {
  approvalId: string;
  tool: string;
  title: string;
  lines: string[];
  reason: "always" | "new-address" | "not-allowed-yet";
  status: "pending" | "approved" | "declined" | "expired";
}

type Load = { state: "loading" } | { state: "gone" } | { state: "failed" } | { state: "ready"; card: ServerCard };

const WHY: Record<ServerCard["reason"], string> = {
  always: "Scribe asks every time for this.",
  "new-address": "It includes a web address you didn't give Scribe.",
  "not-allowed-yet": "You haven't allowed changes without asking.",
};

function verbs(tool: string): { yes: string; no: string } {
  if (tool === "garden_trash_items") return { yes: "Move to trash", no: "Keep them" };
  if (tool.includes("delete")) return { yes: "Delete", no: "Keep it" };
  if (tool === "move_content") return { yes: "Move it", no: "Leave it" };
  if (tool === "rename_note") return { yes: "Rename it", no: "Leave it" };
  return { yes: "Go ahead", no: "Don't" };
}

const LINK_BUTTON = cn("rounded text-[13px] text-ink-brand underline underline-offset-4 disabled:opacity-50", FOCUS_RING);

export function ScribeApproval({
  conversationId,
  toolCallId,
  expired,
  responded,
  canRespond,
  onRespond,
}: {
  conversationId: string;
  toolCallId: string;
  expired: boolean;
  responded: "approved" | "rejected" | null;
  canRespond: boolean;
  onRespond: (approved: boolean) => void;
}) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (expired) return;
    let cancelled = false;
    const url = `/api/conversations/${encodeURIComponent(conversationId)}/scribe-call?toolCallId=${encodeURIComponent(toolCallId)}`;
    fetch(url, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        if (res.status === 404) return { state: "gone" } as const;
        if (!res.ok) return { state: "failed" } as const;
        const body = (await res.json()) as { data: ServerCard };
        return { state: "ready", card: body.data } as const;
      })
      .catch(() => ({ state: "failed" }) as const)
      .then((next) => {
        if (!cancelled) setLoad(next);
      });
    return () => {
      cancelled = true;
    };
  }, [conversationId, toolCallId, expired, attempt]);

  const decide = useCallback(
    async (card: ServerCard, approved: boolean) => {
      setSending(true);
      setProblem(null);
      try {
        const res = await fetch(`/api/approvals/${encodeURIComponent(card.approvalId)}`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision: approved ? "approve" : "decline" }),
        });
        // A no is safe to pass on whether or not it could be written down.
        if (res.ok || !approved) {
          onRespond(approved);
          return;
        }
        const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        setProblem(body?.error?.message ?? "Couldn't record your answer. Nothing changed.");
      } catch {
        setProblem("Couldn't reach your garden. Nothing changed.");
      } finally {
        setSending(false);
      }
    },
    [onRespond],
  );

  if (responded !== null) {
    return <p className="text-xs text-ink-muted">{responded === "approved" ? "Yes. Carrying on…" : "Left as it was."}</p>;
  }
  if (expired) {
    return <p className="text-xs text-ink-muted">Expired. Nothing happened. Ask again if you still want it.</p>;
  }
  if (load.state === "loading") {
    return <p className="text-xs text-ink-muted" role="status">Loading the request…</p>;
  }
  if (load.state === "failed") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-xs text-ink-muted">Couldn&apos;t load this request.</p>
        <button type="button" onClick={() => setAttempt((n) => n + 1)} className={LINK_BUTTON}>
          Try again
        </button>
      </div>
    );
  }
  if (load.state === "gone" || load.card.status === "expired" || load.card.status === "declined") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-xs text-ink-muted">This request can&apos;t be approved any more. Nothing changed.</p>
        <button type="button" onClick={() => onRespond(false)} disabled={!canRespond} className={LINK_BUTTON}>
          Dismiss
        </button>
      </div>
    );
  }

  const { card } = load;
  const { yes, no } = verbs(card.tool);
  return (
    <div className="space-y-2">
      <p className={cn(styles.serif, "text-[19px] leading-snug text-ink")}>{card.title}</p>
      {card.lines.length > 0 && (
        <ul className="max-h-56 space-y-1 overflow-y-auto border-l-2 border-edge pl-3 text-xs leading-5 text-ink [overflow-wrap:anywhere]">
          {card.lines.map((line, i) => (
            <li key={i} className="whitespace-pre-wrap">
              {line}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-ink-muted">{WHY[card.reason]}</p>
      {/* Approved on an earlier visit, but the chat never carried on. */}
      {card.status === "approved" ? (
        <button type="button" onClick={() => onRespond(true)} disabled={!canRespond} className={PRIMARY_BUTTON}>
          Carry on
        </button>
      ) : (
        <div className="flex items-center gap-4">
          <button type="button" onClick={() => void decide(card, true)} disabled={!canRespond || sending} className={PRIMARY_BUTTON}>
            {yes}
          </button>
          <button type="button" onClick={() => void decide(card, false)} disabled={!canRespond || sending} className={LINK_BUTTON}>
            {no}
          </button>
        </div>
      )}
      {problem && (
        <p role="alert" className="text-xs text-ink">
          {problem}
        </p>
      )}
    </div>
  );
}
