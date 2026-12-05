import "server-only";

/**
 * Write a Finder `.dgnote` save into its note by the route the note's state requires — the
 * same rule as writeNoteContent (write-note-content.ts), with the merge placed where it is
 * safe:
 *
 *   no collaborative copy → the payload is the only copy: merge against it here and write it;
 *   a collaborative copy  → merge INSIDE the collaboration server's transaction, against the
 *                           live document (`finderMerge` on /internal/apply). Merging against
 *                           the payload would undo whatever an open editor typed in the
 *                           seconds before its debounced store. If the live document can't be
 *                           reached, the save is kept as a copy — never written to a payload
 *                           the live document would overwrite.
 */

import type { JSONContent } from "@tiptap/core";
import { prisma } from "@/lib/database/client";
import { internalApplyUrl, NoteEditRefused, writeNoteContent } from "@/lib/domain/content/write-note-content";
import { mergeFinderNote } from "./note-merge";
import { finderNoteCodec } from "./note-merge-codec";

export interface FinderNoteWrite {
  /** Why the save must be kept as a copy instead. */
  conflict?: string;
  /** The note now (after the merge), or unchanged. */
  after?: JSONContent;
  unchanged?: boolean;
}

const APPLY_TIMEOUT_MS = 8000;

export async function writeFinderNoteSave(input: {
  contentId: string;
  ownerId: string;
  current: JSONContent;
  edited: string;
  base: string | null;
}): Promise<FinderNoteWrite> {
  const collabDoc = await prisma.collaborationDocument.findUnique({
    where: { contentId: input.contentId },
    select: { contentId: true },
  });

  if (!collabDoc) {
    const merge = mergeFinderNote({ current: input.current, edited: input.edited, base: input.base }, finderNoteCodec);
    if (merge.conflict) return { conflict: merge.conflict };
    if (!merge.changed || !merge.merged) return { unchanged: true, after: input.current };
    try {
      await writeNoteContent({ contentId: input.contentId, ownerId: input.ownerId, mode: "replace", content: merge.merged });
    } catch (error) {
      if (error instanceof NoteEditRefused) return { conflict: "the save would delete most of the note" };
      throw error;
    }
    return { after: merge.merged };
  }

  const url = internalApplyUrl();
  if (!url) return { conflict: "the note is open for live editing and the collaboration server isn't configured" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), APPLY_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", "x-dg-collab-write": process.env.COLLABORATION_WRITE_SECRET ?? "" },
      body: JSON.stringify({
        contentId: input.contentId,
        mode: "replace",
        content: { type: "doc", content: [] }, // ignored: the merge builds it from the live document
        expectedOwnerId: input.ownerId,
        finderMerge: { edited: input.edited, base: input.base },
      }),
    });
    const body = (await response.json().catch(() => null)) as
      | { ok?: boolean; refused?: string; error?: string; unchanged?: boolean; after?: JSONContent }
      | null;
    if (response.status === 409 && body?.refused === "finder-conflict") return { conflict: body.error ?? "the note changed in the same place" };
    if (response.status === 409 && body?.refused === "shrink") return { conflict: "the save would delete most of the note" };
    if (!response.ok || !body?.ok) return { conflict: `the live note couldn't be reached (${response.status})` };
    if (body.unchanged) return { unchanged: true };
    return { after: body.after };
  } catch {
    return { conflict: "the live note couldn't be reached" };
  } finally {
    clearTimeout(timer);
  }
}
