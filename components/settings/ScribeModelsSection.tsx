"use client";

/**
 * Settings → AI → Scribe models (SCRIBE-PLAN P6, owner 2026-11-07).
 *
 * Which of the user's Vercel AI Gateway models Scribe offers on each rung.
 * Every model the gateway connection lists gets one row and one choice:
 *
 *   Auto      the catalog decides (reasoning models, bucketed by cost tier —
 *             the row's hint says where, or why it is not offered)
 *   Quick / Standard / Deep   assigned to that rung, ahead of the automatic
 *             ones; the first assigned model is the rung's default
 *   Off       never offered, even if the catalog would offer it
 *
 * Persistence grammar: every control is instant (the segmented choice IS
 * the commit) — `settings.ai.scribe.rungModels`, written as a scoped
 * patch so the server-written ledger beside it is never touched. The model
 * LIST itself is the connection's (Settings → AI → Connections: add,
 * remove, Fetch from API); this page only decides what Scribe does with it.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { SavedIndicator, SettingSection, useSaveTracker } from "@/components/settings/ui";
import { findScribeGatewayConnection } from "@/components/content/ai/scribe/ScribeRungPicker";
import { ProviderIcon } from "@/components/content/ai/ProviderIcon";
import {
  configuredScribeModelIds,
  describeScribeCandidate,
  SCRIBE_RUNG_IDS,
  SCRIBE_VENDOR_LABELS,
  type ScribeCandidateVerdict,
  type ScribeRungId,
  type ScribeRungModelsConfig,
} from "@/lib/domain/ai/scribe/rungs";
import { useSettingsStore } from "@/state/settings-store";
import type { ScribeConnSummary } from "@/state/scribe-store";
import { cn } from "@/lib/core/utils";

type Choice = "auto" | ScribeRungId | "off";

const CHOICES: ReadonlyArray<{ id: Choice; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "quick", label: "Quick" },
  { id: "standard", label: "Standard" },
  { id: "deep", label: "Deep" },
  { id: "off", label: "Off" },
];

const RUNG_LABEL: Record<ScribeRungId, string> = { quick: "Quick", standard: "Standard", deep: "Deep" };

const AUTO_REASON_HINT: Record<NonNullable<ScribeCandidateVerdict["autoReason"]>, string> = {
  "no-catalog-entry": "not offered automatically — no catalog entry; assign a rung to use it",
  "not-reasoning": "not offered automatically — the catalog lists it as a non-reasoning model",
  "context-too-small": "not offered automatically — context window below Scribe's floor",
  "missing-capability": "not offered automatically — lacks tool calling",
  retired: "retired by the provider — never offered",
};

/** What the config says about one model. */
function choiceFor(config: ScribeRungModelsConfig | null, modelId: string): Choice {
  if (!config) return "auto";
  for (const rung of SCRIBE_RUNG_IDS) {
    if (config[rung]?.includes(modelId)) return rung;
  }
  if (config.excluded?.includes(modelId)) return "off";
  return "auto";
}

/** The next config after one row's choice: the id leaves every list, then joins at most one. */
function withChoice(
  config: ScribeRungModelsConfig | null,
  modelId: string,
  choice: Choice,
): ScribeRungModelsConfig {
  const next: Record<string, string[]> = {};
  for (const key of [...SCRIBE_RUNG_IDS, "excluded"] as const) {
    next[key] = (config?.[key] ?? []).filter((id) => id !== modelId);
  }
  if (choice !== "auto") next[choice === "off" ? "excluded" : choice].push(modelId);
  return next;
}

export function ScribeModelsSection() {
  const ai = useSettingsStore((s) => s.ai);
  const setAISettings = useSettingsStore((s) => s.setAISettings);
  const config: ScribeRungModelsConfig | null = ai?.scribe?.rungModels ?? null;
  const save = useSaveTracker();

  const [connections, setConnections] = useState<ScribeConnSummary[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/connections", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { data?: { items?: ScribeConnSummary[] } } | null) => {
        if (!cancelled) setConnections(body?.data?.items ?? []);
      })
      .catch(() => {
        if (!cancelled) setConnections([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const gateway = useMemo(() => findScribeGatewayConnection(connections), [connections]);

  // One row per listed model, grouped by vendor in a fixed, familiar order.
  const groups = useMemo(() => {
    if (!gateway) return [];
    const byVendor = new Map<string, ScribeCandidateVerdict[]>();
    const seen = new Set<string>();
    for (const model of gateway.models) {
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      const verdict = describeScribeCandidate(model);
      if (!verdict) continue;
      const list = byVendor.get(verdict.providerId) ?? [];
      list.push(verdict);
      byVendor.set(verdict.providerId, list);
    }
    const order = [...Object.keys(SCRIBE_VENDOR_LABELS), ...[...byVendor.keys()].sort()];
    const out: Array<{ vendor: string; label: string; rows: ScribeCandidateVerdict[] }> = [];
    const emitted = new Set<string>();
    for (const vendor of order) {
      const rows = byVendor.get(vendor);
      if (!rows || emitted.has(vendor)) continue;
      emitted.add(vendor);
      out.push({ vendor, label: SCRIBE_VENDOR_LABELS[vendor] ?? vendor, rows });
    }
    return out;
  }, [gateway]);

  const assignedCount = configuredScribeModelIds(config).size;

  const choose = (modelId: string, choice: Choice) => {
    const next = withChoice(config, modelId, choice);
    // Scoped patch: ONLY rungModels. `ai.scribe.ledger` is server-written on
    // every landing; sending the client's stale copy would clobber it.
    void save.track(setAISettings({ scribe: { rungModels: next } } as never));
  };

  return (
    <SettingSection
      title="Scribe models"
      description="Which of your Vercel AI Gateway models Scribe offers on its Quick / Standard / Deep rungs. Auto follows the catalog (reasoning models, by cost); assign any model to a rung to offer it ahead of the automatic ones, or turn it off."
      action={<SavedIndicator status={save.status} error={save.error} />}
    >
      {connections === null ? (
        <p className="text-sm text-muted-foreground">Loading connections…</p>
      ) : !gateway ? (
        <p className="text-sm text-muted-foreground">
          Scribe runs only through a Vercel AI Gateway connection.{" "}
          <Link href="/settings/ai/connections" className="text-gold-primary underline underline-offset-2">
            Add one under Connections
          </Link>{" "}
          and its models appear here.
        </p>
      ) : (
        <div className="space-y-5">
          <p className="text-xs text-muted-foreground">
            The list is your <span className="font-medium">{gateway.label}</span> connection&apos;s model list — add
            more (ChatGPT, Grok, Gemini, …) with <em>Fetch from API</em> under{" "}
            <Link href="/settings/ai/connections" className="text-gold-primary underline underline-offset-2">
              Connections
            </Link>
            . Within a rung, the first assigned model is the composer&apos;s default; the rest sit in its model menu.
            {assignedCount > 0 && <> {assignedCount} assigned.</>}
          </p>
          {groups.map((group) => (
            <div key={group.vendor} className="space-y-1.5">
              <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-gray-500 dark:text-gray-400">
                <ProviderIcon providerId={group.vendor} className="h-3.5 w-3.5" />
                {group.label}
              </div>
              <ul className="divide-y divide-black/5 rounded-lg border border-black/10 dark:divide-white/5 dark:border-white/10">
                {group.rows.map((row) => {
                  const choice = choiceFor(config, row.modelId);
                  const hint =
                    row.autoRung
                      ? `auto → ${RUNG_LABEL[row.autoRung]}`
                      : AUTO_REASON_HINT[row.autoReason ?? "no-catalog-entry"];
                  return (
                    <li key={row.modelId} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm text-gray-900 dark:text-white">{row.name}</span>
                          {row.reasoning && (
                            <span className="shrink-0 rounded-full border border-gold-primary/30 bg-gold-primary/10 px-1.5 text-[10px] text-gold-primary">
                              reasoning
                            </span>
                          )}
                        </div>
                        <div className="truncate font-mono text-[10px] text-gray-500">
                          {row.modelId} · {hint}
                        </div>
                      </div>
                      <div
                        role="radiogroup"
                        aria-label={`${row.name} rung`}
                        className="inline-flex shrink-0 overflow-hidden rounded-md border border-black/10 text-[11px] dark:border-white/10"
                      >
                        {CHOICES.map((c) => {
                          const selected = c.id === choice;
                          const retired = row.autoReason === "retired";
                          return (
                            <button
                              key={c.id}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              disabled={retired && c.id !== "auto"}
                              onClick={() => choose(row.modelId, c.id)}
                              className={cn(
                                "px-2 py-1 transition-colors",
                                selected
                                  ? c.id === "off"
                                    ? "bg-black/[0.08] font-medium text-gray-700 dark:bg-white/10 dark:text-gray-200"
                                    : "bg-gold-primary/15 font-medium text-gold-primary"
                                  : "text-gray-500 hover:bg-black/[0.04] dark:text-gray-400 dark:hover:bg-white/5",
                                retired && c.id !== "auto" && "cursor-not-allowed opacity-40",
                              )}
                            >
                              {c.label}
                            </button>
                          );
                        })}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </SettingSection>
  );
}
