/**
 * The brand marks thinketh.is uses, from `simple-icons` (CC0, sideEffects:
 * false). Import from HERE, never from "simple-icons" directly: its index is
 * 5 MB and one import site keeps the build parsing it once.
 *
 * OpenAI is absent upstream (trademark removal), so its places use the
 * lettered fallback box instead.
 */
import {
  siAlibabacloud,
  siAnthropic,
  siBytedance,
  siClaude,
  siElevenlabs,
  siGithub,
  siGooglegemini,
  siMeta,
  siMistralai,
  siNvidia,
  siOllama,
  siPerplexity,
  siVercel,
} from "simple-icons";
import type { SimpleIconData } from "./BrandIcon";

export const ICON_GITHUB: SimpleIconData = siGithub;
export const ICON_OLLAMA: SimpleIconData = siOllama;
export const ICON_CLAUDE: SimpleIconData = siClaude;
export const ICON_GEMINI: SimpleIconData = siGooglegemini;

/** Provider id (as the AI gateway names it) → mark, for the models catalog. */
export const PROVIDER_ICONS: Readonly<Record<string, SimpleIconData>> = {
  anthropic: siAnthropic,
  google: siGooglegemini,
  mistral: siMistralai,
  meta: siMeta,
  nvidia: siNvidia,
  perplexity: siPerplexity,
  alibaba: siAlibabacloud,
  bytedance: siBytedance,
  vercel: siVercel,
  elevenlabs: siElevenlabs,
};
