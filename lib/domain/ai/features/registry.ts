/**
 * Feature Registry — Session 3.6.
 *
 * Every AI-consuming feature in the app declares itself here with its
 * required capabilities, a default suggestion (fallback when no user
 * route is configured), and human-readable metadata. The settings UI
 * reads from this registry to render the Feature Routing page; the
 * router uses it to filter connection+model pairs to compatible ones.
 *
 * Adding a feature: append an entry below. Future sessions (image-gen,
 * flashcard-mcp, agents, extensions) register here without touching
 * the router or the fallback wrapper.
 */

export type CapabilityFlag =
  | "text"          // basic text generation (universal)
  | "streaming"     // token-by-token streaming
  | "tools"         // function/tool calling
  | "vision"        // image input
  | "image"         // image output
  | "speech"        // speech output (text-to-speech)
  | "audio-input"   // audio understanding (model can hear non-speech sound)
  | "transcription" // speech-to-text (returns words of speech)
  | "reasoning"     // extended thinking surface
  | "low-cost"      // prefer cheap/fast models (soft preference)
  | "embedding";    // embedding generation (future)

export interface FeatureSpec {
  /** Stable id used as AIFeatureRoute.featureId. */
  id: string;
  /** Display label in the Feature Routing settings page. */
  label: string;
  /** Description shown beneath the label. */
  description: string;
  /** Capabilities a connection+model pair must satisfy to serve this feature. */
  requiredCapabilities: CapabilityFlag[];
  /** Capabilities that improve the feature but aren't required. */
  preferredCapabilities?: CapabilityFlag[];
  /**
   * Default suggestion when the user hasn't configured a route. The
   * router resolves this against the user's connections (matching by
   * preset id + model id) — if no match, the feature is unavailable
   * for that user until they configure it explicitly.
   */
  defaultSuggestion?: {
    presetId: string;
    modelId: string;
  };
  /**
   * Optional deep-link to the surface-owned settings page for this feature.
   * Feature Routing owns MODEL choice; behavior/defaults (e.g. Studio
   * artifact defaults) live with the owning extension — this link bridges
   * the two so neither page duplicates the other's concern.
   */
  settingsHref?: {
    label: string;
    href: string;
  };
  /**
   * Minimum context window (tokens) a model must advertise to serve this
   * feature (AI 3.4 — used by the `role-archivist` corpus role). Enforced in
   * the router alongside `requiredCapabilities`. Omitted = no floor.
   */
  minContextWindow?: number;
  /**
   * Connection presets (template ids, e.g. `"vercel-gateway"`) this feature
   * may be served through — SCRIBE-PLAN P6 "gateway-only". Enforced in every
   * tier of `resolveFeatureRoute` (a user route on another connection is
   * skipped, the registry default must match, last-resort auto-bind walks
   * only allowed connections) and in the Feature Routing page, which offers
   * only these connections. Omitted = any connection (today's behavior for
   * every other feature).
   */
  allowedPresetIds?: string[];
}

export const FEATURE_REGISTRY: FeatureSpec[] = [
  {
    id: "chat",
    label: "Chat",
    description:
      "Per-conversation override via the picker takes precedence; this is the default for newly-created chats.",
    requiredCapabilities: ["text", "streaming"],
    preferredCapabilities: ["tools", "vision"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-sonnet-4",
    },
  },
  {
    // Scribe (SCRIBE-PLAN P6): the top-level locate/land/delegate chat.
    // Reasoning-only and gateway-only — it runs on reasoning models through
    // the user's Vercel AI Gateway connection, never a direct vendor key.
    // `reasoning` is REQUIRED here (the first feature to do so): the
    // catalog's `ModelMeta.reasoning` posture is emitted by
    // `effectiveCapabilities`. The Scribe composer offers a fixed ladder
    // (Quick / Standard / Deep by catalog costTier — `lib/domain/ai/scribe/
    // rungs.ts`) rather than the full picker; this route is the default rung.
    id: "scribe",
    label: "Scribe",
    description:
      "The top-level locate/land/delegate chat. Runs through your Vercel AI Gateway connection; the composer's Quick / Standard / Deep ladder derives from that connection's models — automatically from the catalog, or as assigned under Scribe models below.",
    requiredCapabilities: ["text", "tools", "reasoning"],
    allowedPresetIds: ["vercel-gateway"],
    minContextWindow: 128_000,
    defaultSuggestion: {
      presetId: "vercel-gateway",
      modelId: "anthropic/claude-sonnet-4",
    },
    settingsHref: {
      label: "Manage connections",
      href: "/settings/ai/connections",
    },
  },
  {
    // Powers the standalone "+ AI → Image Generation" surface. The chat
    // tool `generate_image` has its own per-tool override (Settings → AI
    // → AI Tools); when the override is unset the tool falls through to
    // its AI-supplied args. The feature route below is the default the
    // standalone surface uses when the user doesn't explicitly choose a
    // provider/model.
    id: "image-generation",
    label: "Image Generation",
    description:
      "Default provider for the standalone Image Generation surface (+ AI menu). Per-tool overrides in AI Tools take precedence when the chat AI invokes `generate_image`.",
    requiredCapabilities: ["image"],
    defaultSuggestion: {
      presetId: "openai",
      modelId: "dall-e-3",
    },
  },
  {
    // Default provider for the `generate_speech` chat tool and flashcard
    // pronunciation. Like image-generation, the tool has its own per-tool
    // override (Settings → AI → AI Tools); this feature route is the default
    // when that override is unset.
    id: "text-to-speech",
    label: "Text-to-Speech",
    description:
      "Default provider for speech generation (the `generate_speech` chat tool and flashcard pronunciation). Per-tool overrides in AI Tools take precedence.",
    requiredCapabilities: ["speech"],
    defaultSuggestion: {
      presetId: "openai",
      modelId: "tts-1",
    },
  },
  {
    // Default provider for speech-to-text: transcribing uploaded audio files
    // and (optionally) editor dictation. Auto-binds to the first
    // transcription-capable connection when unset.
    id: "speech-to-text",
    label: "Speech-to-Text",
    description:
      "Default provider for transcription (transcribe an uploaded audio file into a note). Seed an OpenAI connection with a `whisper-1` or `gpt-4o-transcribe` model.",
    requiredCapabilities: ["transcription"],
    defaultSuggestion: {
      presetId: "openai",
      modelId: "whisper-1",
    },
  },
  {
    // Paste an image's text with AI (⌥⌘V / Ctrl+Alt+V) — OCR-PASTE-PLAN D13.
    // The on-device engine stays the default (⇧⌘V); this is the opt-in path
    // for what it cannot do: wrapped table cells, icons vs text, handwriting,
    // stylised fonts. Unrouted = registry default, else the first
    // vision-capable model the user has connected.
    id: "image-text",
    label: "Read Text in Images (AI)",
    description:
      "Model that reads an image's text when you paste with ⌥⌘V (Ctrl+Alt+V). Tables come back as tables and icons are ignored. The image is sent to this provider; ⇧⌘V stays on your device.",
    requiredCapabilities: ["vision"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
    settingsHref: {
      label: "Text recognition settings",
      href: "/settings/files",
    },
  },
  {
    // Extraction subagent (v3.1 R5, context discipline): condenses
    // oversized tool results (web page reads) with a cheap model BEFORE
    // they enter chat context. Unrouted = graceful skip (raw truncation,
    // today's behavior).
    id: "tool-result-extraction",
    label: "Tool Result Extraction",
    description:
      "Cheap-model pass that extracts the task-relevant parts of oversized web page reads before they enter chat context. Leave unrouted to keep plain truncation.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
  },
  {
    id: "follow-ups",
    label: "Suggested Follow-ups",
    description:
      "Generates 2–3 follow-up prompt suggestions after each assistant reply. Cheap fast models work well here.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
  },
  {
    id: "chat-title-generation",
    label: "Chat Title Generation",
    description:
      "Auto-titles new conversations from the first exchange. Runs once per conversation; low-cost models preferred.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
  },
  {
    id: "research-ask",
    label: "Research Ask Mode",
    description:
      "Answers a research question in the reader's Research tab: plans searches, reads the best sources and writes a short cited brief into your tree. A capable model works best; it runs only when you ask.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["reasoning"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-sonnet-4",
    },
  },
  {
    id: "research-screen",
    label: "Research Screening",
    description:
      "Marks Research results include / exclude / maybe against your criteria, from titles and abstracts — the first pass of a review. Low-cost models work well.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
  },
  {
    id: "research-query",
    label: "Research Search Assistant",
    description:
      "Turns a plain-English description into Research filters (scope + fielded query) in the reader's Research tab. Runs only when you ask; low-cost models work well.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
  },
  {
    id: "live-demo-assistant",
    label: "Live Demo Assistant",
    description:
      "Answers visitors who chat with a Live Demo's assistant (an \"ai\" action in the demo's garden.actions.json). Spends this connection within each demo's daily budget and the global one in Admin → Live Demos; replies stream, so pick a model that streams.",
    requiredCapabilities: ["text", "streaming", "tools"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
  },
  {
    id: "folder-assistant",
    label: "Folder Assistant",
    description:
      "Places files into folders from a natural-language description (file-tree right-click → Move → Folder assistant). Returns a structured decision; capable low-cost models work well.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
  },
  {
    id: "studio-metadata",
    label: "Studio Context Generation",
    description:
      "Generates the per-note Context doc (summary, structure, role proposal) that grounds Folder Studio chat and tools. Runs per node on demand; low-cost models preferred.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      // claude-haiku-3-5 retired 2026-02-19; 4.5 is the current cheap tier.
      modelId: "claude-haiku-4-5",
    },
    settingsHref: {
      label: "Configure Studio defaults",
      href: "/settings/extensions/studio",
    },
  },
  {
    // Signals tier of the AI-context engine (FOLDER-CONTEXT-CAPSULE-PLAN →
    // D9/D10): gaps/misalignment generation for ENHANCED-mode nodes. STANDARD
    // and below share the studio-metadata route. Unconfigured → the engine
    // falls back to studio-metadata's model rather than silently skipping
    // signals (sweep B6).
    id: "ai-context-enhanced",
    label: "AI Context — Enhanced Signals",
    description:
      "Generates the Signals section (gaps, ambiguities, directive misalignment) for folders and files set to Enhanced context mode. Negative-space reasoning — a mid-tier model pays off here; standard summaries stay on the Studio Context route.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
    // Deliberately no settingsHref: this route card IS the enhanced tier's
    // whole config (owner call 2026-08-06 — enhanced gets its own config,
    // not a pointer into Studio defaults).
  },
  {
    // AI row digests (AI-BULK-ROW-READING-PLAN §5): one line per database
    // row, batched 20 per call under the auto-context daily cap. Unconfigured
    // → falls back to studio-metadata's model (same stance as enhanced).
    id: "row-digest",
    label: "Row Digests",
    description:
      "Writes the one-line AI digest of each row in databases that opt in (schema rail → AI digests), refreshed in the background when rows change. Cheap, batched; a low-cost model is right here.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-haiku-4-5",
    },
  },
  {
    id: "studio-generation",
    label: "Studio Artifact Generation",
    description:
      "Powers Folder Studio background jobs (infographics, audio scripts, slide outlines). Artifact quality tracks model capability — prefer a strong model.",
    requiredCapabilities: ["text"],
    defaultSuggestion: {
      presetId: "anthropic",
      modelId: "claude-sonnet-4",
    },
    settingsHref: {
      label: "Configure Studio defaults",
      href: "/settings/extensions/studio",
    },
  },

  // ── Playbook model roles (AI 3.4) ──────────────────────────────────────
  // Capability-contracted slots a playbook phase can request via `model: <role>`.
  // Users map each to their own ordered (connection, model) backups in the same
  // Feature Routing page (rows render automatically from this registry). The
  // `defaultSuggestion`s use catalog-present models so resolution succeeds
  // out-of-box before any mapping. NOTE: `reasoning` stays `preferred`, not
  // `required`, for the roles. `effectiveCapabilities` now emits `reasoning`
  // from the catalog's `ModelMeta.reasoning` posture (SCRIBE-PLAN P6 — the
  // `scribe` spec requires it), but a role must keep accepting the user's
  // non-reasoning mappings: requiring it would silently empty a role's ladder
  // for every direct-vendor connection without a tagged model. Pinned by
  // `model-routing:check`.
  {
    id: "role-scout",
    label: "Charter role · Scout",
    description:
      "Charter phases tagged `model: scout` — fast, low-cost research/gather/search work.",
    requiredCapabilities: ["text", "tools"],
    preferredCapabilities: ["low-cost"],
    defaultSuggestion: { presetId: "anthropic", modelId: "claude-haiku-4-5" },
  },
  {
    id: "role-analyst",
    label: "Charter role · Analyst",
    description:
      "Charter phases tagged `model: analyst` — weighing tradeoffs, deciding, planning.",
    requiredCapabilities: ["text", "tools"],
    preferredCapabilities: ["reasoning"],
    // Suggestion ids MUST exist in the preset template's defaultModels
    // (review fix: o3-mini is not in the direct OpenAI template, so the
    // old suggestion could never match and silently fell to auto-bind).
    // model-routing:check now pins every suggestion against templates.
    defaultSuggestion: { presetId: "openai", modelId: "gpt-4o" },
  },
  {
    id: "role-writer",
    label: "Charter role · Writer",
    description:
      "Charter phases tagged `model: writer` — drafting and composing prose.",
    requiredCapabilities: ["text", "streaming"],
    defaultSuggestion: { presetId: "anthropic", modelId: "claude-sonnet-4" },
  },
  {
    id: "role-coder",
    label: "Charter role · Coder",
    description:
      "Charter phases tagged `model: coder` — implementing and scripting.",
    requiredCapabilities: ["text", "tools"],
    defaultSuggestion: { presetId: "mistral", modelId: "codestral-latest" },
  },
  {
    id: "role-reviewer",
    label: "Charter role · Reviewer",
    description:
      "Charter phases tagged `model: reviewer` — adversarial critique and verification.",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["reasoning"],
    defaultSuggestion: { presetId: "anthropic", modelId: "claude-opus-4" },
  },
  {
    id: "role-archivist",
    label: "Charter role · Archivist",
    description:
      "Charter phases tagged `model: archivist` — digesting a large corpus (long context).",
    requiredCapabilities: ["text"],
    preferredCapabilities: ["low-cost"],
    minContextWindow: 200_000,
    defaultSuggestion: { presetId: "google", modelId: "gemini-2.5-pro" },
  },
];

export const FEATURE_BY_ID: Record<string, FeatureSpec> = Object.fromEntries(
  FEATURE_REGISTRY.map((f) => [f.id, f]),
);

export function lookupFeature(featureId: string): FeatureSpec | null {
  return FEATURE_BY_ID[featureId] ?? null;
}

/** Capability set ordering — for stable UI rendering. */
export const CAPABILITY_DISPLAY: CapabilityFlag[] = [
  "text",
  "streaming",
  "tools",
  "vision",
  "image",
  "speech",
  "audio-input",
  "transcription",
  "reasoning",
  "low-cost",
  "embedding",
];
