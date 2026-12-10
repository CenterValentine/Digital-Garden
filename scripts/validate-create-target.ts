/**
 * Create-target gate: every "+" create resolves its parent with one rule
 * (lib/domain/content/create-target.ts). Runs with `pnpm create-target:check`.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  resolveCreateAnchor,
  resolveCreateParent,
  toServerParent,
  type CreateTargetNode,
} from "../lib/domain/content/create-target";

const nodes: CreateTargetNode[] = [
  { id: "folderA", contentType: "folder", parentId: null },
  { id: "noteInA", contentType: "note", parentId: "folderA" },
  { id: "shortcutInA", contentType: "shortcut", parentId: "folderA" },
  { id: "rootNote", contentType: "note", parentId: null },
  { id: "fileInA", contentType: "file", parentId: "folderA" },
  { id: "orphan", contentType: "file", parentId: "trashedFolder" },
  // view-scoped tree: top level items hang off the (hidden) view root
  { id: "viewFolder", contentType: "folder", parentId: "viewRoot" },
  { id: "viewNote", contentType: "note", parentId: "viewRoot" },
  { id: "viewFile", contentType: "file", parentId: "viewRoot" },
  // Every note holds content (containers.ts, 2026-12-02); a charter is just a note here.
  { id: "charterInA", contentType: "note", parentId: "folderA", note: { charter: true } },
  { id: "noteInCharter", contentType: "note", parentId: "charterInA" },
];
const findNode = (id: string) => nodes.find((node) => node.id === id) ?? null;
const resolve = (explicitParentId: string | null, selectedIds: string[], viewRootId: string | null = null) =>
  resolveCreateParent({ explicitParentId, selectedIds, findNode, viewRootId });

let checks = 0;
function check(name: string, fn: () => void) {
  fn();
  checks += 1;
  console.log(`  ✓ ${name}`);
}

check("explicit folder wins over the selection", () => {
  assert.equal(resolve("folderA", ["rootNote"]), "folderA");
});
check("explicit item that can't hold content (file, shortcut) → sibling (its parent)", () => {
  assert.equal(resolve("fileInA", []), "folderA");
  assert.equal(resolve("shortcutInA", []), "folderA");
});
check("owner D1: a selected NOTE takes a + New inside it, like a folder", () => {
  assert.equal(resolve("noteInA", []), "noteInA");
  assert.equal(resolve(null, ["noteInA"]), "noteInA");
  assert.equal(resolve(null, ["rootNote"]), "rootNote");
  assert.equal(resolve(null, ["noteInCharter"]), "noteInCharter");
});
check("selected folder → inside it; selected item that can't nest → its parent", () => {
  assert.equal(resolve(null, ["folderA"]), "folderA");
  assert.equal(resolve(null, ["fileInA"]), "folderA");
  assert.equal(resolve(null, ["shortcutInA"]), "folderA");
});
check("a charter is a note: inside it", () => {
  assert.equal(resolve("charterInA", []), "charterInA");
  assert.equal(resolve(null, ["charterInA"]), "charterInA");
});
check("nothing / multiple / stale / virtual selection → top of tree", () => {
  assert.equal(resolve(null, []), null);
  assert.equal(resolve(null, ["folderA", "rootNote"]), null);
  assert.equal(resolve(null, ["gone"]), null);
  assert.equal(resolve(null, ["reader:library"]), null);
});
check("orphan of a trashed folder → top of tree, never the dead id", () => {
  assert.equal(resolve(null, ["orphan"]), null);
  assert.equal(resolve("trashedFolder", []), null);
});
check("view scope: top level is tree-space null, server-space view root", () => {
  assert.equal(resolve(null, [], "viewRoot"), null);
  assert.equal(resolve(null, ["viewNote"], "viewRoot"), "viewNote");
  assert.equal(resolve(null, ["viewFile"], "viewRoot"), null);
  assert.equal(resolve("viewRoot", [], "viewRoot"), null);
  assert.equal(resolve(null, ["viewFolder"], "viewRoot"), "viewFolder");
  assert.equal(toServerParent(null, "viewRoot"), "viewRoot");
  assert.equal(toServerParent(null, null), null);
  assert.equal(toServerParent("viewFolder", "viewRoot"), "viewFolder");
});
check("people virtual + optimistic temp parents pass through", () => {
  assert.equal(resolve("peopleGroup:g1", []), "peopleGroup:g1");
  assert.equal(resolve("temp-123", []), "temp-123");
  assert.equal(toServerParent("person:p1", "viewRoot"), "person:p1");
});

const anchor = (candidateId: string | null, viewRootId: string | null = null) =>
  resolveCreateAnchor({
    candidateId,
    resolvedParentId: resolveCreateParent({
      explicitParentId: null,
      selectedIds: candidateId ? [candidateId] : [],
      findNode,
      viewRootId,
    }),
    findNode,
    viewRootId,
  });
check("made beside a row that can't nest → lands right after that row (owner, 2026-12-02)", () => {
  assert.equal(anchor("fileInA"), "fileInA");
  assert.equal(anchor("shortcutInA"), "shortcutInA");
  assert.equal(anchor("viewFile", "viewRoot"), "viewFile");
});
check("no anchor when the create goes INSIDE, or there's no real row", () => {
  assert.equal(anchor("noteInA"), null);
  assert.equal(anchor("folderA"), null);
  assert.equal(anchor(null), null);
  assert.equal(anchor("gone"), null);
  assert.equal(anchor("peopleGroup:g1"), null);
});
check("a row that holds content is never an anchor, even in the same list (a stray hint)", () => {
  assert.equal(resolveCreateAnchor({ candidateId: "noteInA", resolvedParentId: "folderA", findNode, viewRootId: null }), null);
  assert.equal(resolveCreateAnchor({ candidateId: "charterInA", resolvedParentId: "folderA", findNode, viewRootId: null }), null);
});
check("an anchor from another list than the one the create lands in is ignored", () => {
  assert.equal(
    resolveCreateAnchor({ candidateId: "fileInA", resolvedParentId: "viewFolder", findNode, viewRootId: null }),
    null,
  );
});
check("the tree, the menu and both create routes carry the anchor", () => {
  const sidebar = readFileSync("components/content/content/LeftSidebarContent.tsx", "utf8");
  const handleCreate = sidebar.slice(sidebar.indexOf("  const handleCreate = async ("));
  assert.ok(/=> \{\s*\/\/ First, synchronously[\s\S]{0,200}const hintedAnchorId = takeCreateAnchorHint\(\);/.test(handleCreate),
    "the hint must be taken before any branch or await");
  assert.ok(sidebar.includes('position: afterId ? { afterId } : "top",'));
  assert.ok(sidebar.includes("afterId: afterId ?? null,"));
  assert.ok(readFileSync("components/content/context-menu/file-tree-actions.tsx", "utf8").includes("withCreateAnchorHint(anchorId,"));
  assert.ok(readFileSync("app/api/content/content/route.ts", "utf8").includes("placement: { afterId },"));
  assert.ok(readFileSync("app/api/content/content/create-document/route.ts", "utf8").includes("placement: { afterId },"));
});

console.log(`create-target:check passed (${checks} checks)`);
