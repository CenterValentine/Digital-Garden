/**
 * Which grant each MCP tool needs — PURE, and the one table both sides use.
 *
 * A tool the token can never run is left out of `tools/list`: every listed
 * definition is sent, and paid for, on every request of the user's chat
 * (product principle 3). Leaving it out is not the guard: each tool still checks its
 * own grant (`requireCapability`), because clients cache tool lists and may
 * call one we no longer show; that call gets a refusal naming the grant.
 *
 * A tool not named in it (`READ_TOOLS`) is listed for every token. `mcp:surface:check` fails
 * if either list and the grant a tool checks ever differ.
 */

import type { McpCapability } from "./capabilities";

export const TOOL_GRANTS: Readonly<Record<string, readonly McpCapability[]>> = {
  garden_insert_rows: ["garden:write-rows"],
  garden_update_rows: ["garden:write-rows"],
  garden_delete_rows: ["garden:delete-rows"],
  garden_record_sitting: ["garden:write-rows"],
  garden_record_phase: ["garden:write-rows"],
  garden_change_columns: ["garden:write-schema"],
  garden_rename_columns: ["garden:rename-delete-columns"],
  garden_delete_columns: ["garden:rename-delete-columns"],
  garden_write_note: ["garden:write-files"],
  garden_revert_edit: ["garden:write-files"],
  garden_open_editor: ["garden:write-files"],
  garden_load_editor: ["garden:write-files"],
  garden_save_editor: ["garden:write-files"],
  garden_write_code: ["garden:write-files"],
  garden_upload_file: ["garden:write-files"],
  garden_create_folder: ["garden:write-files"],
  garden_insert_block: ["garden:write-files"],
  garden_update_block: ["garden:write-files"],
  garden_update_ai_context: ["garden:write-files"],
  garden_update_workspace: ["garden:write-workspaces"],
  garden_move_items: ["garden:organize"],
  garden_rename_items: ["garden:organize"],
  garden_trash_items: ["garden:trash"],
  garden_restore_items: ["garden:trash"],
  garden_review_stats: ["garden:read-flashcards"],
  garden_flashcard_decks: ["garden:read-flashcards"],
  // Nothing can be chosen to move without reading the decks first.
  garden_organize_flashcards: ["garden:read-flashcards", "garden:organize-flashcards"],
  garden_create_flashcards: ["garden:read-flashcards", "garden:write-flashcards"],
  garden_edit_flashcard: ["garden:read-flashcards", "garden:write-flashcards"],
  garden_delete_flashcard: ["garden:read-flashcards", "garden:delete-flashcards"],
  garden_chats_search: ["garden:read-chats"],
  garden_chat_read: ["garden:read-chats"],
  garden_report_issue: ["garden:report-issues"],
  garden_demo_edit: ["garden:demos"],
  garden_demo_write: ["garden:demos"],
  garden_demo_delete: ["garden:demos"],
  garden_demo_create: ["garden:demos"],
  garden_demo_publish: ["garden:demos"],
  garden_demo_data: ["garden:demos"],
  // Edits a demo's files AND starts a paid machine (LIVE-DEMOS-PLAN D16).
  garden_demo_run: ["garden:demos", "garden:demos-run"],
  garden_dependency_request: ["garden:demos"],
  garden_n8n_edit: ["garden:workflows"],
  garden_n8n_create: ["garden:workflows"],
  // Reading is gated too: the design guide is only worth its tokens to an app that designs.
  garden_theme_read: ["garden:themes"],
  garden_theme_create: ["garden:themes"],
  garden_theme_write: ["garden:themes"],
  garden_theme_image: ["garden:themes"],
  garden_theme_preview: ["garden:themes"],
  garden_theme_publish: ["garden:themes"],
  garden_review_flashcards: ["garden:review-flashcards"],
  garden_grade_flashcard: ["garden:review-flashcards"],
};

/** The tools every token has: they need no grant beyond Read. */
export const READ_TOOLS: readonly string[] = [
  "garden_search",
  "garden_read",
  "garden_list_tree",
  "garden_query_rows",
  "garden_open",
  "garden_item_status",
  "garden_workspaces",
  "garden_find_clutter",
  "garden_demo_files",
  "garden_demo_read",
  "garden_demo_search",
  "garden_demo_render",
  "garden_demo_check",
  "garden_dependency_status",
  "garden_n8n_read",
  "garden_n8n_runs",
  "search",
  "fetch",
];

/** Can a token with these grants run this tool at all? */
export function toolIsGranted(tool: string, granted: readonly string[]): boolean {
  return (TOOL_GRANTS[tool] ?? []).every((cap) => granted.includes(cap));
}
