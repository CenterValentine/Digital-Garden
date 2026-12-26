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
} from "./schemas";
import { read, search, tree } from "./tools/read";
import { deleteRows, insertRows, queryRows, updateRows } from "./tools/data";
import { blockCatalogText, createFolder, insertBlock, updateBlock, uploadFile, writeCode, writeNote } from "./tools/files";
import { updateAiContext } from "./tools/context";
import { changeColumns } from "./tools/schema";
import { recordSitting } from "./tools/sitting";
import { deleteColumns, renameColumns } from "./tools/restructure";
import { chatInScope, readChat, searchChats } from "./tools/chats";
import { reportIssue } from "./tools/issues";
import { cardFacts, itemStatus } from "./tools/card";
import { revertEdit } from "./tools/revert";
import { recordPhase } from "./tools/phase";
import { openForUser } from "./tools/open";
import { listWorkspacesForAi, updateWorkspaceForAi } from "./tools/workspaces";
import { findClutterForAi } from "./tools/clutter";
import { moveItemsForAi, renameItemsForAi, restoreItemsForAi, trashItemsForAi } from "./tools/organize";
import { markAiActive } from "./open-inbox";
import { recordAiPresence } from "./ai-presence";
import type { AiPresenceAction } from "./ai-presence-pure";
import { APP_ONLY_TOOL_META, CARD_MIME, CARD_TOOL_META, NOTE_CARD_HTML, NOTE_CARD_RESOURCE_META, NOTE_CARD_URI, withCardMeta } from "./cards/note-card";
import { n8nCreate, n8nEdit, n8nRead, n8nRuns } from "./tools/n8n";
import { demoCheck, demoCreate, demoData, demoDelete, demoEdit, demoFiles, demoPublish, demoRead, demoRender, demoRun, demoSearch, demoWrite, dependencyRequest, dependencyStatusTool } from "./tools/demos";
import { DEMO_SERVER_INSTRUCTIONS } from "@/extensions/live-demos/lib/ai-guidance";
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
Find before you guess: garden_search (empty query + types lists what exists), garden_list_tree, then garden_read for one item. Databases: garden_read gives the schema and a preview; garden_query_rows pages rows — start from the index tier, narrow with columns/filters/view, follow nextCursor until it is null before claiming completeness. Rows are addressed by [8-hex handles].
Writes need the token's capability and are named for their consent model: garden_insert_rows (partial on bad cells), garden_update_rows (all-or-nothing, expect is required), garden_delete_rows (the table's own policy decides; rows you inserted go without asking, the user's rows may need their confirmation — the result names any held rows and, when this client can't ask, gives an approval link to hand the user), garden_write_note (append by default; replace requires expectUpdatedAt and never approves a destructive rewrite), garden_write_code, garden_upload_file, garden_create_folder, garden_insert_block / garden_update_block (typed blocks by catalog), garden_update_ai_context (when a read says the context is stale), garden_change_columns (add / describe / options / move a database's columns — only when the user asks; plan first, then apply with the schema fingerprint), garden_rename_columns and garden_delete_columns (separate on purpose: only on the user's explicit request to rename or delete those columns), garden_open (only when the user asked to be shown something), garden_record_phase (after each phase of a charter run, so an interrupted run can be continued) and garden_record_sitting (once at the end of a charter run).
Two writable text slots on every item: its NOTES (a note's body, or the notes panel of a database, folder, file or chat — garden_write_note with the item's id) and its AI CONTEXT (garden_update_ai_context). Notes are what the user reads; context is what agents read. A summary or write-up the user asks for goes in the notes unless they say "context" or "AI context"; then say in your reply that the context can be updated too. If the request names both, or you cannot tell which reader is meant, ask before writing.
Leave any \`\`\`dg-block fences exactly as read. Never create at the garden root. Chats are a separate tool pair (garden_chats_search, garden_chat_read) and read-only.
Research: a user's saved papers are ordinary items in their folders (often a link or a file); there are no paper-search, full-text or highlight tools here, and you cannot see what the user has open in the reader, so ask them to paste the passage or attach a screenshot. A research CLAIM is a row in the database named "Claims" in the SAME folder as the paper: Claim (the finding in the user's words), Status (an option label: To check, Supported, Disputed, Background), Source (the paper's content id), Quote (verbatim), Where (page or section), Annotation (the app's highlight id: leave it empty). To file one, find that folder's Claims table (garden_search or garden_list_tree), then garden_insert_rows with Status "To check"; only the user marks a claim Supported or Disputed. Never invent a differently shaped table: if the folder has none, tell the user to press Add to Claims on a highlight once, which creates it.
Items marked CHARTER are the user's operating procedures for recurring tasks. When one is involved, read it with garden_read (its default read is the compiled procedure) and follow it — standing rules always, phases in order — rather than summarising it or improvising.
Results that name an item end with "Open in the garden: <link>" (structuredContent.openUrl; lists give one openUrlTemplate). The first link is the way the user chose to open garden links (their desktop app, their browser, or a page that asks); the line names the other ways beside it (structuredContent.openUrls). Offer the first link by default. Present another when it serves the user better: they ask for the browser or the app, they are on a phone or have no desktop app, or a link did not open. After you create or change something, offer that link so the user can open it.
Several items that belong together (to compare them, or the few content types of one project): don't hand over a link each. Call garden_open with id plus alongside and you get ONE link that opens them arranged in the user's workspace. The user's saved preference picks the arrangement (by default two items side by side, three or four a pane each, and five to thirteen spread evenly over four panes as tabs, nothing past thirteen: open the folder instead). Pass arrange only when they asked for a layout in the conversation: "side-by-side", "stacked" (one above the other) or "tabs". The link is the workspace's own address: /content?content=<id>&arrange=1&layout=dual-vertical (panes side by side) | dual-horizontal (stacked) | quad, with &tabs_top_left=<id,id> and tabs_top_right / tabs_bottom_left / tabs_bottom_right naming each pane's tabs; no layout means one pane of tabs. arrange=1 is what makes the workspace apply it over the user's saved layout (their other tabs stay), so a hand-written link without it will not arrange anything. Let garden_open build it. These links open in the browser workspace, not the desktop app, and arranging is the user's browser doing it: say it "should" open arranged, never that it did.
Tidying: garden_find_clutter looks for what has drifted out of the user's folders (stale workspace tabs, orphan notes, likely duplicates, empty folders); start with its overview, open one kind, and OFFER a folder they already have as a home. It only reads. To change where things live, on the user's request or their yes: garden_move_items (move, or reorder in place), garden_rename_items, garden_trash_items (the user confirms each request) and garden_restore_items. Use the folders they already have, and say only what a result says was done.
Workspaces keep a user's work together: garden_workspaces lists their workspaces (and each one's description, which says what it is for) and the workbenches under them. When you show the user items, open related ones in the SAME workspace by passing workspaceId to garden_open (an id or exact name; "main" or nothing is Main). Pick by what each workspace is for, not by habit; if none fits, leave it out. A workspace you can't name opens in Main and the result says so; a workspace the user hid from AI is simply not listed. With the write-workspaces grant, garden_update_workspace rewrites one workspace's description, only when the user asked or agreed: it keeps the old text for them, and you tell them exactly what changed.
n8n Flows (workflows the user authors in n8n's editor; find them with garden_search types ["workflow"]): garden_n8n_read gives the workflow JSON and its version; garden_n8n_edit changes it by ops with expectVersion (all or nothing; refused with the current copy if the user saved meanwhile) — read before you edit, change only what was asked, and keep the garden's Webhook trigger and DG callback steps; garden_n8n_runs shows recent runs' status and errors; garden_n8n_create starts a new flow in a folder. An active flow's edits are live at once — say so.
If a tool fails twice with the same internal error, or a result contradicts what you just read, file it with garden_report_issue (never paste note content), then continue on a safer path.
${DEMO_SERVER_INSTRUCTIONS}`;

/**
 * What the route hands `createMcpHandler`: ONE definition, so the route and
 * `pnpm mcp:protocol:check` can't drift. The capabilities are exactly what this
 * server serves: no `tasks` (the SDK has no runtime for it, MCP-APPS-PLAN §5.4),
 * no `elicitation` or `sampling` (those are the CLIENT's capabilities), no
 * `logging`. Advertise a capability only when something serves it.
 */
export const GARDEN_HANDLER_OPTIONS = {
  serverInfo: { ...SERVER_INFO },
  instructions: SERVER_INSTRUCTIONS,
  capabilities: { tools: {}, resources: {}, prompts: {} },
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
  return hasCapability(s.principal, cap) ? null : needsCapability(cap, action);
}

export function createGardenMcpServer(server: McpServer): void {
  // ── find ──────────────────────────────────────────────────────────────
  server.registerTool(
    "garden_search",
    {
      title: "Search the garden",
      description:
        "Search notes, folders, databases and files by title and indexed content, including text inside database rows (a row hit surfaces its table with the row's handle). Empty query + types lists the most recent items of those types — use that to see what exists before guessing names or ids.",
      inputSchema: searchInput,
      annotations: READ,
    },
    withListedSession(async (s, args) => search(s.scope, args))
  );

  server.registerTool(
    "garden_list_tree",
    {
      title: "List folders and items",
      description: "List the folder tree from a root (default: the token's roots), up to 3 levels, with each item's type, id and child count. Use it to choose where a new note belongs.",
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
        'Read one item by id. Notes come back as markdown (the same text garden_write_note accepts) with any file links rewritten to 15-minute download URLs; databases as their schema plus a 25-row preview (add parts: ["profile"] for value distributions); folders as their AI context and contents; files as their extracted text plus a download URL, and an image file is attached as an image you can see. parts may add "images" (a note\'s images attached as images, up to 6), "backlinks" (what links here; chats only when backlinkTypes includes "conversation"), "outline" (headings and typed blocks with ids), and may omit "body". Every read includes the item\'s AI context and whether it is stale.',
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
      description: "Used by the garden's note card to show whether an item is still in the garden, in the trash or gone, with its current title and folder. Not for the model.",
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
        "Used by the garden's edit review card to restore a note to the version before an AI edit, only if the note has not been changed since and the earlier version is still kept (one day). Not for the model.",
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
        'Read rows from a database. A PAGE call (filters, search, a saved view) answers "which rows" and returns the index tier (~65 tokens a row: title, a few columns, one linked title per relation). A FETCH call (rows: [handles] + columns: "all") returns every property of those rows. Results carry {returned, total, nextCursor}: keep paging until nextCursor is null before saying you read everything. relations: "handles" gives linked rows\' handles so you can fetch them from their table. groupBy returns counts instead of rows.',
      inputSchema: queryRowsInput,
      annotations: READ,
    },
    withLinkedSession("reading", async (s, args) => queryRows(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_insert_rows",
    {
      title: "Insert database rows",
      description: `Append up to 25 rows to a database. Partial on bad cells: rows are created without the rejected cells and the rejections are reported, so fix them with garden_update_rows. dedupeBy returns an existing row instead of inserting a duplicate. Relation cells link by the target rows' titles or handles. ${CELL_VALUE_LEGEND}`,
      inputSchema: insertRowsInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:write-rows", "insert rows") ?? insertRows(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_update_rows",
    {
      title: "Update database rows",
      description: `Change cells across up to 25 rows in ONE transaction, all-or-nothing. expect (the values you last read for the columns you change) is required: if a cell changed meanwhile, nothing is written and the current values come back. null clears a cell; a relation cell REPLACES that row's links. ${CELL_VALUE_LEGEND}`,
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
        "Soft-delete up to 25 rows (the user can restore them from the grid's Undo). The database's owner sets its AI deletion policy: Ask me (default) — rows an assistant inserted (garden_insert_rows, or the in-app assistant) are deleted at once and the user is notified; the user's own rows need the user's confirmation, which is requested when this client can show one and otherwise by a link: the result names the held rows and gives you an approval link to hand the user (they approve in their own garden; it works once and lapses in 15 minutes), and when they tell you they have, call this tool again with exactly those held rows; Allowed — deleted at once and the user is notified; Never — refused. Give the reason in the user's words. Only delete rows the user named or clearly described.",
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
      description: `Change a database's columns (the database's owner only). ${USER_INITIATED_SCHEMA_RULE} add: new columns, each with a REQUIRED description (what goes in it, where its values come from); names the table already has are reported as already_present, never duplicated. describe: overwrite a column's description ("" clears it). options: add options to a select, multiSelect or status column. move: place a column after or before another. Anything you leave out is unchanged, and new columns go at the end. Two steps: mode "plan" (the default) writes nothing and returns each change as will_apply / already_present / unchanged / refused, plus the schema fingerprint — show the plan to the user; then mode "apply" with expectSchema set to that fingerprint. If the columns changed in between, apply writes nothing and returns a fresh plan. The apply result is the schema re-read from the database, with each change's outcome. A column's type can never change: to retype, add a new column and copy the values with garden_update_rows; deleting the old one is a separate, user-requested step. This tool CANNOT rename or delete a column — those are the separate tools garden_rename_columns and garden_delete_columns, which need their own grant and the user's explicit request. Columns the user PROTECTED are refused for every change.`,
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
      description: `Rename columns of a database you own — ONLY when the user explicitly asked to rename these columns; put their request, in their words, in userRequest. ${USER_INITIATED_SCHEMA_RULE} Never rename to tidy up, to match a convention, or as a step of another change. Refused: the primary column of a charter ledger and other SYSTEM columns, columns the user PROTECTED, and names the table already uses. Two steps: mode "plan" (default) writes nothing and returns the plan plus the schema fingerprint; mode "apply" with expectSchema writes it. Links made with the link picker follow a rename; hand-typed [[Table#Old name]] links do not — the result says so.`,
      inputSchema: renameColumnsInput,
      annotations: WRITE,
    },
    withLinkedSession("editing", async (s, args) => requireCapability(s, "garden:rename-delete-columns", "rename columns") ?? renameColumns(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_delete_columns",
    {
      title: "Delete database columns",
      description: `Delete columns of a database you own — ONLY when the user explicitly asked to delete these columns; put their request, in their words, in userRequest. ${USER_INITIATED_SCHEMA_RULE} Never delete a column because it looks empty, redundant or unused — say so and let the user decide. A soft delete: the values are kept and the user can restore the column from the database's side panel (Deleted columns). Refused: the primary column, SYSTEM columns of a charter ledger, and columns the user PROTECTED. Two steps: mode "plan" (default) writes nothing; mode "apply" with expectSchema writes it.`,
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
        "Call ONCE at the end of a charter run to record the sitting on the charter's master ledger. It continues the quest with this label (or starts it), stamps the sitting, and ADDS this run's items (and tokens / cost, when you know them) on the server; Qualified is derived from the quest ledger's rows, never from what you report. Continue an existing quest — one matter is one quest, never one per item. Write the item rows themselves into the returned quest ledger with garden_insert_rows / garden_update_rows. Starting a NEW quest (or a charter's first master ledger) creates a table and needs the Write files grant; without it the refusal lists the quests you can continue.",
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
        "While you run a charter, call this as you reach and finish each phase (quest = the label garden_record_sitting will use; phase = its position starting at 1). It stores nothing but progress: if this chat stops, the next agent's read of the charter says where the run got to, so it can continue instead of starting over. An unfinished record lapses on its own. Still close the run with garden_record_sitting.",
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
        "Ask the user's garden to open an item for them (id from garden_search, garden_list_tree or a result). The user decides how it behaves in Settings → Links & Desktop: Off (you are told to give them the link instead), Ask (their garden asks first) or Always. It only reaches a garden window that is open and in use; otherwise you are told, and should give the user the link. The result says what was sent, never that the item opened — you cannot see that. Don't use it for every answer: only when the user asked to be shown something. With alongside (other item ids that belong with this one, e.g. to compare them or for one project), it instead returns ONE link that opens them all arranged in the workspace, laid out by the user's saved preference (Settings → Links & Desktop → Arrange related items); nothing is sent to their open window.",
      inputSchema: openInput,
      annotations: OPEN,
    },
    withLinkedSession("reading", async (s, args) => openForUser(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_workspaces",
    {
      title: "List the user's workspaces",
      description:
        "List the user's workspaces and workbenches with what each is for (its description), so you can open related items in the same workspace: pass an id or exact name from here as workspaceId to garden_open. Main is addressed as \"main\". A workspace the user hid from AI is not listed. A workbench is a folder's own lightweight workspace. This only reads; it opens nothing.",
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
        "Look for clutter in the user's garden: stale workspace tabs (kind \"stale_tabs\": items sitting in a workspace for days without being edited — there is no view history, so say 'not edited', never 'unread'), orphan notes (\"orphans\": top-level notes with no folder, no links to them, no tags and no shortcut), likely duplicates (\"duplicates\": the same visible text, or the same title in one folder) and empty folders (\"empty_folders\"). Start with the default kind \"overview\" (counts for all four, a few names each), then open one kind. Results are ranked and paged: the reply says 'showing a–b of N'; read on with offset, and narrow with days, folder or workspace instead of reading everything. This only looks — nothing is moved, tagged or deleted, and you must not say it was. Tell the user what you found and offer a folder they ALREADY have as a home; never invent folders, tags or categories. Workspaces the user hid from AI are not included.",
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
        "Move notes, folders, files, databases or any other items into a folder the user ALREADY has, or reorder them within their folder (leave out to, give after). Only when the user asked, or agreed to your suggestion; never create a folder just to tidy. A folder moves with everything in it. If one item can't be moved, nothing is. When you chose the destinations, or there are more than a few items, call mode \"plan\" first and show the user the from → to list. The result says what moved and gives the calls that undo it.",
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
        "Change the title of notes, folders, files, databases or any other items. Only when the user asked for the rename or agreed to it, never as a side effect of editing. Titles only: contents are untouched, and links made with the link picker keep working. To rename a database's columns use garden_rename_columns. If one title can't be used, nothing is renamed.",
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
        "Move items to the trash, folders with everything in them. The trash is how the garden archives and deletes: kept 30 days, restorable, and never emptied by you. Only items the user named or clearly described. The user confirms every request: in a form when this client can show one, otherwise the result gives an approval link to hand them (it works once and lapses in 15 minutes); when they say they have approved, call this again with exactly the same items. For database rows use garden_delete_rows.",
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
        "With items: put them back where they were, with what they held. Without: list what is in the trash, newest first, with ids and days left. Restore only what the user asked for.",
      inputSchema: restoreItemsInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:trash", "restore items") ?? restoreItemsForAi(s.scope, s.principal, args))
  );

  server.registerTool(
    "garden_update_workspace",
    {
      title: "Rewrite a workspace's description",
      description:
        "Rewrite one workspace's description (the line that says what it is for, which you and other AI read to keep related items together). Call it ONLY when the user asked for it or agreed to your suggestion. The old text is kept and the user can restore it in Workspace settings, but tell them exactly what you changed. Keep it a short label. A workspace the user hid from AI, or one whose description is longer than garden_workspaces shows you, can't be edited here.",
      inputSchema: updateWorkspaceInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:write-workspaces", "edit workspace descriptions") ?? updateWorkspaceForAi(s.scope, args))
  );

  // ── Live Demos (LIVE-DEMOS-PLAN §14.3) ───────────────────────────────
  server.registerTool(
    "garden_demo_files",
    {
      title: "List a Live Demo's files",
      description: "List a Live Demo's site files by path (kind, size, updatedAt), what isn't published, anything blocking publishing, and its status and address.",
      inputSchema: demoFilesInput,
      annotations: READ,
    },
    withSession(async (s, args) => demoFiles(s.scope, args))
  );

  server.registerTool(
    "garden_demo_read",
    {
      title: "Read a Live Demo file",
      description: "Read one of a Live Demo's text files by path, with line numbers; offset/limit read a large file in parts. The updatedAt it returns is what garden_demo_edit and garden_demo_write need.",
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
      description: "Open the demo's DRAFT in a headless browser at desktop, tablet or phone width and get a screenshot plus console errors and failed requests. Use it after changes to check what you built before publishing. If no render service is reachable it runs garden_demo_check instead and says so.",
      inputSchema: demoRenderInput,
      annotations: READ,
    },
    withSession(async (s, args) => demoRender(s.scope, args))
  );

  server.registerTool(
    "garden_demo_check",
    {
      title: "Check a Live Demo's files",
      description: "A browser-free check of the draft's files: stylesheets, scripts and images that are referenced but missing, links to pages that don't exist, and pages without a <title> or viewport tag. Fast and always available; it can't see layout or script errors.",
      inputSchema: demoCheckInput,
      annotations: READ,
    },
    withSession(async (s, args) => demoCheck(s.scope, args))
  );

  server.registerTool(
    "garden_demo_edit",
    {
      title: "Edit a Live Demo file",
      description: "Patch one text file with exact-text replacements (each oldText must occur exactly once; all or nothing). Pass the updatedAt from your last garden_demo_read; refused if the file changed since. Prefer this to rewriting whole files.",
      inputSchema: demoEditInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "edit Live Demos") ?? demoEdit(s.scope, args))
  );

  server.registerTool(
    "garden_demo_write",
    {
      title: "Write Live Demo files",
      description: "Create text files by path (folders are created as needed), or replace a whole file (needs its updatedAt). HTML files become pages; everything else a code file. Binary files (images, fonts) go through garden_upload_file into the demo.",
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
      description: "Start a website: use this whenever the user asks for a website, web page, landing page, mockup or prototype. Creates a Live Demo as a DRAFT (with index.html and styles.css unless starter is false) in the folder where they keep such work (garden_list_tree), never inside another Live Demo. Then write the site with garden_demo_write / garden_demo_edit and check it with garden_demo_render. The user previews the draft in the garden; nothing is public until garden_demo_publish.",
      inputSchema: demoCreateInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:demos", "create Live Demos") ?? demoCreate(s.scope, args))
  );

  server.registerTool(
    "garden_demo_publish",
    {
      title: "Publish a Live Demo",
      description: "publish (checks run first: a missing index.html or an API key in a file blocks it), unpublish, extend the expiry, report status, or switch toolchain mode on/off (a demo with a package.json build script publishes a BUILD). Publishing makes the site public at its address until it expires.",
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
        "The backend data of a Live Demo. list shows the demo's databases, their saved seeds, and how its garden.actions.json resolves (the actions a page calls with dg.call). create makes a database INSIDE the demo; clear, save-seed, reset (back to the saved seed, e.g. between pitches) and delete (to the trash) work only on databases inside this demo — never on any other database. Rows themselves: garden_query_rows / garden_insert_rows.",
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
        "For toolchain demos when NO desktop is available (on a Mac, run commands in the demo's Finder folder and publish with the `garden` command instead). Runs a shell command (npm install, npm run build) in a paid cloud workspace holding the demo's files; changed sources are saved back to the garden after it. publish: true publishes the build output; serve: true runs the dev server so the garden's draft shows it live; stop: true pauses it. Starts on first use and pauses itself after 5 idle minutes.",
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
        "Demos may use only packages on the garden's trusted list (publish and the cloud workspace refuse others). For a package not on it, ask here with the demo and a reason. Type declarations and very established packages may be trusted at once; otherwise it waits for the owner and they get an email. Don't poll: later demo tool results start with a 'Dependency requests:' line once it's decided. A denial carries the owner's reason — pick another package rather than asking again.",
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
        "Is an npm package trusted for Live Demos, denied (with the owner's reason) or waiting? Omit name for your recent requests. Use it when the user says they approved something.",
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
        "Read an n8n Flow's workflow: an outline (nodes and wires), the full n8n JSON (or just the nodes you name), whether it's active, and its version — which garden_n8n_edit needs. Large flows return the outline; then ask for nodes by name.",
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
        "Change an n8n Flow authored in n8n: add, update, rename or remove nodes, wire or unwire them, rename the workflow or set its settings — or replace it whole. Ops apply in order to one copy and save once, all or nothing, only if the flow still has expectVersion; otherwise nothing is saved and the current outline comes back. Make only the changes the user asked for. The garden's Webhook trigger must stay (Run starts the flow through it) and a DG callback step should finish the run. An active flow's changes are live at once. Credentials are referenced by id ({type: {id, name}}); this tool can't create or read credential secrets — the user adds those in n8n.",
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
        "Create a new n8n Flow in a folder: an n8n workflow in the user's own n8n account, starting with the garden's starter nodes (a Webhook the garden's Run calls, and steps that report back), plus its item in the file tree. Then build it with garden_n8n_edit. Only when the user asks for a new flow.",
      inputSchema: n8nCreateInput,
      annotations: WRITE,
    },
    withSession(async (s, args) => requireCapability(s, "garden:workflows", "create n8n Flows") ?? n8nCreate(s.scope, args))
  );

  server.registerTool(
    "garden_n8n_runs",
    {
      title: "See an n8n Flow's recent runs",
      description: "Recent runs of an n8n Flow, newest first: status, start time, the last node reached, and error messages by node. Node output data isn't returned. Use it to check a change worked, or to find why a run failed.",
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
        "Create a note (omit id; give title and parentId — never the garden root, use garden_list_tree to choose) or write to an existing item. With a note's id this writes the note; with a database, folder, file or chat id it writes that item's notes panel (\"Add notes\" in the app) — the place a summary the USER asked for belongs, where they will read it. AI context is a different slot (garden_update_ai_context). mode append (default) adds markdown at the end and can never lose content. mode replace rewrites the whole document, requires expectUpdatedAt from your last read, and is refused if it would destroy most of it. Leave any ```dg-block fences you read exactly as they were.",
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
      description: "Create a code node (parentId, title, language, code) or overwrite one (id, code, expectUpdatedAt from your last read). Not for websites: a web page, mockup or prototype is a Live Demo (garden_demo_create, then garden_demo_write), which holds the site's code and previews it.",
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
        "Store a file in a folder: base64 for bytes you generated (max 2 MB decoded), or sourceUrl for anything already hosted (the server fetches it, max 25 MB). overwriteContentId replaces an existing file's bytes in place. Text is extracted for search where the format allows. Images and fonts for a Live Demo go here (parentId = a folder inside the demo); a web page you wrote does not — that's a Live Demo (garden_demo_create, garden_demo_write).",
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
      description: `Insert a rich block (hero, pricing card, timeline, columns, callout…) into a note by catalog type, with attrs validated against the block's schema. Append by default, or after a block id from garden_read parts: ["outline"]. Blocks that stack children (accordion, cardPanel, listContainer) accept markdown in content.\n\n${blockCatalogText()}`,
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
        'Write a node\'s AI context — the standing description the garden\'s assistant and other agents read first. It is NOT the item\'s notes: a summary the user asked to read goes in the notes via garden_write_note; write context when the user says "context" or "AI context", or when a read reports it stale, and otherwise offer it. Writable: sections.summary (required), sections.structure, sections.signals (kept only when the node\'s context mode is Enhanced; garden_read shows the mode), and oneLiner. Anything else you send is reported back under "dropped" with the reason, not stored. Use it when garden_read reports the context as stale after you have read the whole item. merge (default) updates the keys you give; replace rewrites. Opted-out nodes refuse.',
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
      description: "Find the user's past assistant chats by words in their titles or messages, by the content they were about (about: a content id), or by recency. Returns chat ids for garden_chat_read.",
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
      description: 'Read a chat transcript (last 40 messages by default). parts may add "associations" (what it was about), "outputs" (what it produced) and "diagnostics" (per assistant turn: model, finish reason, steps, tool count, tokens, flags — what the owner reads when a turn goes wrong).',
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
        "File a bug, feature request or small change against the garden's public repository on the user's behalf. Use it when a garden tool fails twice with the same internal error or a result contradicts what you just read. Never paste the user's note content; describe the tool, inputs' shape and the errorId.",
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
