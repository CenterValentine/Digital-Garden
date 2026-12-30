/**
 * Scribe rungs — the ladder that replaces the model picker (SCRIBE-PLAN P6).
 *
 * Quick and Standard are included: they run on Thinketh's own DeepSeek key
 * (`./included.ts`) and need no connection. Deep runs through the user's
 * Vercel AI Gateway connection, on models whose catalog entry declares a
 * reasoning posture. Instead of enumerating every model the gateway serves,
 * the composer offers three rungs bucketed by catalog `costTier`:
 *
 *   Quick    ← costTier "low"
 *   Standard ← costTier "medium"
 *   Deep     ← costTier "high"
 *
 * Within a bucket `compareModelRecency` picks the default; the rest sit
 * behind a disclosure (`deriveScribeRungOptions`). Eligibility is the
 * `scribe` FeatureSpec itself (required capabilities + context-window
 * floor), so the ladder and the server router agree by construction.
 *
 * The user outranks the catalog (owner, 2026-11-07: "make that configurable
 * at the settings site"). `settings.ai.scribe.rungModels` assigns any model
 * the gateway connection lists to a rung, in order (first = default), or
 * excludes it. A model named anywhere in that config leaves the automatic
 * buckets; models it does not name still classify automatically, so a
 * fresh install and a tuned one both get a full ladder.
 *
 * Wire contract — a rung rides the chat body as `providerId` / `modelId`
 * exactly as the picker does today, with ONE requirement: the composer also
 * sends the gateway connection's id (`connectionId`, the route's explicit
 * rung 1). On that path the route sends `modelId` to the connection verbatim,
 * which is why `modelId` is the FULL namespaced id the gateway lists
 * (`anthropic/claude-sonnet-4`) and `providerId` the vendor prefix (the
 * route's executed-vendor identity: native tools, stamps, pricing). Without
 * `connectionId` the route's preset-match would prefer a direct vendor key —
 * which P6 forbids — and its namespaced-match would compose
 * `${providerId}/${modelId}` from the bare id, so send all three.
 *
 * Client-safe: pure functions over the connection's model list, no Prisma,
 * no server imports.
 */

import { effectiveCapabilities } from "@/lib/domain/ai/features/capabilities";
import { FEATURE_BY_ID } from "@/lib/domain/ai/features/registry";
import { compareModelRecency } from "@/lib/domain/ai/model-popularity";
import { getModelMeta } from "@/lib/domain/ai/providers/catalog";
import type { CostTier } from "@/lib/domain/ai/providers/types";

/** The only connection preset Scribe runs through. */
export const SCRIBE_PRESET_ID = "vercel-gateway";

/** The `scribe` FeatureSpec id — the registry entry that defines eligibility. */
export const SCRIBE_FEATURE_ID = "scribe";

export type ScribeRungId = "quick" | "standard" | "deep";

/**
 * Default models for the included levels. The server has the last word
 * (SCRIBE_QUICK_MODEL / SCRIBE_STANDARD_MODEL).
 */
export const SCRIBE_INCLUDED_MODELS = {
  quick: "deepseek-flash",
  standard: "deepseek-v4-pro",
} as const;

export const SCRIBE_INCLUDED_PROVIDER_ID = "deepseek";

export function isIncludedScribeRung(rung: unknown): rung is keyof typeof SCRIBE_INCLUDED_MODELS {
  return rung === "quick" || rung === "standard";
}

export type ScribeRung = {
  id: ScribeRungId;
  /** "Quick" | "Standard" | "Deep". */
  label: string;
  /** Vendor prefix of the namespaced id (`anthropic`) — the body's providerId. */
  providerId: string;
  /** The FULL namespaced id the gateway connection lists — the body's modelId. */
  modelId: string;
  /** Everything after the first `/` — the catalog / pricing lookup key. */
  bareModelId: string;
  /** Display name from the connection (falls back to the catalog's). */
  name: string;
};

export type ScribeRungGroup = {
  id: ScribeRungId;
  label: string;
  /** Every eligible model in this bucket, default first (recency order). */
  options: ScribeRung[];
};

/** A connection's model row, as the client holds it (ConnectionModel-shaped). */
export type ScribeCandidateModel = {
  id: string;
  name?: string;
  contextWindow?: number;
  capabilities?: string[];
  /** Frozen by catalog-drift reconciliation — never offered. */
  unsupported?: boolean;
};

/**
 * The user's rung assignments (`settings.ai.scribe.rungModels`): full
 * namespaced gateway ids per rung, in display order, plus an exclusion
 * list. Absent / empty lists mean "automatic" for the models not named.
 */
export type ScribeRungModelsConfig = Partial<
  Record<ScribeRungId | "excluded", ReadonlyArray<string>>
>;

export const SCRIBE_RUNG_IDS: ReadonlyArray<ScribeRungId> = ["quick", "standard", "deep"];

const RUNG_ORDER: ReadonlyArray<{ id: ScribeRungId; label: string; tier: CostTier }> = [
  { id: "quick", label: "Quick", tier: "low" },
  { id: "standard", label: "Standard", tier: "medium" },
  { id: "deep", label: "Deep", tier: "high" },
];

/** Vendor prefix of a namespaced gateway id → the label the settings page groups by. */
export const SCRIBE_VENDOR_LABELS: Record<string, string> = {
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI (ChatGPT)",
  xai: "xAI (Grok)",
  google: "Google (Gemini)",
  deepseek: "DeepSeek",
  mistral: "Mistral",
  groq: "Groq",
};

/** Split a namespaced gateway id; null when it has no vendor prefix. */
function splitNamespacedId(id: string): { providerId: string; bareModelId: string } | null {
  const slash = id.indexOf("/");
  if (slash <= 0) return null;
  return { providerId: id.slice(0, slash), bareModelId: id.slice(slash + 1) };
}

/** What the settings page shows per connection model: the automatic verdict. */
export type ScribeCandidateVerdict = {
  modelId: string;
  providerId: string;
  bareModelId: string;
  name: string;
  /** Catalog says this model reasons (the automatic ladder's gate). */
  reasoning: boolean;
  /** Where the automatic ladder would put it; null = not offered automatically. */
  autoRung: ScribeRungId | null;
  /** Why `autoRung` is null, for the row's hint. */
  autoReason: "no-catalog-entry" | "not-reasoning" | "context-too-small" | "missing-capability" | "retired" | null;
};

export function describeScribeCandidate(model: ScribeCandidateModel): ScribeCandidateVerdict | null {
  const parts = splitNamespacedId(model.id);
  if (!parts) return null;
  const meta = getModelMeta(parts.bareModelId);
  const base = {
    modelId: model.id,
    providerId: parts.providerId,
    bareModelId: parts.bareModelId,
    name: model.name ?? meta?.model.name ?? parts.bareModelId,
    reasoning: Boolean(meta?.model.reasoning),
  };
  if (model.unsupported) return { ...base, autoRung: null, autoReason: "retired" };
  if (!meta) return { ...base, autoRung: null, autoReason: "no-catalog-entry" };
  if (!meta.model.reasoning) return { ...base, autoRung: null, autoReason: "not-reasoning" };
  const spec = scribeSpec();
  const contextWindow =
    typeof model.contextWindow === "number" ? model.contextWindow : meta.model.contextWindow;
  if (spec.minContextWindow !== undefined && contextWindow < spec.minContextWindow) {
    return { ...base, autoRung: null, autoReason: "context-too-small" };
  }
  const have = effectiveCapabilities({ id: model.id, capabilities: model.capabilities });
  if (!spec.requiredCapabilities.every((cap) => have.has(cap))) {
    return { ...base, autoRung: null, autoReason: "missing-capability" };
  }
  const rung = RUNG_ORDER.find((r) => r.tier === meta.model.costTier);
  return rung
    ? { ...base, autoRung: rung.id, autoReason: null }
    : { ...base, autoRung: null, autoReason: "no-catalog-entry" };
}

function scribeSpec() {
  const spec = FEATURE_BY_ID[SCRIBE_FEATURE_ID];
  if (!spec) throw new Error(`FeatureSpec "${SCRIBE_FEATURE_ID}" is missing from the registry`);
  return spec;
}

/**
 * Classify one connection model: its rung (by catalog costTier) when it
 * satisfies the `scribe` spec, else null. Eligibility = namespaced id whose
 * bare id has a catalog entry with `reasoning` set, a context window (the
 * connection's own, else the catalog's) at or above the spec's floor, and
 * every required capability in `effectiveCapabilities` (which is where the
 * catalog's reasoning posture becomes the `reasoning` token).
 */
function classify(model: ScribeCandidateModel): ScribeRung | null {
  const verdict = describeScribeCandidate(model);
  if (!verdict?.autoRung) return null;
  const rung = RUNG_ORDER.find((r) => r.id === verdict.autoRung)!;
  return {
    id: rung.id,
    label: rung.label,
    providerId: verdict.providerId,
    modelId: verdict.modelId,
    bareModelId: verdict.bareModelId,
    name: verdict.name,
  };
}

/** A user-assigned model: any listed, non-retired, namespaced id — the catalog is not consulted. */
function assigned(model: ScribeCandidateModel, rung: { id: ScribeRungId; label: string }): ScribeRung | null {
  if (model.unsupported) return null;
  const parts = splitNamespacedId(model.id);
  if (!parts) return null;
  return {
    id: rung.id,
    label: rung.label,
    providerId: parts.providerId,
    modelId: model.id,
    bareModelId: parts.bareModelId,
    name: model.name ?? getModelMeta(parts.bareModelId)?.model.name ?? parts.bareModelId,
  };
}

/** Every model id the config names anywhere (a rung or the exclusion list). */
export function configuredScribeModelIds(config: ScribeRungModelsConfig | null | undefined): Set<string> {
  const ids = new Set<string>();
  if (!config) return ids;
  for (const key of [...SCRIBE_RUNG_IDS, "excluded"] as const) {
    for (const id of config[key] ?? []) ids.add(id);
  }
  return ids;
}

/**
 * Every eligible model from a gateway connection, grouped by rung in ladder
 * order (Quick → Standard → Deep). All three groups are always present so
 * the disclosure can show an empty rung; within a group the default is first.
 *
 * With a config: assigned models come first in their rung, in the user's
 * order, and never classify automatically; the models the config does not
 * name follow, bucketed by the catalog, newest first.
 */
export function deriveScribeRungOptions(
  connectionModels: ScribeCandidateModel[],
  config?: ScribeRungModelsConfig | null,
): ScribeRungGroup[] {
  const groups: ScribeRungGroup[] = RUNG_ORDER.map((r) => ({
    id: r.id,
    label: r.label,
    options: [],
  }));
  const byId = new Map<string, ScribeCandidateModel>();
  for (const model of connectionModels) {
    if (!byId.has(model.id)) byId.set(model.id, model);
  }
  const named = configuredScribeModelIds(config);

  // Automatic bucket for everything the config leaves alone.
  for (const model of byId.values()) {
    if (named.has(model.id)) continue;
    const rung = classify(model);
    if (!rung) continue;
    groups.find((g) => g.id === rung.id)!.options.push(rung);
  }
  for (const group of groups) {
    group.options.sort((a, b) =>
      compareModelRecency(
        { id: a.modelId, name: a.name },
        { id: b.modelId, name: b.name },
      ),
    );
  }

  // The user's assignments lead each rung, in the order they chose.
  if (config) {
    for (const r of RUNG_ORDER) {
      const picked: ScribeRung[] = [];
      const seen = new Set<string>();
      for (const id of config[r.id] ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        const model = byId.get(id);
        if (!model) continue; // not on this connection (any more) — skip, never invent
        const rung = assigned(model, r);
        if (rung) picked.push(rung);
      }
      const group = groups.find((g) => g.id === r.id)!;
      group.options = [...picked, ...group.options];
    }
  }
  return groups;
}

/**
 * The ladder: one default per rung (the most recent eligible model in that
 * cost tier), in ladder order, omitting rungs the connection cannot serve.
 * Empty when the connection has no eligible model — the Scribe view then
 * shows the setup card, never a fallback to another connection.
 */
export function deriveScribeRungs(
  connectionModels: ScribeCandidateModel[],
  config?: ScribeRungModelsConfig | null,
): ScribeRung[] {
  return deriveScribeRungOptions(connectionModels, config)
    .filter((g) => g.options.length > 0)
    .map((g) => g.options[0]);
}
