/**
 * AI Tools Barrel Export
 *
 * IMPORTANT: createBaseTools and createEditorTools import Prisma and are SERVER-ONLY.
 * Tool IDs and metadata constants are client-safe (from metadata.ts / editor-metadata.ts).
 *
 * Client components should import from "./metadata" directly or use the
 * re-exports here, but must NOT import createBaseTools / createEditorTools.
 */

export { createBaseTools } from "./registry";
export { createEditorTools } from "./editor-tools";
export { createFlashcardTools } from "./flashcard-tools";
export { createWorkflowTools } from "./workflow-tools";
export { createDataTools } from "./data-tools";
export { createPaperTools } from "./paper-tools";
export { BASE_TOOL_IDS, BASE_TOOL_METADATA, ALL_TOOL_IDS, ALL_TOOL_METADATA } from "./metadata";
export { EDITOR_TOOL_IDS, EDITOR_TOOL_METADATA } from "./editor-metadata";
export { FLASHCARD_TOOL_IDS, FLASHCARD_TOOL_METADATA } from "./flashcard-metadata";
export { WORKFLOW_TOOL_IDS, WORKFLOW_TOOL_METADATA } from "./workflow-metadata";
export { PAPER_TOOL_IDS, PAPER_TOOL_METADATA } from "./paper-metadata";
export { WORKSPACE_TOOL_IDS, WORKSPACE_TOOL_METADATA } from "./workspace-metadata";
export { ORGANIZING_TOOL_IDS, ORGANIZING_TOOL_METADATA } from "./organizing-metadata";
export { SITE_THEME_TOOL_IDS, SITE_THEME_TOOL_METADATA } from "./theme-metadata";
export type { BaseToolId } from "./metadata";
export type { EditorToolId } from "./editor-metadata";
export type { FlashcardToolId } from "./flashcard-metadata";
export type { WorkflowToolId } from "./workflow-metadata";
export type { WorkspaceToolId } from "./workspace-metadata";
export type { OrganizingToolId } from "./organizing-metadata";
export type { SiteThemeToolId } from "./theme-metadata";
export type { ToolExecuteContext } from "./types";
