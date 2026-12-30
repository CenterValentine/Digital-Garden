/**
 * AI Tool Metadata (Client-Safe)
 *
 * Static metadata about base AI tools for the settings UI.
 * This file has NO server-side imports (no Prisma, no fs, no Node.js builtins)
 * so it can be safely imported in client components.
 */

import {
  EDITOR_TOOL_IDS as _EDITOR_TOOL_IDS,
  EDITOR_TOOL_METADATA as _EDITOR_TOOL_METADATA,
  type EditorToolId as _EditorToolId,
} from "./editor-metadata";
import {
  FLASHCARD_TOOL_IDS as _FLASHCARD_TOOL_IDS,
  FLASHCARD_TOOL_METADATA as _FLASHCARD_TOOL_METADATA,
  type FlashcardToolId as _FlashcardToolId,
} from "./flashcard-metadata";
import {
  WORKFLOW_TOOL_IDS as _WORKFLOW_TOOL_IDS,
  WORKFLOW_TOOL_METADATA as _WORKFLOW_TOOL_METADATA,
  type WorkflowToolId as _WorkflowToolId,
} from "./workflow-metadata";
import {
  WORKSPACE_TOOL_IDS as _WORKSPACE_TOOL_IDS,
  WORKSPACE_TOOL_METADATA as _WORKSPACE_TOOL_METADATA,
  type WorkspaceToolId as _WorkspaceToolId,
} from "./workspace-metadata";
import {
  ORGANIZING_TOOL_IDS as _ORGANIZING_TOOL_IDS,
  ORGANIZING_TOOL_METADATA as _ORGANIZING_TOOL_METADATA,
  type OrganizingToolId as _OrganizingToolId,
} from "./organizing-metadata";
import {
  SITE_THEME_TOOL_IDS as _SITE_THEME_TOOL_IDS,
  SITE_THEME_TOOL_METADATA as _SITE_THEME_TOOL_METADATA,
  type SiteThemeToolId as _SiteThemeToolId,
} from "./theme-metadata";
import {
  DATA_TOOL_IDS as _DATA_TOOL_IDS,
  DATA_TOOL_METADATA as _DATA_TOOL_METADATA,
  type DataToolId as _DataToolId,
} from "./data-metadata";
import {
  PAPER_TOOL_IDS as _PAPER_TOOL_IDS,
  PAPER_TOOL_METADATA as _PAPER_TOOL_METADATA,
  type PaperToolId as _PaperToolId,
} from "./paper-metadata";

/**
 * Tool IDs for the base tools.
 *
 * MINTING A NEW ID — `snake_case`, `^[a-z][a-z0-9]*(_[a-z0-9]+)*$`, asserted by
 * `pnpm ai:drift:check`. Write it **verb_noun** and imperative
 * (`read_content`, `query_database`, `record_item_result`), name the widest
 * thing the tool truly operates on, and match the family an adjacent tool
 * already established (`read_*`, `search_*`, `propose_*`, `record_*`) so the
 * model's selection generalizes.
 *
 * A name that undersells the tool teaches the model not to reach for it:
 * `getCurrentNote` read every content type and took an explicit id, so it was
 * wrong about both "current" and "note", and a model looking for a way to read
 * a database walked past it. Renaming is not free — the full checklist and the
 * old→new table live in `./repair.ts`.
 */
export const BASE_TOOL_IDS = [
  "search_web",
  "read_page",
  "phase_checkpoint",
  "create_folder",
  "create_shortcut",
  "read_folder_context",
  "create_docx",
  "read_docx_template",
  "fill_docx_template",
  "search_content",
  "search_charters",
  "read_content",
  "read_image_text",
  "view_screen",
  "view_image",
  "create_note",
  "update_note",
  "rename_note",
  "move_content",
  "open_scoped_chat",
  "generate_image",
  "generate_speech",
  "notify_user",
] as const;

export type BaseToolId = (typeof BASE_TOOL_IDS)[number];

/**
 * Tool metadata for the settings UI.
 *
 * - `callsAi: true` means the tool itself invokes a remote AI provider
 *   as part of its execution (currently only `generate_image`). Tools
 *   with this flag get an optional provider override in settings so the
 *   user can pin which Connection's key serves that tool.
 * - `requiredCapabilities` constrains the override picker — only
 *   Connections whose models satisfy these flags can serve as overrides.
 */
export interface BaseToolMeta {
  name: string;
  description: string;
  callsAi?: boolean;
  requiredCapabilities?: ReadonlyArray<string>;
}

export const BASE_TOOL_METADATA: Record<BaseToolId, BaseToolMeta> = {
  search_web: {
    name: "Web Search",
    description:
      "Search the web with cited results — the active provider's native search (Anthropic, OpenAI, Google, xAI), or an app-run backend (Tavily/Brave) for every other model when configured",
  },
  read_page: {
    name: "Read Web Page",
    description:
      "Fetch and read a public web page's main content with source provenance (Acquisition Service)",
  },
  phase_checkpoint: {
    name: "Phase Checkpoint",
    description:
      "Pause a multi-phase charter for your verdict (approve / revise / tweak) and record the Run Ledger",
  },
  create_folder: {
    name: "Create Folder",
    description:
      "Find or create a folder (charter destinations like job-search/{Company})",
  },
  create_shortcut: {
    name: "Create Shortcut",
    description:
      "Mirror existing content into a second location via a shortcut — one canonical home plus pointers, never duplicates; deleting a shortcut never touches its target",
  },
  read_folder_context: {
    name: "Read Folder Context",
    description:
      "Read a folder's context capsule — purpose, summary, signals, and an indexed list of its children with ids and token estimates (the walk primitive for folder mentions)",
  },
  create_docx: {
    name: "Create Word Document",
    description:
      "Generate a .docx from markdown and file it in the target folder (approval-gated)",
  },
  read_docx_template: {
    name: "Read Document Template",
    description:
      "List the user's document templates (their own .docx files marked as templates) or read one template's field contract",
  },
  fill_docx_template: {
    name: "Fill Document Template",
    description:
      "Fill a marked .docx template with keyed values, preserving its layout, and file the result (approval-gated like Create Word Document)",
  },
  search_content: {
    name: "Search Content",
    description:
      "Find anything in your garden by title or indexed content — notes, folders, databases, files — with each result's type, location, and id",
  },
  search_charters: {
    name: "Search Charters",
    description: "List/search charters by name or topic (scoped, not generic note search)",
  },
  read_content: {
    name: "Read Content",
    description:
      "Read any item by id — a note, a folder's own notes, a database (schema plus a row preview), a file's extracted text, a saved link, code or a page",
  },
  read_image_text: {
    name: "Read Image Text",
    description:
      "Read the words in an image — a screenshot, a photo of a page, a receipt — on your device, so the assistant can use what an image says. Reads text only; it does not describe pictures",
  },
  view_image: {
    name: "View Image",
    description:
      "Let the assistant look at an image file in your garden — a photo, a screenshot, a cover — and describe it. Vision models only",
  },
  view_screen: {
    name: "View Screen",
    description:
      "Let the assistant take a screenshot and look at it: the web page in your active tab (browser side panel) or the pane you have open in Digital Garden. Vision models only; commented-out text is blanked out",
  },
  create_note: {
    name: "Create Note",
    description: "Create a new note with a title and optional content",
  },
  update_note: {
    name: "Update Note",
    description: "Update an existing note's content (content only — never the title)",
  },
  rename_note: {
    name: "Rename Note",
    description: "Rename (retitle) an existing note, chat, or folder — title only",
  },
  move_content: {
    name: "Move Content",
    description:
      "Move or reorder notes and folders — only when you explicitly ask; the approval card is the consent (Scribe)",
  },
  open_scoped_chat: {
    name: "Open Scoped Chat",
    description:
      "Open a chat inside a folder or note, seeded with your request — how Scribe hands bigger work to the right place",
  },
  generate_image: {
    name: "Generate Image",
    description:
      "Generate an AI image from a text prompt using DALL·E, Imagen, FLUX, and other providers",
    callsAi: true,
    requiredCapabilities: ["image-generation"],
  },
  generate_speech: {
    name: "Generate Speech",
    description:
      "Convert text to spoken audio using OpenAI, ElevenLabs, or Google text-to-speech voices",
    callsAi: true,
    requiredCapabilities: ["speech"],
  },
  notify_user: {
    name: "Notify User",
    description:
      "Post a reminder or task result to your inbox (rate limited, badged as AI)",
  },
};

// Re-export editor tool metadata for unified access
export const EDITOR_TOOL_IDS = _EDITOR_TOOL_IDS;
export const EDITOR_TOOL_METADATA = _EDITOR_TOOL_METADATA;
export type EditorToolId = _EditorToolId;

// Re-export flashcard tool metadata for unified access
export const WORKSPACE_TOOL_IDS = _WORKSPACE_TOOL_IDS;
export const WORKSPACE_TOOL_METADATA = _WORKSPACE_TOOL_METADATA;
export type WorkspaceToolId = _WorkspaceToolId;

export const ORGANIZING_TOOL_IDS = _ORGANIZING_TOOL_IDS;
export const ORGANIZING_TOOL_METADATA = _ORGANIZING_TOOL_METADATA;
export type OrganizingToolId = _OrganizingToolId;

export const SITE_THEME_TOOL_IDS = _SITE_THEME_TOOL_IDS;
export const SITE_THEME_TOOL_METADATA = _SITE_THEME_TOOL_METADATA;
export type SiteThemeToolId = _SiteThemeToolId;

export const FLASHCARD_TOOL_IDS = _FLASHCARD_TOOL_IDS;
export const FLASHCARD_TOOL_METADATA = _FLASHCARD_TOOL_METADATA;
export type FlashcardToolId = _FlashcardToolId;

// Re-export workflow tool metadata for unified access (AI v3 core S6)
export const WORKFLOW_TOOL_IDS = _WORKFLOW_TOOL_IDS;
export const WORKFLOW_TOOL_METADATA = _WORKFLOW_TOOL_METADATA;
export type WorkflowToolId = _WorkflowToolId;

// Re-export database tool metadata (plan Phase 6 / B5)
export const DATA_TOOL_IDS = _DATA_TOOL_IDS;
export const DATA_TOOL_METADATA = _DATA_TOOL_METADATA;
export type DataToolId = _DataToolId;

// Re-export research paper tool metadata (RESEARCH-READER-PLAN §8)
export const PAPER_TOOL_IDS = _PAPER_TOOL_IDS;
export const PAPER_TOOL_METADATA = _PAPER_TOOL_METADATA;
export type PaperToolId = _PaperToolId;

/** All tool IDs (base + editor + flashcards + workflows) for settings UI */
export const ALL_TOOL_IDS = [
  ...BASE_TOOL_IDS,
  ..._EDITOR_TOOL_IDS,
  ..._FLASHCARD_TOOL_IDS,
  ..._WORKFLOW_TOOL_IDS,
  ..._WORKSPACE_TOOL_IDS,
  ..._ORGANIZING_TOOL_IDS,
  ..._SITE_THEME_TOOL_IDS,
  ..._DATA_TOOL_IDS,
  ..._PAPER_TOOL_IDS,
] as const;

/**
 * Tools that exist but are deliberately NOT user-configurable — the harness
 * depends on them (loop state, approval plumbing, budget accounting), so a
 * settings toggle that disabled one would silently break runs mid-loop.
 *
 * Every tool must be classified exactly one way: in ALL_TOOL_IDS (settings
 * UI) or here. `pnpm ai:drift:check` enforces the classification — a new
 * tool that appears in neither list fails the build, forcing the decision.
 */
export const HARNESS_INTERNAL_TOOL_IDS: readonly string[] = [
  // Bounded research-run trio: the proposal is approval-gated in chat, and
  // the record tools ARE the run's ledger/loop state — disabling any of them
  // strands an approved run mid-loop.
  "propose_research_run",
  "extract_structured",
  "record_research_findings",
  // Per-item iteration harness: same shape — the ledger tools are the loop's
  // authoritative state, and the budget/step-cap derivations key off their
  // parts appearing in history.
  "propose_item_iteration",
  "record_item_result",
  "record_batch_checkpoint",
  "record_iteration_findings",
  // D8 mid-run ledger grace: only meaningful inside an active quest run —
  // a settings toggle would just strand the sculpting path mid-loop.
  "add_quest_ledger_column",
  // Browser/co-browse client tools: availability-gated by the extension and
  // its own trust settings (side panel, "open a tab to read blocked pages"),
  // not by the tool-config toggles — a second, independent off-switch here
  // would produce "extension connected but AI can't see it" states.
  "read_page_headless_or_browser",
  "open_tab_and_read",
  "co_browse_open",
  "co_browse_act",
  "read_current_page",
  "list_tabs",
];

/** All tool metadata combined */
export const ALL_TOOL_METADATA: Record<
  string,
  { name: string; description: string }
> = {
  ...BASE_TOOL_METADATA,
  ..._EDITOR_TOOL_METADATA,
  ..._FLASHCARD_TOOL_METADATA,
  ..._WORKFLOW_TOOL_METADATA,
  ..._WORKSPACE_TOOL_METADATA,
  ..._ORGANIZING_TOOL_METADATA,
  ..._SITE_THEME_TOOL_METADATA,
  ..._DATA_TOOL_METADATA,
  ..._PAPER_TOOL_METADATA,
};

/**
 * Tool groups for the settings UI (owner call 2026-08-06): the flat list
 * grew past scannability. Sections mirror how the tool modules are already
 * organized — the base set, then one section per contributing extension.
 */
export const TOOL_GROUPS: ReadonlyArray<{
  label: string;
  description: string;
  ids: readonly string[];
}> = [
  {
    label: "Core",
    description: "Web, notes, folders, charters, media, and notifications.",
    ids: BASE_TOOL_IDS,
  },
  {
    label: "Editor",
    description: "Reading and editing the open document.",
    ids: _EDITOR_TOOL_IDS,
  },
  {
    label: "Flashcards",
    description: "Contributed by the Flashcards extension.",
    ids: _FLASHCARD_TOOL_IDS,
  },
  {
    label: "Workflows",
    description: "Contributed by the Workflows extension.",
    ids: _WORKFLOW_TOOL_IDS,
  },
  {
    label: "Workspaces",
    description:
      "Seeing your workspaces, showing you content in the right one, and keeping their descriptions current. Opening follows Settings → Links & Desktop.",
    ids: _WORKSPACE_TOOL_IDS,
  },
  {
    label: "Organizing",
    description:
      "Finding what has drifted out of your folders: tabs left open, notes with no home, duplicates, empty folders. These only look; moving things comes later and will ask first.",
    ids: _ORGANIZING_TOOL_IDS,
  },
  {
    label: "Site themes",
    description:
      "The look of your published sites. Changes wait in a draft; publishing always asks you first.",
    ids: _SITE_THEME_TOOL_IDS,
  },
  {
    label: "Databases",
    description:
      "Reading and appending rows in databases mentioned in the chat. Reads are sized in tokens and ask for approval above your threshold; writes are append-only.",
    ids: _DATA_TOOL_IDS,
  },
  {
    label: "Papers",
    description:
      "Searching scholarly sources, reading open full texts, following citations, and adding papers to your tree — the Research tab's reach, for the AI.",
    ids: _PAPER_TOOL_IDS,
  },
];
