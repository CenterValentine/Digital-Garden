/**
 * One chat-editor save against a live Y.Doc. Runs in the collaboration server, inside
 * its transaction; `saveToPayload` in server.ts is the same decision for a note with no live copy.
 */

import type { JSONContent } from "@tiptap/core";
import type * as Y from "yjs";
import { hasMeaningfulTipTapContent } from "@/lib/domain/collaboration/content-safety";
import { applyNoteEdit, readNoteDocument } from "@/lib/domain/collaboration/note-edit-ops";
import type { BlockSplice } from "./merge";
import { planEditorSave, settleEditorSave, type EditorSavePlan, type EditorSaveStatus, type Originals } from "./seal";

export interface EditorApplyRequest {
  /** This note's own key (server.ts derives it); never the master secret. */
  key: string;
  change: BlockSplice & { base: string };
  earlier?: Originals;
}

export interface EditorApplyResult extends Omit<EditorSavePlan, "status" | "target"> {
  /** `cannot-empty`: the live copy's store refuses a blank note, so nothing was changed. */
  status: EditorSaveStatus | "cannot-empty";
  revision?: string;
  corrected?: JSONContent[];
  /** The note before the save, for the recovery copy. */
  before?: JSONContent;
  /** The note as it is now: after a save, or when the save was refused as stale. */
  current?: JSONContent;
}

export function applyEditorChange(ydoc: Y.Doc, request: EditorApplyRequest): EditorApplyResult {
  const before = readNoteDocument(ydoc);
  const { target, ...plan } = planEditorSave(before, request.change, request.key, request.earlier);
  if (plan.status !== "saved" || !target) return { ...plan, current: before };
  if (hasMeaningfulTipTapContent(before) && !hasMeaningfulTipTapContent(target)) {
    return { status: "cannot-empty", current: before };
  }
  // The person's own edit: the shrink guard is for a model resending a fragment.
  applyNoteEdit(ydoc, { mode: "replace", content: target, destructiveApproved: true });
  // Read back rather than trusted: Y.js has its own idea of a default attribute.
  const current = readNoteDocument(ydoc);
  return { ...plan, status: "saved", ...settleEditorSave(current, request.change, request.key), before, current };
}
