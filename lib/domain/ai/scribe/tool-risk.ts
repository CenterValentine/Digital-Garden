/**
 * What each Scribe tool may do without asking (owner decision 2026-12-30).
 *
 *   read    runs. Nothing changes and nothing leaves the garden.
 *   change  adds, edits, moves or renames. Runs once the owner has said yes
 *           once (`ai.scribe.allowChanges`); until then, a card.
 *   ask     a card every time: deleting, trashing, anything that sends content
 *           somewhere else, and anything that steers or runs later.
 *
 * A tool that is not listed is `ask`, so a new MCP tool arrives behind a card
 * until someone decides otherwise. `scribe:check` fails on an unlisted one.
 *
 * Client-safe (no Prisma).
 */

export type ScribeToolRisk = "read" | "change" | "ask";

export const SCRIBE_TOOL_RISK: Readonly<Record<string, ScribeToolRisk>> = {
  // ── In-app tools ──
  search_content: "read",
  read_content: "read",
  read_folder_context: "read",
  describe_database: "read",
  query_database: "read",
  list_decks: "read",
  search_decks: "read",
  get_deck: "read",
  search_web: "read",
  // Reads, but the address is what leaves: see `cardReason`.
  read_page: "read",
  view_image: "read",
  // Proposals: their own card is the person's yes.
  propose_deck_with_cards: "read",
  propose_cards_from_media: "read",
  insert_rows: "change",
  update_row: "change",
  move_content: "change",
  rename_note: "change",
  notify_user: "change",
  // Hands a model-written request to a chat with its own rules.
  open_scoped_chat: "ask",

  // ── MCP tools: reads ──
  garden_review_stats: "read",
  garden_flashcard_decks: "read",
  garden_review_flashcards: "read",
  garden_list_tree: "read",
  garden_read: "read",
  garden_item_status: "read",
  garden_workspaces: "read",
  garden_theme_read: "read",
  garden_find_clutter: "read",
  garden_chats_search: "read",
  garden_chat_read: "read",
  garden_demo_files: "read",
  garden_demo_read: "read",
  garden_demo_search: "read",
  garden_demo_check: "read",
  garden_dependency_status: "read",
  garden_n8n_read: "read",
  garden_n8n_runs: "read",

  // ── MCP tools: changes ──
  garden_organize_flashcards: "change",
  garden_grade_flashcard: "change",
  garden_create_flashcards: "change",
  garden_edit_flashcard: "change",
  garden_revert_edit: "change",
  garden_change_columns: "change",
  garden_rename_columns: "change",
  garden_record_sitting: "change",
  garden_record_phase: "change",
  garden_restore_items: "change",
  garden_update_workspace: "change",
  garden_write_note: "change",
  garden_create_folder: "change",
  garden_insert_block: "change",
  garden_update_block: "change",

  // ── MCP tools: always a card ──
  garden_delete_rows: "ask",
  garden_delete_flashcard: "ask",
  garden_delete_columns: "ask",
  garden_trash_items: "ask",
  garden_demo_delete: "ask",
  garden_demo_data: "ask",
  // Sends content elsewhere, or writes or runs something that can.
  garden_demo_publish: "ask",
  garden_demo_run: "ask",
  garden_demo_render: "ask",
  garden_demo_write: "ask",
  garden_demo_edit: "ask",
  garden_demo_create: "ask",
  garden_dependency_request: "ask",
  garden_n8n_edit: "ask",
  garden_n8n_create: "ask",
  garden_report_issue: "ask",
  garden_upload_file: "ask",
  garden_write_code: "ask",
  // Site themes: what visitors see.
  garden_theme_create: "ask",
  garden_theme_write: "ask",
  garden_theme_image: "ask",
  garden_theme_preview: "ask",
  garden_theme_publish: "ask",
  // Instructions every later chat reads.
  garden_update_ai_context: "ask",
};

/**
 * MCP tools Scribe is not given, and why.
 *
 * Owner rule (2026-12-30): every new tool is included in Scribe. Add a name here
 * only when Scribe already has its own tool for the same job, or the tool only
 * means something inside an outside app. "Not yet" is not a reason; the gate
 * pins this list. Everything else is bridged. Where the
 * app already has a tool for the same job, Scribe keeps the app's: its prompts
 * name it, and it renders links and Undo.
 */
export const SCRIBE_LEFT_OUT: Readonly<Record<string, string>> = {
  garden_search: "Scribe has search_content",
  garden_query_rows: "Scribe has query_database",
  garden_insert_rows: "Scribe's insert_rows has Undo and the landing ledger",
  garden_update_rows: "Scribe's update_row has Undo",
  garden_move_items: "Scribe's move_content has Undo",
  garden_rename_items: "Scribe's rename_note has Undo",
  search: "alias of garden_search for one connector",
  fetch: "alias of garden_read for one connector",
  garden_open: "opens a card inside an outside app",
  garden_open_editor: "opens an editor inside an outside app; the garden has its own",
  garden_load_editor: "called by that editor, never by an AI",
  garden_save_editor: "called by that editor, never by an AI",
};

/**
 * The MCP tools loaded on every Scribe turn. The rest are listed in the summon
 * menu and loaded when asked for: every loaded tool is re-sent each round, and
 * a small model chooses worse from a long list.
 */
export const SCRIBE_ALWAYS_LOADED: readonly string[] = [
  "garden_list_tree",
  "garden_read",
  "garden_item_status",
  "garden_chats_search",
  "garden_chat_read",
  "garden_write_note",
  "garden_insert_block",
  "garden_update_block",
  "garden_create_folder",
];

export function scribeToolRisk(tool: string): ScribeToolRisk {
  return SCRIBE_TOOL_RISK[tool] ?? "ask";
}

export type CardReason = "always" | "new-address" | "not-allowed-yet";

/**
 * Why this call needs a card, or null when it may run. `ungiven` is the list
 * of web addresses in the arguments that neither the person nor a search
 * supplied (lib/domain/ai/egress/addresses.ts).
 */
export function cardReason(input: {
  tool: string;
  allowChanges: boolean;
  ungiven: readonly string[];
}): CardReason | null {
  const risk = scribeToolRisk(input.tool);
  if (risk === "ask") return "always";
  // A proposal's card becomes real content once applied, so it counts too.
  const carriesOut = risk === "change" || input.tool === "read_page" || input.tool.startsWith("propose_");
  if (carriesOut && input.ungiven.length > 0) return "new-address";
  if (risk === "change" && !input.allowChanges) return "not-allowed-yet";
  return null;
}
