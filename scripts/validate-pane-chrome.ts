/**
 * Pane-chrome gate: the notes drawer's resize handle and the workspace
 * selector's flyout stacking.
 *
 * Two things no compiler sees:
 *
 *   1. THE HANDLE IS ON THE EDGE THAT TOUCHES THE VIEWER, AND THE SIGN IS RIGHT.
 *      Notes below the viewer: handle on the drawer's top edge, dragging UP grows
 *      it. Notes above (folders, or the toggle): bottom edge, dragging DOWN grows
 *      it. A flipped sign feels like a broken handle and passes every type check.
 *      A saved height can never be absurd (stale or hand-edited localStorage), a
 *      drag can never take the viewer's last 150px, and the height is written to
 *      storage once, on release, not on every pointermove.
 *
 *   2. THE SELECTOR'S FLYOUTS ESCAPE THE SIDEBAR. They are `fixed`, but a fixed
 *      element's z-index only counts inside its nearest stacking context, and the
 *      right sidebar (a transformed, sliding panel) forms one that painted over
 *      the selector's, cutting a flyout off at the sidebar's edge whatever its
 *      z-index. Portaled to <body> they share the root dropdown's context.
 *
 * Run: pnpm pane:chrome:check  (PANE_CHROME_ROOT=<copy> to mutation-test)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  NOTES_KEY_STEP,
  NOTES_KEY_STEP_SHIFT,
  NOTES_MIN_HEIGHT,
  VIEWER_MIN_HEIGHT,
  clampNotesHeight,
  heightAfterDrag,
  heightAfterKey,
  maxNotesHeight,
  readStoredNotesHeight,
} from "@/lib/domain/content/notes-pane-size";

const ROOT = process.env.PANE_CHROME_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
function check(ok: boolean, label: string): void {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${label}`);
  }
}

// ── 1. The maths ─────────────────────────────────────────────────────────────
check(maxNotesHeight({ bodyHeight: 200, viewerHeight: 450 }) === 500, "max = the body's height + the viewer's spare room (200 + 450 − 150)");
check(maxNotesHeight({ bodyHeight: 200, viewerHeight: VIEWER_MIN_HEIGHT }) === 200, "a viewer already at its floor gives no more room");
check(maxNotesHeight({ bodyHeight: 10, viewerHeight: 0 }) === NOTES_MIN_HEIGHT, "a pane too short for both still gets the minimum, never less");
check(clampNotesHeight(10, 600) === NOTES_MIN_HEIGHT && clampNotesHeight(9999, 600) === 600 && clampNotesHeight(300.4, 600) === 300, "clamped into [min, max] and rounded");
check(clampNotesHeight(Number.NaN, 600) === NOTES_MIN_HEIGHT && clampNotesHeight(Infinity, 600) === NOTES_MIN_HEIGHT, "NaN and Infinity clamp to the minimum");
check(clampNotesHeight(300, 20) === NOTES_MIN_HEIGHT, "a max below the minimum never wins over it");

check(readStoredNotesHeight(320) === 320 && readStoredNotesHeight(320.6) === 321, "a sane saved height is kept");
check(readStoredNotesHeight(null) === null && readStoredNotesHeight(undefined) === null && readStoredNotesHeight("300") === null, "missing or non-numeric saved heights mean 'never resized'");
check(readStoredNotesHeight(0) === null && readStoredNotesHeight(-5) === null && readStoredNotesHeight(NOTES_MIN_HEIGHT - 1) === null, "a saved height under the minimum is discarded, not clamped up");
check(readStoredNotesHeight(Number.NaN) === null && readStoredNotesHeight(Infinity) === null, "NaN and Infinity are discarded");

// Notes BELOW the viewer: the handle is the drawer's TOP edge. Pointer up = grow.
const below = (y: number) => heightAfterDrag({ startHeight: 300, startY: 500, y, placement: "below", max: 700 });
check(below(450) === 350, "below: dragging the handle UP 50px grows the drawer 50px");
check(below(560) === 240, "below: dragging DOWN shrinks it");
check(below(0) === 700, "below: a huge upward drag stops at max");
check(below(5000) === NOTES_MIN_HEIGHT, "below: a huge downward drag stops at the minimum");
check(below(500) === 300, "below: a click that never moved changes nothing");
// Notes ABOVE the viewer: the handle is the drawer's BOTTOM edge. Pointer down = grow.
const above = (y: number) => heightAfterDrag({ startHeight: 300, startY: 500, y, placement: "above", max: 700 });
check(above(550) === 350, "above: dragging the handle DOWN 50px grows the drawer 50px");
check(above(440) === 240, "above: dragging UP shrinks it");
check(above(5000) === 700 && above(-5000) === NOTES_MIN_HEIGHT, "above: clamped at both ends");
check(below(450) === above(550) && below(560) === above(440), "the same distance toward/away from the viewer is the same change on either side");

// Keyboard: ArrowUp always moves the handle up on screen.
const key = (k: string, placement: "above" | "below", shift = false) => heightAfterKey({ key: k, shift, startHeight: 300, placement, max: 700 });
check(key("ArrowUp", "below") === 300 + NOTES_KEY_STEP && key("ArrowDown", "below") === 300 - NOTES_KEY_STEP, "below: ArrowUp grows, ArrowDown shrinks");
check(key("ArrowDown", "above") === 300 + NOTES_KEY_STEP && key("ArrowUp", "above") === 300 - NOTES_KEY_STEP, "above: ArrowDown grows, ArrowUp shrinks (the handle moves with the arrow)");
check(key("ArrowUp", "below", true) === 300 + NOTES_KEY_STEP_SHIFT, "Shift takes the bigger step");
check(key("ArrowLeft", "below") === null && key("a", "above") === null && key("Enter", "below") === null, "other keys are left alone");
check(heightAfterKey({ key: "ArrowUp", shift: true, startHeight: 690, placement: "below", max: 700 }) === 700, "the keyboard respects max too");

// ── 2. The wiring ────────────────────────────────────────────────────────────
const store = strip(read("state/notes-panel-store.ts"));
check(/height:\s*null/.test(store) && /setHeight:\s*\(height\)\s*=>\s*set\(\{\s*height:\s*readStoredNotesHeight\(height\)/.test(store), "the store starts unsized and validates every write");
check(/merge:\s*\(persisted, current\)/.test(store) && /height:\s*readStoredNotesHeight\(saved\.height\)/.test(store), "a saved height is validated again when it is read back");
check(/resetHeight:\s*\(\)\s*=>\s*set\(\{\s*height:\s*null\s*\}\)/.test(store), "double-click / Enter can return to the default");

const drawerRaw = read("components/content/editor/ExpandableEditor.tsx");
const drawer = strip(drawerRaw);
check(/position === "below" \? "-top-1" : "-bottom-1"/.test(drawer), "the handle sits on the TOP edge below the viewer and the BOTTOM edge above it");
check(/placement\?: NotesPanelPosition/.test(drawer) && /const position = placement \?\? savedPosition/.test(drawer), "the drawer takes its REAL placement (a folder forces 'above' whatever the toggle says)");
check(/setPointerCapture\(event\.pointerId\)/.test(drawer) && /onPointerCancel=\{endDrag\}/.test(drawer), "a drag keeps tracking outside the handle and ends on cancel");
const moveBody = /const onHandlePointerMove = [\s\S]*?\n  \};/.exec(drawer)?.[0] ?? "";
check(moveBody.includes("setDragHeight(") && !/setHeight\(/.test(moveBody), "pointermove only updates local state — no storage write per frame");
const endBody = /const endDrag = [\s\S]*?\n  \};/.exec(drawer)?.[0] ?? "";
check(/if \(next !== d\.startHeight\) setHeight\(next\)/.test(endBody), "the height is saved once, on release, and only if it moved");
check(/aria-orientation="horizontal"/.test(drawer) && /role="separator"/.test(drawer) && /tabIndex=\{0\}/.test(drawer) && /onKeyDown=\{onHandleKeyDown\}/.test(drawer), "the handle is a keyboard-operable separator");
check(/onDoubleClick=\{resetHeight\}/.test(drawer), "double-click resets to the default");
const handleBlock = /role="separator"[\s\S]*?\{\/\* Collapsible Header \*\/\}/.exec(drawerRaw)?.[0] ?? "";
check(/"relative flex flex-col border-t border-white\/10"/.test(drawerRaw) && /position === "above" && "border-b"/.test(drawerRaw), "the edge that touches the viewer has a plain border in BOTH placements (top is always drawn; bottom when the notes are above)");
check(handleBlock.length > 0 && /cursor-row-resize/.test(handleBlock), "the row-resize cursor is the handle's signal (owner, 2026-12-17)");
check(!/group-hover:/.test(handleBlock) && !/hover:/.test(handleBlock) && !/\bbg-white\//.test(handleBlock) && !/h-1 w-10/.test(handleBlock), "nothing is drawn at rest or on hover — no grip, no hairline, no hover tint (owner, 2026-12-17)");
check(/group-focus-visible:bg-blue-400/.test(handleBlock) && /dragHeight !== null/.test(handleBlock), "the line still shows while dragging and for a keyboard user focused on the handle");
const toggleClass = /onClick=\{toggleExpanded\}\s*className="([^"]*)"/.exec(drawerRaw)?.[1] ?? "";
check(toggleClass.length > 0 && !/hover:/.test(toggleClass), "the Notes header bar has no hover tint (owner, 2026-12-17)");
const folderRaw = read("components/content/viewer/FolderViewer.tsx");
const contentsClass = /onClick=\{section\.onToggle\}[\s\S]*?className="([^"]*)"/.exec(folderRaw)?.[1] ?? "";
check(contentsClass.length > 0 && !/hover:/.test(contentsClass), "the Contents header bar has no hover tint (owner, 2026-12-17)");
const notesInset = /"flex w-full shrink-0 items-center (px-\d+)"/.exec(drawerRaw)?.[1] ?? "";
const contentsInset = /section \? "border-t (px-\d+)"/.exec(folderRaw)?.[1] ?? "";
check(notesInset.length > 0 && notesInset === contentsInset, "the Notes and Contents bars share one horizontal inset, so their chevrons align (owner, 2026-12-17)");
check(/py-1\.5/.test(toggleClass) && /py-1\.5/.test(contentsClass) && !/-mx-/.test(contentsClass) && !/\bpx-/.test(contentsClass), "and the same vertical rhythm: the button carries the padding, with no negative-margin bleed");
check(/data-notes-body/.test(drawer) && /\[data-notes-viewer\]/.test(drawer), "the drawer measures its body and the viewer beside it");
check(/maxHeight: "35vh"/.test(drawer) && /shownHeight !== null \? \{ height: shownHeight \}/.test(drawer), "never resized keeps the old 35vh cap; resized uses exactly the chosen height");
check(/isExpanded \? "min-h-0" : "shrink-0"/.test(drawer) && /"min-h-0 overflow-y-auto/.test(drawer), "a saved height from a tall window can shrink in a short pane instead of pushing the viewer out");
check(/const resizable = allowResize && isExpanded && !fill/.test(drawer) && /const shownHeight = allowResize \?/.test(drawer), "no handle when collapsed or filling, and opting out ignores the saved height too");

const content = strip(read("components/content/content/MainPanelContent.tsx"));
check((content.match(/placement=\{effectiveNotesPosition\}/g) ?? []).length === 2, "BOTH drawers in the main panel get the real placement");
check(/data-notes-viewer/.test(content), "the viewer div is marked so the drawer can measure the room it has");
check(/resizable=\{false\}/.test(strip(read("components/content/people/PersonWorkspace.tsx"))), "a contact's profile card opts out: its drawer sits in a scrolling page, not beside a viewer");

// ── 3. The flyouts escape the sidebar ────────────────────────────────────────
const selector = strip(read("extensions/workplaces/components/WorkspaceSelector.tsx"));
check(/import \{ createPortal \} from "react-dom"/.test(selector), "the selector imports createPortal");
const flyoutAt = selector.indexOf('data-workbench-submenu="true"\n                  className={`fixed');
const contextAt = selector.indexOf('data-workspace-context="true"\n          className="fixed');
check(flyoutAt > 0 && contextAt > 0, "both floating menus are still there");
const portalOpens = [...selector.matchAll(/createPortal\(/g)].map((m) => m.index ?? -1);
const portaledBefore = (at: number) => Math.max(-1, ...portalOpens.filter((i) => i < at));
check(portaledBefore(flyoutAt) > selector.indexOf("{workbenchMenu &&") && selector.indexOf("{workbenchMenu &&") > 0, "the workbench flyout is rendered through createPortal");
check(portaledBefore(contextAt) > selector.indexOf("{workspaceContextMenu &&") && selector.indexOf("{workspaceContextMenu &&") > 0, "the right-click menu is rendered through createPortal");
check((selector.match(/\bdocument\.body\b/g) ?? []).length >= 2, "both portals target document.body");
check(/typeof document !== "undefined"/.test(selector), "the portal never runs during server render");
check(/target\?\.closest\?\.\('\[data-workbench-submenu="true"\]'\)/.test(selector), "the root dropdown still treats clicks in the flyout as inside");

if (failures > 0) {
  console.error(`\npane:chrome:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("pane:chrome:check — notes drawer resizes from the edge that touches the viewer, saved heights are sane, selector flyouts escape the sidebar");
