"use client";

/**
 * The Live Demo tab's Assistant section (L5, §7 / D5): prospects' chats with
 * the demo's `ai` action, newest first, with today's spend against the
 * demo's budget. These chats never appear in the owner's own chat list —
 * this section is where they are read. Each is deleted automatically 30 days
 * after it starts; "Delete" removes one now.
 *
 * Replies are short plain text by design (the system prompt asks for it), so
 * messages render as plain bubbles rather than through the full chat renderer.
 */

import { useEffect, useState } from "react";
import { MessageSquare } from "lucide-react";
import { toast } from "sonner";
import { liveDemosApi, type DemoTranscriptDto, type DemoTranscriptMessageDto } from "../lib/api";

function usd(value: number): string {
  if (value === 0) return "$0";
  return value < 0.01 ? "<$0.01" : `$${value.toFixed(2)}`;
}

function when(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

async function loadTranscripts(contentId: string) {
  return liveDemosApi.transcripts(contentId);
}

export function DemoAssistantSection({ contentId, budgetUsd, charterTitle }: { contentId: string; budgetUsd: number | null; charterTitle: string }) {
  const [list, setList] = useState<DemoTranscriptDto[] | null>(null);
  const [spent, setSpent] = useState(0);
  const [open, setOpen] = useState<{ id: string; messages: DemoTranscriptMessageDto[] } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const section = "space-y-2 border-b border-border px-4 py-3";
  const heading = "text-xs font-semibold uppercase tracking-wide text-muted-foreground";
  const smallButton = "h-7 rounded-md border border-border px-2 text-xs hover:bg-muted disabled:opacity-50";

  useEffect(() => {
    let cancelled = false;
    loadTranscripts(contentId).then((result) => {
      if (cancelled) return;
      if (result.data) {
        setList(result.data.transcripts);
        setSpent(result.data.spentTodayUsd);
      } else setError(result.error ?? "Couldn't load the transcripts.");
    });
    return () => {
      cancelled = true;
    };
  }, [contentId]);

  async function openTranscript(id: string) {
    if (open?.id === id) {
      setOpen(null);
      return;
    }
    const result = await liveDemosApi.transcript(contentId, id);
    if (result.data) setOpen({ id, messages: result.data.messages });
    else toast.error(result.error ?? "Couldn't load the transcript.");
  }

  async function remove(id: string) {
    if (armed !== id) {
      setArmed(id);
      return;
    }
    setArmed(null);
    const result = await liveDemosApi.deleteTranscript(contentId, id);
    if (!result.data) {
      toast.error(result.error ?? "Couldn't delete the transcript.");
      return;
    }
    setList((current) => (current ?? []).filter((t) => t.id !== id));
    if (open?.id === id) setOpen(null);
    toast.success("Transcript deleted");
  }

  return (
    <div className={section}>
      <h3 className={heading}>Assistant</h3>
      <p className="text-[11px] text-muted-foreground">
        Answers from the note &ldquo;{charterTitle}&rdquo;. Spent today: {usd(spent)}
        {budgetUsd !== null ? ` of ${usd(budgetUsd)}` : ""}. Visitors&rsquo; chats stay here, not in your chat list, and are deleted 30 days after they start.
      </p>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {list === null && !error ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
      {list && list.length === 0 ? <p className="text-xs text-muted-foreground">No one has chatted with the assistant yet.</p> : null}
      <ul className="space-y-1">
        {(list ?? []).map((t) => (
          <li key={t.id} className="rounded-md border border-border">
            <div className="flex items-center gap-2 px-2 py-1.5">
              <button type="button" className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs hover:underline" onClick={() => openTranscript(t.id)}>
                <MessageSquare className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">
                  {t.draft ? "Your draft test" : `Visitor ${t.visitor}`} · {when(t.updatedAt)} · {t.messages} messages · {usd(t.costUsd)}
                </span>
              </button>
              <button type="button" className={smallButton} onClick={() => remove(t.id)}>
                {armed === t.id ? "Confirm delete" : "Delete…"}
              </button>
            </div>
            {open?.id === t.id ? (
              <div className="space-y-1.5 border-t border-border px-2 py-2">
                {open.messages.map((m) => (
                  <div key={m.id} className={m.role === "user" ? "text-right" : ""}>
                    <div
                      className={`inline-block max-w-[90%] whitespace-pre-wrap rounded-md px-2 py-1 text-left text-xs ${
                        m.role === "user" ? "bg-muted" : "border border-border"
                      }`}
                    >
                      {m.text || <span className="text-muted-foreground">(no text)</span>}
                    </div>
                    {m.role === "assistant" && (m.tools.length || m.costUsd !== null) ? (
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        {m.tools.length ? `Looked up: ${m.tools.map((x) => `${x.alias}${x.outcome === "ok" ? "" : ` (${x.outcome})`}`).join(", ")} · ` : ""}
                        {m.costUsd !== null ? usd(m.costUsd) : ""}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
