/**
 * Does this tab drag mean "copy" rather than "move"? (owner report, 2026-12-18:
 * ⌥-drag onto a workspace moved the tab instead of duplicating it.)
 *
 * Three signals, because none is reliable alone:
 *   - `altKey` on the drag event: absent or stale in some Chromium/macOS drags.
 *   - a window-level Alt tracker: catches ⌥ held before and through the drag.
 *   - the browser's own `dropEffect`, which it initializes to "copy" when the OS
 *     modifier for copy is down (⌥ on macOS, Ctrl on Windows) and the drag
 *     allows copy. A handler that overwrites it must read it FIRST.
 *
 * Any one of them is enough. Pure, so `pnpm tab-selection:check` runs every combination.
 */
export interface DropIntentSignals {
  altKey?: boolean;
  /** The shared window-level Alt tracker (`isAltHeld`). */
  altHeld?: boolean;
  /** `dataTransfer.dropEffect` as the browser set it, before this handler writes it. */
  dropEffect?: string | null;
}

export function dropWantsCopy({ altKey, altHeld, dropEffect }: DropIntentSignals): boolean {
  return altKey === true || altHeld === true || dropEffect === "copy";
}
