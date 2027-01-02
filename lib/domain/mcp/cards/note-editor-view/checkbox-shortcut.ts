import { Extension, InputRule } from "@tiptap/core";
import { Fragment } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";

/**
 * `- [ ] ` makes a checkbox. By the time `[ ] ` is typed, `- ` is already a bullet, and
 * TaskItem's own rule doesn't look inside one.
 *
 * Not Thinketh's `TaskListInputRule`: that can leave a plain bullet inside a checklist,
 * which the schema refuses, so the note could not be saved. Here only the line being
 * typed changes, and bullets above and below stay bullets.
 */
export const CheckboxShortcut = Extension.create({
  name: "checkboxShortcut",
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX]?)\]\s$/,
        handler: ({ state, range, match }) => {
          const { tr, schema } = state;
          const $from = state.doc.resolve(range.from);
          const { bulletList, listItem, taskList, taskItem } = schema.nodes;
          if ($from.depth < 3 || $from.node(-1).type !== listItem || $from.node(-2).type !== bulletList || $from.index(-1) !== 0) return null;

          tr.delete(range.from, range.to);
          const $at = tr.doc.resolve(range.from);
          const list = $at.node(-2);
          const index = $at.index(-2);
          const item = taskItem.create({ checked: match[1].toLowerCase() === "x" }, $at.node(-1).content);
          const items: typeof item[] = [];
          list.forEach((child) => items.push(child));
          const before = items.slice(0, index);
          const after = items.slice(index + 1);
          const above = before.length ? [bulletList.create(list.attrs, before)] : [];
          const below = after.length ? [bulletList.create(list.attrs, after)] : [];
          const start = $at.before(-2);
          tr.replaceWith(start, $at.after(-2), Fragment.from([...above, taskList.create(null, item), ...below]));
          // Into the new line: past the list, the item and its paragraph.
          tr.setSelection(TextSelection.create(tr.doc, start + (above[0]?.nodeSize ?? 0) + 3));
        },
      }),
    ];
  },
});
