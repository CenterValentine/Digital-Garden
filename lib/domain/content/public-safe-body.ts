/**
 * The ONE place a note body is made safe for a reader who is not its author
 * (published pages, and every Markdown/AI-readable copy of them).
 *
 *   stripPrivateContent   commented-out prose never leaves the author's hands
 *   stripCommentMarks     the published page shows the passage, never the discussion
 *   publicSafeNoteWindows a Note Window keeps only its title (its target ids are the author's)
 *
 * The HTML render (components/public/TipTapContent.tsx) and the Markdown
 * alternates (lib/domain/publishing/agent-readable.ts) both call this, so a new
 * egress rule is added once and reaches both. `pnpm private:content:check`
 * pins that each of them still does.
 */
import type { JSONContent } from "@tiptap/core";
import { stripPrivateContent } from "@/lib/domain/content/private-content";
import { stripCommentMarks } from "@/lib/domain/content/comments";
import { publicSafeNoteWindows } from "@/lib/domain/editor/extensions/blocks/note-window";

export function publicSafeBody(bodyJson: JSONContent): JSONContent {
  return publicSafeNoteWindows(stripCommentMarks(stripPrivateContent(bodyJson)));
}
