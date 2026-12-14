import "server-only";

/**
 * The /models catalog. Read from the Vercel AI Gateway's public model list
 * SERVER-side (cached a day) instead of in the browser like the prototype:
 * no CORS, no per-visit request, and the page renders complete HTML. Falls
 * back to a hand-kept selection when the gateway can't be reached.
 */
export interface CatalogModel {
  id: string;
  name: string;
  /** Gateway type: language, embedding, image, video, transcription, … */
  type: string;
}

export interface Catalog {
  models: CatalogModel[];
  live: boolean;
}

const GATEWAY_MODELS_URL = "https://ai-gateway.vercel.sh/v1/models";
export const CATALOG_REVALIDATE_SECONDS = 86_400;

type FallbackEntry = string | readonly [string, string];

const FALLBACK: ReadonlyArray<readonly [string, readonly FallbackEntry[]]> = [
  ["anthropic", ["Claude Opus 5.5", "Claude Sonnet 5.5", "Claude Haiku 5.5", "Claude Fable 5.2", "Claude Fable 5.1", "Claude Sonnet 5", "Claude Haiku 4.5"]],
  ["openai", ["GPT-6.2 Sol", "GPT-6.2 Astra", "GPT-6.1 Sol", "GPT-6 Luna", ["text-embedding-3-small", "embedding"]]],
  ["google", ["Gemini 4 Argon", "Gemini 3.8 Flash", "Gemini 3.1 Pro Preview", "Gemini 2.5 Flash", "Gemini 2.5 Flash Lite", ["Nano Banana 3", "image"]]],
  ["spacexai", ["Grok 4.7", "Grok 4.5"]],
  ["deepseek", ["DeepSeek V4.1 Flash", "DeepSeek V4 Flash"]],
  ["zai", ["GLM 5.4", "GLM 5.3 Flash", "GLM 5.2"]],
  ["moonshotai", ["Kimi K3"]],
  ["alibaba", ["Qwen4 35B A3B"]],
  ["minimax", ["MiniMax M4"]],
  ["mistral", ["Magistral Medium", "Magistral Small", "Ministral 8B", "Pixtral Large", ["Codestral Embed", "embedding"]]],
  ["reflection", ["Beam 1.0"]],
  ["bytedance", [["Seedream 5.5", "image"], ["Seedance 2.5 Flash", "video"]]],
  ["microsoft", [["MAI Image 2.7", "image"], ["MAI Transcribe 2.5", "transcription"]]],
  ["meta", ["Llama 3 8B"]],
  ["recraft", [["Recraft V4.1", "image"]]],
];

export const FALLBACK_MODELS: CatalogModel[] = FALLBACK.flatMap(([provider, list]) =>
  list.map((entry) => {
    const [name, type] = typeof entry === "string" ? [entry, "language"] : entry;
    return { id: `${provider}/${name.toLowerCase().replace(/[^a-z0-9.]+/g, "-")}`, name, type };
  }),
);

/** Parse the gateway's `/v1/models` body (`{ data: [...] }`, or `models`). */
export function parseGatewayModels(body: unknown): CatalogModel[] {
  if (!body || typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  const list = Array.isArray(record.data) ? record.data : Array.isArray(record.models) ? record.models : [];
  const out: CatalogModel[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (typeof m.id !== "string" || !m.id.includes("/")) continue;
    out.push({
      id: m.id,
      name: typeof m.name === "string" && m.name ? m.name : (m.id.split("/").pop() ?? m.id),
      type: typeof m.type === "string" && m.type ? m.type : "language",
    });
  }
  return out;
}

export async function loadModelCatalog(): Promise<Catalog> {
  try {
    const res = await fetch(GATEWAY_MODELS_URL, {
      next: { revalidate: CATALOG_REVALIDATE_SECONDS },
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return { models: FALLBACK_MODELS, live: false };
    const models = parseGatewayModels(await res.json());
    return models.length ? { models, live: true } : { models: FALLBACK_MODELS, live: false };
  } catch {
    return { models: FALLBACK_MODELS, live: false };
  }
}
