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
   * The markdown the Mac's edit started from, or null when unknown. Null is safe only when
   * the note hasn't changed since that download (the caller checks the version): the
   * current rendering then IS the base.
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

export function mergeFinderNote(input: NoteMergeInput, codec: NoteCodec): NoteMergeResult {
  const renderBlock = (node: JSONContent): string => codec.render({ type: "doc", content: [node] }).trim();
  const parseBlocks = (markdown: string): JSONContent[] =>
    markdown.trim() ? (codec.parse(markdown).content ?? []).filter((node) => renderBlock(node) !== "") : [];
  const nodes = input.current.content ?? [];
  // a: the visible blocks of the note now, with where each sits in the document.
  const visible: Array<{ index: number; key: string }> = [];
  nodes.forEach((node, index) => {
    const key = renderBlock(node);
    if (key !== "") visible.push({ index, key });
  });
  const a = visible.map((v) => v.key);
  const editedNodes = parseBlocks(input.edited);
  const b = editedNodes.map(renderBlock);
  const o = input.base === null ? a : parseBlocks(input.base).map(renderBlock);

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

  // The Mac may only remove what it could see: a block whose private text it never had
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
      const node = nodes[visible[aIndexOf(h.oStart + k)].index];
      if (hasPrivateContent(node)) return { changed: false, conflict: "this Mac changed a block that holds private content" };
    }
  }

  // Walk o, emitting current nodes for untouched and server-changed spans and parsed nodes
  // for the Mac's changes. Invisible blocks ride along after the visible block they followed.
  const trailing = new Map<number, JSONContent[]>(); // a-position → invisible nodes after it (-1 = start)
  let lastVisible = -1;
  nodes.forEach((node, index) => {
    const pos = visible.findIndex((v) => v.index === index);
    if (pos >= 0) {
      lastVisible = pos;
    } else {
      trailing.set(lastVisible, [...(trailing.get(lastVisible) ?? []), node]);
    }
  });

  const out: JSONContent[] = [...(trailing.get(-1) ?? [])];
  const emitA = (pos: number, keep: boolean) => {
    if (keep) out.push(nodes[visible[pos].index]);
    out.push(...(trailing.get(pos) ?? []));
  };
  const all = [...ha, ...hb].sort((x, y) => x.oStart - y.oStart || x.oLength - y.oLength);
  let oPos = 0;
  let aPos = 0;
  for (const h of all) {
    for (; oPos < h.oStart; oPos++, aPos++) emitA(aPos, true);
    if (h.side === "a") {
      // The server's own change since the base: its current blocks stay as they are.
      for (let k = 0; k < h.length; k++) emitA(aPos + k, true);
      aPos += h.length;
    } else {
      // The Mac's change: its blocks replace the base span, which a still holds unchanged.
      for (let k = 0; k < h.oLength; k++) emitA(aPos + k, false);
      aPos += h.oLength;
      out.push(...editedNodes.slice(h.start, h.start + h.length));
    }
    oPos = h.oStart + h.oLength;
  }
  for (; aPos < visible.length; aPos++) emitA(aPos, true);

  return { merged: { ...input.current, content: out.length > 0 ? out : [{ type: "paragraph" }] }, changed: true };
}
