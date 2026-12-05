/**
 * A `.dgnote` saved in Finder, merged back into the note block by block (Phase 2).
 *
 * The file Finder edits is a RENDERING of the note: private content and comment marks are
 * stripped (render.ts), and pretty markdown carries no block ids. Writing it back as a
 * whole-document replace would delete the private content, re-id every block (orphaning
 * Excalidraw/Mermaid/Note Window state keyed by block id) and drop every comment anchor.
 * So the merge works on top-level blocks and keeps the ORIGINAL node of every block the
 * Mac didn't change; only blocks the Mac actually edited are parsed from its markdown.
 *
 * Three versions take part (diff3, block granularity):
 *   o — base: the rendering the Mac downloaded (cached per version at download time);
 *   a — current: the note as it is now (it may have moved on since the download);
 *   b — edited: what the Mac saved.
 * Changes from a and from b that don't overlap both land; overlapping different changes
 * are a CONFLICT, and so is any Mac change that would delete content the Mac never saw
 * (a block holding private text). A conflict is never resolved by guessing: the caller
 * keeps both (owner decision 2026-12-03).
 *
 * Blocks are compared by their Finder rendering, which the lossless markdown system makes
 * a stable key: render(parse(render(block))) === render(block). Blocks that render to
 * nothing (a private block, an empty paragraph) are invisible to the Mac and simply stay
 * where they were, after the visible block they followed.
 *
 * Library: LCS from `node-diff3` (Khanna/Kunal/Pierce diff3). Its merge regions don't
 * report the opposite buffer's positions for one-sided changes, which this needs to carry
 * original nodes across, so the two diffs are combined here.
 */

import type { JSONContent } from "@tiptap/core";
import { diffIndices } from "node-diff3";
import { stripPrivateContent } from "@/lib/domain/content/private-content";

/**
 * How a document becomes the Mac's markdown and back. Injected: production passes the real
 * Finder renderer (note-merge-codec.ts); the gate passes the same serializer core under tsx,
 * where the bundled editor set can't load.
 */
export interface NoteCodec {
  /** Exactly what Finder downloads: private content and comment marks stripped. */
  render(doc: JSONContent): string;
  /** Markdown → document, as every "new note from markdown" converts it. */
  parse(markdown: string): JSONContent;
}

export interface NoteMergeInput {
  /** The note as stored now. */
  current: JSONContent;
  /** The markdown the Mac saved. */
  edited: string;
  /**
   * The markdown the Mac's edit started from. Null means "the current note is the base" —
   * only for callers that KNOW nothing changed since the download (tests). Production always
   * passes the real download (lib/domain/sync/save.ts): a live document can be ahead of
   * every stored copy.
   */
  base: string | null;
}

export interface NoteMergeResult {
  /** The merged document; unchanged blocks are the original nodes, untouched. */
  merged?: JSONContent;
  /** Why the merge refused; the caller keeps both copies. */
  conflict?: string;
  /** False when the save changed nothing in the note. */
  changed: boolean;
}

interface Hunk {
  oStart: number;
  oLength: number;
  /** Replacement taken from the side that made it. */
  side: "a" | "b";
  start: number;
  length: number;
}

const hasPrivateContent = (node: JSONContent): boolean =>
  JSON.stringify(stripPrivateContent({ type: "doc", content: [node] })) !== JSON.stringify({ type: "doc", content: [node] });


function hunks(o: readonly string[], side: readonly string[], name: "a" | "b"): Hunk[] {
  return diffIndices(o, side).map((d) => ({
    oStart: d.buffer1[0],
    oLength: d.buffer1[1],
    side: name,
    start: d.buffer2[0],
    length: d.buffer2[1],
  }));
}

const overlaps = (x: Hunk, y: Hunk) =>
  x.oStart < y.oStart + y.oLength && y.oStart < x.oStart + x.oLength ||
  // Two insertions at the same point compete for the same slot.
  (x.oLength === 0 && y.oLength === 0 && x.oStart === y.oStart) ||
  (x.oLength === 0 && x.oStart > y.oStart && x.oStart < y.oStart + y.oLength) ||
  (y.oLength === 0 && y.oStart > x.oStart && y.oStart < x.oStart + x.oLength);

/**
 * List types merged ITEM by item: two Macs (or a Mac and the web app) editing different
 * bullets of one list is the everyday case, and must not look like one collision.
 */
const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);

/** One merge unit: a top-level block, or one item of a top-level list. */
interface Unit {
  node: JSONContent;
  /** For a list item: the list it belongs to (its attrs are kept when regrouping). */
  list?: JSONContent;
}

const withoutContent = (node: JSONContent): JSONContent => {
  const { content: _content, ...rest } = node;
  return rest;
};

function toUnits(blocks: readonly JSONContent[]): Unit[] {
  return blocks.flatMap((block) =>
    block.type && LIST_TYPES.has(block.type) && (block.content?.length ?? 0) > 0
      ? (block.content ?? []).map((item) => ({ node: item, list: withoutContent(block) }))
      : [{ node: block }],
  );
}

/** Units back into blocks: consecutive items of one list type regroup under its list. */
function fromUnits(units: readonly Unit[]): JSONContent[] {
  const blocks: JSONContent[] = [];
  const regrouped = new WeakSet<JSONContent>(); // lists built here, still open for items
  for (const unit of units) {
    const last = blocks[blocks.length - 1];
    if (unit.list) {
      if (last && regrouped.has(last) && last.type === unit.list.type) {
        last.content = [...(last.content ?? []), unit.node];
      } else {
        const list = { ...unit.list, content: [unit.node] };
        regrouped.add(list);
        blocks.push(list);
      }
    } else {
      blocks.push(unit.node);
    }
  }
  return blocks;
}

const asDoc = (unit: Unit): JSONContent => ({ type: "doc", content: [unit.list ? { ...unit.list, content: [unit.node] } : unit.node] });

export function mergeFinderNote(input: NoteMergeInput, codec: NoteCodec): NoteMergeResult {
  const keyOf = (unit: Unit): string => codec.render(asDoc(unit)).trim();
  const parseUnits = (markdown: string): Unit[] =>
    markdown.trim() ? toUnits(codec.parse(markdown).content ?? []).filter((unit) => keyOf(unit) !== "") : [];

  const units = toUnits(input.current.content ?? []);
  // a: the visible units of the note now, with where each sits.
  const visible: Array<{ index: number; key: string }> = [];
  units.forEach((unit, index) => {
    const key = keyOf(unit);
    if (key !== "") visible.push({ index, key });
  });
  const a = visible.map((v) => v.key);
  const editedUnits = parseUnits(input.edited);
  const b = editedUnits.map(keyOf);
  const o = input.base === null ? a : parseUnits(input.base).map(keyOf);

  const ha = hunks(o, a, "a");
  const hb = hunks(o, b, "b").filter((h) => {
    // A Mac change identical to the server's own is no change at all.
    const twin = ha.find((x) => x.oStart === h.oStart && x.oLength === h.oLength);
    return !(twin && a.slice(twin.start, twin.start + twin.length).join("\u0000") === b.slice(h.start, h.start + h.length).join("\u0000"));
  });
  if (hb.length === 0) return { changed: false };

  for (const x of hb) {
    if (ha.some((y) => overlaps(x, y))) return { changed: false, conflict: "the note changed in the same place since this Mac's copy" };
  }

  // The Mac may only remove what it could see: a unit whose private text it never had
  // is not the Mac's to delete or rewrite.
  const aIndexOf = (oIndex: number): number => {
    let delta = 0;
    for (const h of ha) {
      if (h.oStart + h.oLength <= oIndex) delta += h.length - h.oLength;
    }
    return oIndex + delta;
  };
  for (const h of hb) {
    for (let k = 0; k < h.oLength; k++) {
      const unit = units[visible[aIndexOf(h.oStart + k)].index];
      if (hasPrivateContent(asDoc(unit).content?.[0] ?? unit.node)) {
        return { changed: false, conflict: "this Mac changed a block that holds private content" };
      }
    }
  }

  // Walk o, emitting current units for untouched and server-changed spans and parsed units
  // for the Mac's changes. Invisible units ride along after the visible unit they followed.
  const trailing = new Map<number, Unit[]>(); // a-position → invisible units after it (-1 = start)
  let lastVisible = -1;
  units.forEach((unit, index) => {
    const pos = visible.findIndex((v) => v.index === index);
    if (pos >= 0) {
      lastVisible = pos;
    } else {
      trailing.set(lastVisible, [...(trailing.get(lastVisible) ?? []), unit]);
    }
  });

  const out: Unit[] = [...(trailing.get(-1) ?? [])];
  const emitA = (pos: number, keep: boolean) => {
    if (keep) out.push(units[visible[pos].index]);
    out.push(...(trailing.get(pos) ?? []));
  };
  const all = [...ha, ...hb].sort((x, y) => x.oStart - y.oStart || x.oLength - y.oLength);
  let oPos = 0;
  let aPos = 0;
  for (const h of all) {
    for (; oPos < h.oStart; oPos++, aPos++) emitA(aPos, true);
    if (h.side === "a") {
      // The server's own change since the base: its current units stay as they are.
      for (let k = 0; k < h.length; k++) emitA(aPos + k, true);
      aPos += h.length;
    } else {
      // The Mac's change: its units replace the base span, which a still holds unchanged.
      for (let k = 0; k < h.oLength; k++) emitA(aPos + k, false);
      aPos += h.oLength;
      out.push(...editedUnits.slice(h.start, h.start + h.length));
    }
    oPos = h.oStart + h.oLength;
  }
  for (; aPos < visible.length; aPos++) emitA(aPos, true);

  const content = fromUnits(out);
  return { merged: { ...input.current, content: content.length > 0 ? content : [{ type: "paragraph" }] }, changed: true };
}
