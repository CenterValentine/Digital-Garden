/**
 * Editor-recreation gate (#319).
 *
 * The note editor is recreated IN PLACE whenever the collaboration provider
 * sleeps or wakes. Two invariants keep that invisible to the reader, and
 * neither is visible to tsc or eslint:
 *
 * 1. THE CLAMP IS NOT A READER SCROLL. Rebuilding the editor collapses the
 *    scroller and the browser clamps scrollTop, firing a real scroll event.
 *    `isCollapseClamp` must recognise exactly that signature, so viewport
 *    memory never records it, while still recording every genuine scroll
 *    (including scrolling back to the top). Get it wrong one way and #319
 *    returns; the other way and the reader's real position stops being saved.
 *
 * 2. THE CARET NEVER CROSSES Y.DOCS. A caret snapshot restores only into an
 *    editor bound to the same Y.Doc, read off the editor's own Collaboration
 *    extension. A note switch also recreates the editor; restoring there would
 *    drop the caret at an arbitrary offset of a different note.
 *
 * Run: pnpm editor-recreation:check
 */
import type { Editor } from "@tiptap/core";
import {
  isCollapseClamp,
  resolveRestoreOffset,
} from "@/lib/domain/content/viewport-memory";
import {
  boundCollaborationDocument,
  captureRecreationCaret,
  resolveRecreationCaret,
} from "@/lib/domain/editor/recreation-caret";

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}

// ── 1. Clamp signature ──────────────────────────────────────────────────────
// Reader was 2400px down a long note; the viewport is 800px tall.
const SAVED = 2400;
const VIEWPORT = 800;

check(
  isCollapseClamp(SAVED, 0, VIEWPORT, VIEWPORT),
  "editor torn down (content collapsed to nothing): the clamp to 0 is not recorded"
);
check(
  isCollapseClamp(SAVED, 400, 1200, VIEWPORT),
  "partially rebuilt (max scroll 400 < saved): pinned at max is a clamp"
);
check(
  !isCollapseClamp(SAVED, 0, 6000, VIEWPORT),
  "reader scrolled back to the top of the full note: recorded"
);
check(
  !isCollapseClamp(SAVED, 1800, 6000, VIEWPORT),
  "reader scrolled up mid-document: recorded"
);
check(
  !isCollapseClamp(SAVED, 300, 1200, VIEWPORT),
  "content shorter but reader NOT pinned at the end: a real scroll, recorded"
);
check(
  !isCollapseClamp(undefined, 0, VIEWPORT, VIEWPORT),
  "nothing remembered yet: nothing to protect, record"
);
check(
  !isCollapseClamp(0, 0, VIEWPORT, VIEWPORT),
  "remembered top: nothing to protect, record"
);

// Round trip: the protected offset restores exactly once the Y.Doc renders.
check(
  resolveRestoreOffset(SAVED, 6000, VIEWPORT) === SAVED,
  "after the rebuild the held offset restores exactly"
);
check(
  resolveRestoreOffset(SAVED, VIEWPORT, VIEWPORT) === null,
  "before content arrives the restore waits (null → retry next frame)"
);

// ── 2. Caret identity ───────────────────────────────────────────────────────
const noteA = { name: "ydoc-A" };
const noteB = { name: "ydoc-B" };

function fakeEditor(collaborationDocument: object | null): Editor {
  const extensions = [
    { name: "starterKit", options: {} },
    ...(collaborationDocument
      ? [{ name: "collaboration", options: { document: collaborationDocument, field: "default" } }]
      : []),
  ];
  return { extensionManager: { extensions } } as unknown as Editor;
}

check(
  boundCollaborationDocument(fakeEditor(noteA)) === noteA,
  "bound Y.Doc is read off the Collaboration extension"
);
check(
  boundCollaborationDocument(fakeEditor(null)) === null,
  "a plain (non-collaborative) editor has no bound Y.Doc"
);

const focused = captureRecreationCaret(noteA, { from: 120, to: 134 }, true);
check(focused !== null, "a focused collaborative editor is snapshotted");
check(
  captureRecreationCaret(noteA, { from: 120, to: 134 }, false) === null,
  "an unfocused editor is not snapshotted (restoring would steal focus)"
);
check(
  captureRecreationCaret(null, { from: 120, to: 134 }, true) === null,
  "a plain editor is not snapshotted"
);

const sameNote = resolveRecreationCaret(focused, noteA);
check(
  sameNote?.from === 120 && sameNote?.to === 134,
  "provider sleep/wake (same Y.Doc): the caret restores exactly"
);
check(
  resolveRecreationCaret(focused, noteB) === null,
  "note switch (different Y.Doc): the caret is NOT carried across"
);
check(
  resolveRecreationCaret(focused, null) === null,
  "recreated as a plain editor: nothing restored"
);
check(resolveRecreationCaret(null, noteA) === null, "no snapshot: nothing restored");

if (failures > 0) {
  console.error(`\neditor-recreation:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("editor-recreation:check — clamp signature and caret identity hold");
