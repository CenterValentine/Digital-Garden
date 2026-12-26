/**
 * Which grant each MCP tool needs — PURE, and the one table both sides use.
 *
 * A tool the token can never run is left out of `tools/list`: every listed
 * definition is sent, and paid for, on every request of the user's chat
 * (product principle 3). Leaving it out is not the guard: each tool still checks its
 * own grant (`requireCapability`), because clients cache tool lists and may
 * call one we no longer show; that call gets a refusal naming the grant.
 *
 * A tool not named here is listed for every token. `mcp:surface:check` fails
 * if this table and the grant a tool checks ever differ.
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
};

/** Can a token with these grants run this tool at all? */
export function toolIsGranted(tool: string, granted: readonly string[]): boolean {
  return (TOOL_GRANTS[tool] ?? []).every((cap) => granted.includes(cap));
}
