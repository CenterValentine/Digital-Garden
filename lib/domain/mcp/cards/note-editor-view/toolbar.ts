import type { Editor } from "@tiptap/core";
import { toggleCallout } from "./callout";
import { addColumns, addTabs, COLUMN_ACTIONS, layoutAt, TAB_ACTIONS, type LayoutAction } from "./layout";

interface Tool {
  label: string;
  keys?: string;
  /** SVG path data, 24×24. */
  icon: string;
  run(editor: Editor): void;
  active?(editor: Editor): boolean;
  enabled?(editor: Editor): boolean;
}

const mod = /Mac|iP(hone|ad)/.test(navigator.platform) ? "⌘" : "Ctrl+";
const shift = mod === "⌘" ? "⇧⌘" : "Ctrl+Shift+";

const mark = (label: string, name: string, keys: string, icon: string, run: (e: Editor) => void): Tool => ({ label, keys, icon, run, active: (e) => e.isActive(name) });
/** Words in a code block take no formatting, so the button doesn't pretend. */
const format = (...args: Parameters<typeof mark>): Tool => ({ ...mark(...args), enabled: (e) => !e.isActive("codeBlock") });

function tools(openLink: () => void): Array<Tool | null> {
  return [
    { label: "Undo", keys: `${mod}Z`, icon: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3", run: (e) => e.chain().focus().undo().run(), enabled: (e) => e.can().undo() },
    { label: "Redo", keys: `${shift}Z`, icon: "m15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3", run: (e) => e.chain().focus().redo().run(), enabled: (e) => e.can().redo() },
    null,
    format("Bold", "bold", `${mod}B`, "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z", (e) => e.chain().focus().toggleBold().run()),
    format("Italic", "italic", `${mod}I`, "M19 5h-8M13 19H5M15 5 9 19", (e) => e.chain().focus().toggleItalic().run()),
    format("Underline", "underline", `${mod}U`, "M7 4v7a5 5 0 0 0 10 0V4M5 20h14", (e) => e.chain().focus().toggleUnderline().run()),
    format("Strikethrough", "strike", `${shift}S`, "M4 12h16M16.5 7A4 4 0 0 0 13 5h-2a3.5 3.5 0 0 0-2.5 6M7.5 17a4 4 0 0 0 3.5 2h2a3.5 3.5 0 0 0 3-5", (e) => e.chain().focus().toggleStrike().run()),
    format("Inline code", "code", `${mod}E`, "m8 7-5 5 5 5M16 7l5 5-5 5", (e) => e.chain().focus().toggleCode().run()),
    format("Link", "link", `${mod}K`, "M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 6 6l1-1", openLink),
    null,
    mark("Bulleted list", "bulletList", `${shift}8`, "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01", (e) => e.chain().focus().toggleBulletList().run()),
    mark("Numbered list", "orderedList", `${shift}7`, "M10 6h10M10 12h10M10 18h10M4 5l1.5-1v5M3.5 15a1.3 1.3 0 0 1 2.5.5C6 17 3.5 18 3.5 19H6", (e) => e.chain().focus().toggleOrderedList().run()),
    mark("Checklist", "taskList", `${shift}9, or type [ ] and a space`, "m8.5 11 3 3L20 5.5M20 12v5.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-11A2.5 2.5 0 0 1 6.5 4H15", (e) => e.chain().focus().toggleTaskList().run()),
    { ...mark("Quote", "blockquote", `${shift}B, or type > and a space`, "M5 5v14M10 7h10M10 12h10M10 17h6", (e) => e.chain().focus().toggleBlockquote().run()), enabled: (e) => e.isActive("blockquote") || e.can().toggleBlockquote() },
    { ...mark("Callout", "callout", "type > [!tip] and a space", "M4 5h16v11H11l-4 4v-4H4zM12 8v3.5M12 13.6h.01", toggleCallout), enabled: (e) => e.isActive("callout") || e.can().wrapIn("callout") },
    { label: "Table", icon: "M4 5h16v14H4zM4 10h16M4 14.5h16M12 5v14", run: addTable, active: (e) => e.isActive("table"), enabled: (e) => !e.isActive("table") && !e.isActive("codeBlock") },
    { label: "Columns", icon: "M4 5h16v14H4zM12 5v14", run: addColumns, active: (e) => e.isActive("columns") || e.isActive("blockColumns"), enabled: hasRoom },
    { label: "Tabs", icon: "M4 19V5h7v4h9v10zM11 9H4M15.5 5H20", run: addTabs, active: (e) => e.isActive("tabs"), enabled: hasRoom },
    { label: "Divider", icon: "M4 12h16", run: (e) => e.chain().focus().setHorizontalRule().run() },
  ];
}

/** A layout inside a layout, or in a cell, is too narrow to write in. */
const hasRoom = (e: Editor) => !["table", "columns", "blockColumns", "tabs", "codeBlock"].some((name) => e.isActive(name));

function addTable(editor: Editor): void {
  const { $from } = editor.state.selection;
  const last = $from.index(0) === editor.state.doc.childCount - 1;
  const chain = editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true });
  // At the end of the note, leave a line to go on from.
  if (last) {
    chain.command(({ tr, state }) => {
      if (tr.doc.lastChild?.type.name === "table") tr.insert(tr.doc.content.size, state.schema.nodes.paragraph.create());
      return true;
    });
  }
  chain.run();
}

const TABLE_ACTIONS: readonly LayoutAction[] = [
  { label: "Add row", run: (e) => e.chain().focus().addRowAfter().run() },
  { label: "Add column", run: (e) => e.chain().focus().addColumnAfter().run() },
  { label: "Delete row", run: (e) => e.chain().focus().deleteRow().run() },
  { label: "Delete column", run: (e) => e.chain().focus().deleteColumn().run() },
  { label: "Delete table", run: (e) => e.chain().focus().deleteTable().run() },
];

/** What can be done to the table, columns or tabs the cursor is in: the nearest one. */
function actionsHere(editor: Editor): [string, readonly LayoutAction[]] | null {
  const layout = layoutAt(editor.state);
  if (layout) return layout.parent.type.name === "tabs" ? ["Tabs", TAB_ACTIONS] : ["Columns", COLUMN_ACTIONS];
  return editor.isActive("table") ? ["Table", TABLE_ACTIONS] : null;
}

/** Under the text, so the place just clicked doesn't move. */
export function buildBlockBar(root: HTMLElement, editor: Editor): () => void {
  let drawn = "";
  let buttons: HTMLButtonElement[] = [];
  // Before anyone has clicked in the text, its cursor is at the top, in whatever is there.
  let entered = false;
  return () => {
    entered ||= editor.isFocused;
    const [name, actions] = (entered && actionsHere(editor)) || ["", []];
    root.hidden = !name;
    if (!name) return;
    if (name !== drawn) {
      drawn = name;
      root.setAttribute("aria-label", name);
      buttons = actions.map(({ label, run }) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "act";
        button.textContent = label;
        button.addEventListener("mousedown", (event) => event.preventDefault());
        button.addEventListener("click", () => run(editor));
        return button;
      });
      root.replaceChildren(...buttons);
    }
    actions.forEach(({ enabled }, i) => {
      buttons[i].disabled = enabled ? !enabled(editor) : false;
    });
  };
}

const STYLES: Array<[string, string]> = [["p", "Text"], ["1", "Heading 1"], ["2", "Heading 2"], ["3", "Heading 3"], ["4", "Heading 4"], ["5", "Heading 5"], ["6", "Heading 6"], ["code", "Code block"]];

function currentStyle(editor: Editor): string {
  if (editor.isActive("codeBlock")) return "code";
  return editor.isActive("heading") ? String(editor.getAttributes("heading").level) : "p";
}

function setStyle(editor: Editor, value: string): void {
  const chain = editor.chain().focus();
  if (value === "p") chain.setParagraph().run();
  else if (value === "code") chain.setCodeBlock().run();
  else chain.setHeading({ level: Number(value) as 1 | 2 | 3 | 4 | 5 | 6 }).run();
}

/** Builds the toolbar and returns what keeps it in step with the cursor. */
export function buildToolbar(root: HTMLElement, editor: Editor, openLink: () => void): () => void {
  const select = document.createElement("select");
  select.id = "style";
  select.setAttribute("aria-label", "Text style");
  for (const [value, label] of STYLES) select.add(new Option(label, value));
  select.addEventListener("change", () => setStyle(editor, select.value));

  const buttons: Array<{ el: HTMLButtonElement; tool: Tool }> = [];
  for (const tool of tools(openLink)) {
    if (!tool) {
      const gap = document.createElement("span");
      gap.className = "gap";
      root.append(gap);
      if (buttons.length === 2) root.append(select);
      continue;
    }
    const el = document.createElement("button");
    el.type = "button";
    el.className = "tool";
    el.setAttribute("aria-label", tool.label);
    el.title = tool.keys ? `${tool.label} (${tool.keys})` : tool.label;
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", tool.icon);
    svg.append(path);
    el.append(svg);
    // Keep the selection in the text while the button is pressed.
    el.addEventListener("mousedown", (event) => event.preventDefault());
    el.addEventListener("click", () => tool.run(editor));
    root.append(el);
    buttons.push({ el, tool });
  }

  // One Tab stop; arrow keys move inside (WAI-ARIA toolbar pattern).
  const stops: HTMLElement[] = [...root.querySelectorAll<HTMLElement>("button, select")];
  const focusable = () => stops.filter((el) => !(el as HTMLButtonElement).disabled);
  const makeStop = (current: HTMLElement | undefined) => stops.forEach((el) => (el.tabIndex = el === current ? 0 : -1));
  root.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const list = focusable();
    const next = list[(list.indexOf(document.activeElement as HTMLElement) + (event.key === "ArrowRight" ? 1 : -1) + list.length) % list.length];
    event.preventDefault();
    makeStop(next);
    next?.focus();
  });

  return () => {
    for (const { el, tool } of buttons) {
      if (tool.active) el.setAttribute("aria-pressed", String(tool.active(editor)));
      if (tool.enabled) el.disabled = !tool.enabled(editor);
    }
    select.value = currentStyle(editor);
    const stop = stops.find((el) => el.tabIndex === 0 && !(el as HTMLButtonElement).disabled);
    makeStop(stop ?? focusable()[0]);
  };
}
