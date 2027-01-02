/** What the View does with sealed items beyond showing them (see ../../../note-editor/seal.ts). */

import type { JSONContent } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import { SEALED_BLOCK, SEALED_INLINE, SEALED_MARK } from "@/lib/domain/note-editor/schema";

export function collectRefs(blocks: readonly JSONContent[], into: Set<string>): void {
  for (const node of blocks) {
    if (typeof node.attrs?.ref === "string") into.add(node.attrs.ref);
    for (const mark of node.marks ?? []) if (typeof mark.attrs?.ref === "string") into.add(mark.attrs.ref);
    if (node.content) collectRefs(node.content, into);
  }
}

/**
 * The same content with every reference `gone` picks written out as its name. A sealed
 * item pasted from another note means nothing in this one.
 */
export function spellOut(fragment: Fragment, schema: Schema, gone: (ref: string) => boolean): Fragment {
  const nodes: PMNode[] = [];
  fragment.forEach((node) => {
    const marks = node.marks.filter((mark) => mark.type.name !== SEALED_MARK || !gone(String(mark.attrs.ref)));
    const name = node.type.name;
    if ((name === SEALED_BLOCK || name === SEALED_INLINE) && gone(String(node.attrs.ref))) {
      const words = schema.text(`[${String(node.attrs.label) || "item"}]`);
      nodes.push(name === SEALED_BLOCK ? schema.nodes.paragraph.create(null, words) : words);
      return;
    }
    nodes.push(node.isText ? node.mark(marks) : node.copy(spellOut(node.content, schema, gone)).mark(marks));
  });
  return Fragment.fromArray(nodes);
}

export function spellOutSlice(slice: Slice, schema: Schema, gone: (ref: string) => boolean): Slice {
  return new Slice(spellOut(slice.content, schema, gone), slice.openStart, slice.openEnd);
}
