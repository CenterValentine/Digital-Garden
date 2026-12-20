/**
 * How tall the notes drawer on non-note content may be, and how a drag on its
 * handle changes that.
 *
 * The drawer (`ExpandableEditor`) sits above or below the viewer for a file,
 * folder, link, database and so on. It used to be a fixed `35vh` cap: a person
 * reading a PDF could not give the note more room, and a person writing a long
 * note could not take it from the viewer. The handle lives on the edge that
 * TOUCHES the viewer, so which edge that is — and which way a drag grows the
 * drawer — depends on where the drawer is:
 *
 *   below the viewer   handle on its TOP edge;    dragging UP   grows it
 *   above the viewer   handle on its BOTTOM edge; dragging DOWN grows it
 *
 * Pure (no DOM, no store) so `pnpm notes-pane:size:check` can run every branch.
 */

export type NotesDrawerPlacement = "above" | "below";

/** Smallest body the drawer can be dragged to: a few lines of an editor. */
export const NOTES_MIN_HEIGHT = 96;
/** The viewer's own floor (`min-h-[150px]` in MainPanelContent): a drag never takes it. */
export const VIEWER_MIN_HEIGHT = 150;
/** Pixels one arrow-key press moves the handle. Shift multiplies it. */
export const NOTES_KEY_STEP = 24;
export const NOTES_KEY_STEP_SHIFT = 96;

/**
 * The tallest the drawer's body may be: what it is now, plus every pixel the
 * viewer has above its own floor. Measuring the viewer (not the pane) is what
 * keeps this right when a provenance banner or a properties strip shares the
 * pane: whatever they take is already out of the viewer's height.
 *
 * Never below the minimum. A pane too short for both gets the minimum, and the
 * viewer's floor wins by overflowing, as it did before the handle existed.
 */
export function maxNotesHeight(input: { bodyHeight: number; viewerHeight: number }): number {
  const spare = input.viewerHeight - VIEWER_MIN_HEIGHT;
  return Math.max(NOTES_MIN_HEIGHT, Math.floor(input.bodyHeight + spare));
}

/** `value` held inside [NOTES_MIN_HEIGHT, max]; a non-number is the minimum. */
export function clampNotesHeight(value: number, max: number): number {
  if (!Number.isFinite(value)) return NOTES_MIN_HEIGHT;
  return Math.round(Math.min(Math.max(value, NOTES_MIN_HEIGHT), Math.max(max, NOTES_MIN_HEIGHT)));
}

/**
 * The stored height, or null when it is unusable. A stale or hand-edited
 * localStorage value must never produce a 0px or 90000px drawer: anything that
 * is not a finite number at least the minimum falls back to "no saved height"
 * (the 35vh default).
 */
export function readStoredNotesHeight(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return raw >= NOTES_MIN_HEIGHT ? Math.round(raw) : null;
}

/**
 * The drawer's body height after the pointer moved from `startY` to `y`.
 * The sign is the whole point: the edge that touches the viewer is the edge
 * being dragged, so "away from the viewer" is "shrink" on both sides.
 */
export function heightAfterDrag(input: {
  startHeight: number;
  startY: number;
  y: number;
  placement: NotesDrawerPlacement;
  max: number;
}): number {
  const delta = input.placement === "below" ? input.startY - input.y : input.y - input.startY;
  return clampNotesHeight(input.startHeight + delta, input.max);
}

/**
 * The drawer's body height after an arrow key on the focused handle.
 * ArrowUp always moves the handle UP on screen: that grows a drawer below the
 * viewer and shrinks one above it. Any other key leaves it alone (null).
 */
export function heightAfterKey(input: {
  key: string;
  shift: boolean;
  startHeight: number;
  placement: NotesDrawerPlacement;
  max: number;
}): number | null {
  if (input.key !== "ArrowUp" && input.key !== "ArrowDown") return null;
  const step = input.shift ? NOTES_KEY_STEP_SHIFT : NOTES_KEY_STEP;
  const handleMovesUp = input.key === "ArrowUp";
  const grows = input.placement === "below" ? handleMovesUp : !handleMovesUp;
  return clampNotesHeight(input.startHeight + (grows ? step : -step), input.max);
}
