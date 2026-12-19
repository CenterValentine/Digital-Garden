/**
 * AI Workspace Tool Metadata (Client-Safe)
 *
 * Static metadata for the workspace tools, surfaced as toggle rows in
 * AISettingsPage under their own "Workspaces" section. NO server-side imports.
 * The tools themselves are `workspace-tools.ts` (server-only).
 *
 * "Workspaces" is a family of its own (owner call, 2026-12-19) because the goal
 * of workspaces is the PRESENTATION of the user's work: which things are in
 * view, where, and what each workspace is for. It is not `reading`, `writing`
 * or `editor`, and it leaves room for more of the same kind.
 */

export const WORKSPACE_TOOL_IDS = [
  "list_workspaces",
  "open_content",
  "update_workspace_description",
] as const;

export type WorkspaceToolId = (typeof WORKSPACE_TOOL_IDS)[number];

export const WORKSPACE_TOOL_METADATA: Record<
  WorkspaceToolId,
  { name: string; description: string }
> = {
  list_workspaces: {
    name: "List Workspaces",
    description:
      "See which workspaces you have and what each is for, so related content is kept together (workspaces you hide from AI are not shown)",
  },
  open_content: {
    name: "Open Content",
    description:
      "Offer to show you content in the right workspace. What it does is up to Settings → Links & Desktop → \"When an AI wants to show you a note\"; when that is \"Don't open anything\", this tool is not available",
  },
  update_workspace_description: {
    name: "Update Workspace Description",
    description:
      "Rewrite a workspace's description when you ask. You approve the new text first, and the old text is kept so you can restore it",
  },
};
