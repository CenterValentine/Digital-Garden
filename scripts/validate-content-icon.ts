/**
 * One look per item, one look per workspace row (owner, 2026-12-18).
 *
 *   1. A tab looks like its file in the tree — icon AND colour. Both render
 *      through `ContentIcon`, so the rules live once: a document keeps its own
 *      glyph and tint (a custom icon never hides what a .docx is), custom icons
 *      apply only where the user may set one, a charter gets the scroll, a
 *      broken shortcut the unlink glyph, a folder opens.
 *   2. The tab can reach those facts: the tree publishes them to
 *      `content-icon-store` (merging, rewriting only what changed), and a file
 *      the tree hasn't loaded still gets its document glyph from the tab's
 *      title.
 *   3. The two workspace menus (click dropdown, drag-and-drop panel) draw a row
 *      from the SAME parts (`workspace-row-parts.tsx`): they may differ in what
 *      a row does, not in how it looks.
 *
 * Run: pnpm content-icon:check  (CONTENT_ICON_ROOT=<copy> mutation-tests the
 * source pins; the behaviour checks always run against the checkout under test.)
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as LucideIcons from "lucide-react";
import type { ReactElement } from "react";
import { ContentIcon, iconFactsOf, type ContentIconFacts } from "@/lib/domain/content/content-icon";
import { documentIconFor } from "@/lib/domain/content/document-icons";
import { useContentIconStore } from "@/state/content-icon-store";
import type { TreeNode } from "@/lib/domain/content/types";

const ROOT = process.env.CONTENT_ICON_ROOT || process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const strip = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

let failures = 0;
function check(name: string, ok: boolean, detail?: string) {
  if (ok) return console.log(`ok   ${name}`);
  failures++;
  console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
}

// ContentIcon is a plain function returning one element: call it, read the element.
const draw = (facts: ContentIconFacts, isOpen = false) =>
  ContentIcon({ facts, isOpen }) as ReactElement<{ className?: string }>;
const L = LucideIcons as unknown as Record<string, unknown>;
const cls = (el: ReactElement<{ className?: string }>) => el.props.className ?? "";

// ── 1. The rules ────────────────────────────────────────────────────────────
const docx = documentIconFor({ fileName: "resume-template-malformed.docx" });
const word = draw({ contentType: "file", fileName: "resume-template-malformed.docx" });
check("a .docx gets its document glyph", word.type === L[docx.icon], String(word.type));
check("…and its document tint", cls(word).includes(docx.tone), cls(word));
const hidden = draw({ contentType: "file", fileName: "a.docx", customIcon: "lucide:Star", iconColor: "text-red-500" });
check("a custom icon never hides what a document is", hidden.type === L[docx.icon] && !cls(hidden).includes("text-red-500"));

const custom = draw({ contentType: "note", customIcon: "lucide:Star", iconColor: "text-red-500" });
check("a note's custom icon and colour apply", custom.type === L.Star && cls(custom).includes("text-red-500"));
const plain = draw({ contentType: "note" });
check("a plain note: file-text in the default tint", plain.type === L.FileText && cls(plain).includes("text-gray-600"));
const charter = draw({ contentType: "note", charter: true });
check("a charter note gets the scroll, indigo", charter.type === L.ScrollText && cls(charter).includes("indigo"));
check("an explicit custom icon still beats the charter scroll", draw({ contentType: "note", charter: true, customIcon: "lucide:Star" }).type === L.Star);
const emoji = draw({ contentType: "note", customIcon: "emoji:🌱" });
check("an emoji custom icon renders the emoji", emoji.type === "span" && (emoji.props as { children?: unknown }).children === "🌱");

check("a folder is closed or open", draw({ contentType: "folder" }).type === L.Folder && draw({ contentType: "folder" }, true).type === L.FolderOpen);
check("a broken shortcut shows the unlink glyph", draw({ contentType: "shortcut", shortcut: { targetId: null, targetDeleted: false, targetContentType: "note" } }).type === L.Unlink);
check("a shortcut borrows its target's icon", draw({ contentType: "shortcut", shortcut: { targetId: "t", targetDeleted: false, targetContentType: "note" } }).type === L.FileText);
check("drawings show their engine", draw({ contentType: "visualization", vizEngine: "excalidraw" }).type === L.Pencil && draw({ contentType: "visualization", vizEngine: "diagrams-net" }).type === L.Network);
check("an unknown type falls back to the file glyph", draw({ contentType: "zzz" }).type === L.File);

const node = {
  id: "n", contentType: "file", customIcon: null, iconColor: null,
  file: { fileName: "a.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  note: { playbook: true },
} as unknown as TreeNode;
const facts = iconFactsOf(node);
check("iconFactsOf lifts the file, the charter (legacy playbook too) and the type", facts.fileName === "a.docx" && facts.charter === true && facts.contentType === "file");

// ── 2. The store ────────────────────────────────────────────────────────────
const tree = [
  { id: "a", contentType: "folder", customIcon: null, iconColor: null, children: [
    { id: "b", contentType: "file", customIcon: null, iconColor: null, file: { fileName: "b.xlsx", mimeType: "" }, children: [] },
  ], references: [{ id: "r", contentType: "file", customIcon: null, iconColor: null, file: { fileName: "r.png", mimeType: "" }, children: [] }] },
] as unknown as TreeNode[];
const store = useContentIconStore;
store.getState().setFromTree(tree);
check("the store keeps nested children and references", !!store.getState().byId.a && !!store.getState().byId.b && !!store.getState().byId.r);
const before = store.getState().byId;
store.getState().setFromTree(tree);
check("an unchanged tree rewrites nothing (no tab re-renders)", store.getState().byId === before);
const changed = JSON.parse(JSON.stringify(tree)) as TreeNode[];
changed[0].children[0].customIcon = "lucide:Star";
store.getState().setFromTree(changed);
check("a changed node updates just its entry", store.getState().byId.b.facts.customIcon === "lucide:Star" && store.getState().byId.a === before.a);
store.getState().setFromTree([{ id: "z", contentType: "note", customIcon: null, iconColor: null, children: [] }] as unknown as TreeNode[]);
check("a scoped tree MERGES: entries it doesn't show survive", !!store.getState().byId.b && !!store.getState().byId.z);
store.getState().setFromTree([{ id: "m", isShortcutMirror: true, contentType: "note", customIcon: null, iconColor: null, children: [] }] as unknown as TreeNode[]);
check("mirror rows (synthetic ids) are never recorded", !store.getState().byId.m);

// ── 3. The seams ────────────────────────────────────────────────────────────
const fileNode = strip(read("components/content/FileNode.tsx"));
check("FileNode draws through ContentIcon", /<ContentIcon facts=\{iconFactsOf\(data\)\}/.test(fileNode));
check("FileNode keeps no icon switch of its own", !/case "visualization"/.test(fileNode) && !/documentIconFor/.test(fileNode));

const tabIcon = strip(read("components/content/headers/TabIcon.tsx"));
check("TabIcon reads the tree's facts", /useContentIconStore\(/.test(tabIcon) && /<ContentIcon[^>]*facts=\{charter \? \{ \.\.\.entry\.facts, charter: true \} : entry\.facts\}/.test(tabIcon));
check("a file the tree hasn't loaded still gets its document glyph from the tab title", /contentType === "file"[\s\S]{0,160}fileName:\s*title/.test(tabIcon));
check("anything else keeps the content-type icon (virtual tabs)", /getTabIcon\(contentType\)/.test(tabIcon));
const header = strip(read("components/content/headers/MainPanelHeader.tsx"));
check("the tab strip draws <TabIcon>, not its own mapping", /<TabIcon\b/.test(header) && !/getTabIcon\(tab\.contentType\)/.test(header));
check("the tree publishes icon facts to the store", /useContentIconStore\.getState\(\)\.setFromTree\(treeData\)/.test(strip(read("components/content/content/LeftSidebarContent.tsx"))));

const parts = strip(read("extensions/workplaces/components/workspace-row-parts.tsx"));
const selector = strip(read("extensions/workplaces/components/WorkspaceSelector.tsx"));
const drop = strip(read("extensions/workplaces/shell/WorkspaceDropTarget.tsx"));
check("the parts own the menu surface and heading", /export const MENU_SURFACE_CLASS/.test(parts) && /export const MENU_HEADING_CLASS/.test(parts));
check("the click menu takes its surface, row tone, count chip and view eye from the parts", /MENU_SURFACE_CLASS/.test(selector) && /workspaceRowToneClass\(/.test(selector) && /<TabCountChip\b/.test(selector) && /<ViewEye\b/.test(selector));
check("the drop panel draws each workspace through WorkspaceRowFace", /<WorkspaceRowFace\b/.test(drop) && /workspaceRowToneClass\(/.test(drop));
check("the drop panel takes the same surface and heading", /MENU_SURFACE_CLASS/.test(drop) && /className=\{MENU_HEADING_CLASS\}/.test(drop));
const SURFACE_COPY = /bg-white\/95 text-gray-900 shadow-lg backdrop-blur-sm dark:bg-gray-900\/95/;
check("neither menu keeps its own copy of the menu surface", !SURFACE_COPY.test(selector) && !SURFACE_COPY.test(drop));
check("neither menu keeps its own count chip or workspace icon renderer", !/TAB_COUNT_CHIP_CLASS\} \$\{\s*isActive/.test(drop) && !/function renderWorkspaceIcon/.test(selector) && !/function renderWorkspaceIcon/.test(drop));

if (failures) {
  console.error(`\ncontent-icon:check — ${failures} failure(s)`);
  process.exit(1);
}
console.log("\ncontent-icon:check — a tab looks like its file in the tree; both workspace menus draw a row from the same parts");
