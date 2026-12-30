/**
 * Scribe tool policy (SCRIBE-PLAN P3, D14) — which of the APP's tools a Scribe
 * turn gets. The garden's MCP tools are added beside these (mcp-bridge.ts), and
 * what each may do without asking is in tool-risk.ts.
 *
 * Left off: editor tools, iteration/research runs and workflow tools, which
 * belong to the chat a long piece of work is handed to.
 *
 * Client-safe (no Prisma): the settings UI may show it one day.
 */

export const SCRIBE_TOOL_ALLOWLIST: readonly string[] = [
  // Locate
  "search_content",
  "read_content",
  "read_folder_context",
  "describe_database",
  "query_database",
  "list_decks",
  "search_decks",
  "get_deck",
  "search_web",
  "read_page",
  "view_image",
  // Land
  "insert_rows",
  "update_row",
  "propose_deck_with_cards",
  "propose_cards_from_media",
  // Delegate
  "open_scoped_chat",
  // Reorganize — on request only (P11); both tools are explicit-ask-only by description.
  "move_content",
  "rename_note",
  // Notify (an Inbox line the user asked for)
  "notify_user",
];

const ALLOW = new Set(SCRIBE_TOOL_ALLOWLIST);

/** Keep only the allowlisted tools (preserves the `tools` object's shape). */
export function applyScribeToolPolicy<T extends Record<string, unknown>>(tools: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(tools) as Array<keyof T>) {
    if (ALLOW.has(String(key))) out[key] = tools[key];
  }
  return out;
}
