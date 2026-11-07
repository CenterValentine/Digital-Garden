"use client";

/**
 * ScribeRungPicker (SCRIBE-PLAN P6) — the fixed Quick / Standard / Deep
 * ladder that replaces `MakeAndModelPicker` in the Scribe composer.
 *
 * Rungs come from `lib/domain/ai/scribe/rungs.ts` over the user's Vercel AI
 * Gateway connection: eligible reasoning models bucketed by catalog
 * `costTier`, newest first. Choosing a non-default model in a bucket records
 * a per-rung override in `useScribeStore.rungModelOverride` (keyed by the
 * full namespaced gateway id).
 *
 * ONE source of truth for the resolved model: `resolveScribeSelection()`
 * below. The picker renders from it; `ChatPanel` (surface="scribe") calls
 * the same function and feeds the result to the engine — session selection
 * `{ providerId, modelId }` with the model pinned, plus the gateway
 * `connectionId` so the route takes its explicit path (the helper's wire
 * contract: without it the preset-match prefers a direct vendor key).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronUp, Sparkles } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { anchorMenuAbove } from "@/lib/core/menu-positioning";
import {
  deriveScribeRungOptions,
  SCRIBE_PRESET_ID,
  type ScribeRung,
  type ScribeRungGroup,
  type ScribeRungId,
  type ScribeRungModelsConfig,
} from "@/lib/domain/ai/scribe/rungs";
import { useScribeStore, type ScribeConnSummary } from "@/state/scribe-store";
import { useSettingsStore } from "@/state/settings-store";

/** The user's rung assignments from settings (Settings → AI → Scribe models). */
export function useScribeRungModelsConfig(): ScribeRungModelsConfig | null {
  return useSettingsStore((s) => s.ai?.scribe?.rungModels ?? null);
}

const RUNG_HINT: Record<ScribeRungId, string> = {
  quick: "Cheapest reasoning model — short asks, fast landings.",
  standard: "The everyday rung — locate, land, delegate.",
  deep: "The most capable (and costly) reasoning model.",
};

/** The user's gateway connection, if any. */
export function findScribeGatewayConnection(
  connections: ScribeConnSummary[] | null,
): ScribeConnSummary | null {
  if (!connections) return null;
  return (
    connections.find(
      (c) => c.presetId === SCRIBE_PRESET_ID || c.adapterKind === SCRIBE_PRESET_ID,
    ) ?? null
  );
}

export interface ScribeSelection {
  /** Vendor prefix (`anthropic`) — the body's providerId. */
  providerId: string;
  /** FULL namespaced gateway id (`anthropic/claude-sonnet-4`) — the body's modelId. */
  modelId: string;
  modelName: string;
  /** The gateway connection — the body's `connectionId` (explicit route path). */
  connectionId: string;
  connectionName: string;
  rungId: ScribeRungId;
  rungLabel: string;
}

/**
 * The ONE resolver: rung + per-rung override + the gateway connection's
 * models → what the engine must send. Null when there is no gateway
 * connection or the chosen rung has no eligible model.
 */
export function resolveScribeSelection(
  connections: ScribeConnSummary[] | null,
  rungId: ScribeRungId,
  overrides: Partial<Record<ScribeRungId, string>>,
  config: ScribeRungModelsConfig | null = null,
): ScribeSelection | null {
  const gateway = findScribeGatewayConnection(connections);
  if (!gateway) return null;
  const group = deriveScribeRungOptions(gateway.models, config).find((g) => g.id === rungId);
  if (!group || group.options.length === 0) return null;
  const overrideId = overrides[rungId];
  const rung: ScribeRung =
    (overrideId ? group.options.find((o) => o.modelId === overrideId) : undefined) ??
    group.options[0];
  return {
    providerId: rung.providerId,
    modelId: rung.modelId,
    modelName: rung.name,
    connectionId: gateway.id,
    connectionName: gateway.label,
    rungId,
    rungLabel: group.label,
  };
}

const OPTIONS_MENU_WIDTH = 260;

export interface ScribeRungPickerProps {
  connections: ScribeConnSummary[] | null;
  value: ScribeRungId;
  onChange: (rung: ScribeRungId) => void;
  disabled?: boolean;
}

export function ScribeRungPicker({
  connections,
  value,
  onChange,
  disabled = false,
}: ScribeRungPickerProps) {
  const overrides = useScribeStore((s) => s.rungModelOverride);
  const setRungModelOverride = useScribeStore((s) => s.setRungModelOverride);

  const config = useScribeRungModelsConfig();
  const gateway = useMemo(() => findScribeGatewayConnection(connections), [connections]);
  const groups = useMemo<ScribeRungGroup[]>(
    () => (gateway ? deriveScribeRungOptions(gateway.models, config) : []),
    [gateway, config],
  );
  const activeGroup = groups.find((g) => g.id === value) ?? null;
  const selection = useMemo(
    () => resolveScribeSelection(connections, value, overrides, config),
    [connections, value, overrides, config],
  );

  // Disclosure listing the other eligible models in the active bucket —
  // portaled above the trigger like every other composer menu (the footer
  // rail scrolls horizontally and would clip a dropdown).
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; bottom: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const toggleMenu = useCallback(() => {
    if (disabled) return;
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) setMenuPos(anchorMenuAbove(rect, OPTIONS_MENU_WIDTH));
    setMenuOpen(true);
  }, [disabled, menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Capture phase + stopPropagation: Escape closes just this menu, not
        // the whole Scribe sheet (which listens in the bubble phase).
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [menuOpen]);

  const hasAlternatives = (activeGroup?.options.length ?? 0) > 1;
  const noneEligible = groups.every((g) => g.options.length === 0);

  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-[11px]">
      <div
        role="radiogroup"
        aria-label="Scribe reasoning rung"
        className="inline-flex w-fit overflow-hidden rounded-md border border-black/10 dark:border-white/10"
      >
        {groups.map((group) => {
          const selected = group.id === value;
          const empty = group.options.length === 0;
          return (
            <button
              key={group.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled || empty}
              title={
                empty
                  ? `${group.label}: no model assigned — pick one at Settings → AI → Scribe models`
                  : RUNG_HINT[group.id]
              }
              onClick={() => onChange(group.id)}
              className={cn(
                "px-2 py-1 transition-colors",
                selected
                  ? "bg-gold-primary/15 font-medium text-gold-primary"
                  : "text-gray-500 hover:bg-black/[0.04] dark:text-gray-400 dark:hover:bg-white/5",
                (disabled || empty) && "cursor-not-allowed opacity-40",
              )}
            >
              {group.label}
            </button>
          );
        })}
      </div>
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleMenu}
        disabled={disabled || !hasAlternatives}
        aria-haspopup={hasAlternatives ? "listbox" : undefined}
        aria-expanded={hasAlternatives ? menuOpen : undefined}
        title={
          selection
            ? hasAlternatives
              ? `${selection.modelName} via ${selection.connectionName} — click to pick another ${selection.rungLabel} model`
              : `${selection.modelName} via ${selection.connectionName}`
            : noneEligible
              ? "No model offered — assign your gateway's models to rungs at Settings → AI → Scribe models"
              : "No model for this rung — assign one at Settings → AI → Scribe models"
        }
        className={cn(
          "inline-flex w-fit max-w-[220px] items-center gap-1 rounded px-1 py-0.5 text-[10px] text-gray-500 dark:text-gray-400",
          hasAlternatives && !disabled
            ? "hover:bg-black/[0.04] hover:text-gray-700 dark:hover:bg-white/5 dark:hover:text-gray-200"
            : "cursor-default",
        )}
      >
        <Sparkles className="h-3 w-3 shrink-0" />
        <span className="truncate">
          {selection ? selection.modelName : "No eligible model"}
        </span>
        {hasAlternatives && (
          <ChevronUp className={cn("h-3 w-3 transition-transform", !menuOpen && "rotate-180")} />
        )}
      </button>

      {menuOpen &&
        activeGroup &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label={`${activeGroup.label} models`}
            style={{
              position: "fixed",
              left: menuPos.left,
              bottom: menuPos.bottom,
              width: OPTIONS_MENU_WIDTH,
              maxHeight: menuPos.maxHeight,
            }}
            className="z-[130] overflow-y-auto rounded-lg border border-black/10 bg-white shadow-xl dark:border-white/10 dark:bg-[#1a1a1a]"
          >
            <div className="border-b border-black/5 px-3 py-1.5 text-[10px] font-medium uppercase tracking-wider text-gray-500 dark:border-white/5 dark:text-gray-400">
              {activeGroup.label} models
            </div>
            {activeGroup.options.map((option, index) => {
              const isSelected = selection?.modelId === option.modelId;
              const isDefault = index === 0;
              return (
                <button
                  key={option.modelId}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    // The bucket default is "no override" so a newer model
                    // promoted by the catalog takes over without a stale pin.
                    setRungModelOverride(activeGroup.id, isDefault ? null : option.modelId);
                    setMenuOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors",
                    isSelected
                      ? "bg-black/[0.06] text-gray-900 dark:bg-white/10 dark:text-white"
                      : "text-gray-600 hover:bg-black/[0.04] hover:text-gray-800 dark:text-gray-400 dark:hover:bg-white/5 dark:hover:text-gray-200",
                  )}
                >
                  <span className="truncate">{option.name}</span>
                  {isDefault && (
                    <span className="ml-2 shrink-0 text-[10px] text-gray-500">default</span>
                  )}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
