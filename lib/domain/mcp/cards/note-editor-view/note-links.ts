/** Links to other notes: shown as links and opened with a click, or Enter when selected. */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { SEALED_INLINE } from "@/lib/domain/note-editor/schema";

/** Reference → the note it leads to, as the garden resolved it. A link that leads nowhere isn't here. */
export const noteLinks = new Map<string, string>();

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function takeLinks(page: { links?: unknown } | null | undefined): void {
  for (const [ref, id] of Object.entries((page?.links ?? {}) as Record<string, unknown>)) {
    if (typeof id === "string" && ID.test(id)) noteLinks.set(ref, id);
  }
}

const targetOf = (node: PMNode | null | undefined) => (node?.type.name === SEALED_INLINE ? noteLinks.get(String(node.attrs.ref)) : undefined);

export const NoteLinks = Extension.create<{ open(id: string): void }>({
  name: "noteLinks",
  addOptions: () => ({ open: () => undefined }),
  addProseMirrorPlugins() {
    const { open } = this.options;
    const mark = (doc: PMNode) => {
      const found: Decoration[] = [];
      doc.descendants((node, pos) => {
        if (targetOf(node)) found.push(Decoration.node(pos, pos + node.nodeSize, { class: "note-link", role: "link", title: "Open this note" }));
      });
      return DecorationSet.create(doc, found);
    };
    const key = new PluginKey<DecorationSet>("noteLinks");
    return [
      new Plugin<DecorationSet>({
        key,
        state: { init: (_config, { doc }) => mark(doc), apply: (tr, was) => (tr.docChanged ? mark(tr.doc) : was) },
        props: {
          decorations: (state) => key.getState(state),
          handleClickOn: (_view, _pos, node) => {
            const id = targetOf(node);
            if (id) open(id);
            return !!id;
          },
          handleKeyDown: ({ state: { selection } }, event) => {
            const id = event.key === "Enter" && selection instanceof NodeSelection ? targetOf(selection.node) : undefined;
            if (id) open(id);
            return !!id;
          },
        },
      }),
    ];
  },
});
