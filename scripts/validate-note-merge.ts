/**
 * Gate: the Finder `.dgnote` merge (lib/domain/sync/note-merge.ts, FILE-PROVIDER Phase 2).
 *
 * The promises it pins, each on real TipTap documents through the real renderers:
 *   - a block the Mac didn't change keeps its ORIGINAL node (block id, comments, private
 *     inline text) — the merge is never a whole-document replace;
 *   - private blocks the downloaded file never contained stay where they were;
 *   - the Mac can't delete or rewrite a block holding private text (→ conflict, keep both);
 *   - changes made in the garden since the download and the Mac's changes both land when
 *     they don't overlap, and overlapping different changes are a conflict;
 *   - the same change made on both sides is not a conflict; an unchanged save is a no-op.
 *
 * Run: pnpm sync:merge:check
 */

import type { JSONContent } from "@tiptap/core";
import { mergeFinderNote as merge, type NoteMergeInput } from "@/lib/domain/sync/note-merge";
import { nodeNoteCodec } from "@/lib/domain/sync/note-merge-node-codec";

// The codec the collaboration server merges with (same serializer core as the download).
const codec = nodeNoteCodec();
const renderNoteForFinder = (doc: JSONContent) => codec.render(doc);
const mergeFinderNote = (input: NoteMergeInput) => merge(input, codec);

let failures = 0;
const check = (ok: boolean, message: string) => {
  if (!ok) {
    failures++;
    console.error(`  ✗ ${message}`);
  } else {
    console.log(`  ✓ ${message}`);
  }
};

const text = (t: string, marks?: JSONContent["marks"]): JSONContent => ({ type: "text", text: t, ...(marks ? { marks } : {}) });
const p = (id: string, ...content: JSONContent[]): JSONContent => ({ type: "paragraph", attrs: { blockId: id }, content });
const h = (id: string, t: string): JSONContent => ({ type: "heading", attrs: { level: 2, blockId: id }, content: [text(t)] });
const privateBlock = (id: string, t: string): JSONContent => ({ type: "privateBlock", attrs: { blockId: id }, content: [p(`${id}-p`, text(t))] });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const ids = (d: JSONContent | undefined) => (d?.content ?? []).map((n) => (n.attrs as { blockId?: string } | undefined)?.blockId ?? `new:${renderNoteForFinder(doc(n)).trim()}`);

const note = doc(
  h("h1", "Plan"),
  p("p1", text("First paragraph.")),
  privateBlock("x1", "Only I can see this."),
  p("p2", text("Second paragraph.")),
  p("p3", text("Third paragraph.")),
);
const rendered = renderNoteForFinder(note);
const edit = (from: string, to: string) => rendered.replace(from, to);

console.log("note merge (Finder .dgnote saves)");

check(!rendered.includes("Only I can see this."), "fixture: the private block is NOT in the file Finder edits");

let r = mergeFinderNote({ current: note, edited: rendered, base: null });
check(r.changed === false && !r.conflict, "an unchanged save is a no-op");

r = mergeFinderNote({ current: note, edited: edit("Second paragraph.", "Second paragraph, edited on the Mac."), base: null });
check(r.changed && !r.conflict, "editing one paragraph merges");
check(JSON.stringify(ids(r.merged)) === JSON.stringify(["h1", "p1", "x1", "new:Second paragraph, edited on the Mac.", "p3"]), `…only that block is new; every other keeps its node (got ${ids(r.merged).join(", ")})`);
check(r.merged?.content?.[2]?.type === "privateBlock", "…and the private block stays where it was");

r = mergeFinderNote({ current: note, edited: edit("First paragraph.\n\n", ""), base: null });
check(JSON.stringify(ids(r.merged)) === JSON.stringify(["h1", "x1", "p2", "p3"]), `deleting the block before a private block keeps the private block (got ${ids(r.merged).join(", ")})`);

r = mergeFinderNote({ current: note, edited: `${rendered.trim()}\n\nA new last paragraph.\n`, base: null });
check(ids(r.merged).at(-1) === "new:A new last paragraph." && ids(r.merged).length === 6, "appending a paragraph adds exactly one block");

const withInlinePrivate = doc(p("p1", text("Visible "), text("secret", [{ type: "privateText" }]), text(" tail.")), p("p2", text("Other.")));
const inlineRendered = renderNoteForFinder(withInlinePrivate);
check(!inlineRendered.includes("secret"), "fixture: inline private text is NOT in the file");
r = mergeFinderNote({ current: withInlinePrivate, edited: inlineRendered.replace("Visible", "Changed"), base: null });
check(Boolean(r.conflict) && !r.merged, "the Mac rewriting a block that holds private text is a CONFLICT (keep both)");
r = mergeFinderNote({ current: withInlinePrivate, edited: inlineRendered.replace("Other.", "Other, edited."), base: null });
check(r.changed && !r.conflict && (r.merged?.content?.[0]?.attrs as { blockId?: string })?.blockId === "p1", "…but editing a DIFFERENT block leaves it untouched, private text and all");
check(JSON.stringify(r.merged?.content?.[0]) === JSON.stringify(withInlinePrivate.content?.[0]), "…byte-identical");

// Concurrent: the garden changed since the Mac downloaded `rendered`.
const serverEdited = doc(
  h("h1", "Plan"),
  p("p1", text("First paragraph, edited in the web app.")),
  privateBlock("x1", "Only I can see this."),
  p("p2", text("Second paragraph.")),
  p("p3", text("Third paragraph.")),
);
r = mergeFinderNote({ current: serverEdited, edited: edit("Third paragraph.", "Third, from the Mac."), base: rendered });
check(r.changed && !r.conflict, "non-overlapping changes from the web app and the Mac both land");
check(JSON.stringify(ids(r.merged)) === JSON.stringify(["h1", "p1", "x1", "p2", "new:Third, from the Mac."]), `…the web app's edit kept as its own node (got ${ids(r.merged).join(", ")})`);
check(renderNoteForFinder(r.merged ?? doc()).includes("First paragraph, edited in the web app."), "…its text intact");

r = mergeFinderNote({ current: serverEdited, edited: edit("First paragraph.", "First, from the Mac."), base: rendered });
check(Boolean(r.conflict), "both sides changing the same block is a CONFLICT");

r = mergeFinderNote({ current: serverEdited, edited: edit("First paragraph.", "First paragraph, edited in the web app."), base: rendered });
check(r.changed === false && !r.conflict, "the same change on both sides is no change");

// Lists merge ITEM by item: different bullets of one list are different places.
const li = (id: string, t: string): JSONContent => ({ type: "listItem", attrs: { blockId: id }, content: [p(`${id}-p`, text(t))] });
const list = doc(h("h", "Sleep"), { type: "bulletList", attrs: { blockId: "L" }, content: [li("i1", "Mon 7h"), li("i2", "Tue 6h"), li("i3", "Wed 8h")] });
const listMd = renderNoteForFinder(list);
const listServer = doc(h("h", "Sleep"), { type: "bulletList", attrs: { blockId: "L" }, content: [li("i1", "Mon 7h"), li("i2", "Tue 6h 50m"), li("i3", "Wed 8h")] });
r = mergeFinderNote({ current: listServer, edited: listMd.replace("Wed 8h", "Wed 8h 05m"), base: listMd });
const mergedList = r.merged?.content?.[1];
check(r.changed && !r.conflict && mergedList?.type === "bulletList" && mergedList.content?.length === 3, "lists: edits to DIFFERENT bullets of one list merge into one list");
check((mergedList?.attrs as { blockId?: string })?.blockId === "L" && (mergedList?.content?.[0]?.attrs as { blockId?: string })?.blockId === "i1" && (mergedList?.content?.[1]?.attrs as { blockId?: string })?.blockId === "i2", "lists: …the list and its untouched items keep their nodes");
check(renderNoteForFinder(r.merged ?? doc()).includes("Tue 6h 50m") && renderNoteForFinder(r.merged ?? doc()).includes("Wed 8h 05m"), "lists: …both edits present");
r = mergeFinderNote({ current: listServer, edited: listMd.replace("Tue 6h", "Tue 7h"), base: listMd });
check(Boolean(r.conflict), "lists: the SAME bullet changed on both sides is a conflict");
r = mergeFinderNote({ current: list, edited: listMd.replace("Wed 8h", "Wed 8h\n    \n-   Thu 7h"), base: null });
check(r.merged?.content?.length === 2 && r.merged.content[1]?.content?.length === 4, "lists: a new bullet joins its list, not a new list");

r = mergeFinderNote({ current: note, edited: "", base: null });
check(r.changed && (r.merged?.content ?? []).some((n) => n.type === "privateBlock"), "emptying the file deletes what the Mac saw — never the private block");

if (failures > 0) {
  console.error(`\nsync:merge:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("\nsync:merge:check — OK");
