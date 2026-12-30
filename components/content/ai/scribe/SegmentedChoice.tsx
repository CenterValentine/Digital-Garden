"use client";

/**
 * A compact one-of-N control: the composer's Quick / Standard / Deep and each
 * row of Settings → AI → Scribe models. Toggle buttons in a labelled group,
 * so every choice is one Tab stop and reads its pressed state.
 */

import { cn } from "@/lib/core/utils";
import { FOCUS_RING, HOVER_WASH } from "./scribe-classes";

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  title?: string;
  disabled?: boolean;
}

export function SegmentedChoice<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
  variant = "boxed",
}: {
  /** Names the group for screen readers. */
  label: string;
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (id: T) => void;
  className?: string;
  /** `tabs` drops the box and underlines the choice (the Scribe composer). */
  variant?: "boxed" | "tabs";
}) {
  const tabs = variant === "tabs";
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex w-fit shrink-0 text-xs",
        tabs ? "gap-3" : "overflow-hidden rounded-md border border-edge",
        className,
      )}
    >
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            aria-pressed={selected}
            disabled={option.disabled}
            title={option.title}
            onClick={() => onChange(option.id)}
            className={cn(
              "transition-colors focus-visible:ring-inset",
              tabs ? "border-b-2 px-0.5 py-0.5" : "px-2 py-1",
              FOCUS_RING,
              tabs
                ? selected
                  ? "border-current font-medium text-ink"
                  : "border-transparent text-ink-muted hover:text-ink"
                : selected
                  ? "surface-selected font-medium"
                  : cn("text-ink-muted", HOVER_WASH),
              option.disabled && "cursor-not-allowed opacity-50",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
