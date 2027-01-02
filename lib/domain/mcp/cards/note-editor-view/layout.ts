/**
 * Columns and tabs in the View: the row of tabs, which one is on show, and adding,
 * naming and removing them. The nodes themselves are the garden's (layout-nodes.ts).
 *
 * Which tab is on show here is this View's own business. Thinketh keeps it in the note,
 * so reading through the tabs there is an edit; here it would be a save for each click.
 * The note's own choice is where the View starts.
 */
import { Extension, type Editor, type JSONContent } from "@tiptap/core";
import { Fragment, Slice, type Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView, type NodeView } from "@tiptap/pm/view";

const PARTS: Readonly<Record<string, string>> = { columns: "column", blockColumns: "blockColumn", tabs: "tabPanel" };
const MOST_COLUMNS = 4;

interface Shown {
  /** Where each tab picked here starts. Any other set of tabs shows the one its note says. */
  picked: number[];
  hidden: DecorationSet;
}
const shownKey = new PluginKey<Shown>("shownTabs");

const partStart = (parent: PMNode, pos: number, index: number): number => {
  let at = pos + 1;
  for (let i = 0; i < index; i += 1) at += parent.child(i).nodeSize;
  return at;
};

function shownIn(tabs: PMNode, pos: number, picked: readonly number[]): number {
  for (let i = tabs.childCount - 1; i >= 0; i -= 1) if (picked.includes(partStart(tabs, pos, i))) return i;
  return Math.min(Math.max(0, Number(tabs.attrs.activeTab) || 0), tabs.childCount - 1);
}

function draw(doc: PMNode, picked: readonly number[]): DecorationSet {
  const found: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) return false;
    if (node.type.name !== "tabs") return true;
    const shown = shownIn(node, pos, picked);
    // Tells the row of tabs which one it is; drawn by TabsView.
    found.push(Decoration.node(pos, pos + node.nodeSize, {}, { shown }));
    node.forEach((panel, offset, i) => {
      if (i !== shown) found.push(Decoration.node(pos + 1 + offset, pos + 1 + offset + panel.nodeSize, { class: "tab-hidden" }));
    });
    return true;
  });
  return found.length > 0 ? DecorationSet.create(doc, found) : DecorationSet.empty;
}

/** Show the tab that starts at `pos`, and every tab it is inside of. */
function pick(doc: PMNode, picked: readonly number[], pos: number): number[] {
  let now = [...picked];
  const $in = doc.resolve(pos + 1);
  for (let depth = $in.depth; depth > 0; depth -= 1) {
    if ($in.node(depth).type.name !== "tabPanel") continue;
    const tabs = $in.node(depth - 1);
    const start = $in.before(depth - 1);
    if (now.includes($in.before(depth))) continue;
    now = now.filter((at) => at <= start || at >= start + tabs.nodeSize || doc.resolve(at).depth !== depth - 1);
    now.push($in.before(depth));
  }
  return now;
}

/** The innermost tab the cursor is in. */
function tabAt({ $head }: Selection): { pos: number; tabs: PMNode; start: number; index: number } | null {
  for (let depth = $head.depth; depth > 0; depth -= 1) {
    if ($head.node(depth).type.name === "tabPanel") return { pos: $head.before(depth), tabs: $head.node(depth - 1), start: $head.before(depth - 1), index: $head.index(depth - 1) };
  }
  return null;
}

function nextShown(tr: Transaction, was: Shown, before: EditorState): Shown {
  let { picked } = was;
  // The tab being written in is this person's, even if they never chose it: one turned to
  // in Thinketh would hide it, and the browser would put their next words in the other.
  const writing = tabAt(before.selection);
  if (writing && shownIn(writing.tabs, writing.start, picked) === writing.index) picked = pick(before.doc, picked, writing.pos);
  if (tr.docChanged) picked = picked.map((pos) => tr.mapping.map(pos)).filter((pos) => tr.doc.nodeAt(pos)?.type.name === "tabPanel");
  const asked = tr.getMeta(shownKey) as number | undefined;
  if (asked !== undefined) picked = pick(tr.doc, picked, asked);
  // The cursor is never out of sight: undo, or an arrow key, brings its tab with it.
  else if (tr.selectionSet || (tr.docChanged && tr.getMeta("addToHistory") !== false)) {
    const now = tabAt(tr.selection);
    if (now) picked = pick(tr.doc, picked, now.pos);
  }
  return !tr.docChanged && picked.join() === was.picked.join() ? was : { picked, hidden: draw(tr.doc, picked) };
}

const rows = new WeakMap<globalThis.Node, TabsView>();

class TabsView implements NodeView {
  readonly dom = document.createElement("div");
  readonly contentDOM = document.createElement("div");
  private readonly row = document.createElement("div");
  private readonly add = document.createElement("button");
  private shown = 0;
  private labels = "";
  private naming = false;

  constructor(private node: PMNode, private readonly view: EditorView, private readonly getPos: () => number | undefined, decorations: readonly Decoration[]) {
    this.dom.className = "block-tabs";
    this.row.className = "tab-row";
    this.row.contentEditable = "false";
    this.row.setAttribute("role", "tablist");
    this.contentDOM.className = "block-tabs-content";
    this.add.type = "button";
    this.add.className = "tab-add";
    this.add.textContent = "+";
    this.add.setAttribute("aria-label", "Add tab");
    this.add.addEventListener("mousedown", (event) => event.preventDefault());
    this.add.addEventListener("click", () => this.at((pos) => addTab(this.view, this.node, pos, this.node.childCount)));
    this.row.addEventListener("keydown", (event) => this.key(event));
    this.dom.append(this.row, this.contentDOM);
    rows.set(this.dom, this);
    this.show(decorations);
  }

  update(node: PMNode, decorations: readonly Decoration[]): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.show(decorations);
    return true;
  }

  stopEvent(event: Event): boolean {
    return this.row.contains(event.target as globalThis.Node);
  }

  ignoreMutation(mutation: { target: globalThis.Node }): boolean {
    return !this.contentDOM.contains(mutation.target);
  }

  private at(run: (pos: number) => void): void {
    const pos = this.getPos();
    if (pos !== undefined) run(pos);
  }

  private tabs(): HTMLButtonElement[] {
    return [...this.row.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  }

  private show(decorations: readonly Decoration[]): void {
    for (const decoration of decorations) if (typeof decoration.spec.shown === "number") this.shown = decoration.spec.shown;
    this.dom.dataset.tabStyle = String(this.node.attrs.tabStyle);
    this.dom.dataset.showContainer = String(this.node.attrs.showContainer);
    // A name being written is not swept away by something arriving.
    if (this.naming) return;
    const names = this.node.children.map((panel) => String(panel.attrs.label));
    if (JSON.stringify(names) !== this.labels) {
      this.labels = JSON.stringify(names);
      const hadFocus = this.row.contains(document.activeElement);
      this.row.replaceChildren(
        ...names.map((name, index) => {
          const tab = document.createElement("button");
          tab.type = "button";
          tab.className = "tab";
          tab.textContent = name || `Tab ${index + 1}`;
          tab.title = "Double-click to rename";
          tab.setAttribute("role", "tab");
          // The text keeps its cursor while another tab is looked at.
          tab.addEventListener("mousedown", (event) => event.preventDefault());
          tab.addEventListener("click", () => this.turnTo(index));
          tab.addEventListener("dblclick", () => this.rename(index));
          return tab;
        }),
        this.add,
      );
      if (hadFocus) this.tabs()[this.shown]?.focus();
    }
    this.tabs().forEach((tab, index) => {
      tab.setAttribute("aria-selected", String(index === this.shown));
      tab.tabIndex = index === this.shown ? 0 : -1;
    });
  }

  private turnTo(index: number): void {
    this.at((pos) => {
      if (index >= this.node.childCount) return;
      const { tr, selection } = this.view.state;
      const start = partStart(this.node, pos, index);
      tr.setMeta(shownKey, start);
      // A cursor in the tab being left comes along, so nothing is typed where it can't be seen.
      if (index !== this.shown && selection.from > pos && selection.to < pos + this.node.nodeSize) tr.setSelection(Selection.near(tr.doc.resolve(start + 1)));
      this.view.dispatch(tr);
    });
  }

  private key(event: KeyboardEvent): void {
    const tab = this.tabs().indexOf(event.target as HTMLButtonElement);
    if (tab < 0) return;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step !== 0) {
      event.preventDefault();
      this.turnTo((tab + step + this.node.childCount) % this.node.childCount);
      this.tabs()[this.shown]?.focus();
    } else if (event.key === "F2") {
      event.preventDefault();
      this.rename(tab);
    }
  }

  rename(index: number): void {
    const tab = this.tabs()[index];
    const was = this.node.maybeChild(index)?.attrs.label as string | undefined;
    if (!tab || was === undefined || this.naming) return;
    this.naming = true;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "tab-name";
    input.maxLength = 255;
    input.value = was;
    input.size = Math.max(6, was.length + 1);
    input.setAttribute("aria-label", "Tab name");
    const done = (keep: boolean, goOn: boolean) => {
      if (!this.naming) return;
      this.naming = false;
      this.labels = "";
      const label = input.value.trim() || `Tab ${index + 1}`;
      this.at((pos) => {
        const { tr } = this.view.state;
        // Renamed or moved elsewhere meanwhile: then it is not this tab any more.
        const panel = this.node.maybeChild(index);
        if (keep && panel && panel.attrs.label === was && label !== was) tr.setNodeMarkup(partStart(this.node, pos, index), undefined, { ...panel.attrs, label });
        if (goOn && panel) tr.setSelection(Selection.near(tr.doc.resolve(partStart(this.node, pos, index) + 1)));
        this.view.dispatch(tr);
      });
      this.show([]);
      if (goOn) this.view.focus();
    };
    input.addEventListener("input", () => { input.size = Math.max(6, input.value.length + 1); });
    input.addEventListener("keydown", (event) => {
      if ((event.key !== "Enter" && event.key !== "Escape") || event.isComposing) return;
      event.preventDefault();
      done(event.key === "Enter", true);
    });
    input.addEventListener("blur", () => done(true, false));
    tab.replaceWith(input);
    input.focus();
    input.select();
  }
}

// ── adding and removing ───────────────────────────────────────────────────────

/** Works without a secure context, which a sandboxed frame may not be. */
function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  return [...b].map((n) => n.toString(16).padStart(2, "0")).join("").replace(/^(.{8})(.{4})(.{4})(.{4})/, "$1-$2-$3-$4-");
}

const blank = (type: string, attrs?: Record<string, unknown>): JSONContent => ({ type, ...(attrs ? { attrs } : {}), content: [{ type: "paragraph" }] });

/** After the paragraph, list or quote the cursor is in, or in place of an empty line. Never inside a list. */
function insertLayout(editor: Editor, layout: JSONContent): void {
  editor
    .chain()
    .focus()
    .command(({ tr, state }) => {
      const node = state.schema.nodeFromJSON(layout);
      const $at = tr.selection.$to;
      let depth = $at.parent.isTextblock ? $at.depth : 0;
      for (let i = 1; i < depth; i += 1) if (/List$|^blockquote$/.test($at.node(i).type.name)) depth = i;
      let [from, to] = [$at.pos, $at.pos];
      if (depth > 0) {
        const empty = depth === $at.depth && $at.parent.type.name === "paragraph" && $at.parent.content.size === 0;
        [from, to] = [empty ? $at.before(depth) : $at.after(depth), $at.after(depth)];
      }
      const $from = tr.doc.resolve(from);
      if (!$from.parent.canReplaceWith($from.index(), $from.index() + (to > from ? 1 : 0), node.type)) return false;
      tr.replaceWith(from, to, node);
      // At the end of the note, leave a line to go on from.
      if (tr.doc.lastChild?.type === node.type) tr.insert(tr.doc.content.size, state.schema.nodes.paragraph.create());
      tr.setSelection(Selection.near(tr.doc.resolve(from + 2))).scrollIntoView();
      return true;
    })
    .run();
}

export const addColumns = (editor: Editor) => insertLayout(editor, { type: "columns", attrs: { blockId: newId(), columnCount: 2, showContainer: false }, content: [blank("column"), blank("column")] });
export const addTabs = (editor: Editor) => insertLayout(editor, { type: "tabs", attrs: { blockId: newId() }, content: [blank("tabPanel", { label: "Tab 1" }), blank("tabPanel", { label: "Tab 2" })] });

function addTab(view: EditorView, tabs: PMNode, pos: number, index: number): void {
  const taken = new Set(tabs.children.map((panel) => panel.attrs.label));
  let n = tabs.childCount + 1;
  while (taken.has(`Tab ${n}`)) n += 1;
  const { tr, schema } = view.state;
  const at = partStart(tabs, pos, index);
  tr.insert(at, schema.nodeFromJSON(blank("tabPanel", { label: `Tab ${n}` })));
  view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(at + 1))));
  view.focus();
}

interface Place {
  parent: PMNode;
  /** Where the whole layout starts, and which of its parts the cursor is in. */
  pos: number;
  index: number;
}

/** The layout the cursor is in, unless a table inside it is nearer. */
export function layoutAt(state: EditorState): Place | null {
  const { $head } = state.selection;
  for (let depth = $head.depth; depth > 0; depth -= 1) {
    const parent = $head.node(depth);
    if (parent.type.name === "table") return null;
    if (PARTS[parent.type.name]) return $head.depth > depth ? { parent, pos: $head.before(depth), index: $head.index(depth) } : null;
  }
  return null;
}

const where = (run: (editor: Editor, place: Place) => void) => (editor: Editor) => {
  const place = layoutAt(editor.state);
  if (place) run(editor, place);
};

const removeWhole = where((editor, { parent, pos }) => editor.chain().focus().deleteRange({ from: pos, to: pos + parent.nodeSize }).run());

export interface LayoutAction {
  label: string;
  run(editor: Editor): void;
  enabled?(editor: Editor): boolean;
}

export const COLUMN_ACTIONS: readonly LayoutAction[] = [
  {
    label: "Add column",
    enabled: (editor) => (layoutAt(editor.state)?.parent.childCount ?? MOST_COLUMNS) < MOST_COLUMNS,
    run: where((editor, { parent, pos, index }) => {
      const { tr, schema } = editor.state;
      const at = partStart(parent, pos, index + 1);
      tr.insert(at, schema.nodeFromJSON(blank(PARTS[parent.type.name])));
      tr.setNodeMarkup(pos, undefined, { ...parent.attrs, columnCount: Math.max(2, parent.childCount + 1) });
      editor.view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(at + 1))));
      editor.view.focus();
    }),
  },
  {
    label: "Delete column",
    run: where((editor, { parent, pos, index }) => {
      const { tr } = editor.state;
      const end = pos + parent.nodeSize;
      if (parent.childCount > 2) {
        tr.delete(partStart(parent, pos, index), partStart(parent, pos, index + 1));
        tr.setNodeMarkup(pos, undefined, { ...parent.attrs, columnCount: Math.min(MOST_COLUMNS, parent.childCount - 1) });
        tr.setSelection(Selection.near(tr.doc.resolve(partStart(parent, pos, Math.max(0, index - 1)) + 1)));
      } else {
        // One column is not columns: what is left is ordinary text again.
        tr.replaceWith(pos, end, parent.childCount > 1 ? parent.child(1 - index).content : editor.schema.nodes.paragraph.create());
        tr.setSelection(Selection.near(tr.doc.resolve(pos + 1)));
      }
      editor.view.dispatch(tr);
      editor.view.focus();
    }),
  },
  { label: "Delete all columns", run: removeWhole },
];

export const TAB_ACTIONS: readonly LayoutAction[] = [
  { label: "Add tab", run: where((editor, { parent, pos, index }) => addTab(editor.view, parent, pos, index + 1)) },
  { label: "Rename tab", run: where((editor, { pos, index }) => rows.get(editor.view.nodeDOM(pos) as globalThis.Node)?.rename(index)) },
  {
    label: "Delete tab",
    enabled: (editor) => (layoutAt(editor.state)?.parent.childCount ?? 1) > 1,
    run: where((editor, { parent, pos, index }) => {
      const { tr } = editor.state;
      tr.delete(partStart(parent, pos, index), partStart(parent, pos, index + 1));
      // Thinketh goes on showing the tab it was showing.
      const active = Number(parent.attrs.activeTab) || 0;
      if (active > 0 && (index < active || active >= parent.childCount - 1)) tr.setNodeMarkup(pos, undefined, { ...parent.attrs, activeTab: active - 1 });
      const next = Math.min(index, parent.childCount - 2);
      tr.setSelection(Selection.near(tr.doc.resolve(partStart(tr.doc.nodeAt(pos) as PMNode, pos, next) + 1)));
      editor.view.dispatch(tr);
      editor.view.focus();
    }),
  },
  { label: "Delete all tabs", run: removeWhole },
];

/** Tab goes to the next column, as in Thinketh, unless a list or table there has its own use for it. */
function toColumn(editor: Editor, step: 1 | -1): boolean {
  const { $head } = editor.state.selection;
  for (let depth = $head.depth; depth > 0; depth -= 1) {
    const { name } = $head.node(depth).type;
    if (/^(listItem|taskItem|table|tabPanel|codeBlock)$/.test(name)) return false;
    if (name !== "column" && name !== "blockColumn") continue;
    const parent = $head.node(depth - 1);
    const next = ($head.index(depth - 1) + step + parent.childCount) % parent.childCount;
    const { tr } = editor.state;
    editor.view.dispatch(tr.setSelection(Selection.near(tr.doc.resolve(partStart(parent, $head.before(depth - 1), next) + 1))).scrollIntoView());
    return true;
  }
  return false;
}

/**
 * New settings for layouts that are in both documents, put on them where they are. As
 * part of a replaced block they would take the cursor, and the tab on show, with them,
 * and Thinketh writes one each time someone turns to another tab there.
 */
export function takeSettings(tr: Transaction, next: PMNode): void {
  const wanted = new Map<unknown, PMNode>();
  next.descendants((node) => {
    if (node.attrs.blockId) wanted.set(node.attrs.blockId, node);
    return !node.isTextblock;
  });
  const set = (pos: number, now: PMNode, then: PMNode) => {
    if (now.type === then.type && !now.hasMarkup(then.type, then.attrs, now.marks)) tr.setNodeMarkup(pos, undefined, then.attrs);
  };
  tr.doc.descendants((node, pos) => {
    const then = PARTS[node.type.name] ? wanted.get(node.attrs.blockId) : undefined;
    if (then) {
      set(pos, node, then);
      if (then.childCount === node.childCount) node.forEach((part, offset, i) => set(pos + 1 + offset, part, then.child(i)));
    }
    return !node.isTextblock;
  });
}

/** A copied layout is a new one. Moving one, by dragging or by cutting it, keeps its id. */
export function withOwnIds(slice: Slice, view: EditorView): Slice {
  if (view.dragging?.move) return slice;
  const taken = new Set<unknown>();
  view.state.doc.descendants((node) => {
    if (node.attrs.blockId) taken.add(node.attrs.blockId);
    return !node.isTextblock;
  });
  const own = (fragment: Fragment): Fragment => {
    const nodes: PMNode[] = [];
    fragment.forEach((node) => {
      if (node.isTextblock || node.isLeaf) return void nodes.push(node);
      const { blockId } = node.attrs;
      const attrs = blockId && taken.has(blockId) ? { ...node.attrs, blockId: newId() } : node.attrs;
      if (attrs.blockId) taken.add(attrs.blockId);
      nodes.push(node.type.create(attrs, own(node.content), node.marks));
    });
    return Fragment.fromArray(nodes);
  };
  return new Slice(own(slice.content), slice.openStart, slice.openEnd);
}

export const LayoutControls = Extension.create({
  name: "layoutControls",

  addKeyboardShortcuts() {
    return { Tab: () => toColumn(this.editor, 1), "Shift-Tab": () => toColumn(this.editor, -1) };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<Shown>({
        key: shownKey,
        state: {
          init: (_config, state) => ({ picked: [], hidden: draw(state.doc, []) }),
          apply: (tr, was, before) => nextShown(tr, was, before),
        },
        props: {
          decorations: (state) => shownKey.getState(state)?.hidden,
          nodeViews: { tabs: (node, view, getPos, decorations) => new TabsView(node, view, getPos, decorations) },
        },
      }),
    ];
  },
});
