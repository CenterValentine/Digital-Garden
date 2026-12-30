"use client";

/**
 * ScribeRungPicker (SCRIBE-PLAN P6) — the fixed Quick / Standard / Deep
 * ladder that replaces `MakeAndModelPicker` in the Scribe composer.
 *
 * Quick and Standard are included (`rungs.ts`, `included.ts`): no connection,
 * no model to choose. Deep runs on the user's Vercel AI Gateway, on catalog
 * reasoning models, and a non-default pick is remembered in
 * `useScribeStore.rungModelOverride`.
 *
 * ONE source of truth for what gets sent: `resolveScribeSelection()`. The
 * picker renders from it and `ChatPanel` (surface="scribe") feeds the same
 * result to the engine.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronUp } from "lucide-react";
import { cn } from "@/lib/core/utils";
import { anchorMenuAbove } from "@/lib/core/menu-positioning";
import {
  deriveScribeRungOptions,
  SCRIBE_INCLUDED_MODELS,
  SCRIBE_INCLUDED_PROVIDER_ID,
  SCRIBE_PRESET_ID,
  type ScribeRung,
  type ScribeRungId,
  type ScribeRungModelsConfig,
} from "@/lib/domain/ai/scribe/rungs";
import { useScribeStore, type ScribeConnSummary } from "@/state/scribe-store";
import { useSettingsStore } from "@/state/settings-store";
import { SegmentedChoice } from "./SegmentedChoice";
import { FOCUS_RING, HOVER_WASH } from "./scribe-classes";

/** The user's rung assignments from settings (Settings → AI → Scribe models). */
export function useScribeRungModelsConfig(): ScribeRungModelsConfig | null {
  return useSettingsStore((s) => s.ai?.scribe?.rungModels ?? null);
}

const RUNGS: ReadonlyArray<{ id: ScribeRungId; label: string; hint: string }> = [
  { id: "quick", label: "Quick", hint: "Fast and light, for short requests." },
  { id: "standard", label: "Standard", hint: "For everyday requests." },
  { id: "deep", label: "Deep", hint: "The most capable model on your own AI Gateway." },
];

const DEEP_UNAVAILABLE = "Deep runs on your own AI Gateway connection. Add one in Settings → AI.";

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
  providerId: string;
  modelId: string;
  /** The gateway connection for Deep; null on an included level. */
  connectionId: string | null;
  /** The level that will actually run. */
  rungId: ScribeRungId;
  rungLabel: string;
}

/**
 * Rung + the gateway's models → what the engine must send. Deep with no
 * gateway model falls back to Standard, so there is always something to send
 * and never another vendor's key by accident. On an included level the model
 * id is a placeholder: the server chooses.
 */
export function resolveScribeSelection(
  connections: ScribeConnSummary[] | null,
  rungId: ScribeRungId,
  overrides: Partial<Record<ScribeRungId, string>>,
  config: ScribeRungModelsConfig | null = null,
): ScribeSelection {
  if (rungId === "deep") {
    const gateway = findScribeGatewayConnection(connections);
    const options = gateway ? deepOptions(gateway, config) : [];
    const rung = options.find((o) => o.modelId === overrides.deep) ?? options[0];
    if (gateway && rung) {
      return {
        providerId: rung.providerId,
        modelId: rung.modelId,
        connectionId: gateway.id,
        rungId: "deep",
        rungLabel: "Deep",
      };
    }
  }
  const included = rungId === "quick" ? "quick" : "standard";
  return {
    providerId: SCRIBE_INCLUDED_PROVIDER_ID,
    modelId: SCRIBE_INCLUDED_MODELS[included],
    connectionId: null,
    rungId: included,
    rungLabel: included === "quick" ? "Quick" : "Standard",
  };
}

function deepOptions(gateway: ScribeConnSummary, config: ScribeRungModelsConfig | null): ScribeRung[] {
  return deriveScribeRungOptions(gateway.models, config).find((g) => g.id === "deep")?.options ?? [];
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
  const deep = useMemo(() => {
    const gateway = findScribeGatewayConnection(connections);
    return gateway ? deepOptions(gateway, config) : [];
  }, [connections, config]);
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

  const hasAlternatives = selection.rungId === "deep" && deep.length > 1;

  return (
    <div className="flex min-w-0 shrink-0 items-center gap-1 text-[11px]">
      <SegmentedChoice
        variant="tabs"
        label="Scribe reasoning level"
        value={selection.rungId}
        onChange={onChange}
        options={RUNGS.map((rung) => {
          const empty = rung.id === "deep" && deep.length === 0;
          return {
            id: rung.id,
            label: rung.label,
            disabled: disabled || empty,
            title: empty ? DEEP_UNAVAILABLE : rung.hint,
          };
        })}
      />
      {hasAlternatives && (
        <button
          ref={triggerRef}
          type="button"
          onClick={toggleMenu}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={menuOpen}
          aria-label="Model for this level"
          // The model's name stays out of sight until someone asks for it.
          title="Click to pick another Deep model"
          className={cn(
            "inline-flex h-6 w-6 items-center justify-center rounded text-ink-muted",
            FOCUS_RING,
            !disabled && HOVER_WASH,
          )}
        >
          <ChevronUp className={cn("h-3 w-3 transition-transform", !menuOpen && "rotate-180")} />
        </button>
      )}

      {menuOpen &&
        hasAlternatives &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            aria-label="Deep models"
            style={{
              position: "fixed",
              left: menuPos.left,
              bottom: menuPos.bottom,
              width: OPTIONS_MENU_WIDTH,
              maxHeight: menuPos.maxHeight,
            }}
            className="surface-overlay z-[130] overflow-y-auto rounded-lg border border-edge shadow-xl"
          >
            <div className="border-b border-hairline px-3 py-1.5 text-[11px] font-medium text-ink-muted">
              Deep models
            </div>
            {deep.map((option, index) => {
              const isSelected = selection.modelId === option.modelId;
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
                    setRungModelOverride("deep", isDefault ? null : option.modelId);
                    setMenuOpen(false);
                  }}
                  className={cn(
                    "flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors",
                    "focus-visible:ring-inset",
                    FOCUS_RING,
                    isSelected ? "surface-selected font-medium" : HOVER_WASH,
                  )}
                >
                  <span className="truncate">{option.name}</span>
                  {isDefault && (
                    <span className="ml-2 shrink-0 text-[11px] text-ink-muted">default</span>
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
