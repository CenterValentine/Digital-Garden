/**
 * Column protection (owner directive 2026-12-01): "users need to be able to
 * protect columns from change." A protected column (`config.protected`) is
 * the user's, not the assistant's: every AI planner — chat's proposals and
 * the MCP tools — refuses to rename, delete, move, re-describe or change the
 * options of it, with THIS reason, so the model can tell the user how to
 * lift it. The user's own grid edits are unaffected.
 *
 * Pure — the planners and the gates import it.
 */

import type { DataColumn } from "./types";

export function isProtectedColumn(column: Pick<DataColumn, "config">): boolean {
  return column.config?.protected === true;
}

/** The refusal every AI surface gives for a protected column. */
export function protectedColumnReason(name: string): string {
  return `"${name}" is PROTECTED by the user from AI changes — it cannot be renamed, deleted, moved, re-described or have its options changed by an assistant. Tell the user; they can lift the protection in the column's settings (Protect from AI changes) or make the change themselves.`;
}
