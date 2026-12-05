/**
 * The `.dgnote` merge codec for plain Node — the collaboration server (where the merge runs
 * inside the live document's transaction) and the `sync:merge:check` gate.
 *
 * Same serializer core as the Finder download (render.ts: strip private content → strip
 * comment marks → markdown), on the collaboration extension set with the Node-safe HTML
 * bridge, because the bundled server editor set can't load outside Next. The merge only
 * needs ONE codec applied to all three versions, so every block key is comparable.
 */

import { generateHTML, generateJSON } from "@tiptap/html/server";
import type { JSONContent } from "@tiptap/core";
import { getCollaborationServerExtensions } from "@/lib/domain/collaboration/extensions";
import { stripCommentMarks } from "@/lib/domain/content/comments";
import { markdownToTiptapRich, tiptapToMarkdownRich, type HtmlBridge } from "@/lib/domain/content/markdown-serialize";
import { stripPrivateContent } from "@/lib/domain/content/private-content";
import { linkifyWikiRefsInTiptap } from "@/lib/domain/editor/wiki-link-refs";
import type { NoteCodec } from "./note-merge";

let cached: NoteCodec | null = null;

export function nodeNoteCodec(): NoteCodec {
  if (cached) return cached;
  const extensions = getCollaborationServerExtensions();
  const bridge: HtmlBridge = {
    toHtml: (json, ext) => generateHTML(json, ext),
    toJson: (html, ext) => generateJSON(html, ext) as JSONContent,
  };
  cached = {
    render: (doc) => tiptapToMarkdownRich(stripCommentMarks(stripPrivateContent(doc)), extensions, bridge),
    parse: (markdown) => linkifyWikiRefsInTiptap(markdownToTiptapRich(markdown, extensions, bridge)),
  };
  return cached;
}
