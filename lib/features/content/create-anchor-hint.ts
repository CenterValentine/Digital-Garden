/**
 * A one-shot hint from the file-tree context menu to the create handler:
 * "this Add was opened on <row>".
 *
 * The menu's Add items call `onCreate…(parentId)`. For a row that can't hold
 * content, that parent is the row's own parent, and the row itself (where the
 * new item should land beside — create-target.ts `resolveCreateAnchor`) is
 * lost. The menu can't pass the row instead: the dialog-based items (upload,
 * link, shortcut) take the parent id as-is. So it leaves the row here around
 * the call; the create handler takes it as its first synchronous step, and
 * the menu clears it the moment the call returns, so a hint never outlives
 * the click that set it.
 */
let hint: string | null = null;

export function withCreateAnchorHint<A extends unknown[], R>(
  anchorId: string | null,
  fn: (...args: A) => R,
): (...args: A) => R {
  return (...args: A) => {
    hint = anchorId;
    try {
      return fn(...args);
    } finally {
      hint = null;
    }
  };
}

/** Take (and clear) the pending hint. */
export function takeCreateAnchorHint(): string | null {
  const taken = hint;
  hint = null;
  return taken;
}
