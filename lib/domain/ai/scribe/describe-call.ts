import "server-only";

/**
 * What a Scribe card says about a call, written by the server from the
 * arguments that will run and names it looked up. Never the model's prose as a
 * headline: its values appear as values, after their field's name. Web
 * addresses nobody supplied are listed first, whole, and are never cut.
 */

import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { McpScope } from "@/lib/domain/mcp/jurisdiction";
import { describeRowDeletion } from "@/lib/domain/mcp/tools/data";
import { describeTrash } from "@/lib/domain/mcp/tools/organize";
import type { McpPrincipal } from "@/lib/domain/mcp/auth";

const TITLES: Record<string, string> = {
  insert_rows: "Add rows to a database",
  update_row: "Change a database row",
  move_content: "Move items",
  rename_note: "Rename an item",
  notify_user: "Send a notification to your inbox",
  open_scoped_chat: "Open a chat and hand it this request",
  read_page: "Open this web address",
  garden_write_note: "Write to a note",
  garden_write_code: "Write a code file",
  garden_create_folder: "Create a folder",
  garden_insert_block: "Add a block to a note",
  garden_update_block: "Change a block in a note",
  garden_revert_edit: "Revert an edit",
  garden_change_columns: "Change database columns",
  garden_rename_columns: "Rename database columns",
  garden_delete_columns: "Delete database columns",
  garden_delete_rows: "Delete database rows",
  garden_trash_items: "Move items to the trash",
  garden_restore_items: "Restore items from the trash",
  garden_update_ai_context: "Change what AI chats are told about an item",
  garden_update_workspace: "Change a workspace description",
  garden_record_sitting: "Record a charter sitting",
  garden_record_phase: "Record charter progress",
  garden_upload_file: "Upload a file",
  garden_report_issue: "File a report on the public repository",
  garden_demo_create: "Create a Live Demo",
  garden_demo_write: "Write a Live Demo file",
  garden_demo_edit: "Edit a Live Demo file",
  garden_demo_render: "Run a Live Demo draft in a browser",
  garden_demo_run: "Run code for a Live Demo",
  garden_demo_publish: "Publish a Live Demo",
  garden_demo_delete: "Delete Live Demo files",
  garden_demo_data: "Change a Live Demo's data",
  garden_dependency_request: "Request a software dependency",
  garden_n8n_create: "Create an n8n workflow",
  garden_n8n_edit: "Edit an n8n workflow",
  garden_theme_create: "Create a site theme",
  garden_theme_write: "Edit a site theme",
  garden_theme_image: "Add an image to a site theme",
  garden_theme_preview: "Preview a site theme",
  garden_theme_publish: "Publish a site theme",
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** The arguments people meet on a card, in words. Others keep their own name. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  id: "Item",
  contentId: "Item",
  contentIds: "Items",
  noteId: "Note",
  parentId: "In",
  destinationFolderId: "To",
  title: "Title",
  content: "Text",
  markdown: "Text",
  mode: "How",
  database: "Database",
  databaseId: "Database",
  rowId: "Row",
  rows: "Rows",
  values: "Values",
  columns: "Columns",
  url: "Address",
  body: "Text",
  prompt: "Request",
};
/** The model's account of why, which is not a fact about what will happen. */
const MODEL_PROSE = new Set(["userRequest"]);
/** Enough to judge a change by; a card is not a document viewer. */
const MAX_VALUE = 600;
const MAX_LINES = 14;

/** Deletions name the rows and items themselves; ids alone can't be judged. */
async function describeDeletion(
  principal: McpPrincipal,
  tool: string,
  args: Record<string, unknown>,
): Promise<{ title: string; lines: string[] } | null> {
  try {
    const scope = new McpScope(principal);
    if (tool === "garden_delete_rows") {
      return await describeRowDeletion(scope, args as unknown as Parameters<typeof describeRowDeletion>[1]);
    }
    if (tool === "garden_trash_items" && Array.isArray(args.items)) {
      return await describeTrash(scope, args.items.filter((id): id is string => typeof id === "string"));
    }
  } catch (error) {
    logger.warn({ layer: "ai", event: "scribe:describe_deletion_failed", summary: "a deletion could not be described", error });
  }
  return null;
}

export async function describeScribeCall(
  principal: McpPrincipal,
  tool: string,
  input: unknown,
  ungiven: readonly string[],
): Promise<{ title: string; lines: string[] }> {
  const userId = principal.userId;
  const args = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const deletion = await describeDeletion(principal, tool, args);
  if (deletion) return deletion;
  const ids = [...new Set(JSON.stringify(args).match(UUID) ?? [])].slice(0, 50);
  const titles = new Map<string, string>();
  if (ids.length > 0) {
    const nodes = await prisma.contentNode.findMany({
      where: { id: { in: ids }, ownerId: userId },
      select: { id: true, title: true },
    });
    for (const node of nodes) titles.set(node.id.toLowerCase(), node.title);
  }
  const named = (text: string) => text.replace(UUID, (id) => (titles.has(id.toLowerCase()) ? `“${titles.get(id.toLowerCase())}”` : id));

  const lines: string[] = [];
  for (const [field, value] of Object.entries(args)) {
    if (value === undefined || value === null || value === "" || MODEL_PROSE.has(field)) continue;
    const text = named(typeof value === "string" ? value : JSON.stringify(value));
    const shown = text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE)}… (${text.length - MAX_VALUE} more characters)` : text;
    lines.push(`${FIELD_LABELS[field] ?? field}: ${shown}`);
  }
  if (lines.length > MAX_LINES) {
    const hidden = lines.length - MAX_LINES;
    lines.length = MAX_LINES;
    lines.push(`and ${hidden} more`);
  }
  const addresses = ungiven.map((address) => `Web address you didn't give: ${address}`);
  return {
    title: TITLES[tool] ?? `Run ${tool.replace(/^garden_/, "").replace(/_/g, " ")}`,
    lines: [...addresses, ...lines],
  };
}
