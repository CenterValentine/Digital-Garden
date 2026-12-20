/**
 * AI Organizing Tool Metadata (Client-Safe)
 *
 * Static metadata for the organizing tools, surfaced as toggle rows in
 * AISettingsPage under their own "Organizing" section. NO server-side imports.
 * The tools themselves are `organizing-tools.ts` (server-only).
 *
 * "Organizing" is a family of its own (owner call, 2026-12-19) because it is the
 * sphere of tools that change WHERE things live, apart from `workspaces` (how
 * work is presented) and `writing` (what notes say). It starts with reads —
 * finding clutter — which need no new consent; moving, tagging, sorting and
 * pinning join it later, each behind its own approval and receipt
 * (docs/notes-feature/work-tracking/ORGANIZING-TOOLS-PLAN.md). The user's own
 * folders are the only vocabulary: the AI proposes homes that already exist.
 */

export const ORGANIZING_TOOL_IDS = ["find_clutter"] as const;

export type OrganizingToolId = (typeof ORGANIZING_TOOL_IDS)[number];

export const ORGANIZING_TOOL_METADATA: Record<
  OrganizingToolId,
  { name: string; description: string }
> = {
  find_clutter: {
    name: "Find Clutter",
    description:
      "Look for what has drifted out of your folders: tabs left open for weeks, notes with no home, likely duplicates and empty folders. It only looks (nothing is moved or deleted), and workspaces you hide from AI are left out",
  },
};
