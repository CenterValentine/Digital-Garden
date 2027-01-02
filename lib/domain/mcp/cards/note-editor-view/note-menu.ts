/** `[[` offers the person's notes, and picking one makes a link to it. */
import { Extension, type Editor, type Range } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Suggestion, type SuggestionProps } from "@tiptap/suggestion";
import { PluginKey, type Transaction } from "@tiptap/pm/state";
import { SEALED_INLINE } from "@/lib/domain/note-editor/schema";

export interface NoteChoice {
  ref: string;
  id: string;
  title: string;
  type: string;
  folder: string | null;
}

interface Options {
  find(words: string): Promise<NoteChoice[]>;
  picked(choice: NoteChoice): void;
  say(message: string): void;
}

/** What is typed after the last `[[`, with the closing brackets if they are there. */
const TYPED = /\[\[([^[\]]{0,80}\]{0,2})$/;
const KEY = new PluginKey<{ active: boolean }>("noteMenu");
const PAUSE_MS = 120;
const TALLEST = 264;
const KINDS: Readonly<Record<string, string>> = { data: "Database", external: "Bookmark", html: "Web page", visualization: "Diagram" };
const kindOf = (type: string) => KINDS[type] ?? type.charAt(0).toUpperCase() + type.slice(1);

/**
 * TipTap's Suggestion says when the menu is open and for which words. The searching is
 * done here: an answer that arrives late there is shown as an empty list.
 */
function menu(options: Options) {
  const box = document.createElement("div");
  box.id = "notemenu";
  box.setAttribute("role", "listbox");
  box.setAttribute("aria-label", "Link to a note");

  let props: SuggestionProps | null = null;
  let choices: NoteChoice[] = [];
  let at = 0;
  /** The words `choices` answers, and those being looked for. */
  let answered: string | null = null;
  let asked: string | null = null;
  let timer = 0;

  const pick = (choice: NoteChoice) => {
    options.picked(choice);
    props?.command(choice);
  };

  const place = () => {
    const caret = props?.clientRect?.();
    if (!caret) return;
    const width = Math.min(360, window.innerWidth - 16);
    const below = window.innerHeight - caret.bottom - 12;
    const above = caret.top - 12;
    const under = below >= Math.min(TALLEST, box.scrollHeight) || below >= above;
    box.style.width = `${width}px`;
    box.style.left = `${Math.max(8, Math.min(caret.left, window.innerWidth - width - 8))}px`;
    box.style.maxHeight = `${Math.max(40, Math.min(TALLEST, under ? below : above))}px`;
    box.style.top = under ? `${caret.bottom + 4}px` : "auto";
    box.style.bottom = under ? "auto" : `${window.innerHeight - caret.top + 4}px`;
  };

  const draw = (note = "") => {
    if (choices.length === 0) {
      const line = document.createElement("p");
      line.textContent = note;
      box.replaceChildren(line);
    } else {
      box.replaceChildren(
        ...choices.map((choice, index) => {
          const row = document.createElement("div");
          row.setAttribute("role", "option");
          row.setAttribute("aria-selected", String(index === at));
          // Notes can share a name, so each says where it is, or what it is when it isn't a note.
          const where = [choice.type === "note" ? "" : kindOf(choice.type), choice.folder ?? ""].filter(Boolean).join(" · ");
          for (const words of [choice.title, where]) {
            const part = document.createElement("span");
            part.textContent = words;
            row.append(part);
          }
          row.addEventListener("click", () => pick(choice));
          return row;
        }),
      );
    }
    place();
    box.children[at]?.scrollIntoView({ block: "nearest" });
    options.say(choices.length > 0 ? `${choices[at].title}, ${at + 1} of ${choices.length}` : note);
  };

  /** `[[On Practice]]` typed to the end is a choice already made. */
  const closed = () => {
    if (!props?.query.endsWith("]]") || answered !== asked) return;
    const exact = choices.find((choice) => choice.title.toLowerCase() === answered?.toLowerCase());
    // Not from inside the editor's own update.
    if (exact) queueMicrotask(() => props && pick(exact));
  };

  const look = (words: string) => {
    window.clearTimeout(timer);
    asked = words;
    if (answered === null) draw("Searching…");
    timer = window.setTimeout(
      () =>
        void options.find(words).then(
          (found) => {
            if (!props || asked !== words) return;
            choices = found;
            answered = words;
            at = 0;
            draw("No notes found");
            closed();
          },
          () => {
            if (!props || asked !== words) return;
            choices = [];
            answered = null;
            draw("Your garden didn't answer. Type on to try again.");
          },
        ),
      answered === null ? 0 : PAUSE_MS,
    );
  };

  const show = (now: SuggestionProps) => {
    // Each change is told twice, the second time a moment later: a link may be made by then.
    if (!KEY.getState(now.editor.state)?.active) return;
    props = now;
    if (!box.isConnected) document.body.append(box);
    const words = now.query.replace(/\]+$/, "").trim();
    if (words !== asked) look(words);
    else closed();
    place();
  };

  const close = () => {
    window.clearTimeout(timer);
    props = null;
    choices = [];
    answered = asked = null;
    box.remove();
  };

  // The text keeps the cursor while the menu is used.
  box.addEventListener("mousedown", (event) => event.preventDefault());
  document.addEventListener("scroll", (event) => event.target !== box && props && place(), true);
  window.addEventListener("resize", () => props && place());

  return {
    onBeforeStart: show,
    onBeforeUpdate: show,
    onStart: show,
    onUpdate: show,
    onExit: close,
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (event.isComposing || choices.length === 0) return false;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        at = (at + (event.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length;
        draw();
        return true;
      }
      if ((event.key !== "Enter" && event.key !== "Tab") || event.shiftKey) return false;
      pick(choices[at]);
      return true;
    },
  };
}

export const NoteMenu = Extension.create<Options>({
  name: "noteMenu",
  // Before the keys that split a list item or move between table cells.
  priority: 1100,
  addOptions: () => ({ find: async () => [], picked: () => undefined, say: () => undefined }),
  addProseMirrorPlugins() {
    /** Where the menu was closed with Escape: it stays closed there. */
    let dismissed: number | null = null;
    const shown = () => menu(this.options);
    return [
      Suggestion({
        editor: this.editor,
        pluginKey: KEY,
        decorationClass: "note-menu-words",
        findSuggestionMatch: ({ $position }) => {
          const before = $position.nodeBefore;
          const inCode = $position.parent.type.spec.code || before?.marks.some((mark) => mark.type.name === "code");
          const match = before?.isText && !inCode ? TYPED.exec(before.text ?? "") : null;
          if (!match) {
            dismissed = null;
            return null;
          }
          const from = $position.pos - match[0].length;
          return from === dismissed ? null : { range: { from, to: $position.pos }, query: match[1], text: match[0] };
        },
        command: ({ editor, range, props }: { editor: Editor; range: Range; props: NoteChoice }) => {
          const link = { type: SEALED_INLINE, attrs: { ref: props.ref, kind: "wikiLink", label: props.title, preview: "" } };
          // A step of its own, so undoing it gives back the words typed.
          const apart = ({ tr }: { tr: Transaction }) => !!closeHistory(tr);
          editor.chain().focus().command(apart).insertContentAt(range, link).run();
        },
        render: () => {
          const { onKeyDown, ...rest } = shown();
          return {
            ...rest,
            onKeyDown: ({ event, range }) => {
              if (event.key === "Escape") dismissed = range.from;
              return onKeyDown({ event });
            },
          };
        },
      }),
    ];
  },
});
