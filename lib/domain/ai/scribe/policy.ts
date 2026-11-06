/**
 * Scribe tool policy (SCRIBE-PLAN P3, P11) — which tools a Scribe turn gets.
 *
 * Scribe locates, lands small additions, and delegates everything bigger.
 * The allowlist is the harness-side half of "no dirty work": editor tools,
 * iteration/research runs, workflow tools, and `create_folder` /
 * `create_note` are never attached, so the model cannot pick them.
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
