/**
 * The chat note editor's document schema: the part of a garden note a person can
 * edit natively inside an AI chat, plus three placeholders for everything else.
 *
 * Shared by the View (bundled for the browser), the app server, the collaboration
 * server and the gate, so all four agree on what "native" means. No server imports.
 *
 * NOT a second document format. A note is stored in the garden's own schema
 * (`getCollaborationServerExtensions`); this is a projection of it. Native nodes keep
 * their names and attributes exactly, and `sealedBlock` / `sealedInline` /
 * `sealedMark` never reach storage: `seal.ts` swaps them for the original nodes
 * before anything is written. `pnpm note-editor:check` fails if an editable node
 * gains an attribute in the garden's schema that this one would lose.
 */

import { getSchema, Mark, Node, type Extensions, type JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import Link from "@tiptap/extension-link";
import { Table } from "@tiptap/extension-table";
import TableCell from "@tiptap/extension-table-cell";
import TableHeader from "@tiptap/extension-table-header";
import TableRow from "@tiptap/extension-table-row";
import { Callout } from "@/lib/domain/editor/extensions/callout";
import { DGHeading } from "@/lib/domain/editor/extensions/heading";
import { HeadingHardbreakSplit } from "@/lib/domain/editor/extensions/heading-hardbreak-split";
import { BlockquoteLineOnly } from "@/lib/domain/editor/extensions/blockquote-line-only";
import { LAYOUT_NODES } from "./layout-nodes";

export const SEALED_BLOCK = "sealedBlock";
export const SEALED_INLINE = "sealedInline";
export const SEALED_MARK = "sealedMark";

/** Node → the attributes the View understands. Anything else is sealed. */
export const NATIVE_NODES: Readonly<Record<string, readonly string[]>> = {
  paragraph: [],
  text: [],
  hardBreak: [],
  heading: ["level", "collapsed"],
  bulletList: [],
  orderedList: ["start", "type"],
  listItem: [],
  taskList: [],
  taskItem: ["checked"],
  blockquote: [],
  codeBlock: ["language"],
  horizontalRule: [],
  callout: ["type", "title"],
  table: [],
  tableRow: [],
  tableHeader: ["colspan", "rowspan", "colwidth"],
  tableCell: ["colspan", "rowspan", "colwidth"],
  columns: ["blockId", "blockType", "columnCount", "gapSize", "columnBorder", "showContainer", "showBackground"],
  column: [],
  blockColumns: ["blockId", "blockType", "columnCount", "gapSize", "columnBorder", "showContainer"],
  blockColumn: [],
  tabs: ["blockId", "blockType", "activeTab", "tabStyle", "showContainer"],
  tabPanel: ["label"],
};

export const NATIVE_MARKS: Readonly<Record<string, readonly string[]>> = {
  bold: [],
  italic: [],
  underline: [],
  strike: [],
  code: [],
  link: ["href", "target", "rel", "class"],
};

/** Links a person may create or keep editing here. Any other address is sealed as it is. */
export function isEditableHref(href: unknown): href is string {
  if (typeof href !== "string" || href.length === 0 || href.length > 4000) return false;
  if (/^(https?:|mailto:|tel:)/i.test(href)) return true;
  // Relative links and in-page anchors, but nothing that names another scheme.
  return /^[/#?]/.test(href) && !href.startsWith("//");
}

/** An address typed the short way: `google.com/maps`, `me@example.com`. */
const SHORT_ADDRESS = /^(?:[^\s:/?#@]+@)?[^\s:/?#@]+\.\p{L}{2,}(?:[:/?#]|$)/u;
/** Endings that are also web domains, but in a note are nearly always files. */
const FILE_NAME = /^[^\s/?#@]+\.(?:md|py|rs|sh|pl|zip|mov)$/i;

/** Should these words become a link when typed, or make one when pasted over other words? */
export function isLinkableAddress(words: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(words) || /^(mailto|tel):/i.test(words) ? isEditableHref(words) : SHORT_ADDRESS.test(words) && !FILE_NAME.test(words);
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function sealedAttrs() {
  const attr = (name: string) => ({
    default: "",
    parseHTML: (element: Element) => element.getAttribute(`data-${name}`) ?? "",
    renderHTML: (attributes: Record<string, unknown>) => ({ [`data-${name}`]: text(attributes[name]) }),
  });
  return { ref: attr("ref"), kind: attr("kind"), label: attr("label"), preview: attr("preview") };
}

/** A block the View can move, copy or delete, but not look inside. */
export const SealedBlock = Node.create({
  name: SEALED_BLOCK,
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: sealedAttrs,
  parseHTML: () => [{ tag: "div[data-sealed-block]" }],
  renderHTML({ node, HTMLAttributes }) {
    const label = text(node.attrs.label) || "Block";
    const preview = text(node.attrs.preview);
    return [
      "div",
      { ...HTMLAttributes, "data-sealed-block": "", class: "sealed-block", role: "group", "aria-label": `${label}. Edit it in Thinketh.` },
      ["span", { class: "sealed-label" }, label],
      ...(preview ? [["span", { class: "sealed-preview" }, preview] as const] : []),
      ["span", { class: "sealed-open", role: "link" }, "Edit in Thinketh ↗"],
    ];
  },
  renderText: ({ node }) => `[${text(node.attrs.label) || "Block"}]`,
});

/** The same for something inside a line: a tag, a mention, a note link, private words. */
export const SealedInline = Node.create({
  name: SEALED_INLINE,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: sealedAttrs,
  parseHTML: () => [{ tag: "span[data-sealed-inline]" }],
  renderHTML({ node, HTMLAttributes }) {
    return ["span", { ...HTMLAttributes, "data-sealed-inline": "", class: "sealed-inline" }, text(node.attrs.label) || "Item"];
  },
  renderText: ({ node }) => text(node.attrs.label),
});

/**
 * A mark the View carries without understanding: a comment anchor, a cloze, an AI
 * highlight. The words stay editable. `excludes: ""` lets several sit on one word.
 */
export const SealedMark = Mark.create({
  name: SEALED_MARK,
  excludes: "",
  inclusive: false,
  addAttributes() {
    return {
      ref: {
        default: "",
        parseHTML: (element: Element) => element.getAttribute("data-ref") ?? "",
        renderHTML: (attributes: Record<string, unknown>) => ({ "data-ref": text(attributes.ref) }),
      },
    };
  },
  parseHTML: () => [{ tag: "span[data-sealed-mark]" }],
  renderHTML: ({ HTMLAttributes }) => ["span", { ...HTMLAttributes, "data-sealed-mark": "", class: "sealed-mark" }, 0],
});

/** Editable nodes are configured exactly as `lib/domain/collaboration/extensions.ts` does. */
export function chatEditorExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: false,
      bulletList: { keepMarks: true, keepAttributes: false },
      orderedList: { keepMarks: true, keepAttributes: false },
      hardBreak: { keepMarks: false },
      link: false,
      // Would add a paragraph on open: an edit nobody made.
      trailingNode: false,
    }),
    DGHeading.configure({ levels: [1, 2, 3, 4, 5, 6] }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Link.extend({
      // `isAllowedUri` must also pass short addresses, which are not yet hrefs. A pasted one has to be.
      parseHTML: () => [{ tag: "a[href]", getAttrs: (element) => (isEditableHref(element.getAttribute("href")) ? null : false) }],
    }).configure({
      openOnClick: false,
      defaultProtocol: "https",
      isAllowedUri: (url) => isEditableHref(url) || isLinkableAddress(url),
      shouldAutoLink: isLinkableAddress,
      HTMLAttributes: { class: "external-link", target: "_blank", rel: "noopener noreferrer" },
    }),
    HeadingHardbreakSplit,
    BlockquoteLineOnly,
    // Its own shorthand needs `>[!tip]` typed without the space; the View has one that doesn't.
    Callout.extend({ addInputRules: () => [] }),
    // The wrapper lets a wide table scroll by itself.
    Table.configure({ renderWrapper: true }),
    TableRow,
    TableHeader,
    TableCell,
    ...LAYOUT_NODES,
    SealedBlock,
    SealedInline,
    SealedMark,
  ];
}

let cached: Schema | null = null;
export function chatEditorSchema(): Schema {
  cached ??= getSchema(chatEditorExtensions());
  return cached;
}

/**
 * Blocks in this schema's own canonical form, so equal content is equal JSON
 * wherever it was produced. Throws when a block does not fit the schema.
 */
export function canonicalViewBlocks(blocks: readonly JSONContent[], schema: Schema = chatEditorSchema()): JSONContent[] {
  return blocks.map((block) => {
    const node = schema.nodeFromJSON(withoutInlineMarks(block));
    node.check();
    return node.toJSON() as JSONContent;
  });
}

/** Formatting drawn over a sealed item means nothing: its original keeps its own marks. */
function withoutInlineMarks(node: JSONContent): JSONContent {
  if (node.type === SEALED_INLINE) {
    const { marks: _marks, ...rest } = node;
    return rest;
  }
  return Array.isArray(node.content) ? { ...node, content: node.content.map(withoutInlineMarks) } : node;
}
