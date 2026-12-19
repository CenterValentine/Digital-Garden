/**
 * containers:check — every note holds content (2026-12-02), and every place
 * that has to know reads the ONE table (lib/domain/content/containers.ts).
 *
 * Pins:
 *  1. the holding table and its predicates;
 *  2. the seams that decide "may this hold content" (tree, routes, MCP, AI);
 *  3. the AI seams that tell an agent what a note holds (holds-index.ts);
 *  4. subtree trash (lib/features/trash/subtree.ts): delete, restore, purge;
 *  5. icons (document-icons.ts): documents always show their type; folders
 *     take custom icons; a folder's view no longer picks its icon.
 *
 * Pure + source pins; no database. Mutation-tested (see the PR).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  HOLDING_POLICY,
  canHoldContent,
  holdingContentTypes,
  holdingTypesPhrase,
  isHolderType,
} from "../lib/domain/content/containers";
import { holdsContent } from "../lib/domain/content/charter-container";
import { documentIconFor, supportsCustomIcon } from "../lib/domain/content/document-icons";

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}
const read = (path: string) => readFileSync(path, "utf8");
const count = (text: string, needle: string) => text.split(needle).length - 1;

console.log("the holding table");
check("folder is a container; note and Live Demo are holders; everything else a leaf", () => {
  // A Live Demo holds its site's files (LIVE-DEMOS-PLAN.md §4) but stays a demo.
  for (const [type, policy] of Object.entries(HOLDING_POLICY)) {
    const expected = type === "folder" ? "container" : type === "note" || type === "demo" ? "holder" : "leaf";
    assert.equal(policy, expected, `${type} should be ${expected}`);
  }
});
check("predicates read the table; the charter flag no longer matters", () => {
  assert.equal(canHoldContent({ contentType: "folder" }), true);
  assert.equal(canHoldContent({ contentType: "note" }), true);
  assert.equal(canHoldContent({ contentType: "file" }), false);
  assert.equal(canHoldContent({ contentType: "data" }), false);
  assert.equal(canHoldContent({ contentType: null }), false);
  assert.equal(isHolderType({ contentType: "note" }), true);
  assert.equal(isHolderType({ contentType: "folder" }), false);
  assert.equal(holdsContent({ contentType: "note", note: {} }), true);
  assert.equal(holdsContent({ contentType: "note", note: { charter: false } }), true);
});
check("parent lists and refusal wording come from the table", () => {
  assert.deepEqual(holdingContentTypes(), ["folder", "note", "demo"]);
  assert.equal(holdingTypesPhrase(), "a folder, a note or a demo");
});

console.log("\nseams that decide whether something may hold content");
check("tree: drop rules, create target, paste", () => {
  assert.ok(read("lib/features/content/drop-rules.ts").includes("if (canHoldContent(parent)) return true;"));
  assert.ok(read("lib/domain/content/create-target.ts").includes("holdsContent(node)"));
  assert.ok(read("components/content/FileNode.tsx").includes("isFolder: holdsContent(data)"));
});
check("move rules nest under any holder (one service: tree drag + Finder)", () => {
  // The rules live in the shared move service; the route only calls it.
  const move = read("lib/domain/content/move-content.ts");
  assert.ok(/isHolderNesting =\s*canHoldContent\(/.test(move));
  assert.equal(move.includes("isCharterNote("), false);
  const route = read("app/api/content/content/move/route.ts");
  assert.ok(route.includes("moveContent("), "the move route must delegate to moveContent");
  assert.equal(route.includes("canHoldContent("), false, "no second copy of the rules in the route");
});
check("create-document and simple upload accept any holder", () => {
  assert.ok(read("app/api/content/content/create-document/route.ts").includes("!canHoldContent(parent)"));
  assert.ok(read("app/api/content/content/upload/simple/route.ts").includes("!canHoldContent(parent)"));
});
check("folder view route serves any holder", () => {
  assert.equal(count(read("app/api/content/folder/[id]/view/route.ts"), "!holdsContent({"), 2);
});
check("MCP write/upload/create-folder parents read the table", () => {
  const files = read("lib/domain/mcp/tools/files.ts");
  assert.equal(files.includes('["folder"]'), false, "no folder-only parent left in MCP files");
  assert.ok(count(files, "holdingContentTypes()") >= 3);
});
check("AI create tools' explicit parents read the table", () => {
  assert.ok(count(read("lib/domain/ai/tools/registry.ts"), "contentType: { in: holdingContentTypes() }") >= 4);
});
check("AI context refresh descends into holders, not databases", () => {
  assert.ok(read("lib/domain/ai-context/context-refresh.ts").includes("if (canHoldContent(child)) {"));
  assert.ok(read("lib/domain/ai-context/metadata.ts").includes("canHoldContent(node)"));
});
check("a charter's quest artifacts home inside it (D7)", () => {
  const quests = read("lib/domain/ai/quests.ts");
  assert.ok(quests.includes("canHoldContent(note) ? note.id : note.parentId"));
  assert.ok(quests.includes("canHoldContent(charter) ? charter.id : charter.parentId"));
});

console.log("\nAI reads say what a note holds (holds-index.ts)");
check("every note-read seam calls describeHeldContent", () => {
  for (const path of [
    "lib/domain/ai/tools/editor-tools.ts",
    "app/api/ai/chat/route.ts",
    "lib/domain/ai/tools/registry.ts",
    "lib/domain/mcp/tools/read.ts",
  ]) {
    assert.ok(read(path).includes("await describeHeldContent("), `${path} must describe held content`);
  }
});

console.log("\nsubtree trash (lib/features/trash/subtree.ts)");
check("delete stamps the subtree with the item's instant (one service: web Delete + Finder)", () => {
  assert.ok(read("lib/domain/content/trash-content.ts").includes("trashDescendants(id, userId, now)"));
  assert.ok(read("app/api/content/content/[id]/route.ts").includes("trashContent({"), "the content DELETE must delegate to trashContent");
});
check("restore and purge work on subtrees; the cron purges per root", () => {
  const service = read("lib/features/trash/service.ts");
  assert.ok(service.includes("await restoreDescendants(id, node.deletedAt)"));
  assert.ok(count(service, "hardDeleteSubtree(") >= 2);
  assert.equal(/contentNode\.deleteMany\(\{\s*where: \{ deletedAt: \{ lt: cutoff \} \}/.test(service), false,
    "the single expired deleteMany fails on the parent→child FK");
  assert.equal(service.includes("contentNode.delete({ where: { id } })"), false);
});
check("subtree purge deletes rows before blobs", () => {
  const subtree = read("lib/features/trash/subtree.ts");
  assert.ok(subtree.indexOf("contentNode.deleteMany({ where: { id: { in: ids } } })") < subtree.indexOf("provider.deleteFile(key)"));
});
check("duplicate copies live children only", () => {
  assert.ok(read("app/api/content/content/duplicate/route.ts").includes("where: { parentId: original.id, deletedAt: null }"));
});

console.log("\nicons (document-icons.ts)");
check("custom icons: folders and notes yes; documents, shortcuts, drawings never", () => {
  for (const type of ["folder", "note", "data", "chat", "external", "workflow", "hope"]) {
    assert.equal(supportsCustomIcon({ contentType: type }), true, type);
  }
  for (const type of ["file", "code", "html", "template", "shortcut", "visualization"]) {
    assert.equal(supportsCustomIcon({ contentType: type }), false, type);
  }
});
check("every document kind has its own look, and none borrows the note glyph", () => {
  const word = documentIconFor({ mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const slides = documentIconFor({ mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
  const pdf = documentIconFor({ mimeType: "application/pdf" });
  const md = documentIconFor({ mimeType: "", fileName: "notes.md" });
  assert.equal(slides.icon, "Presentation");
  assert.notEqual(word.tone, pdf.tone);
  for (const doc of [word, slides, pdf, md, documentIconFor({ fileName: "a.txt" }), documentIconFor({ fileName: "x.docx" })]) {
    assert.notEqual(doc.icon, "FileText", "FileText is the NOTE glyph");
  }
});
check("the tree and People panel honour the rule; the server enforces it", () => {
  // The tree's icon rules live in ONE module (content-icon.tsx) that the tree
  // and the tab strip both draw through; FileNode only hands it the node.
  const node = read("components/content/FileNode.tsx");
  const icon = read("lib/domain/content/content-icon.tsx");
  assert.ok(icon.includes("customizable && facts.customIcon"));
  assert.ok(icon.includes("documentIconFor("));
  assert.ok(node.includes("<ContentIcon facts={iconFactsOf(data)}"));
  assert.equal(node.includes("data.folder?.viewMode"), false, "a folder's view must not pick its icon");
  assert.equal(icon.includes("folder?.viewMode"), false, "a folder's view must not pick its icon");
  // The people panel no longer keeps its own copy of the rule: it hands the node's icon facts to the shared module.
  const people = read("components/content/people/PeoplePanel.tsx");
  assert.ok(people.includes("customIcon={content.customIcon}") && people.includes("<ItemIcon"));
  assert.equal(people.includes("customizable && content.customIcon"), false, "the people panel must not keep its own custom-icon rule");
  assert.ok(read("app/api/content/content/[id]/route.ts").includes("!supportsCustomIcon(existing)"));
});

console.log(`\ncontainers:check passed (${passed} checks)`);
