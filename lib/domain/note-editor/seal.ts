/**
 * Sealing: how a whole garden note travels to a small editor and back without losing
 * anything the small editor doesn't know.
 *
 *   seal    a stored document → the View's blocks. Whatever the View can't edit is
 *           replaced by a reference, a name and a short preview. The original node
 *           stays on the server.
 *   plan    the View's change → the whole new document, with every reference replaced
 *           by the node it stands for. Blocks outside the change are the stored nodes
 *           themselves, never a round trip of them.
 *
 * Runs in the app server (notes nobody has opened live) and inside the collaboration
 * server's transaction (notes that have a live copy): the same code decides both.
 *
 * Privacy: private content (lib/domain/content/private-content.ts) is sealed with no
 * preview, so it never crosses the chat app. References and revisions are keyed
 * hashes: a plain hash of a short private sentence could be guessed.
 */

import { createHmac } from "node:crypto";
import { getSchema, type JSONContent } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import { getCollaborationServerExtensions } from "@/lib/domain/collaboration/extensions";
import { PRIVATE_BLOCK_NODE, PRIVATE_TEXT_MARK } from "@/lib/domain/content/private-content";
import { extractSearchTextFromTipTap } from "@/lib/domain/content/search-text";
import { sanitizeTipTapJsonWithExtensions } from "@/lib/domain/editor/unsupported-content";
import {
  canonicalViewBlocks,
  isEditableHref,
  NATIVE_MARKS,
  NATIVE_NODES,
  SEALED_BLOCK,
  SEALED_INLINE,
  SEALED_MARK,
} from "./schema";
import { applySplice, type BlockSplice } from "./merge";

type JSONMark = NonNullable<JSONContent["marks"]>[number];

/** What a reference stands for. Plain JSON: it is sent to the collaboration server too. */
export type Originals = Record<string, { nodes?: JSONContent[]; mark?: JSONMark }>;

export interface SealedNote {
  /** What the View edits. */
  blocks: JSONContent[];
  /** The stored blocks, one for each of `blocks`. */
  stored: JSONContent[];
  originals: Originals;
  revision: string;
}

const PREVIEW_CHARS = 160;
/**
 * A block longer than this (as JSON) stays sealed. It travels whole, in one page and in
 * every save that touches it, and Claude keeps results past ~150,000 characters from the View.
 */
export const MAX_BLOCK_CHARS = 90_000;

/** Postgres stores JSON with its keys in its own order; the same value must hash the same. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );
}

let gardenSchemaCache: Schema | null = null;
function gardenSchema(): Schema {
  gardenSchemaCache ??= getSchema(getCollaborationServerExtensions());
  return gardenSchemaCache;
}

const LABELS: Readonly<Record<string, string>> = {
  [PRIVATE_BLOCK_NODE]: "Private content",
  excalidrawBlock: "Drawing",
  mermaidBlock: "Diagram",
  noteWindow: "Note window",
  tableOfContents: "Table of contents",
  flashcardEmbed: "Flashcards",
  audioEmbed: "Audio",
  videoEmbed: "Video",
  unsupportedBlock: "Unsupported block",
};

function blockLabel(type: string): string {
  if (LABELS[type]) return LABELS[type];
  const words = type.replace(/Block$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

function inlineLabel(node: JSONContent): string {
  const a = node.attrs ?? {};
  if (node.type === "tag") return `#${str(a.tagName) || str(a.slug) || "tag"}`;
  if (node.type === "wikiLink") return str(a.displayText) || str(a.targetTitle) || "Note link";
  const visible = extractSearchTextFromTipTap({ type: "doc", content: [{ type: "paragraph", content: [node] }] }).trim();
  return (visible || blockLabel(node.type ?? "item")).slice(0, PREVIEW_CHARS);
}

const isPrivate = (node: JSONContent) => (node.marks ?? []).some((mark) => mark.type === PRIVATE_TEXT_MARK);

/** Only attributes the View knows; one it doesn't is fine while it holds its default. */
function attrsAreNative(schema: Schema, kind: "nodes" | "marks", type: string, attrs: Record<string, unknown> | undefined): boolean {
  const known = (kind === "nodes" ? NATIVE_NODES : NATIVE_MARKS)[type];
  if (!known) return false;
  const spec = schema[kind][type]?.spec.attrs ?? {};
  return Object.entries(attrs ?? {}).every(
    ([name, value]) => known.includes(name) || JSON.stringify(value) === JSON.stringify((spec[name] as { default?: unknown } | undefined)?.default),
  );
}

const hashed = (key: string, label: string, value: unknown) =>
  createHmac("sha256", key).update(`${label}\n${stable(value)}`).digest("base64url").slice(0, 22);
const refTo = (key: string, prefix: string, original: Originals[string]) => `${prefix}_${hashed(key, prefix, original)}`;

/** A link to a note, as Thinketh's own `[[` menu makes it, and the reference it has once it is in this note. */
export function newNoteLink(target: { id: string; title: string }, key: string): { ref: string; original: Originals[string] } {
  const node = gardenSchema().nodeFromJSON({ type: "wikiLink", attrs: { targetId: target.id, targetTitle: target.title } });
  const original = { nodes: [node.toJSON() as JSONContent] };
  return { ref: refTo(key, "i", original), original };
}

export function sealNote(document: JSONContent, key: string): SealedNote {
  const schema = gardenSchema();
  const given = Array.isArray(document.content) && document.content.length > 0 ? document.content : [{ type: "paragraph" }];
  const clean = sanitizeTipTapJsonWithExtensions({ ...document, type: "doc", content: given }, getCollaborationServerExtensions()).json.content ?? [];
  // Sanitizing only drops a block it can't represent at all; then its own result is the truth.
  const stored = clean.length === given.length ? given : clean;
  const canonical = clean.map((block) => schema.nodeFromJSON(block).toJSON() as JSONContent);

  const originals: Originals = {};
  const keep = (prefix: string, original: Originals[string]): string => {
    const ref = refTo(key, prefix, original);
    originals[ref] = original;
    return ref;
  };

  const sealBlock = (node: JSONContent): JSONContent => {
    const type = node.type ?? "block";
    const preview =
      type === PRIVATE_BLOCK_NODE ? "" : extractSearchTextFromTipTap({ type: "doc", content: [node] }).replace(/\s+/g, " ").trim().slice(0, PREVIEW_CHARS);
    return { type: SEALED_BLOCK, attrs: { ref: keep("b", { nodes: [node] }), kind: type, label: blockLabel(type), preview } };
  };

  const sealInline = (children: readonly JSONContent[]): JSONContent[] => {
    const out: JSONContent[] = [];
    let run: JSONContent[] = [];
    const endRun = () => {
      if (run.length > 0) {
        out.push({ type: SEALED_INLINE, attrs: { ref: keep("i", { nodes: run }), kind: PRIVATE_TEXT_MARK, label: "Private text", preview: "" } });
      }
      run = [];
    };
    for (const child of children) {
      if (isPrivate(child)) {
        run.push(child);
        continue;
      }
      endRun();
      if (child.type === "text" || child.type === "hardBreak") {
        const marks = (child.marks ?? []).map((mark) =>
          attrsAreNative(schema, "marks", mark.type, mark.attrs) && (mark.type !== "link" || isEditableHref(mark.attrs?.href))
            ? mark
            : { type: SEALED_MARK, attrs: { ref: keep("m", { mark }) } },
        );
        out.push(marks.length > 0 ? { ...child, marks } : child);
      } else {
        out.push({ type: SEALED_INLINE, attrs: { ref: keep("i", { nodes: [child] }), kind: child.type ?? "item", label: inlineLabel(child), preview: "" } });
      }
    }
    endRun();
    return out;
  };

  const view = (node: JSONContent): JSONContent => {
    const type = node.type ?? "";
    if (!attrsAreNative(schema, "nodes", type, node.attrs)) return sealBlock(node);
    // Its header is drawn from these, so anything else in them can't be.
    if (type === "callout" && (typeof node.attrs?.type !== "string" || typeof (node.attrs.title ?? "") !== "string")) return sealBlock(node);
    if (type === "tabPanel" && typeof node.attrs?.label !== "string") return sealBlock(node);
    if (!Array.isArray(node.content)) return node;
    const inline = type === "paragraph" || type === "heading" || type === "codeBlock";
    return { ...node, content: inline ? sealInline(node.content) : node.content.map(view) };
  };

  const blocks = canonical.map((node) => {
    try {
      const [block] = canonicalViewBlocks([view(node)]);
      if (JSON.stringify(block).length <= MAX_BLOCK_CHARS) return block;
    } catch {
      /* The pieces are native but don't fit together the way the View allows. */
    }
    return canonicalViewBlocks([sealBlock(node)])[0];
  });

  return { blocks, stored, originals, revision: hashed(key, "rev", canonical) };
}

export type EditorSaveStatus = "saved" | "unchanged" | "stale" | "unknown-ref" | "invalid";

export interface EditorSavePlan {
  status: EditorSaveStatus;
  /** The whole new document, when `status` is "saved". */
  target?: JSONContent;
  /** References the change uses that this note doesn't have now. */
  unknownRefs?: string[];
  /** A sealed item, a table, a column or a tab left the note, or more than half of its text did. */
  worthSnapshot?: boolean;
  /** A sealed item was added or removed, so derived links may have changed. */
  sealedChanged?: boolean;
  /** Why the change was refused, for the log. Never shown to the model. */
  reason?: string;
}

class UnusableChange extends Error {}

function restore(blocks: readonly JSONContent[], originals: Originals, missing: Set<string>): JSONContent[] {
  const lookup = (attrs: Record<string, unknown> | undefined) => {
    const ref = str(attrs?.ref);
    const original = Object.hasOwn(originals, ref) ? originals[ref] : undefined;
    if (!original) missing.add(ref);
    return original;
  };
  const walk = (nodes: readonly JSONContent[]): JSONContent[] =>
    nodes.flatMap((node) => {
      if (node.type === SEALED_BLOCK || node.type === SEALED_INLINE) return structuredClone(lookup(node.attrs)?.nodes ?? []);
      const marks = (node.marks ?? []).flatMap((mark) => {
        if (mark.type === SEALED_MARK) return lookup(mark.attrs)?.mark ?? [];
        if (mark.type === "link" && !isEditableHref(mark.attrs?.href)) throw new UnusableChange("a link address is not allowed");
        return [mark];
      });
      const { marks: _marks, ...rest } = node;
      return [{ ...rest, ...(marks.length > 0 ? { marks } : {}), ...(Array.isArray(node.content) ? { content: walk(node.content) } : {}) }];
    });
  return walk(blocks);
}

function blockIds(nodes: readonly JSONContent[], into = new Set<string>()): Set<string> {
  for (const node of nodes) {
    const id = str(node.attrs?.blockId);
    if (id) into.add(id);
    if (Array.isArray(node.content)) blockIds(node.content, into);
  }
  return into;
}

/** A copied block gets its own id: state such as a drawing is stored under it. */
function withFreshIds(node: JSONContent, taken: Set<string>): JSONContent {
  const id = str(node.attrs?.blockId);
  const clash = id !== "" && taken.has(id);
  const nextId = clash ? crypto.randomUUID() : id;
  if (nextId) taken.add(nextId);
  return {
    ...node,
    ...(clash ? { attrs: { ...node.attrs, blockId: nextId } } : {}),
    ...(Array.isArray(node.content) ? { content: node.content.map((child) => withFreshIds(child, taken)) } : {}),
  };
}

/** Blocks that hold other writing: one click can take away a whole table, column or tab. */
const holdersIn = (value: unknown): number => (JSON.stringify(value).match(/"type":"(?:table|columns?|blockColumns?|tabs|tabPanel)"/g) ?? []).length;
const refsIn = (value: unknown): string[] => (JSON.stringify(value).match(/"ref":"[bim]_[\w-]+"/g) ?? []).sort();

/**
 * Decide what one change does to the document as it stands now. Writes nothing.
 * `earlier` holds originals from the note's recent history: undoing a deletion in the
 * View brings back a reference the current document no longer has.
 */
export function planEditorSave(
  current: JSONContent,
  change: BlockSplice & { base: string },
  key: string,
  earlier: Originals = {},
): EditorSavePlan {
  const sealed = sealNote(current, key);
  if (sealed.revision !== change.base) return { status: "stale" };
  const { start, remove } = change;
  if (!Number.isInteger(start) || !Number.isInteger(remove) || start < 0 || remove < 0 || start + remove > sealed.blocks.length) {
    return { status: "invalid", reason: "the change is outside the note" };
  }

  let insert: JSONContent[];
  const missing = new Set<string>();
  let restored: JSONContent[];
  try {
    insert = canonicalViewBlocks(change.insert);
    // A block sent back unchanged is the stored block, not a rebuilt one.
    const spare = new Map<string, JSONContent[]>();
    for (let i = start; i < start + remove; i += 1) {
      const id = JSON.stringify(sealed.blocks[i]);
      spare.set(id, [...(spare.get(id) ?? []), sealed.stored[i]]);
    }
    const reused = insert.map((block) => spare.get(JSON.stringify(block))?.shift());
    const untouched = [...sealed.stored.slice(0, start), ...sealed.stored.slice(start + remove)];
    const taken = blockIds([...untouched, ...reused.filter((block): block is JSONContent => !!block)]);
    const schema = gardenSchema();
    restored = insert.flatMap((block, i) => {
      const kept = reused[i];
      if (kept) return [kept];
      return restore([block], { ...earlier, ...sealed.originals }, missing).map((node) => {
        const checked = schema.nodeFromJSON(withFreshIds(node, taken));
        checked.check();
        if (!schema.nodes.doc.contentMatch.matchType(checked.type)) throw new UnusableChange(`${checked.type.name} can't stand alone in a note`);
        return checked.toJSON() as JSONContent;
      });
    });
  } catch (error) {
    if (missing.size > 0) return { status: "unknown-ref", unknownRefs: [...missing] };
    return { status: "invalid", reason: error instanceof Error ? error.message.slice(0, 200) : "the change does not fit a note" };
  }
  if (missing.size > 0) return { status: "unknown-ref", unknownRefs: [...missing] };

  const content = applySplice(sealed.stored, { start, remove, insert: restored });
  const target: JSONContent = { ...current, type: "doc", content: content.length > 0 ? content : [{ type: "paragraph" }] };
  if (sealNote(target, key).revision === sealed.revision) return { status: "unchanged" };

  const before = refsIn(sealed.blocks);
  const next = applySplice(sealed.blocks, { start, remove, insert });
  const after = refsIn(next);
  const left = new Set(after);
  const charsBefore = extractSearchTextFromTipTap(current).length;
  const charsAfter = extractSearchTextFromTipTap(target).length;
  return {
    status: "saved",
    target,
    sealedChanged: before.join() !== after.join(),
    worthSnapshot: before.some((ref) => !left.has(ref)) || holdersIn(next) < holdersIn(sealed.blocks) || (charsBefore >= 200 && charsAfter < charsBefore / 2),
  };
}

/**
 * After a write: the note's new revision, and the View's blocks for the changed part
 * when the garden stored them differently from what was sent (a copied block's new id).
 */
export function settleEditorSave(
  stored: JSONContent,
  change: BlockSplice,
  key: string,
): { revision: string; corrected?: JSONContent[] } {
  const sealed = sealNote(stored, key);
  const now = sealed.blocks.slice(change.start, change.start + change.insert.length);
  const same = JSON.stringify(now) === JSON.stringify(canonicalViewBlocks(change.insert));
  return { revision: sealed.revision, ...(same ? {} : { corrected: now }) };
}
