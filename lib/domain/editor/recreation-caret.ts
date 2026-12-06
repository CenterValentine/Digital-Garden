// Keep the caret through an in-place editor recreation (#319).
//
// `MarkdownEditor` recreates its TipTap instance when the collaboration
// provider appears or disappears (`editorMode` is a `useEditor` dep). The solo
// cooldown and the visibility/inactivity sleep demote the provider routinely,
// so a reader mid-sentence would lose the caret and focus every time. The
// scroll half of #319 lives in viewport memory (`isCollapseClamp` + the
// `restoreKey` option); this is the caret half.
//
// THE IDENTITY RULE
// A snapshot is only ever restored into an editor bound to the SAME Y.Doc it
// was taken from. That is what separates "the provider slept" (same note, same
// Y.Doc — Path A: one ydoc per note for the runtime's life) from "the user
// switched notes" (`collaborationDocument` is also a `useEditor` dep, see the
// 2026-10-06 wrong-Y.Doc report). The Y.Doc is read off the editor's own
// Collaboration extension, never from component state: the render that delivers
// a new `collaborationDocument` still holds the OLD editor, so a value captured
// from props would tag the old note's caret with the new note's Y.Doc.

import type { Editor } from "@tiptap/core";

export type RecreationCaret = {
  /** The Y.Doc the destroyed editor was bound to (compared by identity). */
  ydoc: object;
  from: number;
  to: number;
};

/** ≈330ms at 60fps — the same patience as the viewport restore. */
export const MAX_CARET_RESTORE_FRAMES = 20;

/**
 * The Y.Doc this editor instance was created against, or null when it isn't
 * collaborative.
 */
export function boundCollaborationDocument(editor: Editor): object | null {
  const extension = editor.extensionManager.extensions.find(
    (ext) => ext.name === "collaboration"
  );
  const ydoc = (extension?.options as { document?: unknown } | undefined)?.document;
  return typeof ydoc === "object" && ydoc !== null ? ydoc : null;
}

/**
 * Snapshot to take as an editor is destroyed. Only a FOCUSED collaborative
 * editor is worth restoring: an unfocused caret is invisible, and the next click
 * places a new one anyway, so restoring it would just steal focus.
 */
export function captureRecreationCaret(
  ydoc: object | null,
  selection: { from: number; to: number },
  hadFocus: boolean
): RecreationCaret | null {
  if (!ydoc || !hadFocus) return null;
  return { ydoc, from: selection.from, to: selection.to };
}

/**
 * The selection to restore into a new editor, or null when the snapshot
 * belongs to a different Y.Doc (or there is none).
 */
export function resolveRecreationCaret(
  snapshot: RecreationCaret | null,
  ydoc: object | null
): { from: number; to: number } | null {
  if (!snapshot || !ydoc || snapshot.ydoc !== ydoc) return null;
  return { from: snapshot.from, to: snapshot.to };
}
