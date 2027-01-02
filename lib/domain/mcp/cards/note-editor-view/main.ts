/**
 * The chat note editor: a garden note, editable inside an AI conversation.
 *
 * It holds no credential and reaches no network. Everything goes through the host's
 * `tools/call` to two app-only tools, and nothing here ever calls
 * `ui/update-model-context` or `ui/message`: what a person writes is theirs until they
 * ask the assistant to read it.
 */

import { Editor, Extension, type JSONContent } from "@tiptap/core";
import Placeholder from "@tiptap/extension-placeholder";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { HeadingFold } from "@/lib/domain/editor/extensions/heading-fold";
import { lookVariables } from "@/lib/domain/note-editor/look";
import { applySplice } from "@/lib/domain/note-editor/merge";
import { canonicalViewBlocks, chatEditorExtensions, isEditableHref, SEALED_BLOCK } from "@/lib/domain/note-editor/schema";
import { EDITOR_LOAD_TOOL, EDITOR_META_KEY, EDITOR_SAVE_TOOL } from "../note-editor";
import { CalloutControls } from "./callout";
import { CheckboxShortcut } from "./checkbox-shortcut";
import { Host, type HostContext, type ToolResult } from "./host";
import { LayoutControls, takeSettings, withOwnIds } from "./layout";
import { NoteLinks, pickedIn, pickLink, takeLinks } from "./note-links";
import { NoteMenu, type NoteChoice } from "./note-menu";
import { SaveDeclined, SaveEngine, type NoteNow, type NotePage, type SaveReply, type SaveState } from "./save-engine";
import { collectRefs, spellOut, spellOutSlice } from "./sealed";
import { buildBlockBar, buildToolbar } from "./toolbar";
import { Watcher } from "./watch";

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const FROM_GARDEN = "fromGarden";
const NO_ROOM_BELOW: ReadonlySet<string> = new Set([SEALED_BLOCK, "horizontalRule", "codeBlock", "table", "callout", "columns", "blockColumns", "tabs"]);

let note: { id: string; ticket: string } | null = null;
let openUrl: string | null = null;
let editor: Editor | null = null;
let engine: SaveEngine | null = null;
let canRename = false;
/** False while the editor is scrolled out of sight. */
let onScreen = true;
let notice = "";
/** True while the garden's version is being put on the page. */
let arriving = false;
const knownRefs = new Set<string>();

// ── talking to the garden ─────────────────────────────────────────────────────

/** Refusals that trying again can't change. The words are the hosts' and vary. */
const DECLINED = /\b(den(y|ied)|declin\w*|reject\w*|disallow\w*|blocked|not (allowed|approved|permitted|authorized)|user cancel\w*|cancel+ed by)\b/i;
const SAFE = "Everything that was saved is safe in your garden.";
const SIGNED_OUT = /\b(401|unauthori[sz]ed|unauthenticated|re-?authenticat\w*|sign(ed)? (in|out)|reconnect|no valid mcp token)\b/i;

function refusal(message: string): Error {
  // Before a note has opened there is no text here to speak of, only what was saved.
  if (SIGNED_OUT.test(message)) return new SaveDeclined(`This app is no longer connected to your garden. Reconnect it, then ${engine ? "press Save. Your text is still here." : `try again. ${SAFE}`}`);
  if (DECLINED.test(message)) return new SaveDeclined(engine ? "This app didn't allow saving. Your text is still here. Press Save to be asked again." : `This app didn't allow the note to open. ${SAFE}`);
  return new Error(message);
}

async function callGarden(tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!note) throw new Error("no note");
  let result: ToolResult;
  try {
    result = await host.callTool(tool, { id: note.id, ticket: note.ticket, ...args });
  } catch (error) {
    throw refusal(error instanceof Error ? error.message : String(error));
  }
  const facts = result?._meta?.[EDITOR_META_KEY];
  if (result?.isError || !facts || typeof facts !== "object") {
    if (result?.structuredContent?.missingCapability) throw new SaveDeclined("This connection may not edit notes. Reconnect it with Write files allowed.");
    throw refusal(result?.content?.map((part) => part.text ?? "").join(" ") || "no answer");
  }
  return facts as Record<string, unknown>;
}

async function loadNote(known?: string): Promise<NoteNow | null> {
  // Restarted if the note changes between two pages of it.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const first = await callGarden(EDITOR_LOAD_TOOL, known ? { known } : {});
    if (first.status === "gone") return null;
    canRename = first.canRename === true;
    if (known && first.status === "current") return { title: String(first.title ?? ""), blocks: null, revision: known };
    for (const [name, value] of lookVariables(first.look)) document.documentElement.style.setProperty(name, value);
    const { revision } = first as unknown as NotePage;
    const blocks = [...(first.blocks as JSONContent[])];
    takeLinks(first);
    let next = first.next as number | null;
    while (next !== null) {
      const more = await callGarden(EDITOR_LOAD_TOOL, { from: next });
      if (more.revision !== revision) break;
      blocks.push(...(more.blocks as JSONContent[]));
      takeLinks(more);
      next = more.next as number | null;
    }
    if (next === null) {
      // Read through this View's own schema, so equal content compares equal.
      const own = canonicalViewBlocks(blocks, editor?.schema);
      collectRefs(own, knownRefs);
      return { title: String(first.title ?? ""), blocks: own, revision };
    }
  }
  throw new Error("the note kept changing while it was loading");
}

// ── what the person sees ──────────────────────────────────────────────────────

const STATUS: Record<SaveState, string> = {
  saved: "Saved",
  editing: "Editing…",
  saving: "Saving…",
  waiting: "Saving… If this app asks, allow it.",
  offline: "Offline. Your text will be saved when you're back.",
  unsaved: "Unsaved changes. Trying again…",
  paused: "Not saved",
  failed: "Save failed",
  conflict: "Changed elsewhere",
  gone: "Not saved",
};
const BAD: ReadonlySet<SaveState> = new Set(["paused", "failed", "conflict", "gone"]);

function say(message: string): void {
  if (el("live").textContent !== message) el("live").textContent = message;
}

function banner(message: string, choices: Array<[string, () => void]> = []): void {
  el("banner").hidden = !message;
  if (el("why").textContent !== message) el("why").textContent = message;
  el("choices").replaceChildren(
    ...choices.map(([label, run]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn";
      button.textContent = label;
      button.style.marginLeft = "6px";
      button.addEventListener("click", () => {
        run();
        // The button is about to go; typing should carry on in the text.
        editor?.commands.focus();
      });
      return button;
    }),
  );
}

function render(): void {
  if (!engine) return;
  const { state, titleConflict, detail } = engine;
  const status = el("status");
  status.textContent = titleConflict !== null && state === "saved" ? "Title not saved" : STATUS[state];
  status.dataset.tone = BAD.has(state) || titleConflict !== null ? "bad" : "";
  // Announced only when it matters: not every keystroke's "Editing".
  if (BAD.has(state) || state === "offline") say(STATUS[state]);
  else if (state === "saved" && el("live").textContent) say("Saved");

  const save: [string, () => void] = ["Save", () => void engine?.flush(true)];
  if (state === "conflict") {
    banner("Someone changed the same part of this note somewhere else. Your version is still here.", [
      ["Keep both", () => engine?.resolve("both")],
      ["Use mine", () => engine?.resolve("mine")],
      ["Use theirs", () => engine?.resolve("theirs")],
    ]);
  } else if (state === "gone") banner("This note was deleted, or this app can no longer reach it. Copy your text if you want to keep it.");
  else if (state === "paused" || state === "failed") banner(detail, [save]);
  else if (titleConflict !== null) {
    banner(`This note was renamed to “${titleConflict}” somewhere else.`, [
      ["Keep my title", () => engine?.resolveTitle("mine")],
      ["Use that one", () => engine?.resolveTitle("theirs")],
    ]);
  } else banner(notice, notice ? [["OK", () => { notice = ""; render(); }]] : []);
}

let wordTimer = 0;
function countWords(): void {
  window.clearTimeout(wordTimer);
  wordTimer = window.setTimeout(() => {
    if (!editor) return;
    const { doc } = editor.state;
    const count = (doc.textBetween(0, doc.content.size, " ", " ").match(/\S+/g) ?? []).length;
    el("words").textContent = `${count.toLocaleString()} ${count === 1 ? "word" : "words"}`;
  }, 250);
}

function message(text: string, retry?: () => void): void {
  el("app").hidden = true;
  const box = el("message");
  box.hidden = false;
  box.textContent = text;
  const add = (label: string, run: () => void) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.style.marginLeft = "8px";
    button.textContent = label;
    button.addEventListener("click", run);
    box.append(button);
  };
  if (retry) add("Try again", retry);
  if (openUrl) add("Open in Thinketh", () => void host.openLink(openUrl as string));
}

// ── the editor ────────────────────────────────────────────────────────────────

/** Replace only what differs, so the cursor and the undo history stay where they were. */
function show(blocks: JSONContent[]): void {
  if (!editor) return;
  collectRefs(blocks, knownRefs);
  const { schema, tr } = editor.state;
  const next = schema.nodeFromJSON({ type: "doc", content: blocks.length > 0 ? blocks : [{ type: "paragraph" }] });
  takeSettings(tr, next);
  const start = tr.doc.content.findDiffStart(next.content);
  const ends = tr.doc.content.findDiffEnd(next.content);
  if (start !== null && ends) {
    const overlap = Math.max(0, start - Math.min(ends.a, ends.b));
    tr.replace(start, ends.a + overlap, next.slice(start, ends.b + overlap));
  }
  if (!tr.docChanged) return;
  arriving = true;
  try {
    editor.view.dispatch(tr.setMeta("addToHistory", false).setMeta(FROM_GARDEN, true));
  } finally {
    arriving = false;
  }
  countWords();
}

function dropSealed(refs: string[]): void {
  if (!editor) return;
  const { doc, schema, tr } = editor.state;
  const gone = new Set(refs);
  refs.forEach((ref) => knownRefs.delete(ref));
  editor.view.dispatch(tr.replaceWith(0, doc.content.size, spellOut(doc.content, schema, (ref) => gone.has(ref))).setMeta(FROM_GARDEN, true));
  notice = "Something you brought back could no longer be restored, so its name was left in its place.";
}

function readBlocks(): JSONContent[] {
  return editor ? canonicalViewBlocks(editor.getJSON().content ?? [], editor.schema) : [];
}

function keepDraft(): void {
  if (!engine || !note) return;
  const pending = engine.state === "gone" ? null : engine.pending();
  host.setViewState(pending ? { v: 1, id: note.id, ...pending, links: pickedIn(JSON.stringify(pending.insert)) } : null);
}

let draftTimer = 0;
function edited(): void {
  engine?.changed();
  watcher.touched();
  window.clearTimeout(draftTimer);
  draftTimer = window.setTimeout(keepDraft, 400);
}

/** Text the host kept from a View that closed before it could save. */
function restoreDraft(blocks: JSONContent[], title: string, revision: string): void {
  const draft = host.context.viewState as { v?: number; id?: string; base?: string; start?: number; removed?: JSONContent[]; insert?: JSONContent[]; title?: string; links?: Record<string, string> } | null | undefined;
  if (!draft || draft.v !== 1 || draft.id !== note?.id || !Array.isArray(draft.insert) || !Array.isArray(draft.removed)) return;
  for (const [ref, id] of Object.entries(draft.links ?? {})) pickLink(ref, String(id));
  const at = Math.min(Math.max(0, Number(draft.start) || 0), blocks.length);
  const was = JSON.stringify(draft.removed);
  const here = JSON.stringify(blocks.slice(at, at + draft.removed.length)) === was;
  const landed = JSON.stringify(blocks.slice(at, at + draft.insert.length)) === JSON.stringify(draft.insert);
  if ((draft.insert.length > 0 || draft.removed.length > 0) && !(landed && draft.base !== revision)) {
    try {
      // Where its paragraph is unchanged it goes back in place; otherwise it is added beside it.
      show(applySplice(blocks, { start: at, remove: here ? draft.removed.length : 0, insert: draft.insert }));
      notice = "Restored text that wasn't saved last time.";
    } catch {
      /* a draft this View can't read is left with the host */
    }
  }
  if (draft.title && draft.title !== title && canRename) el<HTMLInputElement>("title").value = draft.title;
  edited();
}

function normalizeHref(raw: string): string {
  const value = raw.trim();
  return /^[a-z][a-z0-9+.-]*:/i.test(value) || /^[/#?]/.test(value) || !value ? value : `https://${value}`;
}

function openLinkBar(): void {
  if (!editor || editor.isActive("codeBlock")) return;
  const active = editor.isActive("link");
  if (active) editor.commands.extendMarkRange("link");
  el("linkbar").hidden = false;
  el("unlink").hidden = !active;
  const input = el<HTMLInputElement>("href");
  input.value = active ? String(editor.getAttributes("link").href ?? "") : "";
  input.setCustomValidity("");
  input.focus();
  input.select();
}

function wireLinkBar(): void {
  const input = el<HTMLInputElement>("href");
  const close = () => {
    el("linkbar").hidden = true;
    editor?.commands.focus();
  };
  input.addEventListener("input", () => input.setCustomValidity(""));
  input.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  el("unlink").addEventListener("click", () => {
    editor?.chain().focus().unsetLink().run();
    close();
  });
  el<HTMLFormElement>("linkbar").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!editor) return;
    const href = normalizeHref(input.value);
    if (!isEditableHref(href)) {
      input.setCustomValidity("Use a web, email or phone address.");
      input.reportValidity();
      return;
    }
    if (editor.state.selection.empty && !editor.isActive("link")) {
      editor.chain().focus().insertContent({ type: "text", text: input.value.trim(), marks: [{ type: "link", attrs: { href } }] }).run();
    } else editor.chain().focus().setLink({ href }).run();
    close();
  });
}

/**
 * What arrives from the garden is shown as it is. The editor's own tidying (squaring up
 * a table, opening a folded section something changed in) waits for the person's next edit.
 */
const AsTheGardenHasIt = Extension.create({
  name: "asTheGardenHasIt",
  addProseMirrorPlugins: () => [
    new Plugin({
      key: new PluginKey("asTheGardenHasIt"),
      filterTransaction: (tr) => !arriving || tr.getMeta(FROM_GARDEN) === true,
    }),
  ],
});

/** This note, in Thinketh. What was just typed goes ahead of the person. */
function openHere(): void {
  void engine?.flush();
  if (openUrl) void host.openLink(openUrl);
}

/** Another note's page, beside this one's: the same garden, the same way of opening. */
function openNote(id: string): void {
  if (!openUrl) return;
  const url = new URL(openUrl);
  url.pathname = url.pathname.replace(/^\/open\/[^/]+/, `/open/${id}`);
  void host.openLink(url.href);
}

function buildEditor(blocks: JSONContent[]): Editor {
  const made = new Editor({
    element: el("page"),
    extensions: [
      ...chatEditorExtensions(),
      AsTheGardenHasIt,
      CheckboxShortcut,
      CalloutControls,
      LayoutControls,
      NoteLinks.configure({ open: openNote }),
      NoteMenu.configure({
        find: async (words) => (await callGarden(EDITOR_LOAD_TOOL, { find: words })).notes as NoteChoice[],
        picked: ({ ref, id }) => {
          pickLink(ref, id);
          knownRefs.add(ref);
        },
        say,
      }),
      // No heading ids: one called "Status" would take the place of this page's own.
      HeadingFold.configure({ anchorIds: false }),
      Placeholder.configure({ placeholder: "Start writing…" }),
    ],
    content: { type: "doc", content: blocks },
    injectCSS: false,
    editorProps: {
      attributes: { class: "editor", role: "textbox", "aria-multiline": "true", "aria-label": "Note text" },
      transformPasted: (slice, view) => withOwnIds(spellOutSlice(slice, view.state.schema, (ref) => !knownRefs.has(ref)), view),
      handleKeyDown: ({ state: { selection } }, event) => {
        if (event.key !== "Enter" || (selection as { node?: { type: { name: string } } }).node?.type.name !== SEALED_BLOCK || !openUrl) return false;
        openHere();
        return true;
      },
      handleClick: (_view, _pos, event) => {
        if ((event.target as HTMLElement).closest?.(".sealed-open")) {
          openHere();
          return true;
        }
        const link = (event.target as HTMLElement).closest?.("a[href]");
        if (!link || !(event.metaKey || event.ctrlKey)) return false;
        const href = link.getAttribute("href") ?? "";
        if (/^https?:/i.test(href)) void host.openLink(href);
        return true;
      },
    },
    onTransaction: ({ transaction }) => {
      refreshTools();
      if (transaction.docChanged && !transaction.getMeta(FROM_GARDEN)) edited();
      if (transaction.docChanged) countWords();
    },
  });
  const bars = [buildToolbar(el("tools"), made, openLinkBar), buildBlockBar(el("blockbar"), made)];
  const refreshTools = () => bars.forEach((refresh) => refresh());
  refreshTools();
  // A note that ends in one of these still needs somewhere to type.
  el("page").addEventListener("mousedown", (event) => {
    const last = made.state.doc.lastChild;
    const shown = [...made.view.dom.children].filter((child) => child.getClientRects().length > 0);
    const end = shown[shown.length - 1];
    if (!last || !end || event.clientY <= end.getBoundingClientRect().bottom) return;
    if (end !== made.view.dom.lastElementChild) {
      // The end is folded away. Its heading is the last thing that can be seen.
      event.preventDefault();
      made.chain().setTextSelection(made.view.posAtDOM(end, end.childNodes.length)).focus().run();
    } else if (NO_ROOM_BELOW.has(last.type.name)) {
      event.preventDefault();
      made.chain().insertContentAt(made.state.doc.content.size, { type: "paragraph" }).focus("end").run();
    } else if (event.target === el("page")) {
      event.preventDefault();
      made.commands.focus("end");
    }
  });
  return made;
}

async function open(): Promise<void> {
  if (!note) return;
  let loaded: NoteNow | null;
  try {
    loaded = await loadNote();
  } catch (error) {
    return message(error instanceof SaveDeclined ? error.message : `Your garden didn't answer, so this note can't open right now. ${SAFE}`, () => {
      message("Opening your note…");
      void open();
    });
  }
  if (!loaded?.blocks) return message("This note was deleted, or this app can no longer reach it.");

  const title = el<HTMLInputElement>("title");
  title.value = loaded.title;
  title.readOnly = !canRename;
  title.title = canRename ? "" : "To rename notes here, reconnect this app with Organize allowed.";
  editor = buildEditor(loaded.blocks);
  engine = new SaveEngine({
    save: async (args) => {
      const links = pickedIn(args.insert ?? "");
      const reply = (await callGarden(EDITOR_SAVE_TOOL, { ...args, ...(Object.keys(links).length > 0 ? { links: JSON.stringify(links) } : {}) })) as unknown as SaveReply;
      takeLinks(reply.now);
      return reply;
    },
    load: loadNote,
    read: () => ({ title: canRename ? title.value : "", blocks: readBlocks() }),
    show,
    showTitle: (value) => { title.value = value; },
    dropSealed,
    onState: (state) => {
      render();
      if (state === "saved" || state === "failed" || state === "paused") keepDraft();
    },
    online: () => navigator.onLine !== false,
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (id) => window.clearTimeout(id as number),
  });
  engine.start({ title: loaded.title, blocks: loaded.blocks, revision: loaded.revision });
  watcher.start();
  title.addEventListener("input", edited);
  title.addEventListener("blur", () => {
    if (!title.value.trim() && engine) title.value = engine.savedTitle;
  });
  title.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      editor?.commands.focus("start");
    }
  });
  el("message").hidden = true;
  el("app").hidden = false;
  restoreDraft(loaded.blocks, loaded.title, loaded.revision);
  countWords();
  render();
}

const inSight = () => !document.hidden && onScreen;

const watcher = new Watcher({
  async look() {
    // Unsaved typing is about to be sent, and that save finds out by itself. Words
    // still being composed (Japanese, accents) must not have the text change under them.
    if (!engine || engine.pending() || editor?.view.composing) return "busy";
    return engine.refresh();
  },
  visible: inSight,
  now: () => Date.now(),
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (id) => window.clearTimeout(id as number),
});

function comeBack(): void {
  if (!engine) return;
  if (inSight()) watcher.wake();
  else watcher.sleep();
}

// ── the host ──────────────────────────────────────────────────────────────────

/** Only this garden's own launcher links are followed. */
function launcher(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    return /^https?:$/.test(url.protocol) && url.pathname.startsWith("/open/") ? url.href : null;
  } catch {
    return null;
  }
}

function applyContext(context: HostContext): void {
  const root = document.documentElement;
  if (context.theme === "dark" || context.theme === "light") root.style.colorScheme = context.theme;
  for (const [name, value] of Object.entries(context.styles?.variables ?? {})) {
    if (/^--[a-z0-9-]+$/.test(name) && typeof value === "string" && value.length <= 200 && !value.includes("url(")) root.style.setProperty(name, value);
  }
  const large = context.displayMode === "fullscreen";
  document.body.classList.toggle("large", large);
  const inset = context.safeAreaInsets ?? {};
  document.body.style.padding = large ? [inset.top, inset.right, inset.bottom, inset.left].map((side) => `${Math.max(0, Number(side) || 0)}px`).join(" ") : "";
  const expand = el("expand");
  expand.hidden = !(context.availableDisplayModes ?? []).includes(large ? "inline" : "fullscreen");
  expand.textContent = large ? "Shrink" : "Expand";
}

const host = new Host({
  result(result) {
    if (note) return; // Sent again when the app re-draws the conversation.
    const facts = result?._meta?.[EDITOR_META_KEY] as { id?: unknown; ticket?: unknown } | undefined;
    const links = (result?.structuredContent ?? {}) as { openUrl?: unknown; openUrls?: { launcher?: unknown; browser?: unknown } };
    openUrl = launcher(links.openUrl) ?? launcher(links.openUrls?.launcher) ?? launcher(links.openUrls?.browser);
    el("open").hidden = !openUrl;
    document.body.classList.toggle("linked", !!openUrl);
    if (result?.isError || typeof facts?.id !== "string" || typeof facts.ticket !== "string") {
      return message(openUrl ? "This app can't show the editor here." : "No note was opened.");
    }
    note = { id: facts.id, ticket: facts.ticket };
    if (!host.capabilities.serverTools) return message("This app can't edit notes in the chat yet.");
    void open();
  },
  context: applyContext,
  cancelled: () => message("This request was cancelled."),
  async teardown() {
    keepDraft();
    // The app is waiting to remove this View, so not for long.
    await Promise.race([engine?.flush(), new Promise((done) => setTimeout(done, 3000))]);
    engine?.stop();
    watcher.stop();
  },
});

wireLinkBar();
el("open").addEventListener("click", openHere);
el("expand").addEventListener("click", () => {
  host.requestDisplayMode(host.context.displayMode === "fullscreen" ? "inline" : "fullscreen").catch(() => undefined);
});
document.addEventListener("keydown", (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === "s" && !event.shiftKey) {
    event.preventDefault();
    void engine?.flush(true);
  } else if (key === "k" && editor?.isFocused) {
    event.preventDefault();
    openLinkBar();
  }
});
window.addEventListener("blur", () => void engine?.flush());
window.addEventListener("focus", comeBack);
document.documentElement.addEventListener("pointerenter", comeBack);
window.addEventListener("online", () => {
  engine?.reconnected();
  comeBack();
});
window.addEventListener("offline", () => engine?.changed());
window.addEventListener("pagehide", () => void engine?.flush());
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void engine?.flush();
  comeBack();
});
new IntersectionObserver((seen) => {
  onScreen = seen[seen.length - 1].isIntersecting;
  comeBack();
}).observe(document.documentElement);
new ResizeObserver(() => {
  const box = document.body.getBoundingClientRect();
  host.resized(Math.ceil(box.width), Math.ceil(box.height));
}).observe(document.body);

host.connect().catch((error: Error) => {
  // eslint-disable-next-line no-console -- the only trace of a refusal, in the host's own iframe
  console.error(`garden-note-editor: the host refused ui/initialize: ${error.message}`);
  message("This app can't show the editor here.");
});
