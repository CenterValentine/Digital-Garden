"use client";

/**
 * The ledger page (owner pick, 2026-12-30): Scribe's conversation reads as a
 * record of what was asked and what was done. The time sits in a ruled
 * margin, your words are in the app's sans, Scribe's are in Newsreader, and
 * the flourish under a reply says what state it is in.
 */

import { useEffect, useMemo, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/core/utils";
import { ScribeFlourish } from "./ScribeFlourish";
import { FOCUS_RING } from "./scribe-classes";
import styles from "./scribe.module.css";

export function LedgerRow({
  time,
  children,
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { time?: string; children: ReactNode }) {
  return (
    <div className={cn(styles.row, "group py-2", className)} {...rest}>
      <div className="select-none pr-2 pt-0.5 text-right text-[11px] tabular-nums text-ink-muted md:pr-3.5 md:text-xs">
        {time}
      </div>
      <div className="min-w-0 space-y-2 pl-3 pr-4 md:pl-[22px] md:pr-8">{children}</div>
    </div>
  );
}

/** Today shows the hour; an older entry shows its date. */
function formatLedgerTime(at: number, now: number): string {
  const when = new Date(at);
  return when.toLocaleString(
    undefined,
    when.toDateString() === new Date(now).toDateString()
      ? { hour: "numeric", minute: "2-digit" }
      : { month: "short", day: "numeric" },
  );
}

/**
 * Margin labels per message. Loaded history brings its saved time; a message
 * sent in this sitting is stamped when it first appears.
 */
export function useLedgerTimes(
  messages: ReadonlyArray<{ id: string }>,
  saved: Record<string, string>,
): Record<string, string> {
  const [seen, setSeen] = useState<Record<string, number>>({});
  const [now] = useState(() => Date.now());

  useEffect(() => {
    const missing = messages.filter((m) => !(m.id in saved) && !(m.id in seen));
    if (missing.length === 0) return;
    const at = Date.now();
    const timer = setTimeout(() => {
      setSeen((prev) => {
        const next = { ...prev };
        for (const m of missing) next[m.id] ??= at;
        return next;
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [messages, saved, seen]);

  return useMemo(() => {
    const labels: Record<string, string> = {};
    for (const m of messages) {
      const at = m.id in saved ? Date.parse(saved[m.id]) : seen[m.id];
      if (Number.isFinite(at)) labels[m.id] = formatLedgerTime(at, now);
    }
    return labels;
  }, [messages, saved, seen, now]);
}

/** The flourish drawing itself, with a second count once a reply is slow. */
export function ScribeWorking() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div role="status" className="flex items-center gap-2 text-ink-brand">
      <ScribeFlourish writing />
      <span className="sr-only">Scribe is writing</span>
      {seconds >= 5 && (
        <span aria-hidden className="text-[11px] tabular-nums text-ink-muted">
          {seconds}s
        </span>
      )}
    </div>
  );
}

/** Openers for an empty page: one per job Scribe has (find, add, hand over). */
export const SCRIBE_STARTERS = ["Find a note about", "Add to a list", "Open a chat in"] as const;

export function ScribeEmptyState({ onStart }: { onStart: (opener: string) => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 py-6 pl-[72px] pr-6 text-center md:pl-[120px] md:pr-10">
      <ScribeFlourish size="hero" className="text-ink-brand" />
      <p className={cn(styles.serif, "mt-2 text-[28px] leading-tight text-ink-heading md:text-[34px]")}>
        What are you looking for?
      </p>
      <p className="max-w-[44ch] text-sm leading-relaxed text-ink-muted">
        Scribe finds things in your notes, adds to them, or opens a chat in the right place.
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-center gap-x-6 gap-y-3">
        {SCRIBE_STARTERS.map((opener) => (
          <button
            key={opener}
            type="button"
            onClick={() => onStart(`${opener} `)}
            className={cn(styles.serif, "border-b border-current pb-1 text-[17px] italic text-ink-brand", FOCUS_RING)}
          >
            {opener}
          </button>
        ))}
      </div>
    </div>
  );
}
