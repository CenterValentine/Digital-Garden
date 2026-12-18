/**
 * Tab-selection gate: multi-tab drop onto a workplace.
 *
 * Pins what a compiler can't see:
 *
 *   1. THE RANGE RULE. Shift-click selects anchor → target inclusive, in strip
 *      order, whichever direction; no anchor means just the target; a target
 *      that is not in the strip selects nothing.
 *   2. THE STORE RULES. ⌘/Ctrl-click toggles; a second pane starts a fresh
 *      selection; clearing an empty store is a no-op (no re-render storm on every
 *      plain click).
 *   3. THE WIRING. The strip puts the whole selection on the drag only when the
 *      dragged tab is part of it; the drop panel reads tabs through `tabsInDrag`,
 *      moves them with ONE `moveTabsToWorkspace` call (one toast, one Undo) and
 *      duplicates on Alt; the tab menu no longer offers the duplicated
 *      "Move tab to" / "Duplicate tab to" flyouts.
 *
 * Run: pnpm tab-selection:check  (TAB_SELECTION_ROOT=<copy> to mutation-test)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { selectRange, useTabSelectionStore } from "@/state/tab-selection-store";
import { tabsInDrag, type DraggingTab } from "@/state/tab-drag-store";
import { dropWantsCopy } from "@/lib/domain/workspaces/drop-intent";

const ROOT = process.env.TAB_SELECTION_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) return console.log(`ok   ${name}`);
  failures++;
  console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// 1. range rule
const strip5 = ["a", "b", "c", "d", "e"];
check("range forward", same(selectRange(strip5, "b", "d"), ["b", "c", "d"]));
check("range backward is in strip order", same(selectRange(strip5, "d", "b"), ["b", "c", "d"]));
check("range of one", same(selectRange(strip5, "c", "c"), ["c"]));
check("range without an anchor is the target", same(selectRange(strip5, null, "c"), ["c"]));
check("range with an unknown anchor is the target", same(selectRange(strip5, "zzz", "c"), ["c"]));
check("range to an unknown target is empty", same(selectRange(strip5, "a", "zzz"), []));

// 2. store rules
const store = useTabSelectionStore;
store.getState().clear();
store.getState().toggle("top-left", "a");
store.getState().toggle("top-left", "c");
check("toggle adds", same(store.getState().tabIds, ["a", "c"]));
store.getState().toggle("top-left", "a");
check("toggle removes", same(store.getState().tabIds, ["c"]));
store.getState().toggle("top-right", "x");
check("another pane starts fresh", store.getState().paneId === "top-right" && same(store.getState().tabIds, ["x"]));
store.getState().toggle("top-right", "x");
check("emptying the selection forgets the pane", store.getState().paneId === null);
store.getState().clear();
store.getState().toggle("top-left", "b", "a");
check("⌘-click seeds the active tab into an empty selection", same(store.getState().tabIds, ["a", "b"]));
store.getState().toggle("top-left", "c", "z");
check("…but only while the selection is empty", same(store.getState().tabIds, ["a", "b", "c"]));
store.getState().clear();
store.getState().toggle("top-left", "a", "a");
check("the active tab is not seeded twice", same(store.getState().tabIds, ["a"]));
store.getState().clear();
store.getState().toggle("top-left", "b");
store.getState().range("top-left", strip5, "d");
check("range runs from the last-clicked tab", same(store.getState().tabIds, ["b", "c", "d"]));
store.getState().clear();
store.getState().range("top-left", strip5, "c", "a");
check("range falls back to the active tab", same(store.getState().tabIds, ["a", "b", "c"]));
let notified = 0;
const unsubscribe = store.subscribe(() => notified++);
store.getState().clear();
store.getState().clear();
unsubscribe();
check("clear notifies once at most", notified <= 1, `notified ${notified}`);

const tab = (id: string): DraggingTab => ({ id, contentId: `c-${id}`, title: id, contentType: "note", paneId: "top-left" });
check("a drag with no group is just itself", same(tabsInDrag(tab("a")).map((t) => t.id), ["a"]));
check("a drag with a group is the group", same(tabsInDrag({ ...tab("a"), group: [tab("a"), tab("b")] }).map((t) => t.id), ["a", "b"]));
check("an empty group falls back to itself", same(tabsInDrag({ ...tab("a"), group: [] }).map((t) => t.id), ["a"]));

// 3. wiring
const header = strip(read("components/content/headers/MainPanelHeader.tsx"));
check("strip: drag carries the selection only when the dragged tab is in it", /picked\.tabIds\.includes\(tab\.id\)/.test(header) && /self\.group\s*=/.test(header));
check("strip: dragging an unpicked tab clears the selection", /picked\.clear\(\)/.test(header));
check("strip: ⌘-click passes the movable active tab as the seed", /selection\.toggle\(\s*paneId,\s*tab\.id,\s*active && resolveTabMenuCapabilities\(active\.contentId\)\.move \? active\.id : null/.test(header));
check("tab menu hints at drag, ⌥/Alt duplicate and ⌘/Ctrl select for mouse users", /!touch && can\.move/.test(read("extensions/workplaces/shell/WorkplacesTabMenuSection.tsx")) && /⌥\/Alt-drag duplicates/.test(read("extensions/workplaces/shell/WorkplacesTabMenuSection.tsx")));
check("strip: ⌘/Ctrl toggles, Shift ranges", /metaKey \|\| event\.ctrlKey \|\| event\.shiftKey/.test(header) && /selection\.toggle\(/.test(header) && /selection\.range\(/.test(header));
check("strip: drag allows copy (Alt duplicates)", /effectAllowed = "copyMove"/.test(header));

const drop = strip(read("extensions/workplaces/shell/WorkspaceDropTarget.tsx"));
check("drop: tabs come from tabsInDrag", /tabsInDrag\(payload\.tab\)/.test(drop));
check("drop: ONE bulk move call", /moveTabsToWorkspace\(/.test(drop) && !/moveTabToWorkspace\(/.test(drop));
check("drop: Alt at the DROP duplicates through sendContentToWorkspace", /performDrop\(key,\s*duplicate\)/.test(drop) && /dropWantsCopy\(\{\s*altKey:\s*event\.altKey/.test(drop) && /duplicate\s*\?|else if \(duplicate\)/.test(drop) && /sendContentToWorkspace\(\s*workspaceId,\s*movable/.test(drop));

// 2b. copy intent: any ONE signal is enough, none alone is reliable
check("copy intent: nothing → move", dropWantsCopy({}) === false && dropWantsCopy({ altKey: false, altHeld: false, dropEffect: "move" }) === false);
check("copy intent: altKey on the event", dropWantsCopy({ altKey: true }) === true);
check("copy intent: the window Alt tracker alone", dropWantsCopy({ altHeld: true }) === true);
check("copy intent: the browser's own dropEffect alone (⌥ on macOS)", dropWantsCopy({ dropEffect: "copy" }) === true);
check("copy intent: 'link' or 'none' is not copy", dropWantsCopy({ dropEffect: "link" }) === false && dropWantsCopy({ dropEffect: "none" }) === false && dropWantsCopy({ dropEffect: null }) === false);
const overOrder = /const copy =[\s\S]*?dropWantsCopy\([\s\S]*?dropEffect:\s*event\.dataTransfer\.dropEffect[\s\S]*?\);[\s\S]*?event\.dataTransfer\.dropEffect = copy/.exec(drop);
check("dragover reads the browser's dropEffect BEFORE overwriting it", overOrder !== null);
check("dragover remembers its answer for the drop", /copyIntentRef\.current = copy/.test(drop) && /copyIntentRef\.current \|\|/.test(drop));
check("the Alt tracker is live during a tab drag", /ensureAltTracker\(\)/.test(drop) && /isAltHeld\(\)/.test(drop));

const menu = strip(read("extensions/workplaces/shell/WorkplacesTabMenuSection.tsx"));
check("menu: the duplicated flyouts are gone", !/Duplicate tab to/.test(menu) && !/Move tab to/.test(menu));

const storeSrc = strip(read("extensions/workplaces/state/workspace-store.ts"));
check("store: one toast and one undo for the whole set", (storeSrc.match(/toast\.success\(`Moved \$\{label\} to/g) ?? []).length === 1);

if (failures > 0) {
  console.error(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\ntab-selection: all checks passed");
