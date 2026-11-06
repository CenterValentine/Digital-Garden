/**
 * Scribe rungs — the ladder that replaces the model picker (SCRIBE-PLAN P6).
 *
 * Scribe is reasoning-only and gateway-only: it runs through the user's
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

const RUNG_ORDER: ReadonlyArray<{ id: ScribeRungId; label: string; tier: CostTier }> = [
  { id: "quick", label: "Quick", tier: "low" },
  { id: "standard", label: "Standard", tier: "medium" },
  { id: "deep", label: "Deep", tier: "high" },
];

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
  if (model.unsupported) return null;
  const slash = model.id.indexOf("/");
  if (slash <= 0) return null;
  const providerId = model.id.slice(0, slash);
  const bareModelId = model.id.slice(slash + 1);
  const meta = getModelMeta(bareModelId);
  if (!meta?.model.reasoning) return null;

  const spec = scribeSpec();
  const contextWindow =
    typeof model.contextWindow === "number" ? model.contextWindow : meta.model.contextWindow;
  if (spec.minContextWindow !== undefined && contextWindow < spec.minContextWindow) return null;

  const have = effectiveCapabilities({ id: model.id, capabilities: model.capabilities });
  if (!spec.requiredCapabilities.every((cap) => have.has(cap))) return null;

  const rung = RUNG_ORDER.find((r) => r.tier === meta.model.costTier);
  if (!rung) return null;
  return {
    id: rung.id,
    label: rung.label,
    providerId,
    modelId: model.id,
    bareModelId,
    name: model.name ?? meta.model.name,
  };
}

/**
 * Every eligible model from a gateway connection, grouped by rung in ladder
 * order (Quick → Standard → Deep). All three groups are always present so
 * the disclosure can show an empty rung; within a group the default is first.
 */
export function deriveScribeRungOptions(
  connectionModels: ScribeCandidateModel[],
): ScribeRungGroup[] {
  const groups: ScribeRungGroup[] = RUNG_ORDER.map((r) => ({
    id: r.id,
    label: r.label,
    options: [],
  }));
  const seen = new Set<string>();
  for (const model of connectionModels) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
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
): ScribeRung[] {
  return deriveScribeRungOptions(connectionModels)
    .filter((g) => g.options.length > 0)
    .map((g) => g.options[0]);
}
