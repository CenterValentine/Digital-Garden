/**
 * Which tables move the Finder sync cursor — the ONE list (FILE-PROVIDER-SYNC-API.md D9).
 *
 * Pure data, no imports: `lib/database/client.ts` reads it to decide which Prisma writes
 * bump the "anything changed?" counter (D3), and `pnpm sync:check` reads it to prove that
 * every synced table has its Postgres triggers in `prisma/migrations/**` (D1) and that every
 * model related to ContentNode has been classified on purpose.
 *
 * Adding a model that references ContentNode (or a synced payload) fails `sync:check` until
 * it lands here: in SYNCED_MODELS with a trigger migration, or in NOT_SYNCED with a reason.
 */

/** Synced model → the column holding the ContentNode id its triggers bump. */
export const SYNCED_MODELS = {
  ContentNode: "id",
  NotePayload: "contentId",
  FilePayload: "contentId",
  HtmlPayload: "contentId",
  CodePayload: "contentId",
  FolderPayload: "contentId",
  ExternalPayload: "contentId",
  ChatPayload: "contentId",
  VisualizationPayload: "contentId",
  DataPayload: "contentId",
  HopePayload: "contentId",
  WorkflowPayload: "contentId",
  ShortcutPayload: "contentId",
  // A database's rows and columns are its .csv content in Finder.
  DataRow: "tableId",
  DataColumn: "tableId",
  // Relation cells export as linked-row titles. A link holds no tableId: its trigger
  // (content_sync_on_row_links) reaches the database through DataColumn.tableId, and
  // does NOT skip cascades — deleting a row in another database changes this .csv.
  DataRowLink: "columnId->DataColumn.tableId",
} as const;

export type SyncedModel = keyof typeof SYNCED_MODELS;

/** Related to ContentNode but deliberately NOT synced — each with the reason. */
export const NOT_SYNCED: Record<string, string> = {
  ContentSyncState: "written by the sync triggers themselves",
  DemoPayload: "Live Demo publish state (address, status, expiry, releases), not file content. A demo reaches Finder as a folder through its ContentNode; toolchain mode (keepDownloaded) touches that node's updatedAt so the feed re-sends it",
  ContentSyncPurge: "written by the sync triggers themselves",
  EnvPayload: "a .env item's secrets: ciphertext only the server decrypts (LIVE-DEMOS-PLAN L4). They never leave the server, so they never reach Finder — the item shows there by its ContentNode alone",
  ContentHistory: "version history; Finder shows current content only",
  ContentPath: "derived path cache; Finder places items by parentId",
  ContentLink: "links between notes have no Finder representation",
  ContentTag: "garden tags are not Finder tags (Phase 2 decision)",
  TrashBin: "trash bookkeeping; Finder reads ContentNode.deletedAt",
  CollaborationDocument: "Y.Doc state; the store hook also writes NotePayload, which is synced",
  CollaborationPresence: "who is viewing; not file content",
  CommentThread: "comments are not part of the .dgnote body",
  PeriodicNoteIndex: "date index for periodic notes; the note itself syncs",
  Flashcard: "review state, not a Finder file",
  ContentWorkspace: "workspace layout, not content",
  ContentWorkspaceTab: "workspace layout, not content",
  ViewGrant: "sharing grants, not content",
  PeopleFileTreeMount: "people-tree mount; the mounted content syncs on its own",
  PersonMention: "mention index; the note body syncs",
  BookmarkSyncConnection: "browser-bookmark sync settings",
  BookmarkSyncLink: "browser-bookmark sync bookkeeping; the bookmark node syncs",
  WebResourceContentLink: "web-resource index; the bookmark node syncs",
  WebResourceViewState: "reading position, not content",
  AuditLog: "admin audit trail",
  Conversation: "chat rows; a chat's Finder file comes from ChatPayload",
  ConversationAssociation: "which chats mention a node; not content",
  CalendarEvent: "calendar link, not content",
  PublicItem: "publishing state, not content",
  WorkflowRunArtifact: "run history; the workflow itself syncs via WorkflowPayload",
  AgenticMetadata: "AI bookkeeping, not content",
  StudioSourceSelection: "Folder Studio selection state",
  StudioGenerationRun: "Folder Studio run history",
  BookMeta: "reader metadata; the book file syncs via FilePayload",
  WorkMeta: "research-reader metadata, not content",
  ResearchFollow: "follow bookkeeping (seen / new result keys); the saved-search node syncs on its own",
  WorkChunk: "derived passage index for Ask this folder, rebuilt from the Work's text; the paper file syncs via FilePayload",
  DataView: "saved filters and sorts; the exported .csv is the table, not a view",
  DataRowDigest: "AI summary of a row; not part of the exported .csv",
  ContentChatLink: "which AI chat wrote a note, per user and private (CHAT-PROVENANCE-PLAN D25): it never leaves the server, so it never reaches Finder or any other device; the note itself syncs via its own payload",
};

/** ContentNode columns whose change alone is not a Finder change (must match the trigger). */
export const SYNC_IGNORED_CONTENT_NODE_COLUMNS = ["displayOrder", "lastViewedAt"] as const;

/** Files allowed to write a synced table with raw SQL (the counter can't see those writes). */
export const SYNC_RAW_WRITE_ALLOWLIST: Record<string, string> = {
  "lib/domain/content/sibling-slot.ts": "renumbers displayOrder only, which Finder ignores",
};

export const SYNCED_MODEL_NAMES: ReadonlySet<string> = new Set(Object.keys(SYNCED_MODELS));

/** Prisma operations that write. Reads never bump the counter. */
export const SYNC_WRITE_OPERATIONS: ReadonlySet<string> = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "upsert",
  "delete",
  "deleteMany",
]);

/**
 * True when a Prisma write should bump the counter. A ContentNode update that only
 * touches ignored columns is not a Finder change (mirrors the trigger's comparison).
 */
export function isSyncRelevantWrite(model: string | undefined, operation: string, args: unknown): boolean {
  if (!model || !SYNCED_MODEL_NAMES.has(model) || !SYNC_WRITE_OPERATIONS.has(operation)) return false;
  if (model !== "ContentNode" || (operation !== "update" && operation !== "updateMany")) return true;
  const data = (args as { data?: unknown } | undefined)?.data;
  if (!data || typeof data !== "object") return true;
  const ignored: readonly string[] = SYNC_IGNORED_CONTENT_NODE_COLUMNS;
  return Object.keys(data).some((key) => !ignored.includes(key));
}
