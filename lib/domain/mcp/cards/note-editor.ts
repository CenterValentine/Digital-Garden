/**
 * The chat note editor's View, as the MCP server describes it. The View itself is
 * `note-editor-view/`, bundled into `note-editor.generated.ts` (`pnpm note-editor:build`).
 *
 * Pure: no server imports, so the gates can load it.
 */

import { NOTE_CARD_RESOURCE_META } from "./note-card";

/** Versioned: a changed contract between View and server is a new URI. */
export const NOTE_EDITOR_URI = "ui://garden/note-editor.v6.html";
/** Conversations and connections that remember an older address get today's View. */
export const NOTE_EDITOR_PAST_URIS = ["ui://garden/note-editor.v5.html", "ui://garden/note-editor.v4.html", "ui://garden/note-editor.v3.html", "ui://garden/note-editor.v2.html", "ui://garden/note-editor.v1.html"] as const;

/** `_meta` key for everything only the View may read: the ticket, and note text. */
export const EDITOR_META_KEY = "garden/editor";

export const EDITOR_LOAD_TOOL = "garden_load_editor";
export const EDITOR_SAVE_TOOL = "garden_save_editor";

export const NOTE_EDITOR_TOOL_META = { ui: { resourceUri: NOTE_EDITOR_URI } } as const;

/**
 * The same locked box as the note card (an empty CSP: no network at all), able to
 * open large but starting in the conversation. `openai/ui` repeats that for ChatGPT,
 * which otherwise opens anything able to be large that way.
 */
const DISPLAY = { availableDisplayModes: ["inline", "fullscreen"], preferredDisplayMode: "inline" } as const;
export const NOTE_EDITOR_RESOURCE_META = {
  ui: { ...NOTE_CARD_RESOURCE_META.ui, ...DISPLAY },
  "openai/ui": DISPLAY,
} as const;
