/**
 * Client-safe capability helpers.
 *
 * Lives separately from `router.ts` because router.ts imports
 * `server-only` (for the feature-route resolution path that hits
 * Prisma). The helpers here are pure functions over a model object
 * and can be imported by client components — specifically the
 * AIFeatureRoutingPage compatibility filter.
 */

import { PROVIDER_CATALOG } from "@/lib/domain/ai/providers/catalog";

/**
 * Infer capability flags from a model's id when the saved
 * `capabilities` array is missing or incomplete.
 *
 * Safety net for Connection entries saved before the fetcher's
 * catalog augmentation existed (or for entries the user added
 * manually via the "Model ID" input, which has no capability
 * field). Lets feature routing find them as compatible pairs without
 * forcing the user to re-add their models.
 *
 * Only adds capabilities — never removes — so explicit `capabilities`
 * on the model still win. Patterns are deliberately conservative; we
 * recognize widely-documented model id stems rather than every
 * variant.
 */
export function inferCapabilities(modelId: string): string[] {
  // Strip a namespace prefix so `openai/dall-e-3` matches the same
  // patterns as `dall-e-3`.
  const slash = modelId.indexOf("/");
  const bare = slash >= 0 ? modelId.slice(slash + 1) : modelId;
  const out: string[] = [];

  // Image generation models. Patterns cover canonical id stems across
  // providers and gateways:
  //   - DALL·E + GPT Image families (OpenAI direct + via gateway)
  //   - Imagen series (Google direct)
  //   - Google's image-output Gemini variants — Nano Banana
  //     (`gemini-2.5-flash-image`), Nano Banana Pro
  //     (`gemini-3-pro-image`), and preview channels — all end in
  //     `-image` or `-image-preview`. Caught by the suffix rule.
  //   - FLUX (BFL direct + via gateway, fal.ai, Together, Fireworks)
  //   - Recraft + Seedream (gateway only as of writing)
  //   - xAI's grok-imagine
  //   - Stable Diffusion / SDXL variants
  if (
    /^dall-e/i.test(bare) ||
    /^gpt-image/i.test(bare) ||
    /^imagen/i.test(bare) ||
    /-image(-preview)?$/i.test(bare) ||
    /\bflux\b/i.test(bare) ||
    /^recraft/i.test(bare) ||
    /^seedream/i.test(bare) ||
    /\bgrok-imagine\b/i.test(bare) ||
    /^stable-diffusion/i.test(bare) ||
    /^sdxl/i.test(bare)
  ) {
    out.push("image-generation");
  }

  // Text-to-speech (audio output) models:
  //   - OpenAI tts-1 / tts-1-hd / gpt-4o-mini-tts
  //   - ElevenLabs `eleven_*` model ids
  //   - Google Cloud TTS voice families (Neural2 / WaveNet / Chirp / Studio)
  //     and any id ending in `-tts`.
  if (
    /\btts\b/i.test(bare) ||
    /^eleven/i.test(bare) ||
    /-tts$/i.test(bare) ||
    /\b(wavenet|neural2|chirp|studio)\b/i.test(bare)
  ) {
    out.push("speech");
  }

  // Speech-to-text (transcription) models:
  //   - OpenAI whisper-1 / gpt-4o-transcribe
  //   - ElevenLabs Scribe
  if (
    /\bwhisper\b/i.test(bare) ||
    /transcribe/i.test(bare) ||
    /\bscribe\b/i.test(bare)
  ) {
    out.push("transcription");
  }

  // Audio-understanding (audio input) models — models that can *hear* a sound
  // and reason about it (distinct from transcription, which returns words).
  // Inference is deliberately weak here: "can this model hear?" is hard to read
  // from an id, so prefer the connection's explicit `capabilities`. We only
  // flag the well-known audio-capable multimodal stems.
  if (
    /gpt-4o.*audio/i.test(bare) ||
    /^gemini-(1\.5|2|2\.5|3)/i.test(bare)
  ) {
    out.push("audio-input");
  }

  return out;
}

/**
 * Capability aliases. The model catalog/fetcher and the feature
 * registry speak the `CapabilityFlag` token `"image"` ("image
 * output"); id inference (above) emits the more descriptive
 * `"image-generation"`. They name the SAME capability — collapse the
 * alias to the registry's canonical token so a feature requiring
 * `"image"` matches an id-inferred image model, and the AIConnections
 * badge filter, the feature-routing compatible-pairs filter, and the
 * server route resolver all agree. Add future synonym pairs here, not
 * at each call site.
 */
export const CAPABILITY_ALIASES: Record<string, string> = {
  "image-generation": "image",
  "text-to-speech": "speech",
  tts: "speech",
  "speech-to-text": "transcription",
  stt: "transcription",
  "audio-output": "speech",
};

/**
 * The one token `effectiveCapabilities` emits that no saved row, id
 * inference, or catalog `capabilities` array carries: it comes from the
 * catalog's `reasoning` posture (SCRIBE-PLAN P6). Named so the drift gate
 * can assert the registry's `CapabilityFlag` union still declares it.
 */
export const REASONING_CAPABILITY = "reasoning";

/** Canonical form of a capability token (collapses known aliases). */
export function normalizeCapability(cap: string): string {
  return CAPABILITY_ALIASES[cap] ?? cap;
}

/**
 * The PROVIDER_CATALOG's capability flags by bare model id (union across
 * providers when the same id appears via a gateway and directly). The
 * catalog is load-bearing: a fetched Connection row persists with the
 * generic `["text","streaming"]` default (the /models endpoints report no
 * capabilities), which silently disqualified catalog-known models from
 * every `tools`-requiring role slot — owner report 2026-09-04: DeepSeek
 * missing from Scout/Analyst/Coder dropdowns while its catalog entry says
 * `["text","tools","streaming"]`. Merging at READ time heals every
 * already-saved row with no migration.
 */
let catalogCapsById: Map<string, Set<string>> | null = null;
function catalogCapabilities(bareId: string): Set<string> | undefined {
  if (!catalogCapsById) {
    catalogCapsById = new Map();
    for (const provider of PROVIDER_CATALOG) {
      for (const m of provider.models) {
        const key = m.id.toLowerCase();
        const set = catalogCapsById.get(key) ?? new Set<string>();
        for (const c of m.capabilities ?? []) set.add(normalizeCapability(c));
        // Fourth source (SCRIBE-PLAN P6): the catalog's reasoning posture
        // is model metadata, not a `capabilities` member — `ModelMeta.reasoning`
        // ("auto" | "enabled") is what the chat route's buildProviderOptions
        // keys thinking config off. Emit it here so a feature can REQUIRE
        // reasoning (the `scribe` spec) instead of only preferring it.
        if (m.reasoning) set.add(REASONING_CAPABILITY);
        catalogCapsById.set(key, set);
      }
    }
  }
  return catalogCapsById.get(bareId.toLowerCase());
}

/**
 * Effective capability set for a saved model: union of the explicit
 * `capabilities` array (catalog/fetcher-derived), any flags inferred
 * from the model id, the PROVIDER_CATALOG entry for the bare id, and
 * `"reasoning"` when that catalog entry declares a reasoning posture —
 * each normalized to its canonical token. Use this anywhere a
 * feature-routing filter wants to know what a model can do. Because
 * tokens are normalized, an id-inferred image model
 * (`"image-generation"`) satisfies a feature requiring `"image"`.
 * Additive only: a saved row's explicit flags are never removed.
 */
export function effectiveCapabilities(
  model: { id: string; capabilities?: string[] },
): Set<string> {
  const have = new Set<string>();
  for (const c of model.capabilities ?? []) have.add(normalizeCapability(c));
  for (const inferred of inferCapabilities(model.id)) {
    have.add(normalizeCapability(inferred));
  }
  const slash = model.id.indexOf("/");
  const bare = slash >= 0 ? model.id.slice(slash + 1) : model.id;
  for (const c of catalogCapabilities(bare) ?? []) have.add(c);
  return have;
}
