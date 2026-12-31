/**
 * Whether plain text may replace a card side. The AI writes text only, so a side
 * holding anything text can't carry (images, audio, lists, code) or a private
 * passage the AI never saw must be left to the editor, not overwritten.
 */

import { stripPrivateContent } from "@/lib/domain/content/private-content";
import { isTiptapDoc } from "./content";

const TEXT_NODES = new Set(["doc", "paragraph", "text", "hardBreak"]);

function onlyText(node: unknown): boolean {
  const { type, content } = (node ?? {}) as { type?: unknown; content?: unknown };
  if (typeof type !== "string" || !TEXT_NODES.has(type)) return false;
  return !Array.isArray(content) || content.every(onlyText);
}

/** Why this side can't be replaced by text, or null when it can. */
export function textReplaceRefusal(side: unknown): string | null {
  if (!isTiptapDoc(side)) return null;
  if (JSON.stringify(stripPrivateContent(side)) !== JSON.stringify(side)) {
    return "holds a private passage that only its author sees";
  }
  return onlyText(side) ? null : "holds more than plain text (such as an image, audio, a list or code)";
}

/** A side's words as written: line breaks kept, unlike the one-line summary. */
export function sideText(side: unknown): string {
  const { type, text, content } = (side ?? {}) as { type?: unknown; text?: unknown; content?: unknown };
  if (type === "hardBreak") return "\n";
  if (typeof text === "string") return text;
  if (!Array.isArray(content)) return "";
  return content.map(sideText).join(type === "doc" ? "\n" : "").trim();
}
