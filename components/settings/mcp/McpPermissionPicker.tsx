"use client";

/**
 * Permissions as grouped pills, with one shared panel that explains the pill
 * under the pointer or keyboard focus (on touch, the one last tapped).
 *
 * Every explanation is laid out in the same grid cell and only the current one
 * is visible, so the panel is always as tall as the longest and the page never
 * shifts. Pointing at, focusing or tapping a tool tag in the panel explains that tool.
 * The pills are one Tab stop with arrow keys inside, so Tab goes from a pill
 * straight to its tools. Effects worth a warning are listed below for whatever is selected:
 * after "Select all" nobody hovers fifteen pills.
 */

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Check, Lock, Plus, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { MCP_CAPABILITIES, type McpCapability } from "@/lib/domain/mcp/capabilities";
import { MCP_CAP_LABELS, MCP_PERMISSION_GROUPS, toolCount, toolsForPermission } from "./mcp-permissions";
import { MCP_TOOL_NOTES } from "./mcp-tool-notes";

/** The pointer crosses other pills on its way to the panel; only a pause on one switches it. */
const HOVER_PAUSE_MS = 150;

/** `garden_read` → `read`. The two unprefixed tools are ChatGPT's own names for search and fetch. */
function toolTag(tool: string): string {
  return tool.startsWith("garden_") ? tool.slice("garden_".length) : `${tool} (ChatGPT)`;
}

/** Arrow keys, Home and End move between the buttons of one toolbar. */
function moveFocus(e: KeyboardEvent<HTMLElement>) {
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
  const at = buttons.indexOf(e.target as HTMLButtonElement);
  if (at < 0) return;
  const last = buttons.length - 1;
  const to =
    e.key === "ArrowRight" || e.key === "ArrowDown" ? (at === last ? 0 : at + 1)
    : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (at === 0 ? last : at - 1)
    : e.key === "Home" ? 0
    : e.key === "End" ? last
    : -1;
  if (to < 0) return;
  e.preventDefault();
  buttons[to].focus();
}

export interface McpPermissionPickerProps {
  selected: ReadonlySet<McpCapability>;
  /** What the connecting app asked for: marked, never pre-selected. */
  requested?: ReadonlySet<McpCapability>;
  disabled?: boolean;
  onToggle: (cap: McpCapability) => void;
  onSelectAll: (all: boolean) => void;
}

export function McpPermissionPicker({ selected, requested, disabled, onToggle, onSelectAll }: McpPermissionPickerProps) {
  const id = useId();
  const [shown, setShown] = useState<McpCapability>("garden:read");
  const [shownTool, setShownTool] = useState<string | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  const show = (cap: McpCapability) => {
    clearTimeout(hoverTimer.current);
    if (cap === shown) return;
    setShown(cap);
    setShownTool(null);
  };
  const allSelected = MCP_CAPABILITIES.every((cap) => selected.has(cap));
  const cautions = MCP_CAPABILITIES.filter((cap) => selected.has(cap)).flatMap((cap) => MCP_CAP_LABELS[cap].caution ?? []);
  const isRequested = (cap: McpCapability) => cap !== "garden:read" && Boolean(requested?.has(cap));
  const anyRequested = MCP_CAPABILITIES.some(isRequested);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span id={`${id}-title`} className="text-sm font-medium">Permissions</span>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {selected.size} of {MCP_CAPABILITIES.length} · {toolCount(selected)} tools
          </span>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSelectAll(!allSelected)}
          className="rounded-md px-2 py-1 text-xs font-medium text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          {allSelected ? "Clear all" : "Select all"}
        </button>
      </div>

      <div className="overflow-hidden rounded-lg border border-black/10 dark:border-white/10">
        <div role="toolbar" aria-labelledby={`${id}-title`} onKeyDown={moveFocus} className="space-y-2.5 p-3">
          {MCP_PERMISSION_GROUPS.map((group) => (
            <div key={group} role="group" aria-label={group} className="gap-3 sm:flex">
              <span aria-hidden className="mb-1 block w-20 shrink-0 text-xs text-muted-foreground sm:mb-0 sm:pt-1.5">{group}</span>
              <div className="flex flex-wrap gap-1.5">
                {MCP_CAPABILITIES.filter((cap) => MCP_CAP_LABELS[cap].group === group).map((cap) => {
                  const on = selected.has(cap);
                  const locked = cap === "garden:read";
                  const Icon = locked ? Lock : on ? Check : Plus;
                  return (
                    <button
                      key={cap}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      // Not `disabled`: a locked pill can still be focused and explained.
                      aria-disabled={locked || disabled || undefined}
                      aria-describedby={`${id}-${cap}`}
                      tabIndex={cap === shown ? 0 : -1}
                      onMouseEnter={() => {
                        clearTimeout(hoverTimer.current);
                        hoverTimer.current = setTimeout(() => show(cap), HOVER_PAUSE_MS);
                      }}
                      onMouseLeave={() => clearTimeout(hoverTimer.current)}
                      onFocus={() => show(cap)}
                      onClick={() => {
                        show(cap);
                        if (!locked && !disabled) onToggle(cap);
                      }}
                      className={cn(
                        "inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium text-foreground transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on
                          ? "border-emerald-600/60 bg-emerald-500/15 dark:border-emerald-400/60 dark:bg-emerald-950/40"
                          : "border-black/15 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10",
                        locked && "cursor-default",
                        disabled && "cursor-not-allowed opacity-60"
                      )}
                    >
                      <Icon aria-hidden className="h-3 w-3 shrink-0" />
                      {MCP_CAP_LABELS[cap].label}
                      {isRequested(cap) && (
                        <>
                          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-400" />
                          <span className="sr-only">(requested by the app)</span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="grid border-t border-black/10 bg-black/[0.03] p-3 dark:border-white/10 dark:bg-black/10">
          {MCP_CAPABILITIES.map((cap) => {
            const tools = toolsForPermission(cap);
            return (
              <div key={cap} className={cn("col-start-1 row-start-1 min-w-0 space-y-2", cap !== shown && "invisible")}>
                <p id={`${id}-${cap}`} className="text-xs text-foreground">
                  <span className="font-semibold">{MCP_CAP_LABELS[cap].label}.</span> {MCP_CAP_LABELS[cap].hint}
                </p>
                {tools.length > 0 ? (
                  <div role="toolbar" aria-label={`Tools in ${MCP_CAP_LABELS[cap].label}`} onKeyDown={moveFocus} className="flex flex-wrap gap-1">
                    {tools.map((tool, i) => (
                      <button
                        key={tool}
                        type="button"
                        aria-label={`${tool}: ${MCP_TOOL_NOTES[tool]}`}
                        tabIndex={tool === shownTool || (i === 0 && !tools.includes(shownTool ?? "")) ? 0 : -1}
                        onMouseEnter={() => setShownTool(tool)}
                        onFocus={() => setShownTool(tool)}
                        onClick={() => setShownTool(tool)}
                        className={cn(
                          "rounded border bg-background px-1.5 py-0.5 font-mono text-[10px] leading-4 text-foreground transition-colors",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          tool === shownTool ? "border-emerald-600 dark:border-emerald-400" : "border-black/10 dark:border-white/15"
                        )}
                      >
                        {toolTag(tool)}
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">Adds no MCP tools.</p>
                )}
                {tools.length > 0 && (
                  // Tall enough for the longest line, so choosing a tool never moves the page.
                  // The buttons carry the same text for screen readers.
                  <p aria-hidden className="min-h-12 text-xs leading-4 text-foreground sm:min-h-8">
                    {shownTool && tools.includes(shownTool) ? (
                      <>
                        <span className="font-mono text-[11px] font-semibold">{shownTool}</span> {MCP_TOOL_NOTES[shownTool]}
                      </>
                    ) : (
                      <span className="text-muted-foreground">Choose a tool to see what it does.</span>
                    )}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {anyRequested && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-400" />
          Requested by the app
        </p>
      )}
      {cautions.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-foreground">
          <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <span>What you selected can {cautions.join(", ").replace(/, ([^,]*)$/, " and $1")}.</span>
        </p>
      )}
    </div>
  );
}
