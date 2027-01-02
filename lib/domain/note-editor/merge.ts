/**
 * What changed between two versions of a note, and how two sets of changes combine.
 * Block granularity, looking inside one list, callout, table or layout. Pure; runs in the View and the gate.
 *
 * Library: the diff from `node-diff3`, already used for Finder saves (lib/domain/sync/note-merge.ts).
 */

import type { JSONContent } from "@tiptap/core";
import { diffIndices } from "node-diff3";

export interface BlockSplice {
  start: number;
  remove: number;
  insert: JSONContent[];
}

const key = (block: JSONContent): string => JSON.stringify(block);

/** The one contiguous change that turns `from` into `to`, or null when they are equal. */
export function spliceBetween(from: readonly JSONContent[], to: readonly JSONContent[]): BlockSplice | null {
  const a = from.map(key);
  const b = to.map(key);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  if (start === a.length && start === b.length) return null;
  return { start, remove: a.length - start - end, insert: to.slice(start, to.length - end) };
}

export function applySplice(blocks: readonly JSONContent[], splice: BlockSplice): JSONContent[] {
  return [...blocks.slice(0, splice.start), ...splice.insert, ...blocks.slice(splice.start + splice.remove)];
}

export interface MergePart {
  blocks?: JSONContent[];
  conflict?: { mine: JSONContent[]; theirs: JSONContent[] };
}

export type ConflictChoice = "both" | "mine" | "theirs";

export interface MergeResult {
  parts: MergePart[];
  conflicts: number;
}

/** Blocks made of blocks: their parts are merged as a note's are. */
const CONTAINERS = new Set(["bulletList", "orderedList", "taskList", "callout", "tableCell", "tableHeader"]);
/** Their parts belong to a place, so they are merged place by place or not at all. */
const GRIDS = new Set(["table", "tableRow", "columns", "blockColumns", "tabs"]);
/** Their settings (a tab's name, the gap between columns) have nothing to do with the words inside. */
const LAYOUTS = new Set(["columns", "column", "blockColumns", "blockColumn", "tabs", "tabPanel"]);

/** Rows or cells were moved, not only edited: the same place no longer means the same thing. */
const shifted = (was: string[], now: string[]): boolean => now.some((part, i) => part !== was[i] && was.includes(part));

/** Both sides' settings together, or null when they can't both be had. */
function mergeAttrs(o: JSONContent, a: JSONContent, b: JSONContent): Pick<JSONContent, "attrs"> | null {
  const [was, mine, theirs] = [o.attrs ?? {}, a.attrs ?? {}, b.attrs ?? {}];
  if (JSON.stringify(mine) === JSON.stringify(was) && JSON.stringify(theirs) === JSON.stringify(was)) return o.attrs ? { attrs: o.attrs } : {};
  if (!LAYOUTS.has(o.type ?? "")) return null;
  const attrs: Record<string, unknown> = {};
  for (const name of Object.keys({ ...was, ...mine, ...theirs })) {
    const [x, y, z] = [was[name], mine[name], theirs[name]].map((value) => JSON.stringify(value));
    // Which tab was last looked at in Thinketh is not worth asking anyone about.
    if (y !== x && z !== x && y !== z && name !== "activeTab") return null;
    attrs[name] = z !== x ? theirs[name] : mine[name];
  }
  return { attrs };
}

/** Two people editing different parts of one block is not a collision. */
function mergeInside(o: JSONContent, a: JSONContent, b: JSONContent, askAboutTwins: boolean): JSONContent | null {
  if (!o.type || a.type !== o.type || b.type !== o.type) return null;
  const settings = mergeAttrs(o, a, b);
  if (!settings) return null;
  const whole = (content: JSONContent[]): JSONContent => ({ ...o, ...settings, content });
  const [was, mine, theirs] = [o.content ?? [], a.content ?? [], b.content ?? []];
  // A tab or column added on one side, while the other wrote in one that was there.
  const grew = LAYOUTS.has(o.type) && (mine.length === was.length) !== (theirs.length === was.length) && new Set(was.map(key)).size === was.length;
  if (GRIDS.has(o.type) && !grew) {
    if (mine.length !== was.length || theirs.length !== was.length) return null;
    const [xs, ys, zs] = [was.map(key), mine.map(key), theirs.map(key)];
    if (shifted(xs, ys) || shifted(xs, zs)) return null;
    const content: JSONContent[] = [];
    for (let i = 0; i < was.length; i += 1) {
      const [x, y, z] = [xs[i], ys[i], zs[i]];
      const part = y === x ? theirs[i] : z === x || z === y ? mine[i] : mergeInside(was[i], mine[i], theirs[i], askAboutTwins);
      if (!part) return null;
      content.push(part);
    }
    return whole(content);
  }
  if (!CONTAINERS.has(o.type) && !LAYOUTS.has(o.type)) return null;
  const inner = mergeBlocks(was, mine, theirs, askAboutTwins);
  const content = inner.parts.flatMap((part) => part.blocks ?? []);
  return inner.conflicts === 0 && content.length > 0 ? whole(content) : null;
}

interface Hunk {
  side: "mine" | "theirs";
  /** The span of the base it replaces… */
  from: number;
  to: number;
  /** …with this span of its own side. */
  start: number;
  end: number;
}

const hunksOf = (side: Hunk["side"], base: string[], other: string[]): Hunk[] =>
  diffIndices(base, other).map(({ buffer1: [from, length], buffer2: [start, added] }) => ({ side, from, to: from + length, start, end: start + added }));

/**
 * diff3 over blocks. Unlike the library's own merge, changes to NEIGHBOURING blocks are
 * not a collision: someone adding a paragraph under the one you are typing in is the
 * ordinary case here. Two additions at the same spot are both kept, mine first. With
 * `askAboutTwins` they may be one paragraph seen twice, so changes that touch are
 * judged together and an unequal pair is a question.
 */
export function mergeBlocks(
  base: readonly JSONContent[],
  mine: readonly JSONContent[],
  theirs: readonly JSONContent[],
  askAboutTwins = false,
): MergeResult {
  const o = base.map(key);
  const sides = { mine, theirs };
  const hunks = [...hunksOf("mine", o, mine.map(key)), ...hunksOf("theirs", o, theirs.map(key))].sort(
    (x, y) => x.from - y.from || x.to - y.to || (x.side === y.side ? 0 : x.side === "mine" ? -1 : 1),
  );
  const parts: MergePart[] = [];
  let conflicts = 0;
  let at = 0;
  const conflict = (a: JSONContent[], b: JSONContent[]) => {
    conflicts += 1;
    parts.push({ conflict: { mine: a, theirs: b } });
  };
  /** What one side has where the base had [from, to). */
  const version = (group: Hunk[], side: Hunk["side"], from: number, to: number): JSONContent[] => {
    const out: JSONContent[] = [];
    let pos = from;
    for (const h of group.filter((x) => x.side === side)) {
      out.push(...base.slice(pos, h.from), ...sides[side].slice(h.start, h.end));
      pos = h.to;
    }
    return [...out, ...base.slice(pos, to)];
  };

  for (let i = 0; i < hunks.length; ) {
    const group = [hunks[i]];
    let to = hunks[i].to;
    i += 1;
    while (i < hunks.length && (hunks[i].from < to || (askAboutTwins && hunks[i].from === to))) {
      group.push(hunks[i]);
      to = Math.max(to, hunks[i].to);
      i += 1;
    }
    const from = group[0].from;
    parts.push({ blocks: base.slice(at, from) });
    at = to;
    const a = version(group, "mine", from, to);
    const b = version(group, "theirs", from, to);
    const twin = hunks[i];
    if (group.every((h) => h.side === "mine")) {
      // The same addition on both sides (a save whose answer was lost) is one addition.
      if (from === to && twin?.side === "theirs" && twin.from === from && twin.to === to && JSON.stringify(a) === JSON.stringify(theirs.slice(twin.start, twin.end))) i += 1;
      parts.push({ blocks: a });
    } else if (group.every((h) => h.side === "theirs")) {
      parts.push({ blocks: b });
    } else if (JSON.stringify(a) === JSON.stringify(b)) {
      parts.push({ blocks: a });
    } else if (a.length === to - from && b.length === to - from) {
      for (let k = 0; k < a.length; k += 1) {
        const [was, x, y] = [o[from + k], key(a[k]), key(b[k])];
        const both = x !== was && y !== was && x !== y ? mergeInside(base[from + k], a[k], b[k], askAboutTwins) : null;
        if (both) parts.push({ blocks: [both] });
        else if (x === y || y === was) parts.push({ blocks: [a[k]] });
        else if (x === was) parts.push({ blocks: [b[k]] });
        else conflict([a[k]], [b[k]]);
      }
    } else {
      conflict(a, b);
    }
  }
  parts.push({ blocks: base.slice(at) });
  return { parts, conflicts };
}

export function resolveMerge(merge: MergeResult, choice: ConflictChoice): JSONContent[] {
  return merge.parts.flatMap((part) => {
    if (part.blocks) return part.blocks;
    const { mine, theirs } = part.conflict ?? { mine: [], theirs: [] };
    if (choice === "mine") return mine;
    if (choice === "theirs") return theirs;
    return [...mine, ...theirs];
  });
}
