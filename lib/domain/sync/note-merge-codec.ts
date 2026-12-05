import "server-only";

/**
 * The production codec for the `.dgnote` merge: the very renderer Finder downloads
 * (render.ts — the private-content seam) and the converter every "new note from markdown"
 * uses, with wiki-link enrichment.
 */

import type { JSONContent } from "@tiptap/core";
import { markdownToTiptapResult } from "@/lib/domain/content/markdown";
import { linkifyWikiRefsInTiptap } from "@/lib/domain/editor/wiki-link-refs";
import type { NoteCodec } from "./note-merge";
import { renderNoteForFinder } from "./render";

export const finderNoteCodec: NoteCodec = {
  render: (doc: JSONContent) => renderNoteForFinder(doc),
  parse: (markdown: string) => linkifyWikiRefsInTiptap(markdownToTiptapResult(markdown).json),
};
