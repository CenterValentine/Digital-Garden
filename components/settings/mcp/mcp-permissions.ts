/**
 * How each MCP permission is shown to the user: its name, one-line meaning, group,
 * and (when it can publish, spend, delete or change something live) what to
 * watch for. Used by the token form, the OAuth consent page and the token list.
 */

import { MCP_CAPABILITIES, type McpCapability } from "@/lib/domain/mcp/capabilities";
import { READ_TOOLS, TOOL_GRANTS, toolIsGranted } from "@/lib/domain/mcp/tool-grants";

export type McpPermissionGroup = "Look" | "Write" | "Databases" | "Build" | "Feedback";
export const MCP_PERMISSION_GROUPS: readonly McpPermissionGroup[] = ["Look", "Write", "Databases", "Build", "Feedback"];

export interface McpPermission {
  label: string;
  hint: string;
  group: McpPermissionGroup;
  /** Completes "What you selected can …". Shown without hovering, whenever it is selected. */
  caution?: string;
}

export const MCP_CAP_LABELS: Record<McpCapability, McpPermission> = {
  "garden:read": { label: "Read", group: "Look", hint: "Search and read notes, files, databases and Flows. Always on." },
  "garden:read-chats": { label: "Read chats", group: "Look", hint: "Find and read past assistant chats about content it can reach." },
  "garden:read-flashcards": { label: "Read flashcards", group: "Look", hint: "See your decks, card fronts and review counts. Not for connections limited to folders." },
  "garden:sync": { label: "Sync to Finder", group: "Look", hint: "For the Digital Garden Mac app: list and download your garden in Finder. Read-only." },
  "garden:write-files": { label: "Write files", group: "Write", hint: "Create and edit notes, code, uploads, folders, blocks and AI context." },
  "garden:organize": { label: "Organize", group: "Write", hint: "Move, reorder and rename items when you ask. You're told of every change and can undo it." },
  "garden:trash": { label: "Trash & restore", group: "Write", hint: "Trash items after you confirm, and restore them. The trash keeps them for 30 days.", caution: "move items to the trash" },
  "garden:organize-flashcards": { label: "Organize flashcards", group: "Write", hint: "Move cards and decks when you ask. Schedules and review history stay. Needs Read flashcards too." },
  "garden:write-flashcards": { label: "Write flashcards", group: "Write", hint: "Add cards to a deck and edit their text when you ask. Sides with images or audio aren't overwritten. Needs Read flashcards too." },
  "garden:delete-flashcards": { label: "Delete flashcards", group: "Write", hint: "Delete one card at a time when you ask. It can be restored. Needs Read flashcards too.", caution: "delete flashcards" },
  "garden:write-workspaces": { label: "Edit workspace descriptions", group: "Write", hint: "Rewrite what a workspace says it is for, when you ask. You can restore the old text. Workspaces hidden from AI stay hidden." },
  "garden:write-rows": { label: "Write rows", group: "Databases", hint: "Add rows and update them. An update never overwrites a newer change." },
  "garden:write-schema": { label: "Change columns", group: "Databases", hint: "Add, describe and reorder columns and add select options, when you ask. Only in databases you own." },
  "garden:rename-delete-columns": { label: "Rename & delete columns", group: "Databases", hint: "When you ask, in databases you own. Deleted columns can be restored with their values. Protected columns are never touched.", caution: "delete columns" },
  "garden:delete-rows": { label: "Delete rows", group: "Databases", hint: "Soft-delete rows, under each database's own AI deletion policy.", caution: "delete rows" },
  "garden:demos": { label: "Live Demos", group: "Build", hint: "Create and edit demos, and publish them. A published demo is public until it expires.", caution: "publish public sites" },
  "garden:demos-run": { label: "Run demo commands", group: "Build", hint: "Run installs and builds in a paid cloud workspace, capped at $5 a month. Needs Live Demos too.", caution: "spend up to $5 a month" },
  "garden:workflows": { label: "n8n Flows", group: "Build", hint: "Create and change Flows with your own n8n account. Changes to an active Flow are live at once.", caution: "change live n8n Flows" },
  "garden:themes": { label: "Site themes", group: "Build", hint: "Design your published sites. It previews a draft before publishing, and you can undo.", caution: "change your public site's design" },
  "garden:review-flashcards": { label: "Review flashcards", group: "Write", hint: "Quiz you on due cards in chat and record the ratings you give. A folder-limited app gets only cards made from notes it can read." },
  "garden:report-issues": { label: "File issues", group: "Feedback", hint: "Report bugs and requests to the project's public GitHub repository.", caution: "post public issues" },
};

/** The MCP tools a permission unlocks, by exact name. */
export function toolsForPermission(cap: McpCapability): string[] {
  if (cap === "garden:read") return [...READ_TOOLS];
  return Object.keys(TOOL_GRANTS).filter((tool) => TOOL_GRANTS[tool].includes(cap));
}

/** How many tools an app holding these permissions is shown. */
export function toolCount(caps: ReadonlySet<McpCapability>): number {
  const granted = [...caps];
  return READ_TOOLS.length + Object.keys(TOOL_GRANTS).filter((tool) => toolIsGranted(tool, granted)).length;
}

/** A token's permissions in one short line. */
export function describePermissions(caps: readonly McpCapability[]): string {
  if (MCP_CAPABILITIES.every((c) => caps.includes(c))) return "All permissions";
  return caps.map((c) => MCP_CAP_LABELS[c]?.label ?? c).join(", ");
}
