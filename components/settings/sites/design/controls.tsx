"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { cn } from "@/lib/core/utils";

export const smallBtn =
  "inline-flex items-center gap-1 rounded-md border border-(--edge) px-2 py-1 text-xs text-ink hover:bg-wash-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50";
export const iconBtn =
  "rounded p-1 text-ink-muted hover:bg-wash-1 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 disabled:hover:bg-transparent";
export const groupTitle = "text-xs font-semibold uppercase tracking-wide text-ink-muted";

/** One choice out of a few, all visible. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border border-(--edge) p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "rounded px-2.5 py-1 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === option.value ? "bg-primary-fill font-medium text-primary-foreground" : "text-ink-muted hover:text-ink",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function MoveButtons({ name, index, count, onMove }: { name: string; index: number; count: number; onMove: (by: number) => void }) {
  return (
    <>
      <button type="button" className={iconBtn} disabled={index === 0} aria-label={`Move ${name} up`} onClick={() => onMove(-1)}>
        <ArrowUp className="h-3.5 w-3.5" aria-hidden />
      </button>
      <button type="button" className={iconBtn} disabled={index === count - 1} aria-label={`Move ${name} down`} onClick={() => onMove(1)}>
        <ArrowDown className="h-3.5 w-3.5" aria-hidden />
      </button>
    </>
  );
}

export function swapped<T>(list: T[], index: number, by: number): T[] {
  const next = [...list];
  [next[index], next[index + by]] = [next[index + by], next[index]];
  return next;
}
