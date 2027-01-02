import "server-only";

/**
 * The garden's MCP server (MCP-DATABASE-REACH-PLAN): one `McpServer`
 * factory that registers every tool, resource and prompt against a
 * verified principal. The route mounts it behind bearer auth; nothing
 * here reads a request header.
 *
 * Design rules carried from the plan: tools call domain services, never
 * Prisma where a service exists; every result has a text block and, where
 * useful, `structuredContent`; read tools are annotated read-only; every
 * write tool checks its capability first; notes leave through ONE seam.
 */

import {
  CLIENT_CAPABILITIES_META_KEY,
  McpServer,
  ResourceTemplate,
  type CallToolResult,
  type InputRequiredResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { hasCapability, principalFrom, type McpPrincipal } from "./auth";
import { McpScope } from "./jurisdiction";
import { openInFor } from "./open-in";
import { linkedItemId, needsCapability, ok, refuse, withOpenUrl, withOpenUrlTemplate, type McpToolResult } from "./results";
import {
  changeColumnsInput,
  chatReadInput,
  chatsSearchInput,
  chatgptFetchInput,
  chatgptSearchInput,
  createFolderInput,
  demoCheckInput,
  demoCreateInput,
  demoDeleteInput,
  demoEditInput,
  demoFilesInput,
  demoPublishInput,
  demoReadInput,
  demoRenderInput,
  demoRunInput,
  dependencyRequestInput,
  dependencyStatusInput,
  itemStatusInput,
  revertEditInput,
  recordPhaseInput,
  openInput,
  workspacesInput,
  updateWorkspaceInput,
  findClutterInput,
  flashcardDecksInput,
  organizeFlashcardsInput,
  createFlashcardsInput,
  editFlashcardInput,
  deleteFlashcardInput,
  reviewStatsInput,
  moveItemsInput,
  renameItemsInput,
  trashItemsInput,
  restoreItemsInput,
  demoDataInput,
  demoSearchInput,
  demoWriteInput,
  deleteRowsInput,
  insertBlockInput,
  insertRowsInput,
  listTreeInput,
  deleteColumnsInput,
  queryRowsInput,
  readInput,
  renameColumnsInput,
  recordSittingInput,
  reportIssueInput,
  searchInput,
  updateAiContextInput,
  updateBlockInput,
  updateRowsInput,
  uploadFileInput,
  writeCodeInput,
  writeNoteInput,
  n8nCreateInput,
  n8nEditInput,
  n8nReadInput,
  n8nRunsInput,
  CELL_VALUE_LEGEND,
  themeCreateInput,
  themeImageInput,
  themePreviewInput,
  themePublishInput,
  themeReadInput,
  themeWriteInput,
  flashcardGradeInput,
  flashcardReviewInput,
  openEditorInput,
  loadEditorInput,
  saveEditorInput,
} from "./schemas";
import { read, search, tree } from "./tools/read";
import { deleteRows, insertRows, queryRows, updateRows } from "./tools/data";
import { blockTypeNames, createFolder, insertBlock, updateBlock, uploadFile, writeCode, writeNote } from "./tools/files";
import { updateAiContext } from "./tools/context";
import { changeColumns } from "./tools/schema";
import { recordSitting } from "./tools/sitting";
import { deleteColumns, renameColumns } from "./tools/restructure";
import { chatInScope, readChat, searchChats } from "./tools/chats";
import { reportIssue } from "./tools/issues";
import { gradeFlashcard, reviewFlashcards } from "./tools/flashcards";
import { REVIEW_CARD_HTML, REVIEW_CARD_TOOL_META, REVIEW_CARD_URI } from "./cards/review-card";
import { loadEditor, openEditor, saveEditor } from "./tools/note-editor";
import { NOTE_EDITOR_PAST_URIS, NOTE_EDITOR_RESOURCE_META, NOTE_EDITOR_TOOL_META, NOTE_EDITOR_URI } from "./cards/note-editor";
import { cardFacts, itemStatus } from "./tools/card";
import { revertEdit } from "./tools/revert";
import { recordPhase } from "./tools/phase";
import { openForUser } from "./tools/open";
import { listWorkspacesForAi, updateWorkspaceForAi } from "./tools/workspaces";
import { findClutterForAi } from "./tools/clutter";
import {
  flashcardDecksForAi,
  organizeFlashcardsForAi,
  reviewStatsForAi,
} from "./tools/flashcard-library";
import { createFlashcardsForAi, deleteFlashcardForAi, editFlashcardForAi } from "./tools/flashcard-cards";
import { moveItemsForAi, renameItemsForAi, restoreItemsForAi, trashItemsForAi } from "./tools/organize";
import { tailorToolList } from "./tool-list";
import { markAiActive } from "./open-inbox";
import { recordAiPresence } from "./ai-presence";
import type { AiPresenceAction } from "./ai-presence-pure";
import { announceItemEdit, type ItemUse } from "@/lib/domain/mcp/edit-observer";
import { APP_ONLY_TOOL_META, CARD_MIME, CARD_TOOL_META, NOTE_CARD_HTML, NOTE_CARD_RESOURCE_META, NOTE_CARD_URI, withCardMeta } from "./cards/note-card";
import { n8nCreate, n8nEdit, n8nRead, n8nRuns } from "./tools/n8n";
import { demoCheck, demoCreate, demoData, demoDelete, demoEdit, demoFiles, demoPublish, demoRead, demoRender, demoRun, demoSearch, demoWrite, dependencyRequest, dependencyStatusTool } from "./tools/demos";
import { DEMO_SERVER_INSTRUCTIONS } from "@/extensions/live-demos/lib/ai-guidance";
import { addSiteThemeImage, createSiteTheme, previewSiteTheme, publishSiteTheme, readSiteTheme, writeSiteTheme } from "./tools/themes";
import { REPORT_ISSUE_PROMPT, listCharterPrompts, renderCharter } from "./prompts";
import {
  databaseSchemaResource,
  fileResource,
  listDatabaseResources,
  noteResource,
  rowResource,
  viewResource,
} from "./resources";

export const SERVER_INFO = { name: "digital-garden", version: "1.0.0" } as const;

export const SERVER_INSTRUCTIONS = `This is a user's Digital Garden: notes, folders, databases (tables with typed columns and rows), files, chats and Live Demos (websites — see the end).
Do garden work with these tools first unless the user or a rule below says otherwise. Use a browser only for a step no tool here does (a missing grant is not one): say in one line which step and why before switching, then come back to the tools.
Find before you guess: garden_search (empty query + types lists what exists), garden_list_tree, then garden_read for one item. For databases, garden_read gives the schema and garden_query_rows the rows: start from the index tier, narrow, and follow nextCursor until it is null before claiming completeness. Rows are addressed by [8-hex handles].
You are shown only the tools the user granted this connection. If they ask for something no listed tool does, don't work around it: tell them which grant it needs (Write rows, Delete rows, Write files, Change columns, Rename & delete columns, Read chats, Edit workspace descriptions, Organize, Trash & restore, Read flashcards, Organize flashcards, Review flashcards, Live Demos, Run demo commands, n8n Flows, Site themes, File issues) and to reconnect this app, or make a new token on Settings → MCP, with it ticked.
Change the user's things only as they asked. Use garden_open (only when the user asked to be shown something). Never create at the garden root. Leave any \`\`\`dg-block fences exactly as read.
If garden_insert_block is listed, check its catalog before writing a project, steps or a comparison as prose: a native block often reads better.
Two writable text slots on every item: its NOTES (garden_write_note: a note's body, or the notes panel of a database, folder, file or chat) and its AI CONTEXT (garden_update_ai_context). Notes are what the user reads; context is what agents read. A summary or write-up the user asks for goes in the notes unless they say "context"; then mention that the context can be updated too. If you cannot tell which is meant, ask before writing.
Who is writing? "Open a blank note", "start a note", "let me write": the USER is, so call garden_open_editor, which puts an editor in this chat. garden_write_note is for words you write.
Items marked CHARTER are the user's operating procedures for recurring tasks. When one is involved, read it with garden_read (its default read is the compiled procedure) and follow it — standing rules always, phases in order — rather than summarising it or improvising. Report each phase with garden_record_phase and close the run once with garden_record_sitting.
Results that name an item end with "Open in the garden: <link>" (structuredContent.openUrl; lists give one openUrlTemplate). After you create or change something, offer that link. The first link is the way the user chose; the line names the others (structuredContent.openUrls). Which to give is your call; offering both, app and browser, is recommended. Present another when asked, on a phone, or if a link did not open: Claude Code's VS Code panel can't open digitalgarden: links, but openUrls.launcher reaches the app from there.
For several items that belong together, call garden_open with id plus alongside: ONE link, arranged in the user's workspace, not a link each. Let garden_open build it: /content?content=<id>&arrange=1&layout=dual-vertical (or dual-horizontal, quad) with &tabs_top_left=<id,id> per pane. arrange=1 is the marker: a link without it will not arrange anything. It opens in the browser, not the desktop app. Say it "should" open arranged, never that it did.
Workspaces group a user's work: garden_workspaces lists their workspaces and what each is for. Open related items in the SAME workspace by passing workspaceId to garden_open; if none fits, leave it out (Main). A workspace the user hid from AI is simply not listed.
Tidying: garden_find_clutter looks for what has drifted out of the user's folders. It only reads. Changing where things live (garden_move_items, garden_rename_items, garden_trash_items, garden_restore_items) needs the user's request or their yes. Use the folders they already have, and say only what a result says was done.
Research: saved papers are ordinary items in the user's folders; you can't search papers, read highlights or see the reader, so ask the user to paste the passage. A research CLAIM is a row in the "Claims" database in the SAME folder as the paper: Claim (the finding in the user's words), Status (To check, Supported, Disputed, Background), Source (the paper's content id), Quote (verbatim), Where (page or section), Annotation (leave empty). File one with garden_insert_rows and Status "To check"; only the user marks a claim Supported or Disputed. No Claims table? Tell the user to press Add to Claims on a highlight once, which creates it; never invent another shape.
n8n Flows (the user's own n8n workflows; garden_search types ["workflow"]): garden_n8n_read before garden_n8n_edit; keep the garden's Webhook trigger and DG callback steps. Edits to an active flow are live at once: say so.
Site themes: garden_theme_read first; preview and pass on the link; publish only when asked.
If a tool fails twice with the same internal error, a result contradicts what you read, or a write missed the user's intent, file it with garden_report_issue (kind "feature" for a miss; never paste note content), then continue on a safer path. If a write's outcome is unclear, garden_read before retrying.
${DEMO_SERVER_INSTRUCTIONS}`;

/**
 * What the route hands `createMcpHandler`: ONE definition, so the route and
 * `pnpm mcp:protocol:check` can't drift. The capabilities are exactly what this
 * server serves: no `tasks` (the SDK has no runtime for it, MCP-APPS-PLAN §5.4),
 * no `elicitation` or `sampling` (those are the CLIENT's capabilities), no
 * `logging`. Advertise a capability only when something serves it.
 *
 * That includes `listChanged`, which the SDK turns on by itself. Nothing here
 * ever sends such a notice, yet a client told to expect one holds a
 * `subscriptions/listen` request open until the function's 300 s limit, then
 * opens another. So it is advertised as off, and refused if asked for anyway.
 */
export const GARDEN_HANDLER_OPTIONS = {
  serverInfo: { ...SERVER_INFO },
  instructions: SERVER_INSTRUCTIONS,
  capabilities: {
    tools: { listChanged: false },
    resources: { listChanged: false },
    prompts: { listChanged: false },
  },
  maxSubscriptions: 0,
};

/**
 * Schema changes are the USER's decision (owner directive 2026-10-16, the
 * same rule as the in-app column tools). Pinned as source text by
 * column:adds:check — the wording is the mechanism.
 */
export const USER_INITIATED_SCHEMA_RULE =
  "Call it ONLY when the user asked for this schema change. Noticing that a column looks redundant, misnamed, empty or out of order is not a reason to call it: say so in prose and let the user decide. Move a column only when the user asked for that placement — never reorder to tidy up. Never re-propose a change the user rejected.";

const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
/** Shows the user something in their garden: no content changes, and asking twice is harmless. */
const OPEN = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

type Session = { principal: McpPrincipal; scope: McpScope };

function sessionFrom(ctx: ServerContext): Session | null {
  const principal = principalFrom(ctx.http?.authInfo);
  if (!principal) return null;
  return { principal, scope: new McpScope(principal) };
}

const UNAUTHENTICATED: McpToolResult = refuse("No valid MCP token on this request.");

/**
 * Can this client be asked for input (elicitation)? Read from what the
 * client DECLARED, never discovered by trying and catching:
 *   - a 2026-07-28-era request carries the client's capabilities in its
 *     `_meta` envelope;
 *   - a 2025-era client declared them at `initialize` — which this route,
 *     serving the 2025 era statelessly (`legacy: "stateless"`), never sees,
 *     so the answer there is no. See `DeleteAsk` in tools/data.ts.
 * Protocol revisions are ISO dates, so the era test is a string compare.
 */
function clientCanElicit(server: McpServer, ctx: ServerContext): boolean {
  const version = server.server.getNegotiatedProtocolVersion();
  const modern = typeof version === "string" && version >= "2026-07-28";
  const declared = modern
    ? (ctx.mcpReq.envelope as Record<string, unknown> | undefined)?.[CLIENT_CAPABILITIES_META_KEY]
    : server.server.getClientCapabilities();
  return !!(declared as { elicitation?: unknown } | undefined)?.elicitation;
}

type ToolReturn = CallToolResult | InputRequiredResult;

function withSession<A>(
  fn: (s: Session, args: A, ctx: ServerContext) => Promise<ToolReturn>
): (args: A, ctx: ServerContext) => Promise<ToolReturn> {
  return async (args, ctx) => {
    const s = sessionFrom(ctx);
    if (!s) return UNAUTHENTICATED as CallToolResult;
    // An AI is working with this garden: open windows check for requests quickly
    // for the next few minutes (§1.5). Not awaited, never fails the call.
    void markAiActive(s.principal.userId);
    return fn(s, args, ctx);
  };
}

/**
 * For calls the chat note editor makes while a person types in it. No AI is at work,
 * so nothing says one is: no `markAiActive`, no "Claude is editing", no chat stamp.
 */
function withEditorSession<A>(
  fn: (s: Session, args: A) => Promise<ToolReturn>
): (args: A, ctx: ServerContext) => Promise<ToolReturn> {
  return async (args, ctx) => {
    const s = sessionFrom(ctx);
    return s ? fn(s, args) : (UNAUTHENTICATED as CallToolResult);
  };
}

/**
 * MCP-APPS-PLAN §10.1: tell the owner's open tabs that an AI is working with this
 * item ("ChatGPT is reading"). Only a call that succeeded counts (a refused write
 * is not "editing"), it is not awaited, and it can never fail the call. The
 * action is the tool's own: each registration passes "reading" or "editing", and
 * `mcp:presence:check` ties it to the tool's read-only annotation.
 */
function notePresence(s: Session, itemId: string | null, action: AiPresenceAction, result: ToolReturn): void {
  if (!itemId || !("content" in result) || result.isError === true) return;
  void recordAiPresence({ userId: s.principal.userId, contentId: itemId, client: s.principal.token.name, action });
}

/**
 * CHAT-PROVENANCE-PLAN L0/L1: announce that a chat wrote, started or showed one
 * item, so whoever served the request can note which chat it was. Same
 * conditions as `notePresence`: a refused call is announced as nothing.
 */
function noteItemUse(s: Session, itemId: string | null, use: ItemUse, result: ToolReturn): void {
  if (!itemId || !("content" in result) || result.isError === true) return;
  announceItemEdit({ userId: s.principal.userId, contentId: itemId, clientName: s.principal.token.name, use });
}

/**
 * MCP-APPS-PLAN §1.3: a tool whose result names ONE item ends with that item's
 * `/open/<id>` link (text + structuredContent.openUrl), so any client can print
 * a working link — cards or not. The list is explicit: open-link:check pins it.
 */
function withLinkedSession<A>(
  action: AiPresenceAction,
  fn: (s: Session, args: A, ctx: ServerContext) => Promise<ToolReturn>
): (args: A, ctx: ServerContext) => Promise<ToolReturn> {
  return withSession(async (s, args, ctx) => {
    const result = await fn(s, args, ctx);
    notePresence(s, linkedItemId(args, result), action, result);
    const itemId = linkedItemId(args, result);
    if (action === "editing") noteItemUse(s, itemId, "write", result);
    return withOpenUrl(result, s.principal.origin, itemId, itemId ? await openInFor(s.principal.userId) : "ask");
  });
}

/**
 * MCP-APPS-PLAN §2: `withLinkedSession` plus the note card's facts. The link
 * (text + `structuredContent.openUrl`) is added first and stays whatever the
 * host supports; the card's title, trail and edit time ride in `_meta` only
 * (`withCardMeta` touches nothing else), so the model reads none of them.
 * The list of card tools is explicit: `pnpm mcp:apps:check` pins it.
 */
function withCardSession<A>(
  action: AiPresenceAction,
  fn: (s: Session, args: A, ctx: ServerContext) => Promise<ToolReturn>
): (args: A, ctx: ServerContext) => Promise<ToolReturn> {
  return withSession(async (s, args, ctx) => {
    const result = await fn(s, args, ctx);
    const itemId = linkedItemId(args, result);
    notePresence(s, itemId, action, result);
    // A read draws the item's card in the chat: the chat had a window on it.
    noteItemUse(s, itemId, action === "editing" ? "write" : "open", result);
    const linked = withOpenUrl(result, s.principal.origin, itemId, itemId ? await openInFor(s.principal.userId) : "ask");
    return withCardMeta(linked, itemId ? await cardFacts(s.scope, itemId) : null);
  });
}

/** Lists carry ONE `/open/{id}` template, not a link per entry (principle 3). */
function withListedSession<A>(
  fn: (s: Session, args: A, ctx: ServerContext) => Promise<ToolReturn>
): (args: A, ctx: ServerContext) => Promise<ToolReturn> {
  return withSession(async (s, args, ctx) => {
    const result = await fn(s, args, ctx);
    return withOpenUrlTemplate(result, s.principal.origin, await openInFor(s.principal.userId));
  });
}

function requireCapability(s: Session, cap: Parameters<typeof hasCapability>[1], action: string): McpToolResult | null {
  return hasCapability(s.principal, cap) ? null : needsCapability(cap, action, s.principal.token.issuedVia);
}

export function createGardenMcpServer(server: McpServer): void {
  tailorToolList(server);

  // ── find ──────────────────────────────────────────────────────────────
  server.registerTool(
    "garden_search",
    {
      title: "Search the garden",
      description:
        "Search notes, folders, databases and files by title and indexed content, database rows included (a row hit names its table and handle). Empty query + types lists the most recent items: use it to see what exists before guessing names or ids.",
      inputSchema: searchInput,
      annotations: READ,
    },
    withListedSession(async (s, args) => search(s.scope, args))
  );

  server.registerTool(
    "garden_list_tree",
    {
      title: "List folders and items",
      description:
        "List folders and items from a root (default: the token's roots), up to 3 levels, with type, id and child count. Use it to choose where a new note belongs.",
      inputSchema: listTreeInput,
      annotations: READ,
    },
    withListedSession(async (s, args) => tree(s.scope, args))
  );

  server.registerTool(
    "garden_read",
    {
      title: "Read one item",
      description:
        "Read one item by id: a note as markdown (the text garden_write_note accepts; file links become 15-minute download URLs), a database as its schema plus a 25-row preview, a folder as its contents, a file as extracted text plus a download URL (an image is attached for you to see). Every read includes the item's AI context and whether it is stale.",
      inputSchema: readInput,
      annotations: READ,
      _meta: CARD_TOOL_META,
    },
    withCardSession("reading", async (s, args) => read(s.scope, s.principal, args))
  );

  // The note card's own check — "is this still where the card says?". App-only:
  // `visibility: ["app"]` keeps it off the model's tool list (MCP-APPS-PLAN §2).
  server.registerTool(
    "garden_item_status",
    {
      title: "Check an item for the card",
      description:
        "For the garden's note card, not for the model: is this item still there, in the trash or gone?",
      inputSchema: itemStatusInput,
      annotations: READ,
      _meta: APP_ONLY_TOOL_META,
    },
    withSession(async (s, args) => itemStatus(s.scope, args))
  );

  // The edit review card's Revert (MCP-APPS-PLAN §2.3): app-only, and it restores the
  // earlier copy only while the note still reads exactly as the AI left it.
  server.registerTool(
    "garden_revert_edit",
    {
      title: "Revert an AI edit from its card",
      description:
        "For the garden's edit card, not for the model: restore a note to the version before an AI edit, if nothing changed since.",
      inputSchema: revertEditInput,
      annotations: WRITE,
      _meta: APP_ONLY_TOOL_META,
    },
    withSession(async (s, args) => requireCapability(s, "garden:write-files", "revert edits") ?? revertEdit(s.scope, args))
  );

  // ── databases ─────────────────────────────────────────────────────────
  server.registerTool(
    "garden_query_rows",
    {
      title: "Query database rows",
      description:
        "Read rows from a database. A PAGE call (filters, search or a saved view) returns the index tier, ~65 tokens a row. A FETCH call (rows: [handles] + columns: \"all\") returns every property of those rows. Results carry {returned, total, nextCursor}: keep paging until nextCursor is null before saying you read everything.",
      inputSchema: queryRowsInput,
      annotations: READ,
    },
    withLinkedSession("reading", async (s, args) => queryRows(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_insert_rows",
    {
      title: "Insert database rows",
      description:
        `Append up to 25 rows. Partial on bad cells: the row is created without the rejected cells, which are reported so you can fix them with garden_update_rows. ${CELL_VALUE_LEGEND}`,
      inputSchema: insertRowsInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:write-rows", "insert rows") ?? insertRows(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_update_rows",
    {
      title: "Update database rows",
      description:
        `Change cells across up to 25 rows in ONE transaction, all-or-nothing. If a cell no longer holds the value in expect, nothing is written and the current values come back. null clears a cell; a relation cell REPLACES that row's links. Cell values: as in garden_insert_rows (dates YYYY-MM-DD, option labels, relation titles or [handles]; computed columns can't be written).`,
      inputSchema: updateRowsInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:write-rows", "update rows") ?? updateRows(s.scope, args))
  );

  server.registerTool(
    "garden_delete_rows",
    {
      title: "Delete database rows",
      description:
        "Soft-delete up to 25 rows the user named or clearly described (they can Undo in the grid). The database's own AI deletion policy decides: rows an assistant inserted usually go at once; the user's own rows need their yes. If this client can't ask, the result names the held rows and gives an approval link to hand the user (works once, lapses in 15 minutes); when they say they approved, call again with exactly those held rows.",
      inputSchema: deleteRowsInput,
      annotations: DESTRUCTIVE,
    },
    withLinkedSession("editing", async (s, args, ctx) =>
      requireCapability(s, "garden:delete-rows", "delete rows")
        ?? deleteRows(s.scope, s.principal, args, ctx, { canElicit: clientCanElicit(server, ctx) })
    )
  );

  server.registerTool(
    "garden_change_columns",
    {
      title: "Change database columns",
      description:
        `Add columns (each with a REQUIRED description), rewrite column descriptions, add select options or move columns, in a database the user owns. ${USER_INITIATED_SCHEMA_RULE} Two steps: mode "plan" (default) writes nothing and returns each change's outcome plus the schema fingerprint; show the user, then mode "apply" with that fingerprint as expectSchema. Anything you leave out is unchanged. A column's type can never change: add a new column and copy the values with garden_update_rows. It can't rename or delete a column (garden_rename_columns and garden_delete_columns do, under their own grant), and columns the user PROTECTED are refused.`,
      inputSchema: changeColumnsInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:write-schema", "change columns") ?? changeColumns(s.scope, s.principal, args))
  );

  // Renames and deletes are ISOLATED (owner directive 2026-12-01): separate
  // tools, a separate grant, and the user's request in their words.
  server.registerTool(
    "garden_rename_columns",
    {
      title: "Rename database columns",
      description:
        `Rename columns of a database the user owns, ONLY when the user explicitly asked to rename these columns. ${USER_INITIATED_SCHEMA_RULE} Never rename to match a convention or as a step of another change. Refused: system columns, PROTECTED columns, and names already in use. Plan first, then apply with expectSchema. Links made with the link picker follow a rename; hand-typed [[Table#Old name]] links do not, and the result says so.`,
      inputSchema: renameColumnsInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:rename-delete-columns", "rename columns") ?? renameColumns(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_delete_columns",
    {
      title: "Delete database columns",
      description:
        `Delete columns of a database the user owns, ONLY when the user explicitly asked to delete these columns. ${USER_INITIATED_SCHEMA_RULE} A soft delete: values are kept and the user can restore the column from the database's side panel. Refused: the primary column, system columns and PROTECTED columns. Plan first, then apply with expectSchema.`,
      inputSchema: deleteColumnsInput,
      annotations: DESTRUCTIVE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:rename-delete-columns", "delete columns") ?? deleteColumns(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_record_sitting",
    {
      title: "Record a charter sitting",
      description:
        "Call ONCE at the end of a charter run to record the sitting on the charter's master ledger: it continues the quest with this label (or starts it) and adds this run's counts on the server. Write the item rows themselves into the returned quest ledger with garden_insert_rows / garden_update_rows. A NEW quest creates a table and needs the Write files grant; without it the refusal lists the quests you can continue.",
      inputSchema: recordSittingInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:write-rows", "record charter sittings") ?? recordSitting(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_record_phase",
    {
      title: "Report a charter phase",
      description:
        "While you run a charter, call this as you reach and finish each phase. It stores only progress: if this chat stops, the next agent's read of the charter says where to continue. Still close the run with garden_record_sitting.",
      inputSchema: recordPhaseInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:write-rows", "record charter progress") ?? recordPhase(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_open",
    {
      title: "Show the user an item in their garden",
      description:
        "Ask the user's garden to open an item for them, only when the user asked to be shown something. Their setting decides whether it opens, asks first, or is off; if no garden window is in use, give them the link instead. The result says what was sent, never that the item opened — you cannot see that. With alongside, it returns ONE link that opens the items arranged together, and sends nothing to their window.",
      inputSchema: openInput,
      annotations: OPEN,
    },
    withLinkedSession("reading", async (s, args) => {
      const result = await openForUser(s.scope, s.principal, args);
      noteItemUse(s, linkedItemId(args, result), "open", result);
      return result;
    })
  );

  server.registerTool(
    "garden_workspaces",
    {
      title: "List the user's workspaces",
      description:
        "List the user's workspaces and workbenches (a folder's own lightweight workspace) with what each is for. Pass an id or exact name from here as workspaceId to garden_open. Workspaces the user hid from AI are not listed.",
      inputSchema: workspacesInput,
      annotations: READ,
    },
    withSession(async (s) => listWorkspacesForAi(s.scope))
  );

  server.registerTool(
    "garden_find_clutter",
    {
      title: "Find what has drifted out of the user's folders",
      description:
        "Look for what has drifted out of the user's folders: stale workspace tabs (there is no view history, so say 'not edited', never 'unread'), top-level notes nothing points to, likely duplicates and empty folders. Start with the overview, then open one kind; read on with offset, or narrow. This only looks: nothing is moved or deleted, and you must not say it was. Offer a folder they ALREADY have as a home; never invent folders, tags or categories.",
      inputSchema: findClutterInput,
      annotations: READ,
    },
    withSession(async (s, args) => findClutterForAi(s.scope, args))
  );

  // ── organizing writes (ORGANIZING-TOOLS-PLAN) ─────────────────────────
  server.registerTool(
    "garden_move_items",
    {
      title: "Move or reorder items",
      description:
        "Move any items into a folder the user ALREADY has, or reorder them in place (leave out to, give after). Only when the user asked or agreed; never create a folder just to tidy. A folder moves with everything in it. If one item can't be moved, nothing is. When you chose the destinations, or there are more than a few items, call mode \"plan\" first and show the user the from → to list. The result gives the calls that undo it.",
      inputSchema: moveItemsInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:organize", "move items") ?? moveItemsForAi(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_rename_items",
    {
      title: "Rename items or folders",
      description:
        "Change the title of any items; contents are untouched. Only when the user asked or agreed, never as a side effect of editing. If one title can't be used, nothing is renamed. For a database's columns use garden_rename_columns.",
      inputSchema: renameItemsInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:organize", "rename items") ?? renameItemsForAi(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_trash_items",
    {
      title: "Move items to the trash",
      description:
        "Move items the user named or clearly described to the trash, folders with everything in them. The trash is how the garden archives and deletes: kept 30 days, restorable, never emptied by you. The user confirms every request: in a form, or through an approval link you hand them (works once, lapses in 15 minutes); when they say they approved, call again with exactly the same items. For rows use garden_delete_rows.",
      inputSchema: trashItemsInput,
      annotations: DESTRUCTIVE,
    },
    withSession(async (s, args, ctx) =>
      requireCapability(s, "garden:trash", "move items to the trash")
        ?? trashItemsForAi(s.scope, s.principal, args, ctx, { canElicit: clientCanElicit(server, ctx) })
    )
  );

  server.registerTool(
    "garden_restore_items",
    {
      title: "Restore items from the trash",
      description:
        "With items: put back what the user asked for, where it was. Without: list the trash, newest first, with ids and days left.",
      inputSchema: restoreItemsInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:trash", "restore items") ?? restoreItemsForAi(s.scope, s.principal, args))
  );

  // ── flashcards (#413, #414) ───────────────────────────────────────────
  server.registerTool(
    "garden_review_stats",
    {
      title: "Count flashcard reviews",
      description:
        "Flashcards graded on a day or range, by rating and deck, and how many are due. For a study goal compare the different-card count. An error is not zero.",
      inputSchema: reviewStatsInput,
      annotations: READ,
    },
    withSession(async (s, args) => requireCapability(s, "garden:read-flashcards", "read flashcards") ?? reviewStatsForAi(s.scope, args))
  );

  server.registerTool(
    "garden_flashcard_decks",
    {
      title: "List flashcard decks and cards",
      description: "Flashcard decks with ids and card counts, or with deckId that deck's cards (id and front), paged; with cardId one card in full.",
      inputSchema: flashcardDecksInput,
      annotations: READ,
    },
    withSession(async (s, args) => requireCapability(s, "garden:read-flashcards", "read flashcards") ?? flashcardDecksForAi(s.scope, args))
  );

  server.registerTool(
    "garden_create_flashcards",
    {
      title: "Add flashcards",
      description: "Add cards to an existing deck, when the user asks. All or none; a card already there with the same text is skipped.",
      inputSchema: createFlashcardsInput,
      annotations: WRITE,
    },
    withSession(async (s, args) =>
      requireCapability(s, "garden:read-flashcards", "read flashcards")
        ?? requireCapability(s, "garden:write-flashcards", "write flashcards")
        ?? createFlashcardsForAi(s.scope, s.principal, args)
    )
  );

  server.registerTool(
    "garden_edit_flashcard",
    {
      title: "Edit a flashcard",
      description: "Replace one card's front, back or labels with plain text, when the user asks. Read the card in full first.",
      inputSchema: editFlashcardInput,
      annotations: WRITE,
    },
    withSession(async (s, args) =>
      requireCapability(s, "garden:read-flashcards", "read flashcards")
        ?? requireCapability(s, "garden:write-flashcards", "edit flashcards")
        ?? editFlashcardForAi(s.scope, s.principal, args)
    )
  );

  server.registerTool(
    "garden_delete_flashcard",
    {
      title: "Delete a flashcard",
      description: "Delete one card, when the user asks. restore brings it back.",
      inputSchema: deleteFlashcardInput,
      annotations: DESTRUCTIVE,
    },
    withSession(async (s, args) =>
      requireCapability(s, "garden:read-flashcards", "read flashcards")
        ?? requireCapability(s, "garden:delete-flashcards", "delete flashcards")
        ?? deleteFlashcardForAi(s.scope, s.principal, args)
    )
  );

  server.registerTool(
    "garden_organize_flashcards",
    {
      title: "Move flashcards or decks",
      description:
        "Move cards to another deck, or decks under another deck, only when the user asks. Call \"plan\" first, show the from → to, then \"apply\". All or nothing; schedules and review history are kept.",
      inputSchema: organizeFlashcardsInput,
      annotations: WRITE,
    },
    withSession(async (s, args) =>
      requireCapability(s, "garden:read-flashcards", "read flashcards")
        ?? requireCapability(s, "garden:organize-flashcards", "move flashcards")
        ?? organizeFlashcardsForAi(s.scope, s.principal, args)
    )
  );

  server.registerTool(
    "garden_update_workspace",
    {
      title: "Rewrite a workspace's description",
      description:
        "Rewrite the short label that says what one workspace is for. ONLY when the user asked for it or agreed. The old text is kept for them, but tell them exactly what you changed. Refused for a workspace hidden from AI, or one whose description is longer than garden_workspaces shows you.",
      inputSchema: updateWorkspaceInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:write-workspaces", "edit workspace descriptions") ?? updateWorkspaceForAi(s.scope, args))
  );

  // ── site themes (PUBLISHED-THEMES-PLAN §8) ────────────────────────────
  server.registerTool(
    "garden_theme_read",
    {
      title: "Read a site's themes",
      description:
        "The user's published sites and themes. With a site: what it has and the design guide. With a themeId: that draft. Read before writing.",
      inputSchema: themeReadInput,
      annotations: READ,
    },
    withSession(async (s, args) => requireCapability(s, "garden:themes", "read site themes") ?? readSiteTheme(s.scope, args))
  );

  server.registerTool(
    "garden_theme_create",
    {
      title: "Create a site theme",
      description:
        "A NEW design, copied from another. Not for backups: every publish is kept.",
      inputSchema: themeCreateInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:themes", "create site themes") ?? createSiteTheme(s.scope, s.principal.origin, args))
  );

  server.registerTool(
    "garden_theme_write",
    {
      title: "Change a site theme's draft",
      description:
        "Edit the draft only: patch, content (replace all) or replace (exact text). Returns warnings and the preview link.",
      inputSchema: themeWriteInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:themes", "change site themes") ?? writeSiteTheme(s.scope, s.principal.origin, args))
  );

  server.registerTool(
    "garden_theme_image",
    {
      title: "Add a picture to a site theme",
      description:
        "Copy a logo or background into the site, from SVG code, image data, an https address or a garden file.",
      inputSchema: themeImageInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:themes", "add theme pictures") ?? addSiteThemeImage(s.scope, s.principal.origin, args))
  );

  server.registerTool(
    "garden_theme_preview",
    {
      title: "See a site theme draft",
      description:
        "Preview link and screenshots: front, directory and article on desktop, tablet and phone, light beside dark.",
      inputSchema: themePreviewInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:themes", "preview site themes") ?? previewSiteTheme(s.scope, s.principal.origin, args))
  );

  server.registerTool(
    "garden_theme_publish",
    {
      title: "Publish a site theme",
      description:
        "Put the draft live for every visitor. Only when the user asked, after the full preview.",
      inputSchema: themePublishInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:themes", "publish site themes") ?? publishSiteTheme(s.scope, s.principal.origin, args))
  );

  // ── Live Demos (LIVE-DEMOS-PLAN §14.3) ───────────────────────────────
  server.registerTool(
    "garden_demo_files",
    {
      title: "List a Live Demo's files",
      description:
        "List a Live Demo's site files (path, kind, size, updatedAt), what isn't published or blocks publishing, its status and address, and how to work on it.",
      inputSchema: demoFilesInput,
      annotations: READ,
    },
    withSession(async (s, args) => demoFiles(s.scope, args))
  );

  server.registerTool(
    "garden_demo_read",
    {
      title: "Read a Live Demo file",
      description:
        "Read one of a Live Demo's text files with line numbers. Its updatedAt is what garden_demo_edit and garden_demo_write need.",
      inputSchema: demoReadInput,
      annotations: READ,
    },
    withSession(async (s, args) => demoRead(s.scope, args))
  );

  server.registerTool(
    "garden_demo_search",
    {
      title: "Search a Live Demo",
      description: "Find text (or a regular expression) across a Live Demo's text files; returns path:line matches.",
      inputSchema: demoSearchInput,
      annotations: READ,
    },
    withSession(async (s, args) => demoSearch(s.scope, args))
  );

  server.registerTool(
    "garden_demo_render",
    {
      title: "See a Live Demo's draft",
      description:
        "Open the demo's DRAFT in a headless browser: a screenshot plus console errors and failed requests. Use it after changes, before publishing.",
      inputSchema: demoRenderInput,
      annotations: READ,
    },
    withSession(async (s, args) => demoRender(s.scope, args))
  );

  server.registerTool(
    "garden_demo_check",
    {
      title: "Check a Live Demo's files",
      description:
        "A quick browser-free check of the draft: missing stylesheets, scripts and images, links to pages that don't exist, pages without a <title> or viewport tag. It can't see layout or script errors.",
      inputSchema: demoCheckInput,
      annotations: READ,
    },
    withSession(async (s, args) => demoCheck(s.scope, args))
  );

  server.registerTool(
    "garden_demo_edit",
    {
      title: "Edit a Live Demo file",
      description:
        "Patch one text file with exact-text replacements, all or nothing. Prefer this to rewriting whole files.",
      inputSchema: demoEditInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "edit Live Demos") ?? demoEdit(s.scope, args))
  );

  server.registerTool(
    "garden_demo_write",
    {
      title: "Write Live Demo files",
      description:
        "Create text files by path, or replace whole ones (needs their updatedAt). Binary files (images, fonts) go through garden_upload_file into the demo.",
      inputSchema: demoWriteInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "write Live Demo files") ?? demoWrite(s.scope, args))
  );

  server.registerTool(
    "garden_demo_delete",
    {
      title: "Delete Live Demo files",
      description: "Move files or folders of a Live Demo to the trash (the user can restore them from the garden's trash).",
      inputSchema: demoDeleteInput,
      annotations: DESTRUCTIVE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "delete Live Demo files") ?? demoDelete(s.scope, args))
  );

  server.registerTool(
    "garden_demo_create",
    {
      title: "Create a Live Demo",
      description:
        "Start a website: use this whenever the user asks for a website, web page, landing page, mockup or prototype. Creates a DRAFT in the folder where they keep such work (garden_list_tree). Then write it with garden_demo_write / garden_demo_edit and check it with garden_demo_render. Nothing is public until garden_demo_publish.",
      inputSchema: demoCreateInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "create Live Demos") ?? demoCreate(s.scope, args))
  );

  server.registerTool(
    "garden_demo_publish",
    {
      title: "Publish a Live Demo",
      description:
        "Publish the demo (checks run first: a missing index.html or an API key in a file blocks it), unpublish, extend the expiry, report status, or switch toolchain mode. Publishing makes the site public at its address until it expires.",
      inputSchema: demoPublishInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "publish Live Demos") ?? demoPublish(s.scope, args))
  );

  server.registerTool(
    "garden_demo_data",
    {
      title: "Manage a Live Demo's databases",
      description:
        "The backend data of a Live Demo: its databases, their saved seeds, and how its garden.actions.json resolves. It works only on databases inside this demo. Rows themselves: garden_query_rows / garden_insert_rows.",
      inputSchema: demoDataInput,
      annotations: DESTRUCTIVE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "manage Live Demo databases") ?? demoData(s.scope, args))
  );

  server.registerTool(
    "garden_demo_run",
    {
      title: "Run a command in a Live Demo's cloud workspace",
      description:
        "For toolchain demos when NO desktop is available (on a Mac, run commands in the demo's Finder folder and publish with the `garden` command). Runs a shell command in a PAID cloud workspace holding the demo's files and saves changed sources back. It pauses itself after 5 idle minutes.",
      inputSchema: demoRunInput,
      annotations: WRITE,
    },
    withSession(async (s, args) =>
      // Both: the run edits the demo's files (garden:demos) AND spends money (garden:demos-run, D16).
      requireCapability(s, "garden:demos", "run commands for Live Demos") ??
      requireCapability(s, "garden:demos-run", "run commands in a cloud workspace") ??
      demoRun(s.scope, args),
    )
  );

  // Demo dependencies (LIVE-DEMOS-PLAN §16.3): the AI can ASK; only a person
  // approves, in Admin → Live Demos → Dependencies. No tool here approves.
  server.registerTool(
    "garden_dependency_request",
    {
      title: "Ask for an npm package for a Live Demo",
      description:
        "Demos may use only packages on the garden's trusted list. Ask here for one that isn't. Some are trusted at once; otherwise it waits for the owner, who gets an email. Don't poll: later demo results start with a 'Dependency requests:' line once it's decided. After a denial pick another package.",
      inputSchema: dependencyRequestInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "request demo dependencies") ?? dependencyRequest(s.scope, args))
  );

  server.registerTool(
    "garden_dependency_status",
    {
      title: "Check a demo dependency",
      description:
        "Is an npm package trusted for Live Demos, denied (with the reason) or waiting? Use it when the user says they approved something.",
      inputSchema: dependencyStatusInput,
      annotations: READ,
    },
    withSession(async (s, args) => dependencyStatusTool(s.scope, args))
  );

  // ── n8n Flows (N8N-FOR-USERS-PLAN §0 step 6) ──────────────────────────
  // Every call acts with the flow owner's OWN n8n key (n8nAuthFor).
  server.registerTool(
    "garden_n8n_read",
    {
      title: "Read an n8n Flow",
      description:
        "Read an n8n Flow: its outline (nodes and wires), its n8n JSON, whether it's active, and the version garden_n8n_edit needs. A large flow returns the outline; then ask for nodes by name.",
      inputSchema: n8nReadInput,
      annotations: READ,
    },
    withSession(async (s, args) => n8nRead(s.scope, args))
  );

  server.registerTool(
    "garden_n8n_edit",
    {
      title: "Edit an n8n Flow",
      description:
        "Change an n8n Flow by ops applied in order and saved once, all or nothing, only if it still has expectVersion. Make only the changes the user asked for. The garden's Webhook trigger must stay (Run starts the flow through it) and a DG callback step should finish the run. An active flow's changes are live at once. Credentials are referenced by id; the user adds the secrets in n8n.",
      inputSchema: n8nEditInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:workflows", "edit n8n Flows") ?? n8nEdit(s.scope, args))
  );

  server.registerTool(
    "garden_n8n_create",
    {
      title: "Create an n8n Flow",
      description:
        "Create an n8n workflow in the user's own n8n account, with the garden's starter nodes, plus its item in the file tree. Then build it with garden_n8n_edit. Only when the user asks for a new flow.",
      inputSchema: n8nCreateInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:workflows", "create n8n Flows") ?? n8nCreate(s.scope, args))
  );

  server.registerTool(
    "garden_n8n_runs",
    {
      title: "See an n8n Flow's recent runs",
      description:
        "Recent runs of an n8n Flow, newest first: status, start time, last node reached and errors by node (no output data). Use it to check a change worked or why a run failed.",
      inputSchema: n8nRunsInput,
      annotations: READ,
    },
    withSession(async (s, args) => n8nRuns(s.scope, args))
  );

  // ── files ─────────────────────────────────────────────────────────────
  server.registerTool(
    "garden_write_note",
    {
      title: "Write a note",
      description:
        "Write words YOU compose; for a blank note, or one the user will write in, use garden_open_editor. Creates a note (omit id; give title and parentId, never the garden root) or writes to an existing item: a note's body, or the notes panel of a database, folder, file or chat, which is where a summary the USER asked for belongs. AI context is a different slot (garden_update_ai_context). Append can never lose content; replace is refused if it would destroy most of the note.",
      inputSchema: writeNoteInput,
      annotations: WRITE,
      _meta: CARD_TOOL_META,
    },
    withCardSession("editing", async (s, args) => requireCapability(s, "garden:write-files", "write notes") ?? writeNote(s.scope, args))
  );

  server.registerTool(
    "garden_write_code",
    {
      title: "Write a code file",
      description:
        "Create a code file (parentId, title, language, code) or overwrite one (id, code, expectUpdatedAt). Not for websites: a web page, mockup or prototype is a Live Demo (garden_demo_create).",
      inputSchema: writeCodeInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:write-files", "write code") ?? writeCode(s.scope, args))
  );

  server.registerTool(
    "garden_upload_file",
    {
      title: "Upload a file",
      description:
        "Store a file in a folder, from base64 you generated or a sourceUrl the server fetches (max 25 MB). Images and fonts for a Live Demo go here (parentId = a folder inside the demo); a web page you wrote does not — that's a Live Demo (garden_demo_create).",
      inputSchema: uploadFileInput,
      annotations: WRITE,
      _meta: CARD_TOOL_META,
    },
    withCardSession("editing", async (s, args) => requireCapability(s, "garden:write-files", "upload files") ?? uploadFile(s.scope, args))
  );

  server.registerTool(
    "garden_create_folder",
    {
      title: "Create a folder",
      description: "Create a folder under a parent, or return the existing one with that title.",
      inputSchema: createFolderInput,
      annotations: WRITE,
      _meta: CARD_TOOL_META,
    },
    withCardSession("editing", async (s, args) => requireCapability(s, "garden:write-files", "create folders") ?? createFolder(s.scope, args))
  );

  server.registerTool(
    "garden_insert_block",
    {
      title: "Insert a typed block",
      description:
        `Insert a rich block into a note. FIRST call it with only blockType: that inserts nothing and returns the block's purpose and exact attributes. Prefer plain markdown (garden_write_note) unless the user wants the block. Types: ${blockTypeNames()}.`,
      inputSchema: insertBlockInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:write-files", "insert blocks") ?? insertBlock(s.scope, args))
  );

  server.registerTool(
    "garden_update_block",
    {
      title: "Update a typed block",
      description: "Change a block's attributes by its block id (from the outline). Unknown attribute names are refused with the valid list.",
      inputSchema: updateBlockInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:write-files", "update blocks") ?? updateBlock(s.scope, args))
  );

  // ── AI context ────────────────────────────────────────────────────────
  server.registerTool(
    "garden_update_ai_context",
    {
      title: "Update AI context",
      description:
        "Write an item's AI context, the standing description agents read first (NOT its notes: a summary the user will read goes there, via garden_write_note). Write it when the user says \"context\", or when garden_read reports it stale and you have read the whole item; otherwise offer it. Opted-out items refuse.",
      inputSchema: updateAiContextInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => {
      const gate = requireCapability(s, "garden:write-files", "update AI context");
      if (gate) return gate;
      if (!(await s.scope.nodeInScope(args.id))) return refuse("That item is not reachable with this token.");
      const result = await updateAiContext({
        userId: s.scope.userId,
        nodeId: args.id,
        writerLabel: `mcp:${s.principal.token.name}`,
        oneLiner: args.oneLiner,
        sections: args.sections,
        mode: args.mode ?? "merge",
      });
      if (!result.ok) return refuse(result.reason ?? "Could not update AI context.", { dropped: result.dropped });
      const droppedText = result.dropped.length > 0 ? ` NOT stored: ${result.dropped.map((d) => `${d.section} (${d.reason})`).join("; ")}.` : "";
      return ok(`AI context ${result.changed ? "updated" : "unchanged"} for ${args.id}.${droppedText}`, { id: args.id, changed: result.changed, dropped: result.dropped });
    })
  );

  // ── chats ─────────────────────────────────────────────────────────────
  server.registerTool(
    "garden_chats_search",
    {
      title: "Find chats",
      description:
        "Find the user's past assistant chats by words, by the content they were about, or by recency.",
      inputSchema: chatsSearchInput,
      annotations: READ,
    },
    withSession(async (s, args) => {
      const gate = requireCapability(s, "garden:read-chats", "read chats");
      if (gate) return gate;
      const hits = await searchChats(s.scope, s.principal.token.allChats, { ...args, limit: Math.min(args.limit ?? 10, 20) });
      return ok(hits.length ? hits.map((h, i) => `${i + 1}. "${h.title}" (${h.id}) · updated ${h.updatedAt}`).join("\n") : "No chats matched.", { hits });
    })
  );

  server.registerTool(
    "garden_chat_read",
    {
      title: "Read a chat",
      description:
        "Read a chat transcript (last 40 messages by default).",
      inputSchema: chatReadInput,
      annotations: READ,
    },
    withSession(async (s, args) => {
      const gate = requireCapability(s, "garden:read-chats", "read chats");
      if (gate) return gate;
      if (!(await chatInScope(s.scope, s.principal.token.allChats, args.id))) return refuse("That chat is not reachable with this token.");
      const parts = new Set(args.parts && args.parts.length > 0 ? args.parts : ["messages"]);
      const result = await readChat(s.scope.userId, args.id, parts, args.range?.last ?? 40);
      return result ? ok(result.text, result.structured) : refuse("That chat does not exist.");
    })
  );

  // ── issues ────────────────────────────────────────────────────────────
  server.registerTool(
    "garden_report_issue",
    {
      title: "Report a bug or request a feature",
      description:
        "File a bug, feature or small change on the garden's public repository. Use it when a tool fails twice with the same internal error, a result contradicts what you read, or a write missed the user's intent. Never paste note content; describe the tool, input shape and errorId.",
      inputSchema: reportIssueInput,
      annotations: { ...WRITE, openWorldHint: true },
    },
    withSession(async (s, args) => {
      const gate = requireCapability(s, "garden:report-issues", "file issues");
      if (gate) return gate;
      const r = await reportIssue({ userId: s.scope.userId, tokenName: s.principal.token.name, ...args });
      if (r.status === "filed") return ok(`Filed #${r.number}: ${r.url}`, { number: r.number, url: r.url, labels: r.labels });
      if (r.status === "fallback") return ok(`Could not file automatically (${r.reason}). Give the user this link to file it themselves: ${r.url}`, { fallbackUrl: r.url, title: r.title });
      return refuse(r.reason);
    })
  );

  // ── ChatGPT connector aliases (§8.4) ──────────────────────────────────
  server.registerTool(
    "search",
    {
      title: "Search (ChatGPT connector)",
      description: "ChatGPT connector alias of garden_search: returns {results: [{id, title, url}]} as JSON text.",
      inputSchema: chatgptSearchInput,
      annotations: READ,
    },
    withSession(async (s, args) => {
      const r = await search(s.scope, { query: args.query, limit: 10 });
      const hits = ((r.structuredContent?.hits as Array<Record<string, unknown>> | undefined) ?? []).map((h) => ({ id: h.id, title: h.title, url: `garden://item/${h.id}` }));
      return { content: [{ type: "text", text: JSON.stringify({ results: hits }) }] };
    })
  );

  server.registerTool(
    "fetch",
    {
      title: "Fetch (ChatGPT connector)",
      description: "ChatGPT connector alias of garden_read: returns {id, title, text, url, metadata} as JSON text.",
      inputSchema: chatgptFetchInput,
      annotations: READ,
    },
    withSession(async (s, args) => {
      const r = await read(s.scope, s.principal, { id: args.id, parts: ["body", "tags"] });
      // ChatGPT's fetch contract is text-only; an attached image (a file
      // read) stays out of the JSON — the presigned URL in the text covers it.
      const text = r.content.map((c) => (c.type === "text" ? c.text : "")).filter(Boolean).join("\n");
      const sc = (r.structuredContent ?? {}) as Record<string, unknown>;
      return { content: [{ type: "text", text: JSON.stringify({ id: args.id, title: sc.title ?? args.id, text, url: `garden://item/${args.id}`, metadata: { type: sc.type ?? null, updatedAt: sc.updatedAt ?? null } }) }] };
    })
  );

  // ── flashcard review ──────────────────────────────────────────────────
  server.registerTool(
    "garden_review_flashcards",
    {
      title: "Review flashcards",
      description:
        "Start a review of the user's due flashcards, only when they ask to study or be quizzed. Where the chat draws a review card, they flip and rate there. Otherwise quiz them one card at a time from this result. Answers are withheld until you pass reveal.",
      inputSchema: flashcardReviewInput,
      annotations: READ,
      _meta: REVIEW_CARD_TOOL_META,
    },
    withSession(async (s, args) => requireCapability(s, "garden:review-flashcards", "review flashcards") ?? reviewFlashcards(s.scope, args))
  );

  server.registerTool(
    "garden_grade_flashcard",
    {
      title: "Record a flashcard rating",
      description:
        "Record the user's own rating of one card, which reschedules it. Never rate for them or guess from their answer: suggest if you like, then wait for their reply.",
      inputSchema: flashcardGradeInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:review-flashcards", "record flashcard ratings") ?? gradeFlashcard(s.scope, args))
  );

  // ── note editor in the chat ───────────────────────────────────────────
  server.registerTool(
    "garden_open_editor",
    {
      title: "Open a note editor",
      description:
        "Open a note in an editor inside this chat so the USER can write in it: a new blank note (title, parentId) or an existing one (id). Use it for \"open a blank note\", \"start a note called…\", \"let me write\". To write a note for them, use garden_write_note.",
      inputSchema: openEditorInput,
      annotations: WRITE,
      _meta: NOTE_EDITOR_TOOL_META,
    },
    withSession(async (s, args) => {
      const gate = requireCapability(s, "garden:write-files", "open notes for editing");
      if (gate) return gate;
      const result = await openEditor(s.scope, s.principal, args);
      const itemId = result.isError ? null : linkedItemId(args, result);
      // The chat started the note or showed it. The person writes it, so it is never "written by" the chat.
      noteItemUse(s, itemId, result.structuredContent?.created === true ? "start" : "open", result);
      return withOpenUrl(result, s.principal.origin, itemId, itemId ? await openInFor(s.principal.userId) : "ask");
    })
  );

  server.registerTool(
    "garden_load_editor",
    {
      title: "Load the note editor",
      description: "The note editor calls this. You want garden_read.",
      inputSchema: loadEditorInput,
      annotations: READ,
      _meta: APP_ONLY_TOOL_META,
    },
    withEditorSession(async (s, args) => requireCapability(s, "garden:write-files", "open notes for editing") ?? loadEditor(s.principal, args))
  );

  server.registerTool(
    "garden_save_editor",
    {
      title: "Save the note editor",
      description: "The note editor calls this. You want garden_write_note.",
      inputSchema: saveEditorInput,
      annotations: WRITE,
      _meta: APP_ONLY_TOOL_META,
    },
    withEditorSession(async (s, args) => requireCapability(s, "garden:write-files", "save notes") ?? saveEditor(s.principal, args))
  );

  // ── resources (§3) ────────────────────────────────────────────────────
  const notFound = (uri: URL) => ({ contents: [{ uri: uri.href, mimeType: "text/plain", text: "Not found or not reachable with this token." }] });

  server.registerResource(
    "note",
    new ResourceTemplate("garden://note/{id}", { list: undefined }),
    { title: "Note", description: "A note as markdown, private content removed", mimeType: "text/markdown" },
    async (uri, vars, ctx) => {
      const s = sessionFrom(ctx);
      const text = s ? await noteResource(s.scope, String(vars.id)) : null;
      return text === null ? notFound(uri) : { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    }
  );

  server.registerResource(
    "file",
    new ResourceTemplate("garden://file/{id}", { list: undefined }),
    { title: "File", description: "A code, HTML or uploaded file as text", mimeType: "text/markdown" },
    async (uri, vars, ctx) => {
      const s = sessionFrom(ctx);
      const file = s ? await fileResource(s.scope, String(vars.id)) : null;
      if (!file) return notFound(uri);
      return file.kind === "blob"
        ? { contents: [{ uri: uri.href, mimeType: file.mimeType, blob: file.data }] }
        : { contents: [{ uri: uri.href, mimeType: file.mimeType, text: file.text }] };
    }
  );

  server.registerResource(
    "database",
    new ResourceTemplate("garden://database/{id}", {
      list: async (ctx) => {
        const s = sessionFrom(ctx);
        if (!s) return { resources: [] };
        const dbs = await listDatabaseResources(s.scope);
        return {
          resources: dbs.map((d) => ({ uri: `garden://database/${d.id}`, name: d.title, title: d.title, description: `Schema of ${d.title}`, mimeType: "text/markdown" })),
        };
      },
    }),
    { title: "Database schema", description: "A database's columns, types and relations", mimeType: "text/markdown" },
    async (uri, vars, ctx) => {
      const s = sessionFrom(ctx);
      const text = s ? await databaseSchemaResource(s.scope, String(vars.id)) : null;
      return text === null ? notFound(uri) : { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    }
  );

  server.registerResource(
    "database-view",
    new ResourceTemplate("garden://database/{id}/view/{viewId}", {
      list: async (ctx) => {
        const s = sessionFrom(ctx);
        if (!s) return { resources: [] };
        const dbs = await listDatabaseResources(s.scope);
        return {
          resources: dbs.flatMap((d) =>
            d.views.map((v) => ({ uri: `garden://database/${d.id}/view/${v.id}`, name: `${d.title} › ${v.name}`, title: `${d.title} › ${v.name}`, mimeType: "text/markdown" }))
          ),
        };
      },
    }),
    { title: "Database view", description: "The first page of a saved view, index tier", mimeType: "text/markdown" },
    async (uri, vars, ctx) => {
      const s = sessionFrom(ctx);
      const text = s ? await viewResource(s.scope, String(vars.id), String(vars.viewId)) : null;
      return text === null ? notFound(uri) : { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    }
  );

  server.registerResource(
    "row",
    new ResourceTemplate("garden://row/{tableId}/{rowId}", { list: undefined }),
    { title: "Database row", description: "One row's properties", mimeType: "text/markdown" },
    async (uri, vars, ctx) => {
      const s = sessionFrom(ctx);
      const text = s ? await rowResource(s.scope, String(vars.tableId), String(vars.rowId)) : null;
      return text === null ? notFound(uri) : { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    }
  );

  // The review card's View: the same locked box as the note card.
  server.registerResource(
    "review-card",
    REVIEW_CARD_URI,
    { title: "Flashcard review card", description: "Flip and rate due flashcards inside the chat", mimeType: CARD_MIME, _meta: NOTE_CARD_RESOURCE_META },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: CARD_MIME, text: REVIEW_CARD_HTML, _meta: NOTE_CARD_RESOURCE_META }] })
  );

  // The note editor's View. Loaded only when asked for: it is by far the largest.
  [NOTE_EDITOR_URI, ...NOTE_EDITOR_PAST_URIS].forEach((address, age) => {
    server.registerResource(
      age === 0 ? "note-editor" : `note-editor-past-${age}`,
      address,
      { title: "Note editor", description: "Write in a garden note inside the chat", mimeType: CARD_MIME, _meta: NOTE_EDITOR_RESOURCE_META },
      async (uri) => {
        const { NOTE_EDITOR_HTML } = await import("./cards/note-editor.generated");
        return { contents: [{ uri: uri.href, mimeType: CARD_MIME, text: NOTE_EDITOR_HTML, _meta: NOTE_EDITOR_RESOURCE_META }] };
      }
    );
  });

  // The note card's View (MCP-APPS-PLAN §2). Static, versioned, with an explicit
  // empty CSP: it connects nowhere and loads nothing from outside.
  server.registerResource(
    "note-card",
    NOTE_CARD_URI,
    { title: "Garden item card", description: "The card a chat shows when a tool names one garden item", mimeType: CARD_MIME, _meta: NOTE_CARD_RESOURCE_META },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: CARD_MIME, text: NOTE_CARD_HTML, _meta: NOTE_CARD_RESOURCE_META }] })
  );

  // ── prompts ───────────────────────────────────────────────────────────
  server.registerPrompt(
    "report-garden-issue",
    { title: "Report a garden issue", description: "How to file a bug about the garden's MCP tools without leaking content" },
    async () => ({ messages: [{ role: "user", content: { type: "text", text: REPORT_ISSUE_PROMPT } }] })
  );

  server.registerPrompt(
    "charter",
    {
      title: "Run a charter",
      description: "One of the user's charters (operating procedures), compiled: standing rules then phases. Give the charter's id or exact title; call with no argument to list them.",
      argsSchema: z.object({ charter: z.string().optional().describe("Charter id or exact title; omit to list") }),
    },
    async (args, ctx) => {
      const s = sessionFrom(ctx);
      if (!s) return { messages: [{ role: "user", content: { type: "text", text: "No valid MCP token." } }] };
      const charters = await listCharterPrompts(s.scope);
      const wanted = args.charter?.trim().toLowerCase();
      const pick = wanted ? charters.find((c) => c.id === args.charter || c.title.trim().toLowerCase() === wanted) : null;
      if (!pick) {
        const list = charters.map((c) => `- ${c.title} (${c.id}) — ${c.description || "no description"} · ${c.phaseCount} phase${c.phaseCount === 1 ? "" : "s"}`).join("\n");
        return { messages: [{ role: "user", content: { type: "text", text: `Charters reachable with this token:\n${list || "(none)"}\nCall this prompt again with charter = an id or exact title.` } }] };
      }
      const text = (await renderCharter(s.scope, pick.id)) ?? "That charter could not be rendered.";
      return { messages: [{ role: "user", content: { type: "text", text } }] };
    }
  );
}
