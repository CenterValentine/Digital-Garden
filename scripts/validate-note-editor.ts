/**
 * Chat note editor gate (docs/notes-feature/work-tracking/MCP-NOTE-EDITOR.md):
 *
 *   1. NOTHING IS LOST. Every node and mark the garden's schema has survives being
 *      sealed, edited around, and restored; an untouched block stays byte for byte.
 *   2. THE VIEW'S SCHEMA KEEPS UP. An editable node that gains an attribute in the
 *      garden's schema fails here until the View knows it or seals it.
 *   3. PRIVATE CONTENT STAYS HOME. None of it is in anything the View receives.
 *   4. A SAVE NEVER OVERWRITES WHAT IT DIDN'T SEE. Stale, foreign, malformed and
 *      out-of-range changes write nothing.
 *   5. TWO SETS OF CHANGES COMBINE, and a real collision is a conflict, not a guess.
 *   6. AUTOSAVE KEEPS EVERY WORD through failures, lost answers and other people's
 *      edits, says "Saved" only when it is, and never nags after a refusal.
 *   7. THE VIEW IS A LOCKED BOX that sends nothing towards the model, and the server
 *      tells nobody that an AI is at work when a person is typing.
 *
 *   pnpm note-editor:check
 */
import { getSchema, type JSONContent } from "@tiptap/core";
import type { NodeType } from "@tiptap/pm/model";
import { getCollaborationServerExtensions } from "@/lib/domain/collaboration/extensions";
import { canonicalViewBlocks, chatEditorSchema, isEditableHref, isLinkableAddress, NATIVE_MARKS, NATIVE_NODES, SEALED_BLOCK, SEALED_INLINE, SEALED_MARK } from "@/lib/domain/note-editor/schema";
import { MAX_BLOCK_CHARS, planEditorSave, sealNote, settleEditorSave, newNoteLink } from "@/lib/domain/note-editor/seal";
import { applySplice, mergeBlocks, resolveMerge, spliceBetween } from "@/lib/domain/note-editor/merge";
import { SaveDeclined, SaveEngine, TIMING, type SaveArgs, type SaveReply, type SaveState } from "@/lib/domain/mcp/cards/note-editor-view/save-engine";
import { WATCH, Watcher, type Look } from "@/lib/domain/mcp/cards/note-editor-view/watch";
import { NOTE_EDITOR_HTML } from "@/lib/domain/mcp/cards/note-editor.generated";
import { NOTE_EDITOR_PAST_URIS, NOTE_EDITOR_RESOURCE_META, NOTE_EDITOR_URI } from "@/lib/domain/mcp/cards/note-editor";
import { editorLook, lookVariables, type LookRoles } from "@/lib/domain/note-editor/look";
import { DEFAULT_PALETTE_ID, PALETTES } from "@/lib/design/palettes";
import { over, parseColor, wcagRatio, WCAG_TEXT_MIN } from "@/lib/design/palettes/contrast";
import { applyEditorChange } from "@/lib/domain/note-editor/apply";
import { applyNoteEdit, readNoteDocument } from "@/lib/domain/collaboration/note-edit-ops";
import * as Y from "yjs";
import { EditorState, Selection } from "@tiptap/pm/state";
import { Fragment, Slice } from "@tiptap/pm/model";
import { BlockColumns, ServerBlockColumns } from "@/lib/domain/editor/extensions/blocks/block-columns";
import { Columns, ServerColumns } from "@/lib/domain/editor/extensions/blocks/columns";
import { ServerTabPanel, ServerTabs, TabPanel, Tabs } from "@/lib/domain/editor/extensions/blocks/tabs";
import { HeadingFold } from "@/lib/domain/editor/extensions/heading-fold";
import { readFileSync } from "node:fs";

let failures = 0;
let passed = 0;
function check(pass: boolean, label: string): void {
  if (pass) passed += 1;
  else {
    failures += 1;
    console.error(`  ✗ ${label}`);
  }
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const KEY = "gate-key";
const garden = getSchema(getCollaborationServerExtensions());
const view = chatEditorSchema();
const t = (text: string, ...marks: Array<{ type: string; attrs?: Record<string, unknown> }>): JSONContent => ({ type: "text", text, ...(marks.length ? { marks } : {}) });
const p = (...content: Array<JSONContent | string>): JSONContent => ({ type: "paragraph", content: content.map((c) => (typeof c === "string" ? t(c) : c)) });
const doc = (...content: JSONContent[]): JSONContent => ({ type: "doc", content });
const text = (blocks: JSONContent[]) => JSON.stringify(blocks).match(/"text":"[^"]*"/g)?.map((m) => m.slice(8, -1)).join("|") ?? "";
const canon = (d: JSONContent) => garden.nodeFromJSON(d).toJSON() as JSONContent;
/** What the View would send to turn the sealed note into `next`. */
const change = (from: JSONContent, next: JSONContent[]) => {
  const sealed = sealNote(from, KEY);
  return { base: sealed.revision, ...(spliceBetween(sealed.blocks, next) ?? { start: 0, remove: 0, insert: [] }) };
};

// ── 2. The View's schema keeps up with the garden's ──────────────────────────
for (const [kind, table] of [["nodes", NATIVE_NODES], ["marks", NATIVE_MARKS]] as const) {
  for (const [name, attrs] of Object.entries(table)) {
    const theirs = garden[kind][name];
    const ours = view[kind][name];
    check(!!theirs && !!ours, `${name} exists in both schemas`);
    if (!theirs || !ours) continue;
    const [g, v] = [theirs.spec.attrs ?? {}, ours.spec.attrs ?? {}] as Array<Record<string, { default?: unknown }>>;
    check(same(Object.keys(g).sort(), [...attrs].sort()), `${name}: every garden attribute (${Object.keys(g).join(", ") || "none"}) is one the View knows (${attrs.join(", ") || "none"})`);
    for (const attr of Object.keys(g)) check(same(g[attr]?.default, v[attr]?.default), `${name}.${attr} has the same default in both`);
  }
}

// ── 1. Nothing is lost ───────────────────────────────────────────────────────
/** One valid instance of any block, filled the way the schema requires. */
function sample(type: NodeType): JSONContent | null {
  const attrs = Object.fromEntries(Object.entries((type.spec.attrs ?? {}) as Record<string, { default?: unknown }>).map(([k, a]) => [k, k === "blockId" ? `id-${type.name}` : typeof a.default === "string" && a.default === "" ? `v-${k}` : a.default]));
  const node = type.createAndFill(attrs);
  return node ? (node.toJSON() as JSONContent) : null;
}
const blockTypes = Object.values(garden.nodes).filter((n) => n.isBlock && n.name !== "doc" && garden.nodes.doc.contentMatch.matchType(n));
const every: JSONContent[] = [];
for (const type of blockTypes) {
  const node = sample(type);
  check(!!node, `${type.name}: a sample can be built`);
  if (node) every.push(node);
}
check(every.length > 40, `the corpus covers the garden's blocks (${every.length})`);
for (const name of Object.keys(garden.nodes).filter((n) => garden.nodes[n].isInline && n !== "text")) {
  const node = sample(garden.nodes[name]);
  if (node) every.push(p("before ", node, " after"));
}
for (const name of Object.keys(garden.marks)) {
  const attrs = name === "link" ? { href: "https://example.com" } : name === "comment" ? { threadId: "th-1" } : undefined;
  every.push(p("plain ", t(`marked-${name}`, { type: name, ...(attrs ? { attrs } : {}) }), " plain"));
}
every.push(p(t("odd link", { type: "link", attrs: { href: "obsidian://open?vault=x" } })));
every.push(p(t("two comments", { type: "comment", attrs: { threadId: "a" } }, { type: "comment", attrs: { threadId: "b" } })));
every.push({ type: "bulletList", content: [{ type: "listItem", content: [p("item"), sample(garden.nodes.callout) ?? p("x")] }] });

const all = canon(doc(...every));
const sealedAll = sealNote(all, KEY);
check(sealedAll.blocks.length === every.length, "one View block for each stored block");
check(same(canonicalViewBlocks(sealedAll.blocks), sealedAll.blocks), "the View reads its blocks back exactly as sent, so opening a note is not an edit");
check(sealNote(all, KEY).revision === sealedAll.revision, "the same note has the same revision");
check(sealNote(doc(...every), KEY).revision === sealedAll.revision, "spelling out default attributes doesn't change the revision (payload and live copy agree)");
for (const [i, block] of every.entries()) {
  const name = block.type === "paragraph" ? JSON.stringify(block).slice(0, 80) : block.type;
  // Beside: type a new paragraph under it.
  const one = canon(doc(block));
  const s = sealNote(one, KEY);
  const beside = planEditorSave(one, change(one, [...s.blocks, p("typed")]), KEY);
  check(beside.status === "saved" && same(beside.target?.content?.[0], one.content?.[0]), `${name}: untouched when something is typed below it`);
  // Rebuilt: a note where the block is moved, so it goes through its reference.
  const two = canon(doc(p("first"), block));
  const sealedTwo = sealNote(two, KEY);
  const moved = planEditorSave(two, change(two, [sealedTwo.blocks[1], p("first, edited")]), KEY);
  check(moved.status === "saved" && same(moved.target?.content?.[0], two.content?.[1]), `${name}: restored exactly after being moved (${moved.status} ${moved.reason ?? ""})`);
  // Through its reference alone, with nothing reusable beside it.
  const viaRef = planEditorSave(canon(doc(p("only"))), change(canon(doc(p("only"))), [sealedAll.blocks[i]]), KEY, sealedAll.originals);
  const inner = JSON.stringify(viaRef.target?.content?.[0]).replace(/"blockId":"[^"]*"/g, "");
  check(viaRef.status === "saved" && inner === JSON.stringify(all.content?.[i]).replace(/"blockId":"[^"]*"/g, ""), `${name}: rebuilt exactly from its reference (${viaRef.status} ${viaRef.reason ?? ""})`);
}

// An edit to the words around a sealed item keeps the item and every carried mark.
const mixed = canon(doc(p("see ", sample(garden.nodes.wikiLink) ?? "", " and ", t("this", { type: "comment", attrs: { threadId: "t1" } }), " now")));
const mixedView = structuredClone(sealNote(mixed, KEY).blocks);
const words = mixedView[0].content ?? [];
words[0] = { ...words[0], text: "please see " };
words[words.length - 1] = { ...words[words.length - 1], text: " today" };
const mixedSave = planEditorSave(mixed, change(mixed, mixedView), KEY);
const expected = canon(doc(p("please see ", sample(garden.nodes.wikiLink) ?? "", " and ", t("this", { type: "comment", attrs: { threadId: "t1" } }), " today")));
check(same(mixedSave.target?.content, expected.content), "editing a sentence keeps its note link and its comment anchor");

// An attribute this View has never heard of.
const future = { type: "doc", content: [{ type: "paragraph", attrs: { align: "right" }, content: [t("later")] }, p("a")] };
const futureSave = planEditorSave(future, change(future, [...sealNote(future, KEY).blocks, p("b")]), KEY);
check(same(futureSave.target?.content?.[0], future.content[0]), "an untouched block keeps even attributes no schema knows");

// ── 3. Private content stays home ────────────────────────────────────────────
const secret = canon(doc(
  p("open ", t("HUSH-inline", { type: "privateText" }), t("HUSH-bold", { type: "bold" }, { type: "privateText" }), " text"),
  { type: "privateBlock", content: [p("HUSH-block")] },
  { type: "callout", attrs: {}, content: [p("aside"), { type: "privateBlock", content: [p("HUSH-nested")] }] },
  { ...(sample(garden.nodes.cardPanel) as JSONContent), content: [p("shown"), { type: "privateBlock", content: [p("HUSH-in-card")] }] },
  p(t("HUSH-all", { type: "privateText" })),
));
const secretSealed = sealNote(secret, KEY);
check(!JSON.stringify(secretSealed.blocks).includes("HUSH"), "no private words are in what the View receives");
check(JSON.stringify(secretSealed.blocks).includes("shown"), "a sealed block still previews its open words");
check((secretSealed.blocks[0].content ?? []).filter((n) => n.type === SEALED_INLINE).length === 1, "one private passage is one item, whatever its formatting");
const secretSave = planEditorSave(secret, change(secret, [...secretSealed.blocks, p("more")]), KEY);
check((JSON.stringify(secretSave.target).match(/HUSH/g) ?? []).length === 6, "and all of them are still in the note after a save");
check(sealNote(secret, "other").blocks[1].attrs?.ref !== secretSealed.blocks[1].attrs?.ref, "references are keyed, so they can't be guessed from the words");

// ── 4. A save never overwrites what it didn't see ────────────────────────────
const note = canon(doc(p("one"), p("two"), p("three")));
const good = change(note, [p("one"), p("TWO"), p("three")]);
check(planEditorSave(note, good, KEY).status === "saved", "a change to the current version is saved");
check(planEditorSave(canon(doc(p("one!"), p("two"), p("three"))), good, KEY).status === "stale", "a change to an older version is refused");
check(planEditorSave(note, change(note, sealNote(note, KEY).blocks), KEY).status === "unchanged", "no change writes nothing");
check(planEditorSave(note, { ...good, start: 9 }, KEY).status === "invalid" && planEditorSave(note, { ...good, remove: -1 }, KEY).status === "invalid", "a change outside the note is refused");
for (const [label, block] of [
  ["a block type the View doesn't have", { type: "privateBlock", content: [p("x")] }],
  ["raw HTML", { type: "htmlBlock", attrs: { html: "<script>" } }],
  ["a list item with no list", { type: "listItem", content: [p("x")] }],
  ["a script link", p(t("x", { type: "link", attrs: { href: "javascript:alert(1)" } }))],
  ["a data link", p(t("x", { type: "link", attrs: { href: "data:text/html,x" } }))],
  ["a mark the View doesn't have", p(t("x", { type: "comment", attrs: { threadId: "z" } }))],
] as Array<[string, JSONContent]>) {
  const r = planEditorSave(note, { base: good.base, start: 0, remove: 0, insert: [block] }, KEY);
  check(r.status === "invalid" && !r.target, `${label} is refused (${r.status})`);
}
const ghost = { type: SEALED_BLOCK, attrs: { ref: "b_nope", kind: "table", label: "Table", preview: "" } };
const unknown = planEditorSave(note, { base: good.base, start: 0, remove: 0, insert: [ghost, p(t("x", { type: SEALED_MARK, attrs: { ref: "m_nope" } }))] }, KEY);
check(unknown.status === "unknown-ref" && unknown.unknownRefs?.length === 2 && !unknown.target, "a reference this note doesn't have is named, not dropped");
check(planEditorSave(note, { base: good.base, start: 0, remove: 0, insert: [{ ...ghost, attrs: { ...ghost.attrs, ref: "constructor" } }] }, KEY).status === "unknown-ref", "a reference named like an object property finds nothing");
check(["javascript:x", "data:x", "vbscript:x", "//evil.test", "file:///etc", " javascript:x"].every((h) => !isEditableHref(h)) && ["https://a.b", "mailto:a@b.c", "/content?x", "#h"].every(isEditableHref), "only ordinary link addresses can be typed");
check(["google.com", "www.example.org/a?b=c", "example.com:8080/x", "me@example.com", "https://localhost:3000/a", "mailto:a@b.c", "https://x.test/README.md", "bücher.de"].every(isLinkableAddress), "web and email addresses become links, with or without https://");
check(["README.md", "setup.sh", "1.5", "e.g.", "192.168.1.1", "localhost:3000", "two words.com", "javascript:alert(1)", "ftp://a.example/x", "obsidian://open", "data:text/html,x"].every((w) => !isLinkableAddress(w)), "file names, numbers and addresses a note can't hold don't");
{
  const picked = newNoteLink({ id: "0b6f2f9e-3f43-4f0e-8a55-9a7f0f0c1d2e", title: "On Practice" }, KEY);
  const made = { type: "paragraph", content: [{ type: SEALED_INLINE, attrs: { ref: picked.ref, kind: "wikiLink", label: "On Practice", preview: "" } }] };
  const change = { base: good.base, start: 0, remove: 0, insert: [made] };
  check(planEditorSave(note, change, KEY).status === "unknown-ref", "a new note link means nothing until the server supplies it");
  const plan = planEditorSave(note, change, KEY, { [picked.ref]: picked.original });
  const attrs = plan.target?.content?.[0].content?.[0].attrs;
  check(plan.status === "saved" && plan.sealedChanged === true && attrs?.targetId === "0b6f2f9e-3f43-4f0e-8a55-9a7f0f0c1d2e" && attrs.targetTitle === "On Practice", "and is then stored as Thinketh's own kind of link");
  check(!settleEditorSave(plan.target as JSONContent, change, KEY).corrected, "the editor already shows it exactly as it will come back");
}

const cell = (type: "tableCell" | "tableHeader", attrs: Record<string, unknown>, ...content: JSONContent[]): JSONContent => ({ type, attrs: { colspan: 1, rowspan: 1, colwidth: null, ...attrs }, content });
const grid = (...rows: string[][]): JSONContent => ({ type: "table", content: rows.map((row) => ({ type: "tableRow", content: row.map((word) => cell("tableCell", {}, p(word))) })) });
const table = grid(["a1", "b1"], ["a2", "b2"]);
const drawing = { ...(sample(garden.nodes.excalidrawBlock) as JSONContent) };
const rich = canon(doc(p("intro"), table, drawing, p("end")));
const richBlocks = sealNote(rich, KEY).blocks;
const removal = planEditorSave(rich, change(rich, [richBlocks[0], richBlocks[1], richBlocks[3]]), KEY);
check(removal.worthSnapshot === true && removal.sealedChanged === true, "deleting a sealed block asks for a recovery copy");
const tableGone = planEditorSave(rich, change(rich, [richBlocks[0], richBlocks[2], richBlocks[3]]), KEY);
check(tableGone.worthSnapshot === true && tableGone.sealedChanged === false, "so does deleting a table");
check(planEditorSave(rich, change(rich, [p("intro!"), ...richBlocks.slice(1)]), KEY).worthSnapshot === false, "ordinary typing doesn't");
const afterRemoval = removal.target as JSONContent;
const undo = change(afterRemoval, richBlocks);
check(planEditorSave(afterRemoval, undo, KEY).status === "unknown-ref", "undoing that deletion needs the earlier copy");
check(same(planEditorSave(afterRemoval, undo, KEY, sealNote(rich, KEY).originals).target?.content, rich.content), "with it, the block comes back exactly");
const copy = change(rich, [...richBlocks, richBlocks[2]]);
const copied = planEditorSave(rich, copy, KEY).target as JSONContent;
const ids = (copied.content ?? []).map((n) => n.attrs?.blockId).filter(Boolean);
check(ids.length === 2 && ids[0] === drawing.attrs?.blockId && ids[1] !== ids[0], "a copied drawing gets its own id; the first keeps its own");
const settled = settleEditorSave(copied, copy, KEY);
check(settled.corrected?.length === 1 && settled.revision === sealNote(copied, KEY).revision, "and the View is told the copy's new reference");
check(settleEditorSave(planEditorSave(note, good, KEY).target as JSONContent, good, KEY).corrected === undefined, "an ordinary save needs no correction");
const emptied = planEditorSave(note, change(note, [{ type: "paragraph" }]), KEY);
check(emptied.status === "saved" && same(emptied.target?.content, [{ type: "paragraph" }]), "a note can be emptied");

const ydoc = new Y.Doc();
applyNoteEdit(ydoc, { mode: "replace", content: canon(doc(p("live"))), destructiveApproved: true });
const blanking = applyEditorChange(ydoc, { key: KEY, change: change(readNoteDocument(ydoc), [{ type: "paragraph" }]) });
check(blanking.status === "cannot-empty" && text(readNoteDocument(ydoc).content ?? []) === "live", "a live note is not blanked: its store would refuse, and nobody would know");
const liveSave = applyEditorChange(ydoc, { key: KEY, change: change(readNoteDocument(ydoc), [p("live, edited")]) });
check(liveSave.status === "saved" && text(readNoteDocument(ydoc).content ?? []) === "live, edited" && liveSave.revision === sealNote(readNoteDocument(ydoc), KEY).revision, "a live note takes an ordinary save");

// Tables and callouts are edited in place, and keep what the View can't show.
const styled = canon(doc(
  { type: "table", content: [
    { type: "tableRow", content: [cell("tableHeader", { colwidth: [120, 80], colspan: 2 }, p("Head"))] },
    { type: "tableRow", content: [cell("tableCell", { colwidth: [120] }, p("see ", sample(garden.nodes.wikiLink) ?? "", " ", t("noted", { type: "comment", attrs: { threadId: "t2" } }))), cell("tableCell", { colwidth: [80] }, p("x"), drawing)] },
  ] },
  { type: "callout", attrs: { type: "warning", title: "Mind this" }, content: [p("body"), { ...drawing, attrs: { ...drawing.attrs, blockId: "second" } }, { type: "privateBlock", content: [p("HUSH")] }] },
));
const styledBlocks = sealNote(styled, KEY).blocks;
check(styledBlocks.map((b) => b.type).join() === "table,callout" && !JSON.stringify(styledBlocks).includes("HUSH"), "a table and a callout open as themselves, private words still left at home");
const reword = (value: unknown, from: string, to: string) => JSON.parse(JSON.stringify(value).replace(`"${from}"`, `"${to}"`));
const edits: Array<[string, string]> = [["Head", "Heading"], ["x", "why"], ["body", "the body"], ["Mind this", "Mind that"], ["warning", "tip"]];
for (const [from, to] of edits) {
  const saved = planEditorSave(styled, change(styled, reword(styledBlocks, from, to)), KEY);
  check(saved.status === "saved" && same(saved.target, reword(styled, from, to)), `changing "${from}" in a table or callout changes that and nothing else (${saved.status} ${saved.reason ?? ""})`);
}
const liveStyled = new Y.Doc();
applyNoteEdit(liveStyled, { mode: "replace", content: styled, destructiveApproved: true });
const liveBase = readNoteDocument(liveStyled);
check(sealNote(liveBase, KEY).revision === sealNote(styled, KEY).revision, "a live copy of them has the same revision as the stored one");
const liveEdit = applyEditorChange(liveStyled, { key: KEY, change: change(liveBase, reword(sealNote(liveBase, KEY).blocks, "x", "why")) });
check(liveEdit.status === "saved" && !liveEdit.corrected && same(canon(readNoteDocument(liveStyled)), reword(styled, "x", "why")), "and takes an edit to a cell, widths and all");
const odd = sealNote({ type: "doc", content: [{ type: "callout", attrs: { type: null, title: null }, content: [p("x")] }, { type: "callout", attrs: { type: "tip", title: 7 }, content: [p("x")] }] }, KEY);
check(odd.blocks.every((block) => block.type === SEALED_BLOCK), "a callout whose type or title isn't text is sealed, not drawn");
const success = canon(doc({ type: "callout", attrs: { type: "success", title: null }, content: [p("x")] }));
check(same(planEditorSave(success, change(success, reword(sealNote(success, KEY).blocks, "x", "y")), KEY).target, reword(success, "x", "y")), "a callout type the View has no name for is kept");
const vast = canon(doc(grid(...Array.from({ length: 400 }, (_, i) => [`r${i}`, "words", "words"])), p("end")));
const vastSealed = sealNote(vast, KEY);
check(vastSealed.blocks[0].type === SEALED_BLOCK && vastSealed.blocks.every((block) => JSON.stringify(block).length <= MAX_BLOCK_CHARS), "a table too big to travel in one piece stays sealed");
check(same(planEditorSave(vast, change(vast, [vastSealed.blocks[0], p("end!")]), KEY).target?.content?.[0], vast.content?.[0]), "and whole");

// Columns and tabs are written in where they are, and keep their shape.
const columns = (...parts: JSONContent[][]): JSONContent => ({ type: "columns", attrs: { blockId: "cols", columnCount: parts.length, gapSize: "large", columnBorder: "dashed", showContainer: false, showBackground: false }, content: parts.map((content) => ({ type: "column", content })) });
const tabs = (active: number, ...parts: Array<[string, ...JSONContent[]]>): JSONContent => ({ type: "tabs", attrs: { blockId: "tabs", activeTab: active, tabStyle: "pills", showContainer: true }, content: parts.map(([label, ...content]) => ({ type: "tabPanel", attrs: { label }, content })) });
const laid = canon(doc(
  columns([p("left"), { ...drawing, attrs: { ...drawing.attrs, blockId: "third" } }], [p("right"), table]),
  tabs(1, ["First", p("one")], ["Second", p("two"), { type: "privateBlock", content: [p("HUSH-tab")] }]),
  { type: "blockColumns", attrs: { blockId: "blocks" }, content: [{ type: "blockColumn", content: [p("here")] }, { type: "blockColumn", content: [p("there")] }] },
  p("end"),
));
const laidBlocks = sealNote(laid, KEY).blocks;
check(laidBlocks.map((b) => b.type).join() === "columns,tabs,blockColumns,paragraph" && !JSON.stringify(laidBlocks).includes("HUSH"), "columns and tabs open as themselves, private words still left at home");
check(laid.content?.[1].attrs?.showContainer === true, "the garden's server keeps the border around a set of tabs");
for (const [from, to] of [["left", "the left"], ["a1", "a one"], ["First", "Renamed"], ["two", "too"], ["there", "over there"]]) {
  const saved = planEditorSave(laid, change(laid, reword(laidBlocks, from, to)), KEY);
  check(saved.status === "saved" && same(saved.target, reword(laid, from, to)) && !saved.worthSnapshot, `changing "${from}" in columns or tabs changes that and nothing else (${saved.status} ${saved.reason ?? ""})`);
}
const liveLaid = new Y.Doc();
applyNoteEdit(liveLaid, { mode: "replace", content: laid, destructiveApproved: true });
const laidBase = readNoteDocument(liveLaid);
const laidEdit = applyEditorChange(liveLaid, { key: KEY, change: change(laidBase, reword(sealNote(laidBase, KEY).blocks, "two", "too")) });
check(laidEdit.status === "saved" && !laidEdit.corrected && same(canon(readNoteDocument(liveLaid)), reword(laid, "two", "too")), "a live copy takes an edit inside a tab, settings and all");
const fewer = structuredClone(laidBlocks);
fewer[1].content?.shift(); // the one with nothing sealed in it
check(planEditorSave(laid, change(laid, fewer), KEY).worthSnapshot === true, "deleting a tab makes a recovery copy");
check(sealNote({ type: "doc", content: [{ type: "tabs", attrs: {}, content: [{ type: "tabPanel", attrs: { label: 7 }, content: [p("x")] }] }] }, KEY).blocks[0].type === SEALED_BLOCK, "tabs whose name isn't text are sealed, not drawn");
const attrsOf = (extension: { config: { addAttributes?: unknown } }) => Object.keys((extension.config.addAttributes as (() => object) | undefined)?.call(extension) ?? {}).sort();
for (const [name, app, server] of [["columns", Columns, ServerColumns], ["blockColumns", BlockColumns, ServerBlockColumns], ["tabs", Tabs, ServerTabs], ["tabPanel", TabPanel, ServerTabPanel]] as const) {
  check(same(attrsOf(app), attrsOf(server)), `${name}: Thinketh and its server know the same settings (${attrsOf(app).filter((a) => !attrsOf(server).includes(a)).join()})`);
}
/** What is put on the clipboard, without the one attribute the garden also writes under its bare name. */
const html = (from: typeof garden, block: JSONContent) => {
  const node = from.nodeFromJSON(block);
  return JSON.stringify(node.type.spec.toDOM?.(node), (key, value) => (key === "blockType" ? undefined : value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([x], [y]) => (x < y ? -1 : 1))) : value));
};
for (const [i, block] of (laid.content ?? []).slice(0, 3).entries()) {
  const pairs = [[block, laidBlocks[i]], [block.content?.[0], laidBlocks[i].content?.[0]]] as Array<[JSONContent, JSONContent]>;
  for (const [stored, shown] of pairs) check(html(garden, stored) === html(view, shown), `${shown.type} is copied as the same HTML from both (${html(garden, stored)} ${html(view, shown)})`);
}

// ── 5. Two sets of changes combine ───────────────────────────────────────────
const [a, b, c] = [p("a"), p("b"), p("c")];
const clean = mergeBlocks([a, b, c], [p("a1"), b, c], [a, b, c, p("d")]);
check(clean.conflicts === 0 && text(resolveMerge(clean, "both")) === "a1|b|c|d", "changes in different places both land");
const twin = mergeBlocks([a, b], [a, p("b2")], [a, p("b2")]);
check(twin.conflicts === 0 && text(resolveMerge(twin, "both")) === "a|b2", "the same change twice is one change (a save whose reply was lost)");
const clash = mergeBlocks([a, b, c], [a, p("mine"), c], [a, p("theirs"), c]);
check(clash.conflicts === 1, "two changes to one paragraph are a conflict");
check(text(resolveMerge(clash, "both")) === "a|mine|theirs|c" && text(resolveMerge(clash, "mine")) === "a|mine|c" && text(resolveMerge(clash, "theirs")) === "a|theirs|c", "and each choice does what it says");
const list = (...items: string[]): JSONContent => ({ type: "bulletList", content: items.map((i) => ({ type: "listItem", content: [p(i)] })) });
const lists = mergeBlocks([list("1", "2", "3")], [list("1x", "2", "3")], [list("1", "2", "3", "4")]);
check(lists.conflicts === 0 && text(resolveMerge(lists, "both")) === "1x|2|3|4", "different items of one list are not a conflict");
check(mergeBlocks([list("1")], [list("1a")], [list("1b")]).conflicts === 1, "the same item is");
check(mergeBlocks([list("1", "2")], [list("1a", "2")], [list("1b", "2")]).conflicts === 1, "even when the list has other items, and none of them hides it");
const box = (title: string | null, ...words: string[]): JSONContent => ({ type: "callout", attrs: { type: "note", title }, content: words.map((word) => p(word)) });
const boxes = mergeBlocks([box(null, "1", "2")], [box(null, "1x", "2")], [box(null, "1", "2", "3")]);
check(boxes.conflicts === 0 && text(resolveMerge(boxes, "both")) === "1x|2|3", "nor are different paragraphs of one callout");
check(mergeBlocks([box(null, "1")], [box("Mine", "1")], [box(null, "1b")]).conflicts === 1, "a new title and new words in one callout are, since neither side saw the other");
check(mergeBlocks([box(null, "1", "2")], [box(null, "1", "2", "new")], [box(null, "1", "2", "new, edited")], true).conflicts === 1, "inside a callout too, one new paragraph seen twice is asked about");
const o3 = grid(["a", "b"], ["c", "d"], ["e", "f"]);
const cells = mergeBlocks([o3], [grid(["a", "b"], ["c1", "d"], ["e", "f"])], [grid(["a", "b"], ["c", "d1"], ["e", "f1"])]);
check(cells.conflicts === 0 && text(resolveMerge(cells, "both")) === "a|b|c1|d1|e|f1", "different cells of one table are not a conflict, even in one row");
check(mergeBlocks([o3], [grid(["a", "b"], ["c1", "d"], ["e", "f"])], [grid(["a", "b"], ["c2", "d"], ["e", "f"])]).conflicts === 1, "the same cell is");
check(mergeBlocks([o3], [grid(["a", "b", ""], ["c", "d", ""], ["e", "f", ""])], [grid(["a", "b"], ["c", "d"], ["e", "f"], ["g", "h"])]).conflicts === 1, "a new column here and a new row there are asked about, never made ragged");
check(mergeBlocks([o3], [grid(["c", "d"], ["e", "f"], ["g", "h"])], [grid(["a", "b"], ["c1", "d"], ["e", "f"])]).conflicts === 1, "so are rows that moved while someone edited one of them");
const [T0, sideways] = [tabs(0, ["A", p("a")], ["B", p("b")]), columns([p("a")], [p("b")])];
const lands = (o: JSONContent, x: JSONContent, y: JSONContent) => { const m = mergeBlocks([o], [x], [y]); return m.conflicts > 0 ? "asks" : resolveMerge(m, "both")[0]; };
check(same(lands(T0, tabs(0, ["A", p("a1")], ["B", p("b")]), tabs(1, ["A", p("a")], ["B!", p("b1")])), tabs(1, ["A", p("a1")], ["B!", p("b1")])), "writing in one tab here, and turning to, renaming and writing in another there, both land");
check(same(lands(T0, tabs(0, ["A", p("a1")], ["B", p("b")]), tabs(0, ["A!", p("a")], ["B", p("b")])), tabs(0, ["A!", p("a1")], ["B", p("b")])), "so do a tab's new name and new words in it");
check(same(lands(T0, tabs(0, ["A", p("a1")], ["B", p("b")]), tabs(2, ["A", p("a")], ["B", p("b")], ["C", p("c")])), tabs(2, ["A", p("a1")], ["B", p("b")], ["C", p("c")])), "and a tab added there while someone writes here");
check(lands(T0, tabs(0, ["A", p("a1")], ["B", p("b")]), tabs(0, ["A", p("a2")], ["B", p("b")])) === "asks" && lands(T0, tabs(0, ["X", p("a")], ["B", p("b")]), tabs(0, ["Y", p("a")], ["B", p("b")])) === "asks", "one paragraph written twice, or a tab given two names, is asked about");
check(lands(T0, tabs(1, ["A", p("a1")], ["B", p("b")]), tabs(2, ["A", p("a")], ["B", p("b1")])) !== "asks", "which tab each side was last on is never a question");
check(lands(T0, tabs(0, ["A", p("a1")], ["B", p("b")]), tabs(0, ["B", p("b")])) === "asks", "so is a tab deleted there while someone writes in it here");
check(same(lands(sideways, columns([p("a1")], [p("b")]), columns([p("a")], [p("b1")])), columns([p("a1")], [p("b1")])), "different columns are not a conflict");
check(same(lands(sideways, columns([p("a1")], [p("b")]), columns([p("a")], [p("b")], [p("c")])), columns([p("a1")], [p("b")], [p("c")])), "nor is a new column, and there are as many as it says");
check(lands(columns([p("")], [p("")]), columns([p("x")], [p("")]), columns([p("")], [p("")], [p("z")])) === "asks", "columns that can't be told apart are not guessed at");
const near = mergeBlocks([a, b], [p("a1"), b], [a, p("b1")]);
check(near.conflicts === 0 && text(resolveMerge(near, "both")) === "a1|b1", "changes to neighbouring paragraphs both land");
const under = mergeBlocks([a], [p("a typing")], [a, p("added below")]);
check(under.conflicts === 0 && text(resolveMerge(under, "both")) === "a typing|added below", "so does a paragraph added under the one being typed in");
const ends = mergeBlocks([a], [a, p("mine")], [a, p("theirs")]);
check(ends.conflicts === 0 && text(resolveMerge(ends, "both")) === "a|mine|theirs", "two additions in one place are both kept");
check(text(resolveMerge(mergeBlocks([a], [a, p("x")], [a, p("x")]), "both")) === "a|x", "the same addition twice is one");
const gone = mergeBlocks([a, b, c], [a, c], [a, p("b, reworked"), c]);
check(gone.conflicts === 1, "deleting what someone else reworked is a conflict");
check(sealNote({ type: "doc", content: [{ content: [{ text: "k", type: "text" }], type: "paragraph" }] }, KEY).revision === sealNote(doc(p("k")), KEY).revision, "the order a database keeps JSON keys in doesn't change the revision");
let seed = Number(process.env.SEED ?? 7);
/** mulberry32: repeatable, and even in its low bits. */
const rand = (n: number) => {
  seed = (seed + 0x6d2b79f5) | 0;
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
  return ((x ^ (x >>> 14)) >>> 0) % n;
};
let roundTrips = true;
for (let i = 0; i < 400; i += 1) {
  const from = Array.from({ length: rand(6) }, () => p("abc"[rand(3)]));
  const to = Array.from({ length: rand(6) }, () => p("abc"[rand(3)]));
  const s = spliceBetween(from, to);
  if (!same(s ? applySplice(from, s) : from, to)) roundTrips = false;
}
let laws = "";
for (let i = 0; i < 3000 && !laws; i += 1) {
  const some = () => Array.from({ length: rand(5) }, () => p("abcd"[rand(4)]));
  const [o, x, y] = [some(), some(), some()];
  const merged = (m: JSONContent[], n: JSONContent[]) => resolveMerge(mergeBlocks(o, m, n), "both");
  if (!same(merged(x, o), x) || !same(merged(o, y), y) || !same(merged(x, x), x)) laws = [o, x, y].map(text).join(" / ");
}
// Two people in one table, each typing in cells: every word lands in its own cell, or it asks.
let misplaced = "";
let combined = 0;
for (let i = 0; i < 3000 && !misplaced; i += 1) {
  const start = Array.from({ length: 3 }, (_, r) => Array.from({ length: 3 }, (_, c) => (rand(2) ? `${r}${c}` : "-")));
  const type = (who: string) => start.map((row, r) => row.map((word, c) => (rand(5) === 0 ? `${who}${r}${c}` : word)));
  const [x, y] = [type("m"), type("t")];
  const both = mergeBlocks([grid(...start)], [grid(...x)], [grid(...y)]);
  if (both.conflicts > 0) continue;
  combined += 1;
  const want = start.map((row, r) => row.map((word, c) => (x[r][c] !== word ? x[r][c] : y[r][c])));
  if (!same(resolveMerge(both, "both"), [grid(...want)])) misplaced = `${start.join("/")} + ${x.join("/")} + ${y.join("/")}`;
}
// The same for tabs and columns, with names changing and parts coming and going.
let astray = "";
let together = 0;
for (let i = 0; i < 3000 && !astray; i += 1) {
  const width = 2 + rand(2);
  const start = Array.from({ length: width }, (_, n) => `w${n}`);
  const side = (who: string) => {
    const now = start.map((word, n) => (rand(4) === 0 ? `${who}${n}` : word));
    if (rand(6) === 0) now.push(`${who}-new`);
    return now;
  };
  const build = rand(2) ? (words: string[]) => tabs(rand(3), ...words.map((word, n): [string, JSONContent] => [`T${n}`, p(word)])) : (words: string[]) => columns(...words.map((word) => [p(word)]));
  const [x, y] = [side("m"), side("t")];
  const both = mergeBlocks([build(start)], [build(x)], [build(y)]);
  if (both.conflicts > 0) continue;
  together += 1;
  const want = start.map((word, n) => (x[n] !== word ? x[n] : y[n])).concat(x.slice(width), y.slice(width));
  const got = resolveMerge(both, "both")[0];
  if (text([got]) !== want.join("|") || (got.type === "columns" && got.attrs?.columnCount !== got.content?.length)) astray = `${start} + ${x} + ${y} = ${text([got])}`;
}
check(!astray && together > 1000, `the same for tabs and columns (${together} of 3000 combined) ${astray}`);
check(!misplaced && combined > 1000, `words typed by two people in one table each land in their own cell (${combined} of 3000 combined) ${misplaced}`);
check(!laws, `merging with an unchanged side, or the same side twice, gives that side (3000 random notes) ${laws}`);
check(roundTrips, "a splice always rebuilds the new version (400 random pairs)");

// ── 6. Autosave keeps every word ─────────────────────────────────────────────
type Weather = "ok" | "fail" | "lose" | "deny" | "hang";
function world(start: JSONContent[]) {
  let now = 0;
  let nextTimer = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const w = {
    garden: canon(doc(...start)),
    title: "T",
    mine: [] as JSONContent[],
    myTitle: "T",
    weather: "ok" as Weather,
    online: true,
    latency: 50,
    states: [] as SaveState[],
    calls: 0,
    inFlight: 0,
    mostInFlight: 0,
    falseSaved: 0,
    engine: null as unknown as SaveEngine,
    view: () => sealNote(w.garden, KEY),
    async run(ms: number) {
      const end = now + ms;
      for (;;) {
        for (let i = 0; i < 12; i += 1) await Promise.resolve();
        const due = [...timers].filter(([, x]) => x.at <= end).sort((x, y) => x[1].at - y[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
  };
  const later = (ms: number) => new Promise<void>((done) => timers.set(nextTimer++, { at: now + ms, fn: done }));
  const save = async (args: SaveArgs): Promise<SaveReply> => {
    w.calls += 1;
    w.inFlight += 1;
    w.mostInFlight = Math.max(w.mostInFlight, w.inFlight);
    const weather = w.weather;
    try {
      await later(w.latency);
      if (weather === "deny") throw new SaveDeclined("no");
      if (weather === "fail") throw new Error("502");
      if (weather === "hang") await new Promise(() => undefined);
      let reply: SaveReply = { status: "unchanged" };
      if (args.title !== undefined) {
        if (args.title === w.title) reply.titleStatus = "saved";
        else if (args.baseTitle === w.title) { w.title = args.title; reply.titleStatus = "saved"; } else { reply.titleStatus = "conflict"; reply.title = w.title; }
      }
      if (args.base !== undefined) {
        const splice = { base: args.base, start: args.start ?? 0, remove: args.remove ?? 0, insert: JSON.parse(args.insert ?? "[]") as JSONContent[] };
        const plan = planEditorSave(w.garden, splice, KEY);
        reply = { ...reply, status: plan.status, unknownRefs: plan.unknownRefs };
        if (plan.target) { w.garden = plan.target; Object.assign(reply, settleEditorSave(w.garden, splice, KEY)); }
        if (plan.status === "stale") reply.now = { ...w.view(), next: null };
      }
      await later(w.latency);
      if (weather === "lose") throw new Error("reset");
      return reply;
    } finally {
      w.inFlight -= 1;
    }
  };
  w.engine = new SaveEngine({
    save,
    load: async (known) => { await later(w.latency); const v = w.view(); return { title: w.title, revision: v.revision, blocks: v.revision === known ? null : v.blocks }; },
    read: () => ({ title: w.myTitle, blocks: canonicalViewBlocks(w.mine) }),
    show: (blocks) => { w.mine = structuredClone(blocks); },
    showTitle: (value) => { w.myTitle = value; },
    dropSealed: () => undefined,
    onState: (state) => {
      w.states.push(state);
      if (state === "saved" && w.engine?.pending()) w.falseSaved += 1;
    },
    online: () => w.online,
    setTimer: (fn, ms) => { const id = nextTimer++; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimer: (id) => { timers.delete(id as number); },
  });
  const first = w.view();
  w.mine = structuredClone(first.blocks);
  w.engine.start({ title: w.title, ...first });
  return w;
}
const typeInto = (blocks: JSONContent[], at: number, word: string) => { const c = (blocks[at].content ??= []); if (c[0]) c[0] = { ...c[0], text: `${c[0].text} ${word}` }; else c.push(t(word)); };

/** The watcher on a fake clock. `answer` is what the garden says; "hang" never does. */
function lookout(answer: Look | "hang" = "same") {
  let now = 1_000_000;
  let id = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const o = {
    answer,
    seen: true,
    looks: 0,
    watcher: null as unknown as Watcher,
    async pass(ms: number) {
      const before = o.looks;
      const end = now + ms;
      for (;;) {
        for (let i = 0; i < 6; i += 1) await Promise.resolve();
        const due = [...timers].filter(([, x]) => x.at <= end).sort((x, y) => x[1].at - y[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
      return o.looks - before;
    },
    /** How many looks the person's return causes at once. */
    async back(times = 1) {
      const before = o.looks;
      for (let i = 0; i < times; i += 1) o.watcher.wake();
      await o.pass(0);
      return o.looks - before;
    },
  };
  o.watcher = new Watcher({
    look: () => { o.looks += 1; return o.answer === "hang" ? new Promise(() => undefined) : Promise.resolve(o.answer); },
    visible: () => o.seen,
    now: () => now,
    setTimer: (fn, ms) => { timers.set(id, { at: now + ms, fn }); return id++; },
    clearTimer: (timer) => { timers.delete(timer as number); },
  });
  o.watcher.start();
  return o;
}

async function watching(): Promise<void> {
  const MINUTE = 60_000;
  const calm = lookout();
  const first = await calm.pass(MINUTE);
  check(first === MINUTE / WATCH.close, `an open editor looks for changes by itself (${first} times in the first minute)`);
  await calm.pass(WATCH.closeFor);
  const later = await calm.pass(MINUTE);
  check(later <= MINUTE / WATCH.near, `less often when nothing is happening (${later} a minute)`);
  calm.answer = "changed";
  await calm.pass(WATCH.near);
  calm.answer = "same";
  check((await calm.pass(MINUTE)) >= 19, "and closely again once something changes");
  await calm.pass(WATCH.stopAfter);
  check((await calm.pass(24 * 60 * MINUTE)) === 0, "a note left open stops asking after half an hour without a change");
  check((await calm.back()) === 1 && (await calm.pass(MINUTE)) >= 19, "and starts again, at once, when the person returns");

  calm.seen = false;
  calm.watcher.sleep();
  check((await calm.pass(60 * MINUTE)) === 0, "out of sight it asks nothing");
  calm.watcher.touched();
  check((await calm.pass(MINUTE)) === 0, "whatever else happens");
  calm.seen = true;
  check((await calm.back(2)) === 1, "back in sight it asks once, at once");

  const down = lookout("failed");
  const tries = await down.pass(10 * MINUTE);
  check(tries >= 8 && tries <= 16, `a garden that doesn't answer is asked less and less (${tries} times in ten minutes)`);
  const no = lookout("refused");
  check((await no.pass(10 * MINUTE)) === 1, "a refusal by the chat app is not asked again");
  check((await no.back()) === 1, "until the person returns");
  const hung = lookout("hang");
  check((await hung.pass(10 * MINUTE)) === 1, "one question at a time");
  hung.answer = "same";
  hung.watcher.wake();
  check((await hung.pass(MINUTE)) >= 19, "and an answer that never came doesn't end it");
  const gone = lookout("gone");
  await gone.pass(MINUTE);
  gone.watcher.wake();
  check((await gone.pass(MINUTE)) === 0 && gone.looks === 1, "a deleted note is not asked about again");
}

async function autosave(): Promise<void> {
  const calm = world([p("one"), p("two")]);
  for (let i = 0; i < 5; i += 1) { typeInto(calm.mine, 0, `w${i}`); calm.engine.changed(); await calm.run(300); }
  check(calm.calls === 0 && calm.engine.state === "editing", "typing in a burst sends nothing until it pauses");
  await calm.run(TIMING.debounce + 200);
  check(calm.calls === 1 && calm.engine.state === "saved" && text(calm.garden.content ?? []).includes("w4"), "then one save holds all of it");
  await calm.run(60_000);
  await calm.engine.flush(true);
  check(calm.calls === 1, "an idle editor sends nothing, even when asked to save");
  for (let i = 0; i < 100; i += 1) { typeInto(calm.mine, 1, `x${i}`); calm.engine.changed(); await calm.run(200); }
  check(calm.calls >= 3 && calm.calls <= 6, `twenty seconds of typing without a pause saves every few seconds (${calm.calls - 1} times)`);

  const slow = world([p("one")]);
  slow.latency = 3000;
  for (let i = 0; i < 40; i += 1) { typeInto(slow.mine, 0, `s${i}`); slow.engine.changed(); await slow.run(400); }
  check(slow.mostInFlight === 1, "slow answers never overlap");
  check(slow.states.includes("waiting"), "a slow save says it may be waiting for the app");
  await slow.run(30_000);
  check(text(slow.garden.content ?? []).endsWith("s39") && slow.engine.state === "saved", "and the last word arrives");

  // What teardown relies on: the last words go too, not only the save already on its way.
  const leaving = world([p("one")]);
  leaving.latency = 500;
  typeInto(leaving.mine, 0, "a");
  const last = leaving.engine.flush();
  typeInto(leaving.mine, 0, "b");
  leaving.engine.changed();
  let left = "";
  void leaving.engine.flush().then(() => { left = text(leaving.garden.content ?? []); });
  await leaving.run(5000);
  await last;
  check(left === "one a b", "flushing during a save waits for it, then sends the rest");

  const no = world([p("one")]);
  no.weather = "deny";
  typeInto(no.mine, 0, "a");
  no.engine.changed();
  await no.run(5000);
  for (let i = 0; i < 20; i += 1) { typeInto(no.mine, 0, "b"); no.engine.changed(); await no.run(5000); }
  check(no.calls === 1 && no.engine.state === "paused", "after a refusal it doesn't ask again by itself");
  no.weather = "ok";
  await Promise.all([no.engine.flush(true), no.run(1000)]);
  check(no.calls === 2 && no.engine.state === "saved" && text(no.garden.content ?? []).endsWith("b"), "pressing Save sends everything");

  const dead = world([p("one")]);
  dead.weather = "fail";
  typeInto(dead.mine, 0, "a");
  dead.engine.changed();
  await dead.run(600_000);
  check(dead.calls === 1 + TIMING.retries.length && dead.engine.state === "failed" && dead.engine.detail !== "", `an outage is retried ${TIMING.retries.length} times, then says it failed`);
  dead.weather = "ok";
  dead.engine.reconnected();
  await dead.run(1000);
  check(dead.engine.state === "saved", "and recovers when the connection returns");

  const hung = world([p("one")]);
  hung.weather = "hang";
  typeInto(hung.mine, 0, "a");
  hung.engine.changed();
  await hung.run(TIMING.lost + 2000);
  hung.weather = "ok";
  await hung.run(TIMING.retries[0] + 1000);
  check(hung.engine.state === "saved" && text(hung.garden.content ?? []) === "one a", "an answer that never comes is given up on");

  const back = world([p("one"), p("two")]);
  back.garden = canon(doc(p("one"), p("two, theirs")));
  await Promise.all([back.engine.refresh(), back.run(500)]);
  check(text(back.mine) === "one|two, theirs" && back.calls === 0, "coming back shows what changed elsewhere, and saves nothing");

  back.title = "Renamed there";
  await Promise.all([back.engine.refresh(), back.run(500)]);
  check(back.myTitle === "Renamed there" && back.engine.state === "saved" && !back.engine.pending() && back.calls === 0, "a rename made elsewhere arrives too, though the text is the same");

  const title = world([p("one")]);
  title.title = "Theirs";
  title.myTitle = "Mine";
  title.engine.changed();
  await title.run(3000);
  check(title.engine.titleConflict === "Theirs" && title.title === "Theirs", "a title changed elsewhere is not overwritten");
  title.engine.resolveTitle("mine");
  await title.run(3000);
  check(title.title === "Mine" && title.engine.state === "saved", "until the person says so");
  title.myTitle = "   ";
  title.engine.changed();
  await title.run(3000);
  check(title.title === "Mine", "a blank title is never saved");
  title.weather = "lose";
  title.myTitle = "Mine, again";
  title.engine.changed();
  await title.run(2500);
  title.weather = "ok";
  await title.run(10_000);
  check(title.title === "Mine, again" && title.engine.state === "saved" && !title.engine.titleConflict, "a rename whose answer was lost settles by itself");

  // SEED=101 SESSIONS=5000 pnpm note-editor:check searches harder (minutes).
  const SESSIONS = Number(process.env.SESSIONS ?? 250);
  // Everything at once. Nobody deletes, so every word anyone typed must survive.
  let lostWords = "";
  let doubled = "";
  let unsettled = "";
  let falseSaved = 0;
  let questions = 0;
  for (let round = 0; round < SESSIONS; round += 1) {
    const w = world([p("p0"), p("p1"), p("p2"), p("p3")]);
    const words = ["p0", "p1", "p2", "p3"];
    let asked = 0;
    for (let step = 0; step < 14; step += 1) {
      const word = `r${round}s${step}`;
      const who = rand(3);
      if (who < 2) {
        if (rand(4) === 0) w.mine.splice(rand(w.mine.length + 1), 0, p(word));
        else typeInto(w.mine, rand(w.mine.length), word);
        w.engine.changed();
        words.push(word);
      } else {
        const theirs = structuredClone(w.garden.content ?? []);
        if (rand(3) === 0) theirs.push(p(word));
        else typeInto(theirs, rand(theirs.length), word);
        w.garden = canon(doc(...theirs));
        words.push(word);
      }
      w.weather = (["ok", "ok", "ok", "fail", "lose"] as const)[rand(5)];
      await w.run([100, 900, 2500, 7000][rand(4)]);
      if (rand(6) === 0) { void w.engine.refresh(); await w.run(40); }
      if (w.engine.conflict) { asked += 1; w.engine.resolve("both"); }
    }
    w.weather = "ok";
    for (let i = 0; i < 12 && (w.engine.state !== "saved" || i < 2); i += 1) {
      if (w.engine.conflict) { asked += 1; w.engine.resolve("both"); }
      void w.engine.flush(true);
      await w.run(20_000);
      // The watcher's next look.
      void w.engine.refresh();
      await w.run(1000);
    }
    const end = (text(w.garden.content ?? [])).split(/[ |]/);
    questions += asked;
    falseSaved += w.falseSaved;
    const missing = words.filter((word) => !end.includes(word));
    if (missing.length > 0) lostWords ||= `round ${round}: ${missing.join()} not in ${end.join(" ")}`;
    if (asked === 0 && end.length !== new Set(end).size) doubled ||= `round ${round}: ${end.join(" ")}`;
    if (w.engine.state !== "saved" || text(w.mine) !== text(w.view().blocks)) unsettled ||= `round ${round}: ${w.engine.state}`;
  }
  check(!lostWords, `${SESSIONS} stormy sessions, two people: no word is lost ${lostWords}`);
  check(!doubled, `and none is written twice unless "Keep both" was chosen ${doubled}`);
  check(!unsettled, `and the editor and the garden always end the same ${unsettled}`);
  check(falseSaved === 0, `and "Saved" was never said with words still unsaved (${falseSaved})`);
  check(questions > 20, `and real collisions did ask (${questions} times)`);
}

// ── 6b. A fold made here stays folded in an open Thinketh editor ─────────────
// Collaboration hands that editor every change as a replacement of the whole document.
const foldPlugins = (HeadingFold.config.addProseMirrorPlugins as unknown as (this: unknown) => EditorState["plugins"]).call({ editor: { isEditable: true }, options: { anchorIds: true } });
const H = (title: string, collapsed: boolean): JSONContent => ({ type: "heading", attrs: { level: 2, collapsed }, content: [t(title)] });
const arrives = (from: JSONContent[], to: JSONContent[]) => {
  const [was, now] = [from, to].map((content) => garden.nodeFromJSON(doc(...content)));
  const state = EditorState.create({ doc: was, plugins: foldPlugins });
  const tr = state.tr.replace(0, was.content.size, new Slice(Fragment.from(now.content), 0, 0)).setMeta("y-sync$", { isChangeOrigin: true });
  // It puts the cursor back where it was, too: here, in the first heading.
  const next = state.apply(tr.setSelection(Selection.atStart(tr.doc)));
  return (next.doc.toJSON().content as JSONContent[]).filter((n) => n.type === "heading").map((n) => (n.attrs?.collapsed ? "folded" : "open")).join();
};
check(arrives([H("A", false), p("a"), H("B", true), p("b")], [H("A", true), p("a"), H("B", true), p("b")]) === "folded,folded", "a fold that arrives by sync stays folded, and opens no other");
check(arrives([H("A", true), p("a"), H("B", false), p("b")], [H("A", true), p("a"), H("B", false), p("b, edited")]) === "folded,open", "so does a folded section when something else in the note changes");
check(arrives([H("A", true), p("a"), H("B", true), p("b")], [H("A", true), p("a, edited"), H("B", true), p("b")]) === "open,folded", "one that is itself changed opens, as it always has");

// ── 7. A locked box, and no AI where there is none ───────────────────────────
const script = NOTE_EDITOR_HTML.slice(NOTE_EDITOR_HTML.indexOf("<script>"));
for (const banned of ["XMLHttpRequest", "WebSocket", "EventSource", "sendBeacon", "importScripts", "localStorage", "sessionStorage", "indexedDB", "document.cookie", "ui/update-model-context", "ui/message", "sampling/createMessage", "new Function"]) {
  check(!script.includes(banned), `the View never uses ${banned}`);
}
check(!/\bfetch\(/.test(script) && !/\beval\(/.test(script), "the View never fetches or evaluates");
check(!/<(script|link|img|iframe)[^>]+(src|href)=/i.test(NOTE_EDITOR_HTML.slice(0, NOTE_EDITOR_HTML.indexOf("<script>"))) && !/url\(|@import/.test(NOTE_EDITOR_HTML.slice(0, NOTE_EDITOR_HTML.indexOf("<script>"))), "the View loads nothing from outside");
check((NOTE_EDITOR_HTML.match(/<\/script/gi) ?? []).length === 1, "nothing in the bundle ends its script early");
// 480,000 → 540,000 (2027-01-01): tables brought TipTap's table editing with them (about 55,000).
// → 560,000 (2027-01-02): columns and tabs (about 16,000).
check(NOTE_EDITOR_HTML.length < 560_000, `the View stays under 560,000 characters (${NOTE_EDITOR_HTML.length})`);
check(Object.values(NOTE_EDITOR_RESOURCE_META.ui.csp).every((l) => l.length === 0) && /\.v\d+\.html$/.test(NOTE_EDITOR_URI), "its CSP is declared empty and its address is versioned");
const strip = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
const source = (file: string) => strip(readFileSync(file, "utf8"));
const mcp = source("lib/domain/mcp/server.ts");
const quiet = /function withEditorSession<A>\([\s\S]*?\n}\n/.exec(mcp)?.[0] ?? "";
check(quiet.length > 0 && !/markAiActive|notePresence|noteItemUse|recordAiPresence/.test(quiet), "the editor's own calls never say an AI is at work");
for (const tool of ["garden_load_editor", "garden_save_editor"]) {
  const block = mcp.split("server.registerTool(").find((c) => c.trimStart().startsWith(`"${tool}"`)) ?? "";
  check(block.includes("withEditorSession(") && block.includes("_meta: APP_ONLY_TOOL_META") && block.includes('requireCapability(s, "garden:write-files"'), `${tool} is app-only, quiet, and checks the grant`);
}
check(/"garden_save_editor",[\s\S]{0,500}?annotations: WRITE,/.test(mcp), "saving is declared as the write it is");
const described = (tool: string) => new RegExp(`"${tool}",[\\s\\S]{0,200}?description:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(mcp)?.[1] ?? "";
check(described("garden_open_editor").includes("blank note") && described("garden_write_note").includes("use garden_open_editor") && /the USER is, so call garden_open_editor/.test(mcp), "asked for a blank note, an assistant is sent to the editor from the instructions and from both tools");
const tools = source("lib/domain/mcp/tools/note-editor.ts");
check(!/ok\([^)]*ticket/.test(tools) && (tools.match(/ticketIsValid\(/g) ?? []).length === 2, "both app-only tools check the ticket, and it never goes in text");
const hocuspocus = source("server/hocuspocus/server.ts");
check(/stored !== result\.revision/.test(hocuspocus), "the collaboration server confirms storage before it says saved");

// ── 8. The garden's own look ─────────────────────────────────────────────────
// Every text color on every ground the View's stylesheet puts it on, hovered or not.
const WORN: Array<[text: keyof LookRoles, ground: keyof LookRoles]> = [
  ["ink", "paper"], ["quiet", "paper"], ["heading", "paper"], ["accent", "paper"],
  ["bar-ink", "bar"], ["bar-quiet", "bar"], ["bar-heading", "bar"], ["bar-bad", "bar"], ["bar-accent", "bar"],
  ["well-ink", "well"], ["on-ink", "on"],
];
const roleCount = Object.keys(editorLook(null).light).length;
for (const palette of PALETTES) {
  const look = editorLook({ ui: { palette: palette.id } });
  check(lookVariables(JSON.parse(JSON.stringify(look))).length === roleCount, `${palette.id}: every role reaches the View as a plain color`);
  for (const mode of ["light", "dark"] as const) {
    for (const [text, ground] of WORN) {
      const under = parseColor(look[mode][ground]);
      const grounds = [over(under, [255, 255, 255]), over(parseColor(look[mode].wash), over(under, [255, 255, 255]))];
      const worst = Math.min(...grounds.map((g) => wcagRatio(over(parseColor(look[mode][text]), g), g)));
      check(worst >= WCAG_TEXT_MIN, `${palette.id} ${mode}: ${text} on ${ground} is ${worst.toFixed(2)}:1`);
    }
  }
}
const shell = readFileSync("lib/domain/mcp/cards/note-editor-view/shell.html", "utf8");
const asked = new Set([...shell.matchAll(/var\(--g-([a-z-]+)/g)].map((m) => m[1]));
check(same([...asked].sort(), Object.keys(editorLook(null).light).sort()), `the stylesheet reads exactly the roles the server sends (${[...asked].join()})`);
for (const none of [null, {}, { ui: { palette: "gone" } }, { ui: { palette: 7 } }]) check(same(editorLook(none), editorLook({ ui: { palette: DEFAULT_PALETTE_ID } })), "no palette, or one that no longer exists, is the default");
check(lookVariables({ light: { ink: "url(https://x)", paper: "#fff", "a;b": "#000" }, dark: { ink: "#000", paper: "#000", "a;b": "#000" } }).length === 1 && lookVariables(undefined).length === 0, "the View takes plain colors and nothing else");
const nodes = (svg: string) => [...svg.matchAll(/ d="([^"]+)"|<circle ([^/]+)\/>/g)].map((m) => m[1] ?? m[2]);
const drawn = nodes(readFileSync("app/icon.svg", "utf8"));
check(drawn.length > 3 && same(nodes(/<svg class="mark"[\s\S]*?<\/svg>/.exec(NOTE_EDITOR_HTML)?.[0] ?? ""), drawn), "the mark in the header is the site's favicon");
check(!(NOTE_EDITOR_PAST_URIS as readonly string[]).includes(NOTE_EDITOR_URI), "the View's address is not one of its past ones");

watching().then(autosave).then(() => {
console.log(failures === 0 ? `✓ note-editor:check — ${passed} checks` : `✗ note-editor:check — ${failures} failed, ${passed} passed`);
process.exit(failures === 0 ? 0 : 1);
});
