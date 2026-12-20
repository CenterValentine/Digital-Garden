"use client";

import { useId } from "react";
import { Info } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/client/ui/popover";

interface InfoTipProps {
  /** The setting this explains; names the button for screen readers. */
  label: string;
  /** Plain words: what the setting does and what changes when it flips. */
  children: string;
}

/**
 * The (i) beside a setting (MCP-APPS-PLAN D21). One component, reached through
 * `SettingRow`'s `info` prop, so no settings page grows its own.
 *
 *  - Keyboard: a real button, so Tab reaches it and Enter / Space open it; Escape closes.
 *  - Screen readers: the text is always in the page (visually hidden) and the
 *    button points at it with `aria-describedby`, so it is read without opening.
 *  - `onMouseDown` doesn't take focus from a field the person was editing.
 *  - The popover renders in a portal (components/client/ui/popover), so no card's
 *    `overflow` clips it.
 */
export function InfoTip({ label, children }: InfoTipProps) {
  const descriptionId = useId();
  return (
    <>
      <span id={descriptionId} className="sr-only">
        {children}
      </span>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`About ${label}`}
            aria-describedby={descriptionId}
            onMouseDown={(event) => event.preventDefault()}
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="text-sm leading-relaxed">
          {children}
        </PopoverContent>
      </Popover>
    </>
  );
}
