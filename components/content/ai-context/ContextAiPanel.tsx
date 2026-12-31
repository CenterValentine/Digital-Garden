/**
 * AI sub-tab of the Context hub — per-node agentic metadata (Phase 2).
 *
 * Renders the Context doc from /api/studio/metadata/:nodeId with the
 * ownership contract visible: AI sections (summary, structure, role &
 * strategy, signals) regenerate freely; Directives are yours alone and
 * autosave (2s debounce, REST last-write-wins — deliberately not
 * collaborative). Staleness badges appear when sources changed since the
 * last generation. The accept/dismiss proposal flow was retired 2026-08-06.
 */

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown, RefreshCw, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { TOAST_DURATION_MS } from "@/lib/core/toast-durations";
import {
  describeContextRun,
  type ContextRunReport,
} from "@/lib/domain/ai-context/run-report";
import { useContentStore } from "@/state/content-store";
import {
  AiContextUnconfiguredBanner,
  shouldShowAiContextBannerOnce,
} from "./AiContextBanner";
import type { MetadataSectionKind, MetadataSectionOwner } from "@/lib/domain/ai-context/types";

// Mirrors MetadataView from lib/domain/ai-context/metadata.ts (kept as a
// local DTO — the server module imports Prisma and must stay unimported here).
interface SectionMetaDto {
  owner: MetadataSectionOwner;
  generatedAt?: string;
  model?: string;
  proposal?: string;
  proposedAt?: string;
}
type ContextModeDto = "OPT_OUT" | "REFERENCE" | "STANDARD" | "ENHANCED";

interface MetadataViewDto {
  exists: boolean;
  sections: Record<MetadataSectionKind, string>;
  sectionsMeta: Partial<Record<MetadataSectionKind, SectionMetaDto>>;
  generatedAt: string | null;
  model: string | null;
  stale: boolean;
  optedOut: boolean;
  /** Explicit per-node override; null = inherits (plan D6/D7). */
  contextMode: ContextModeDto | null;
  /** Effective mode after ancestor resolution. */
  resolvedMode: ContextModeDto;
}

/**
 * One control, the whole config (plan D11): pick a mode, see that mode's
 * context. No per-feature toggles.
 */
const MODE_OPTIONS: Array<{
  value: ContextModeDto | null;
  label: string;
  hint: string;
}> = [
  { value: null, label: "Inherit", hint: "Follows the nearest folder's setting." },
  { value: "OPT_OUT", label: "Off", hint: "AI never reads this content; folders shield their whole subtree." },
  {
    value: "REFERENCE",
    label: "Reference",
    hint: "Lite context: index + one-liners. The AI draws from it, never audits it.",
  },
  {
    value: "STANDARD",
    label: "Standard",
    hint: "Summaries and structure — the economy tier (default).",
  },
  {
    value: "ENHANCED",
    label: "Enhanced",
    hint: "Adds Signals: gaps, ambiguities, and directive misalignment.",
  },
];

const MODE_LABELS: Record<ContextModeDto, string> = {
  OPT_OUT: "Off",
  REFERENCE: "Reference",
  STANDARD: "Standard",
  ENHANCED: "Enhanced",
};

/** Which sections a mode maintains — the rail shows exactly those. */
const SECTIONS_BY_MODE: Record<ContextModeDto, MetadataSectionKind[]> = {
  OPT_OUT: [],
  REFERENCE: ["directives"],
  STANDARD: ["summary", "structure", "role-strategy", "directives"],
  ENHANCED: ["summary", "structure", "role-strategy", "directives", "signals"],
};

const SECTION_ORDER: MetadataSectionKind[] = [
  "summary",
  "structure",
  "role-strategy",
  "directives",
  "signals",
];

const SECTION_LABELS: Record<MetadataSectionKind, string> = {
  summary: "Summary",
  structure: "Structure",
  "role-strategy": "Role & Strategy",
  directives: "Directives",
  signals: "Signals",
};

const SECTION_EMPTY_HINTS: Record<MetadataSectionKind, string> = {
  summary: "What this content is about, in the AI's words.",
  structure: "How the content is organized — headings, parts, flow.",
  "role-strategy":
    "The operation this content serves and how it relates to its siblings.",
  directives: "Your standing instructions — the AI reads these every time.",
  signals:
    "Gaps, ambiguities, and misalignments the AI flags — generated only in Enhanced context mode.",
};

const OWNER_BADGES: Record<
  MetadataSectionOwner,
  { label: string; className: string }
> = {
  ai: { label: "AI", className: "border-gold-primary/30 text-gold-primary/90" },
  "ai-proposed": {
    label: "AI proposes",
    className: "border-blue-400/30 text-blue-500 dark:text-blue-400",
  },
  human: {
    label: "Yours",
    className:
      "border-black/15 text-gray-500 dark:border-white/20 dark:text-gray-400",
  },
};

type SaveState = "idle" | "dirty" | "saving" | "saved";

export function ContextAiPanel() {
  const selectedContentId = useContentStore((s) => s.selectedContentId);
  const selectedContentTitle = useContentStore((s) =>
    s.selectedContentId
      ? (s.tabs[`tab:${s.selectedContentId}`]?.title ?? null)
      : null
  );

  // Result keyed by the node it was fetched for; loading is derived, so the
  // fetch effect never sets state synchronously (React Compiler rule).
  const [result, setResult] = useState<{
    forNodeId: string;
    data: MetadataViewDto | null;
    error: string | null;
    showAiBanner?: boolean;
  } | null>(null);
  const [busy, setBusy] = useState<"generate" | null>(null);
  const [draft, setDraft] = useState<{ forNodeId: string; text: string } | null>(
    null
  );
  const [saveState, setSaveState] = useState<SaveState>("idle");
  // Mode ladder is collapsed by default (owner UX call: full list cost too
  // much rail space) — the trigger row shows the current rung.
  const [modeOpen, setModeOpen] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchView = useCallback((nodeId: string) => {
    fetch(`/api/studio/metadata/${nodeId}`)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok || !body.success) {
          throw new Error(body.error ?? `Request failed (${res.status})`);
        }
        // Once-per-session banner: the GET is the auto-context pattern
        // "trying to execute" — surface the unconfigured state exactly when
        // an attempt actually happened, and only the first time.
        const showAiBanner =
          body.aiContextStatus === "unconfigured" &&
          shouldShowAiContextBannerOnce();
        setResult({ forNodeId: nodeId, data: body.data, error: null, showAiBanner });
      })
      .catch((err: unknown) => {
        setResult({
          forNodeId: nodeId,
          data: null,
          error: err instanceof Error ? err.message : "Failed to load context",
        });
      });
  }, []);

  useEffect(() => {
    if (!selectedContentId) return;
    fetchView(selectedContentId);
  }, [selectedContentId, fetchView]);

  // Clear any pending directive save on unmount.
  useEffect(() => {
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, []);

  const current =
    selectedContentId && result?.forNodeId === selectedContentId
      ? result
      : null;
  const view = current?.data ?? null;

  const saveDirectives = useCallback(
    (nodeId: string, text: string) => {
      setSaveState("saving");
      fetch(`/api/studio/metadata/${nodeId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ directives: text }),
      })
        .then(async (res) => {
          const body = await res.json();
          if (!res.ok || !body.success) throw new Error(body.error);
          setResult({ forNodeId: nodeId, data: body.data, error: null });
          setSaveState("saved");
        })
        .catch(() => setSaveState("dirty"));
    },
    []
  );

  const handleDirectivesChange = (text: string) => {
    if (!selectedContentId) return;
    setDraft({ forNodeId: selectedContentId, text });
    setSaveState("dirty");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const nodeId = selectedContentId;
    saveTimer.current = setTimeout(() => saveDirectives(nodeId, text), 2000);
  };

  const handleGenerate = () => {
    if (!selectedContentId || busy) return;
    const nodeId = selectedContentId;
    const itemTitle = selectedContentTitle ?? "this content";
    const toastId = `context-generate-${nodeId}`;
    // The reply can land after the user has moved to another item. It must
    // not replace that item's result, or the panel reads "Loading…" for good.
    const showUnlessMovedOn = (next: NonNullable<typeof result>) =>
      setResult((prev) => (prev && prev.forNodeId !== nodeId ? prev : next));
    let modelLine = "";

    setBusy("generate");
    toast.loading(`Generating context: ${itemTitle}`, { id: toastId });
    fetch(`/api/studio/metadata/${nodeId}/generate`, { method: "POST" })
      .then(async (res) => {
        // A gateway timeout answers with HTML; never show the parse error.
        const body = (await res.json().catch(() => null)) as {
          success?: boolean;
          error?: string;
          data?: MetadataViewDto;
          run?: ContextRunReport;
          model?: { modelId: string; connectionLabel: string };
        } | null;
        if (!res.ok || !body?.success || !body.data || !body.run) {
          if (body?.model) {
            modelLine = `\n${body.model.modelId} · ${body.model.connectionLabel}`;
          }
          throw new Error(
            body?.error ??
              `The server returned no result (HTTP ${res.status}). The model may have taken too long, so try again.`
          );
        }
        showUnlessMovedOn({ forNodeId: nodeId, data: body.data, error: null });
        const report = describeContextRun(body.run, itemTitle);
        toast.success(report.title, {
          id: toastId,
          description: report.description,
          duration: TOAST_DURATION_MS.report,
          classNames: { description: "whitespace-pre-line" },
        });
      })
      .catch((err: unknown) => {
        // fetch rejects with a TypeError when the request never got through.
        const message =
          err instanceof TypeError
            ? "Couldn't reach the server. Check your connection and try again."
            : err instanceof Error
              ? err.message
              : "Generation failed";
        showUnlessMovedOn({ forNodeId: nodeId, data: view, error: message });
        toast.error(`Couldn't generate context: ${itemTitle}`, {
          id: toastId,
          description: `${message}${modelLine}`,
          duration: TOAST_DURATION_MS.report,
          classNames: { description: "whitespace-pre-line" },
        });
      })
      .finally(() => setBusy(null));
  };

  if (!selectedContentId) {
    return (
      <div className="px-4 py-6 text-sm text-gray-400 dark:text-gray-500">
        Select content to see its context document.
      </div>
    );
  }

  const loading = current === null;
  const directivesText =
    draft?.forNodeId === selectedContentId
      ? draft.text
      : (view?.sections.directives ?? "");

  return (
    <div className="scrollbar-hide h-full overflow-y-auto px-3 py-3">
      <div className="flex items-start justify-between gap-2 px-1">
        <p className="text-xs text-gray-400 dark:text-gray-500">
          Context for{" "}
          <span className="text-gray-600 dark:text-gray-300">
            {selectedContentTitle ?? "this content"}
          </span>
        </p>
        {view?.stale && (
          <span className="shrink-0 rounded-full border border-amber-500/40 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-amber-600 dark:text-amber-400">
            Sources changed
          </span>
        )}
      </div>

      {current?.error && (
        <p className="mt-2 px-1 text-xs text-red-500/90">{current.error}</p>
      )}

      {current?.showAiBanner && (
        <AiContextUnconfiguredBanner
          onDismiss={() =>
            setResult((prev) =>
              prev ? { ...prev, showAiBanner: false } : prev
            )
          }
        />
      )}

      {/* Mode selector — ONE control for the whole context config (plan D11).
          "Off" replaces the old opt-out checkbox; the toolbar eye still works
          through the same write path. */}
      {view && (
        <div className="mt-2 rounded-lg border border-black/10 px-3 py-2 dark:border-white/10">
          <button
            type="button"
            aria-expanded={modeOpen}
            onClick={() => setModeOpen((open) => !open)}
            className="flex w-full items-center justify-between gap-2"
          >
            <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
              Context mode
            </span>
            <span className="flex items-center gap-1.5">
              <span className="text-[10px] uppercase tracking-wide text-gray-400 dark:text-gray-500">
                {view.contextMode === null
                  ? `Inherit → ${MODE_LABELS[view.resolvedMode]}`
                  : MODE_LABELS[view.contextMode]}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${modeOpen ? "rotate-180" : ""}`}
              />
            </span>
          </button>
          {/* Vertical ladder list (owner UX call 2026-08-06): the wrap-prone
              pill row misread in the narrow rail. One row per rung, hint
              inline — the ordered ladder stays visible, nothing wraps. */}
          {modeOpen && (
          <div
            role="radiogroup"
            aria-label="Context mode"
            className="mt-1.5 space-y-1"
          >
            {MODE_OPTIONS.map((option) => {
              const active = view.contextMode === option.value;
              return (
                <button
                  key={option.label}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={busy !== null || active}
                  onClick={() => {
                    if (!selectedContentId) return;
                    const nodeId = selectedContentId;
                    fetch(`/api/studio/metadata/${nodeId}`, {
                      method: "PUT",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ contextMode: option.value }),
                    })
                      .then(async (res) => {
                        const body = await res.json();
                        if (!res.ok || !body.success) throw new Error(body.error);
                        setResult({ forNodeId: nodeId, data: body.data, error: null });
                        setModeOpen(false);
                      })
                      .catch(() => fetchView(nodeId));
                  }}
                  className={[
                    "flex w-full items-start gap-2 rounded-md border px-2.5 py-1.5 text-left transition-colors",
                    active
                      ? "border-gold-primary/50 bg-gold-primary/10"
                      : "border-transparent hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
                  ].join(" ")}
                >
                  <span
                    aria-hidden
                    className={[
                      "mt-1 h-2 w-2 shrink-0 rounded-full border",
                      active
                        ? "border-gold-primary bg-gold-primary"
                        : "border-gray-400/60 dark:border-gray-500/60",
                    ].join(" ")}
                  />
                  <span className="min-w-0">
                    <span
                      className={[
                        "block text-xs font-medium",
                        active
                          ? "text-gold-primary"
                          : "text-gray-700 dark:text-gray-300",
                      ].join(" ")}
                    >
                      {option.label}
                    </span>
                    <span className="block text-[11px] leading-snug text-gray-400 dark:text-gray-500">
                      {option.hint}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          )}
          {view.resolvedMode === "OPT_OUT" && (
            <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
              Off — no auto-updates, no Generate, excluded from folder roll-ups,
              chat sources, and folder mentions.
            </p>
          )}
        </div>
      )}

      <div className="mt-3 space-y-2.5">
        {(view ? SECTIONS_BY_MODE[view.resolvedMode] : SECTION_ORDER).map((kind) => {
          const rawOwner =
            view?.sectionsMeta[kind]?.owner ?? OWNER_DEFAULTS[kind];
          // Proposal flow retired: rows written before 2026-08-06 may still
          // carry ai-proposed provenance — render them as plain AI.
          const owner = rawOwner === "ai-proposed" ? "ai" : rawOwner;
          const badge = OWNER_BADGES[owner];
          const text = view?.sections[kind] ?? "";
          const isDirectives = kind === "directives";
          const showStale =
            view?.stale && owner === "ai" && text;

          return (
            <section
              key={kind}
              className="rounded-lg border border-black/10 px-3 py-2.5 dark:border-white/10"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm text-gray-700 dark:text-gray-200">
                  {SECTION_LABELS[kind]}
                </h3>
                <span className="flex items-center gap-1.5">
                  {showStale && (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-amber-500"
                      title="Sources changed since this was generated"
                    />
                  )}
                  <span
                    className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                </span>
              </div>

              {isDirectives ? (
                <>
                  <textarea
                    value={directivesText}
                    onChange={(e) => handleDirectivesChange(e.target.value)}
                    placeholder={SECTION_EMPTY_HINTS.directives}
                    rows={3}
                    className="mt-1.5 w-full resize-y rounded-md border border-black/10 bg-transparent px-2 py-1.5 text-xs leading-relaxed text-gray-700 placeholder:italic placeholder:text-gray-400 focus:border-gold-primary/50 focus:outline-none dark:border-white/10 dark:text-gray-200 dark:placeholder:text-gray-500"
                  />
                  <p className="mt-0.5 text-right text-[10px] text-gray-400 dark:text-gray-500">
                    {saveState === "saving"
                      ? "Saving…"
                      : saveState === "saved"
                        ? "Saved"
                        : saveState === "dirty"
                          ? "Unsaved changes"
                          : " "}
                  </p>
                </>
              ) : text ? (
                <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-gray-600 dark:text-gray-300">
                  {text}
                </p>
              ) : (
                <p className="mt-1.5 text-xs italic leading-relaxed text-gray-400 dark:text-gray-500">
                  {loading ? "Loading…" : SECTION_EMPTY_HINTS[kind]}
                </p>
              )}

            </section>
          );
        })}
      </div>

      {view?.resolvedMode === "REFERENCE" && (
        <p className="mt-3 px-1 text-[11px] italic leading-snug text-gray-400 dark:text-gray-500">
          Reference mode keeps a lite index (per-item one-liners) maintained
          automatically — no summaries or roll-ups to generate here.
        </p>
      )}

      {view?.resolvedMode !== "OPT_OUT" && view?.resolvedMode !== "REFERENCE" && (
        <button
          type="button"
          onClick={handleGenerate}
          disabled={busy !== null || loading}
          className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md border border-gold-primary/40 text-xs text-gold-primary transition-colors hover:bg-gold-primary/10 disabled:cursor-default disabled:opacity-50"
        >
          {busy === "generate" ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Generating…
            </>
          ) : (
            <>
              <Sparkles className="h-3.5 w-3.5" />
              {view?.exists ? "Regenerate context" : "Generate context"}
            </>
          )}
        </button>
      )}
    </div>
  );
}

const OWNER_DEFAULTS: Record<MetadataSectionKind, MetadataSectionOwner> = {
  summary: "ai",
  structure: "ai",
  "role-strategy": "ai-proposed",
  directives: "human",
  signals: "ai",
};
