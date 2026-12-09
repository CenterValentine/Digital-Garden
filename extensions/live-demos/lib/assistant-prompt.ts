/**
 * The demo assistant's charter render (L5).
 *
 * Split from ./assistant.ts because the markdown converter loads TipTap's
 * server extensions (heavy, and unloadable under tsx — so gates pin this by
 * source and test `stripPrivateContent` directly). `renderCharterForAssistant` is a
 * private-content egress seam (`pnpm private:content:check`): the charter
 * note reaches a model that a stranger is talking to.
 *
 * Pure: no Prisma, no server-only.
 */

import type { JSONContent } from "@tiptap/core";
import { stripPrivateContent } from "@/lib/domain/content/private-content";
import { stripCommentMarks } from "@/lib/domain/content/comments";
import { tiptapToMarkdown } from "@/lib/domain/content/markdown";
import { DEMO_ASSISTANT_LIMITS } from "./assistant";

/** The charter as the model reads it: markdown, private prose and comment anchors removed. */
export function renderCharterForAssistant(tiptapJson: JSONContent): string {
  const text = tiptapToMarkdown(stripCommentMarks(stripPrivateContent(tiptapJson))).trim();
  return text.length > DEMO_ASSISTANT_LIMITS.charterChars ? `${text.slice(0, DEMO_ASSISTANT_LIMITS.charterChars)}\n\n[…the rest of the charter was cut]` : text;
}
