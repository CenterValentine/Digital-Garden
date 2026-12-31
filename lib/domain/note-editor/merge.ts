/**
 * What changed between two versions of a note, and how two sets of changes combine.
 * Block granularity, items inside one list included. Pure; runs in the View and the gate.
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

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);

/** Two people editing different items of one list is not a collision. */
function mergeOneList(base: JSONContent[], mine: JSONContent[], theirs: JSONContent[]): JSONContent | null {
  if (base.length !== 1 || mine.length !== 1 || theirs.length !== 1) return null;
  const [o, a, b] = [base[0], mine[0], theirs[0]];
  if (!o.type || !LISTS.has(o.type) || a.type !== o.type || b.type !== o.type) return null;
  const attrs = JSON.stringify(o.attrs);
  if (JSON.stringify(a.attrs) !== attrs || JSON.stringify(b.attrs) !== attrs) return null;
  const inner = mergeBlocks(o.content ?? [], a.content ?? [], b.content ?? []);
  const content = inner.parts.flatMap((part) => part.blocks ?? []);
  return inner.conflicts === 0 && content.length > 0 ? { ...o, content } : null;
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
        const list = x !== was && y !== was && x !== y ? mergeOneList([base[from + k]], [a[k]], [b[k]]) : null;
        if (list) parts.push({ blocks: [list] });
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
