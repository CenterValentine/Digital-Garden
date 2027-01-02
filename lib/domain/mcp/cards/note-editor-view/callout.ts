/**
 * Callouts in the View: a header to choose the type and write the title in, the
 * `> [!tip] ` shorthand, and the toolbar's on/off. The node itself is the garden's own.
 */
import { Extension, InputRule, type Editor } from "@tiptap/core";
import { Fragment, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorView, NodeView } from "@tiptap/pm/view";

const ICONS: Readonly<Record<string, string>> = { note: "ℹ️", tip: "💡", warning: "⚠️", danger: "🔴", info: "📘" };
const named = (type: string) => type.charAt(0).toUpperCase() + type.slice(1);

class CalloutView implements NodeView {
  readonly dom = document.createElement("div");
  readonly contentDOM = document.createElement("div");
  private readonly head = document.createElement("div");
  private readonly icon = document.createElement("span");
  private readonly type = document.createElement("select");
  private readonly title = document.createElement("input");
  /** The title as this header last wrote or showed it, so typing is never overwritten by its own echo. */
  private shown: string | null | undefined;

  constructor(private node: PMNode, private readonly view: EditorView, private readonly getPos: () => number | undefined) {
    this.dom.className = "callout";
    this.head.className = "callout-head";
    this.head.contentEditable = "false";
    this.contentDOM.className = "callout-content";

    const kind = document.createElement("span");
    kind.className = "callout-kind";
    this.icon.setAttribute("aria-hidden", "true");
    this.type.setAttribute("aria-label", "Callout type");
    for (const type of Object.keys(ICONS)) this.type.add(new Option(named(type), type));
    this.type.addEventListener("change", () => this.set({ type: this.type.value }));
    kind.append(this.icon, this.type);

    this.title.type = "text";
    this.title.maxLength = 255;
    this.title.setAttribute("aria-label", "Callout title");
    this.title.addEventListener("input", () => {
      this.shown = this.title.value.trim() ? this.title.value : null;
      this.set({ title: this.shown });
    });
    this.title.addEventListener("keydown", (event) => {
      if ((event.key !== "Enter" && event.key !== "Escape") || event.isComposing) return;
      event.preventDefault();
      const pos = this.getPos();
      if (pos === undefined) return;
      const { state } = this.view;
      this.view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(pos + 1))));
      this.view.focus();
    });
    this.head.append(kind, this.title);
    this.dom.append(this.head, this.contentDOM);
    this.show();
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.show();
    return true;
  }

  /** The header's own events and changes are not the note's. */
  stopEvent(event: Event): boolean {
    return this.head.contains(event.target as Node);
  }

  ignoreMutation(mutation: { target: Node }): boolean {
    return !this.contentDOM.contains(mutation.target);
  }

  private show(): void {
    const { type, title } = this.node.attrs as { type: string; title: string | null };
    this.dom.dataset.type = type;
    this.icon.textContent = ICONS[type] ?? "▪️";
    // A type this View has no name for stays as it is until the person picks another.
    if (![...this.type.options].some((option) => option.value === type)) this.type.add(new Option(named(type), type));
    this.type.value = type;
    this.title.placeholder = named(type);
    if (this.shown !== title) this.title.value = title ?? "";
    this.shown = title;
  }

  private set(attrs: { type?: string; title?: string | null }): void {
    const pos = this.getPos();
    if (pos !== undefined) this.view.dispatch(this.view.state.tr.setNodeMarkup(pos, undefined, { ...this.node.attrs, ...attrs }));
  }
}

export const CalloutControls = Extension.create({
  name: "calloutControls",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("calloutControls"),
        props: { nodeViews: { callout: (node, view, getPos) => new CalloutView(node, view, getPos) } },
      }),
    ];
  },

  /** `> [!tip] ` as Obsidian writes it. The `> ` is already a quote when the rest is typed. */
  addInputRules() {
    return [
      new InputRule({
        find: /^(>?)\s*\[!(note|tip|warning|danger|info)\]\s$/i,
        handler: ({ state, range, match }) => {
          const { tr, schema } = state;
          const $from = state.doc.resolve(range.from);
          const quoted = $from.depth > 1 && $from.node(-1).type === schema.nodes.blockquote;
          if ($from.parent.type !== schema.nodes.paragraph || (quoted ? $from.index(-1) !== 0 : !match[1])) return null;
          const up = quoted ? 1 : 0;
          const $outer = state.doc.resolve($from.before($from.depth - up));
          if (!$outer.parent.canReplaceWith($outer.index(), $outer.index() + 1, schema.nodes.callout)) return null;

          tr.delete(range.from, range.to);
          const $at = tr.doc.resolve(range.from);
          const whole = $at.node($at.depth - up);
          const start = $at.before($at.depth - up);
          const body = quoted ? whole.content : Fragment.from(whole);
          tr.replaceWith(start, start + whole.nodeSize, schema.nodes.callout.create({ type: match[2].toLowerCase() }, body));
          tr.setSelection(TextSelection.create(tr.doc, start + 2));
        },
      }),
    ];
  },
});

/** Around the lines selected, or off again: then a written title stays, as a line of its own. */
export function toggleCallout(editor: Editor): void {
  if (!editor.isActive("callout")) {
    editor.chain().focus().wrapIn("callout").run();
    return;
  }
  editor
    .chain()
    .focus()
    .command(({ tr, state }) => {
      const { $from } = state.selection;
      let depth = $from.depth;
      while (depth > 0 && $from.node(depth).type.name !== "callout") depth -= 1;
      if (depth === 0) return false;
      const callout = $from.node(depth);
      const title = callout.attrs.title ? [state.schema.nodes.paragraph.create(null, state.schema.text(String(callout.attrs.title)))] : [];
      const start = $from.before(depth);
      const inside = $from.pos - $from.start(depth);
      tr.replaceWith(start, start + callout.nodeSize, Fragment.from(title).append(callout.content));
      tr.setSelection(TextSelection.near(tr.doc.resolve(start + (title[0]?.nodeSize ?? 0) + inside)));
      return true;
    })
    .run();
}
