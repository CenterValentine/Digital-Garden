// The pane's paint decisions — when `MainPanelContent` may draw a document and
// when it must hold the loading skeleton. Pure, so `pnpm pane:paint:check` can
// model-check them against every short sequence of switches, loads, saves and
// cache expiries (scripts/validate-pane-paint.ts).
//
// THE STATE THESE READ (all per pane, in MainPanelContent):
//   selectedId      the document the pane should show (its active tab)
//   contentTypeFor  which document the on-screen type/data facts describe;
//                   stamped by every apply of a payload (applyContentFacts)
//   warmAppliedFor  which document the RENDER-time warm paint last ran for.
//                   Never cleared when the pane leaves a document — it is a
//                   "don't paint twice" marker, not a statement about the
//                   screen. Treat it as stale by default.
//
// THE BUG THIS MODULE EXISTS TO PREVENT (2026-12-09): the render-time warm
// paint was gated on `warmAppliedFor !== selectedId` too. After A (warm) →
// B (cold, network load) → A, the marker still read "A" while the screen held
// B's facts: render skipped the paint, the effect skipped it (same marker),
// the revalidation declined (collaborative / unchanged hash), and the
// skeleton guard held forever.

/** Placeholder ids for an item still being created (see LeftSidebarContent). */
export function isTempContentId(id: string | null | undefined): boolean {
  return Boolean(id) && id!.startsWith("temp-");
}

/**
 * During render, should the pane look for a cached payload and paint it now
 * (before the first frame, so the editor is never unmounted for a skeleton)?
 *
 * Gate on whether the facts on screen describe ANOTHER document — never on
 * `warmAppliedFor`, which outlives the document it named.
 */
export function needsRenderWarmPaint(input: {
  selectedId: string | null;
  isPageTemplateTab: boolean;
  contentTypeFor: string | null;
  /**
   * Passed so the trap stays in plain sight: gating on this is exactly the
   * stuck-skeleton bug. `pnpm pane:paint:check` fails if it is consulted.
   */
  warmAppliedFor: string | null;
}): boolean {
  return Boolean(
    input.selectedId &&
      !input.isPageTemplateTab &&
      input.contentTypeFor !== input.selectedId
  );
}

/**
 * In the load effect, with a cached payload in hand: apply its facts, or has
 * the render-time paint already done it for this document? Re-applying hands
 * the editor a new content object for the same note and resets the caret, so
 * this one IS keyed on `warmAppliedFor` — safe because render-time painting
 * (above) always runs first whenever the screen holds another document.
 */
export function effectAppliesWarmFacts(input: {
  selectedId: string;
  warmAppliedFor: string | null;
}): boolean {
  return input.warmAppliedFor !== input.selectedId;
}

/** Must the pane show the loading skeleton instead of a viewer? */
export function showsLoadingSkeleton(input: {
  selectedId: string | null;
  isLoading: boolean;
  error: string | null;
  contentTypeFor: string | null;
}): boolean {
  if (!input.selectedId) return false;
  if (input.isLoading) return true;
  // The type/data facts still describe the PREVIOUS item: no viewer may draw
  // the new id with them. Errors still show.
  return !input.error && input.contentTypeFor !== input.selectedId;
}

/**
 * How long a pane may sit on a `temp-` placeholder before we stop waiting.
 * A create normally swaps the placeholder for the real id in well under a
 * second; past this, the create is lost (network hang, a swap that missed)
 * and an endless skeleton would only hide that.
 */
export const TEMP_CONTENT_WAIT_MS = 15_000;

export const TEMP_CONTENT_LOST_MESSAGE =
  "This item didn't finish being created. Check the file tree — if it's there, open it from there.";
