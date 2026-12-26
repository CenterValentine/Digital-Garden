/**
 * Tool input schemas for the garden's MCP server (MCP-DATABASE-REACH-PLAN
 * §2, §8.3).
 *
 * Every schema is a flat object with named properties, enums for closed
 * sets, a description on every field and defaults stated in the
 * description: that is the subset of JSON Schema every vendor's client
 * converts the same way (Claude, OpenAI, Gemini, and the open-weight
 * harnesses that are sloppier still). No top-level unions, no recursive
 * refs — which is why `filters` is a flat list and never the DataView tree.
 *
 * Pure: the gate loads this file and asserts the rules above.
 */

import { z } from "zod";
import { proposedColumn, proposedOption } from "@/lib/domain/data/column-adds";

const CONTENT_TYPES = [
  "note",
  "folder",
  "data",
  "file",
  "code",
  "html",
  "external",
  "visualization",
  "workflow",
  "shortcut",
] as const;

const id = z.string().describe("A content id (UUID) from garden_search or garden_list_tree");
const database = z
  .string()
  .describe("The database's id, or its exact title when it is unique within the token's reach");

const cellValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);

export const CELL_VALUE_LEGEND =
  "Cell values by column type — number: a number or numeric string (\"1,234.50\" is fine); date: YYYY-MM-DD or ISO; checkbox: true/false; select/status: an option label; multiSelect: labels (freeform columns accept new ones); relation: the linked rows' titles or [handles]; file/contentLink: content ids; computed columns (formula, rollup, lookup, autoNumber, created/updated) cannot be written.";

export const searchInput = z.object({
  query: z
    .string()
    .describe("Text to match against titles and indexed content. Empty = list the most recently updated items of `types`."),
  types: z
    .array(z.enum([...CONTENT_TYPES, "charter"]))
    .optional()
    .describe('Restrict to these content types ("data" = a database; "charter" = the user\'s procedures, which are notes or folders). Default: note, folder, data — charters among them are marked CHARTER.'),
  tags: z.array(z.string()).optional().describe("Tag slugs the item must carry ALL of."),
  limit: z.number().int().min(1).max(50).optional().describe("Maximum hits. Default 10, max 50."),
});

export const listTreeInput = z.object({
  rootId: z
    .string()
    .optional()
    .describe("Folder to list from. Default: the token's root folders."),
  depth: z.number().int().min(1).max(3).optional().describe("Levels to descend. Default 1, max 3."),
});

export const READ_PARTS = ["body", "tags", "backlinks", "outline", "profile", "context", "images", "charter", "source"] as const;

export const readInput = z.object({
  id,
  parts: z
    .array(z.enum(READ_PARTS))
    .optional()
    .describe('What to include. Default ["body", "tags", "context"]. Add "backlinks" (what links here), "outline" (blocks with their ids and types), "profile" (databases only: value distributions over up to 5,000 rows), "images" (the note\'s images as image content you can see directly, up to 6). Omit "body" for a cheap metadata read. A CHARTER (the user\'s procedure for a recurring task) reads by default as its compiled procedure — follow it; "source" gives its raw note instead, for editing; "charter" asks for the compiled procedure explicitly.'),
  backlinkTypes: z
    .array(z.enum([...CONTENT_TYPES, "conversation"]))
    .optional()
    .describe('Content types to include among backlinks. Default: every type EXCEPT "conversation" (chats are opt-in).'),
});

export const FILTER_OPS = [
  "equals",
  "notEquals",
  "contains",
  "notContains",
  "startsWith",
  "endsWith",
  "isEmpty",
  "isNotEmpty",
  "gt",
  "gte",
  "lt",
  "lte",
  "in",
  "notIn",
  "before",
  "after",
] as const;

export const queryRowsInput = z.object({
  database,
  filters: z
    .array(
      z.object({
        column: z.string().describe("Column name"),
        op: z.enum(FILTER_OPS).describe("Comparison"),
        value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional().describe("Value; omitted for isEmpty/isNotEmpty"),
      })
    )
    .optional()
    .describe("Flat list of conditions, ANDed."),
  search: z.string().optional().describe("Text to match against any cell."),
  rows: z
    .array(z.string())
    .max(100)
    .optional()
    .describe("Fetch THESE rows by [handle] or id (max 100). Pair with columns: \"all\" for every property."),
  view: z.string().optional().describe("Apply a saved view's filters and sorts, by name or id."),
  columns: z
    .union([z.literal("all"), z.array(z.string())])
    .optional()
    .describe('Columns to return: a list of names, or "all". Default: the index tier (title + a few columns + one linked title per relation, about 65 tokens a row).'),
  relations: z
    .enum(["titles", "handles", "counts"])
    .optional()
    .describe('How relation cells render. "titles" (default), "handles" (so you can fetch the linked rows), or "counts".'),
  digests: z.boolean().optional().describe("Append each row's one-line AI digest when the database keeps them. Default false."),
  sortBy: z.string().optional().describe("Column to sort by."),
  sortDirection: z.enum(["asc", "desc"]).optional().describe("Default asc."),
  groupBy: z.string().optional().describe("Group counts by this column instead of listing rows."),
  limit: z.number().int().min(1).max(1000).optional().describe("Rows per page. Default 100."),
  cursor: z.string().optional().describe("Continue from a previous result's nextCursor."),
});

export const insertRowsInput = z.object({
  database,
  rows: z
    .array(z.record(z.string(), cellValue))
    .min(1)
    .max(25)
    .describe(`Rows to append, each {columnName: value}; max 25. ${CELL_VALUE_LEGEND}`),
  dedupeBy: z
    .string()
    .optional()
    .describe("Column name: a row whose value here already exists is returned (with its handle) instead of inserted."),
});

export const updateRowsInput = z.object({
  database,
  updates: z
    .array(
      z.object({
        row: z.string().describe("The row's [handle] or id from garden_query_rows"),
        cells: z.record(z.string(), cellValue).describe("ONLY the columns to change: {columnName: newValue}; null clears"),
        merge: z.array(z.string()).optional().describe("Columns (from cells) to MERGE into rather than replace — multi-value cells only"),
        expect: z
          .record(z.string(), cellValue)
          .describe("The values you last read for the columns you are changing. Required: the write fails if a cell changed meanwhile (compare-and-set)."),
      })
    )
    .min(1)
    .max(25)
    .describe(`Rows to change; max 25; all-or-nothing. ${CELL_VALUE_LEGEND}`),
});

export const deleteRowsInput = z.object({
  database,
  rows: z.array(z.string()).min(1).max(25).describe("The rows to soft-delete, by [handle] or id; max 25."),
  reason: z.string().min(1).max(280).describe("Why these rows go, in the user's words. Shown when the user is asked to confirm."),
});

/**
 * garden_change_columns (MCP-CHARTERS-AND-SCHEMA-PLAN §B4). Flat: one list
 * per kind of change, every list optional — "omitted means unchanged".
 * Shapes only; limits a model can trip over (description length, option
 * counts, after-XOR-before) are judged in execute and refused with a reason,
 * never at parse time.
 */
const columnRef = z.string().describe("A column's id (preferred: it survives a rename) or its exact name");

export const changeColumnsInput = z.object({
  database,
  mode: z
    .enum(["plan", "apply"])
    .optional()
    .describe('"plan" (default) writes nothing: it returns each change as will_apply / already_present / unchanged / refused, plus the schema fingerprint. "apply" writes and requires expectSchema.'),
  expectSchema: z
    .string()
    .optional()
    .describe("Required for apply: the schema fingerprint (sch_…) from your plan call or garden_read. If the schema changed since, nothing is written and a fresh plan comes back."),
  add: z
    .array(proposedColumn)
    .optional()
    .describe("Columns the database should have, max 30. Each needs a description: what goes in it and where its values come from. Names the table already has are reported as already_present, never duplicated. New columns go at the end unless a move places them."),
  describe: z
    .array(
      z.object({
        column: columnRef,
        description: z.string().describe(`The new description, max 280 characters; it overwrites the old one. "" clears it.`),
      })
    )
    .optional()
    .describe("Overwrite existing columns' descriptions. Columns not named keep theirs."),
  options: z
    .array(
      z.object({
        column: columnRef,
        add: z.array(proposedOption).describe("Options to add (label; color intent; status group), max 50. Labels the column already has are reported, not re-added."),
      })
    )
    .optional()
    .describe("Add options to existing select, multiSelect or status columns. Existing options are kept."),
  move: z
    .array(
      z.object({
        column: columnRef,
        after: columnRef.optional(),
        before: columnRef.optional(),
      })
    )
    .optional()
    .describe("Place a column after OR before another (exactly one of the two), applied in order. ONLY when the user asked for that placement; columns not named keep their positions."),
});

/**
 * garden_rename_columns / garden_delete_columns — ISOLATED from
 * garden_change_columns on purpose (owner directive 2026-12-01): a model
 * can never reach a rename or a delete through ordinary column writing, and
 * each call carries the user's own request.
 */
const userRequest = z
  .string()
  .describe("REQUIRED: what the user asked for, in their words (e.g. \"rename Stage to Pipeline\"). These tools run only on the user's clear request, never on your own judgement.");
const restructureMode = z
  .enum(["plan", "apply"])
  .optional()
  .describe('"plan" (default) writes nothing and returns each change plus the schema fingerprint; "apply" writes and requires expectSchema.');
const restructureExpect = z
  .string()
  .optional()
  .describe("Required for apply: the schema fingerprint (sch_…) from your plan call. If the columns changed since, nothing is written and a fresh plan comes back.");

export const renameColumnsInput = z.object({
  database,
  renames: z
    .array(z.object({ column: columnRef, to: z.string().describe("The new name.") }))
    .describe("The columns to rename, each to a name the table does not already use; max 10."),
  userRequest,
  mode: restructureMode,
  expectSchema: restructureExpect,
});

export const deleteColumnsInput = z.object({
  database,
  columns: z.array(columnRef).describe("The columns to delete (soft delete: values are kept and the user can restore them); max 10."),
  userRequest,
  mode: restructureMode,
  expectSchema: restructureExpect,
});

/** garden_record_sitting (MCP-CHARTERS-AND-SCHEMA-PLAN §A4). One call at the END of a run. */
export const recordSittingInput = z.object({
  charter: z.string().describe("The charter's id, or its exact title (garden_search with types [\"charter\"] lists them)."),
  quest: z
    .string()
    .describe("The quest's label — the ongoing matter this run worked on (e.g. \"Job hunt 2026\"). CONTINUE an existing quest: a refusal or garden_read of the master ledger lists them. One matter is one quest, never one per item."),
  items: z.number().describe("How many items this run processed (0 is fine). Added to the quest's total on the server."),
  objective: z.string().optional().describe("For a NEW quest only: what each sitting works toward."),
  tokens: z.number().optional().describe("Approximate model tokens this run used, if you know them. Added on the server."),
  costUsd: z.number().optional().describe("Estimated USD this run cost, if you know it. Added on the server."),
});

export const openInput = z.object({
  id: z.string().describe("The id (a UUID) of the note, file, folder or database to show the user — from garden_search, garden_list_tree or a result. With `alongside`, the one that is in focus."),
  alongside: z
    .array(z.string())
    .max(12)
    .optional()
    .describe(
      "Ids of other items to show WITH this one, when they belong together: to compare them, or the few content types of one project (a note and its spreadsheet and its PDF). You get ONE link that opens them all arranged in the user's workspace, instead of a link per item. Leave it out for a single item."
    ),
  arrange: z
    .enum(["side-by-side", "stacked", "tabs"])
    .optional()
    .describe(
      "Only with `alongside`, and only when the user asked for a layout in the conversation (\"side by side\", \"one above the other\", \"in tabs\"). Leave it out otherwise: their saved preference decides, and by default two items open side by side, three or four get a pane each, and five or more spread evenly over four panes as tabs (up to 13 items). You may pass `arrange` whenever the way the user put it suggests one."
    ),
  workspaceId: z
    .string()
    .optional()
    .describe(
      "Which of the user's workspaces to open it in: an id or exact name from garden_workspaces, or \"main\". Keep related items in the SAME workspace so the user's work stays together; leave it out and it opens in Main. One that is not available opens in Main and the result says so."
    ),
});

export const workspacesInput = z.object({});

export const updateWorkspaceInput = z.object({
  workspaceId: z.string().describe("The workspace's id or exact name (from garden_workspaces), or \"main\". A workbench has no description of its own."),
  description: z.string().describe("The full new description: a short label of what the workspace is for. It replaces the old one."),
});

export const findClutterInput = z.object({
  kind: z.string().optional().describe('What to look for: "overview" (default: counts for all four, with a few names each), "stale_tabs", "orphans", "duplicates" or "empty_folders".'),
  days: z.number().optional().describe("How old something must be to count (stale_tabs 14, orphans 7, empty_folders 7 by default)."),
  folder: z.string().optional().describe("Only inside this folder: its id (garden_list_tree) or exact name. Does not apply to orphans, which have no folder."),
  workspace: z.string().optional().describe('Only for stale_tabs: one workspace\'s id or exact name (garden_workspaces), or "main".'),
  limit: z.number().optional().describe("How many to show (default 15, at most 100 per call)."),
  offset: z.number().optional().describe("Skip this many, to read the next page."),
});

/**
 * Organizing writes (ORGANIZING-TOOLS-PLAN.md). Batch size, repeats, reach and
 * destinations are judged in execute, which can say why.
 */
const organizeRequest = z
  .string()
  .describe('REQUIRED: what the user asked for, in their words (e.g. "put my three trip notes in Travel"). Only on their request or their yes to your suggestion, never on your own judgement.');

export const moveItemsInput = z.object({
  items: z.array(z.string()).describe("Ids of the items to move (any type, folders included), in the order they should land; max 25."),
  to: z.string().optional().describe('Id of the folder (or note that holds items) to move them into, which must already exist; "root" is the top level. Leave out to reorder items where they are.'),
  after: z.string().optional().describe('Id of the item in the destination they should follow, or "first". Leave out to add them at the end.'),
  mode: z.enum(["plan", "apply"]).optional().describe('"apply" (default) moves them; "plan" moves nothing and returns each from → to, so the user can check it first.'),
  userRequest: organizeRequest,
});

export const renameItemsInput = z.object({
  renames: z
    .array(z.object({ id: z.string().describe("The item's id"), title: z.string().describe("Its new title, up to 255 characters") }))
    .describe("The items to rename (any type, folders included); max 25."),
  userRequest: organizeRequest,
});

export const trashItemsInput = z.object({
  items: z.array(z.string()).describe("Ids of the items to move to the trash; max 25. What a folder or note holds goes with it."),
  userRequest: organizeRequest,
});

export const restoreItemsInput = z.object({
  items: z.array(z.string()).optional().describe("Ids to restore, max 25. Leave out to list what is in the trash."),
  offset: z.number().optional().describe("When listing: skip this many, to read the next page."),
  userRequest: z.string().optional().describe("When restoring: what the user asked for, in their words."),
});

export const recordPhaseInput = z.object({
  charter: z.string().describe("The charter's id, or its exact title (garden_search with types [\"charter\"] lists them)."),
  quest: z.string().describe("The quest's label — the same one garden_record_sitting will use at the end of this run."),
  phase: z.number().int().min(1).describe("The position, starting at 1, of the phase you are on (or have just finished)."),
  status: z.enum(["working", "waiting", "done", "failed"]).describe('"working" while you do the phase, "waiting" when you need the user, "done" when the phase is finished, "failed" if the run stops here.'),
  note: z.string().max(280).optional().describe("One short line for the user about where things stand (optional)."),
});

export const writeNoteInput = z.object({
  id: z.string().optional().describe("The item to write to: a note (its body), or a database, folder, file or chat (its notes panel). Omit to CREATE a new note."),
  title: z.string().optional().describe("Title for a new note (required when id is omitted)."),
  parentId: z
    .string()
    .optional()
    .describe("Folder or note to hold the new note (a note can hold content, like a folder). Required unless the token has exactly one root folder. Never the garden root — use garden_list_tree to choose where the user keeps this kind of thing."),
  content: z.string().describe("Markdown. Leave any ```dg-block fences you read exactly as they were — they are blocks the serializer could not express as markdown."),
  mode: z
    .enum(["append", "replace"])
    .optional()
    .describe('"append" (default) adds blocks at the end and can never lose content. "replace" rewrites the whole note and requires expectUpdatedAt.'),
  expectUpdatedAt: z
    .string()
    .optional()
    .describe("The note's updatedAt you last read (ISO). Required for replace: the write fails if the note changed meanwhile."),
});

export const writeCodeInput = z.object({
  id: z.string().optional().describe("The code node to overwrite. Omit to create one."),
  parentId: z.string().optional().describe("Folder or note to hold a new code node (required when id is omitted)."),
  title: z.string().optional().describe("Title for a new code node (required when id is omitted)."),
  language: z.string().optional().describe("Language id, e.g. typescript, python, sql (new nodes)."),
  code: z.string().describe("The full source text."),
  expectUpdatedAt: z.string().optional().describe("The node's updatedAt you last read (ISO). Required when id is given."),
});

export const uploadFileInput = z.object({
  parentId: z.string().describe("Folder or note to upload into."),
  filename: z.string().min(1).max(255).describe("File name with extension."),
  mimeType: z.string().describe("MIME type, e.g. image/png, application/pdf, text/csv."),
  base64: z.string().optional().describe("The bytes, base64-encoded. Max 2 MB decoded. Use sourceUrl for anything you did not generate yourself."),
  sourceUrl: z.string().url().optional().describe("A fetchable https URL; the server downloads the bytes so nothing passes through your output."),
  overwriteContentId: z.string().optional().describe("Replace this existing file node's bytes in place (same id, every reference follows)."),
});

export const createFolderInput = z.object({
  parentId: z.string().describe("Parent: a folder or a note (a note can hold content, like a folder)."),
  title: z.string().min(1).max(255).describe("Folder title. An existing folder with this title is returned instead of duplicated."),
});

export const insertBlockInput = z.object({
  noteId: z.string().describe("The note to insert into."),
  blockType: z.string().describe("A block type from the catalog (see garden_read with parts: [\"outline\"], or the server instructions)."),
  attrs: z.record(z.string(), z.unknown()).optional().describe("The block's attributes, validated against its schema."),
  content: z.string().optional().describe("Markdown for blocks that hold content (columns, tabs, card panel)."),
  afterBlockId: z.string().optional().describe("Insert after this block id (from the outline). Default: append."),
});

export const updateBlockInput = z.object({
  noteId: z.string().describe("The note that holds the block."),
  blockId: z.string().describe("The block id from the outline."),
  attrs: z.record(z.string(), z.unknown()).describe("Attributes to change; validated against the block's schema."),
});

export const updateAiContextInput = z.object({
  id,
  oneLiner: z.string().max(280).optional().describe("A one-line index line for this node."),
  sections: z
    .record(z.string(), z.string())
    .optional()
    .describe('Context sections by kind: {"summary": "…", "structure": "…", "signals": "…"}. summary is required on a first write. Other keys are not stored and come back under "dropped".'),
  mode: z.enum(["merge", "replace"]).optional().describe("merge (default) updates the given keys; replace rewrites the context."),
});

export const chatsSearchInput = z.object({
  query: z.string().optional().describe("Matches chat titles and any visible message's text. Empty = most recent."),
  about: z.string().optional().describe("A content id: only chats bound to or associated with it."),
  since: z.string().optional().describe("ISO date: only chats updated after it."),
  limit: z.number().int().min(1).max(20).optional().describe("Default 10, max 20."),
});

export const CHAT_PARTS = ["messages", "associations", "outputs", "diagnostics"] as const;

export const chatReadInput = z.object({
  id: z.string().describe("The conversation id from garden_chats_search."),
  parts: z
    .array(z.enum(CHAT_PARTS))
    .optional()
    .describe('Default ["messages"]. "associations": the content this chat is about; "outputs": notes and rows it produced; "diagnostics": per-turn model route, token usage, finish reason, tool count and flags.'),
  range: z
    .object({
      last: z.number().int().min(1).max(200).optional().describe("The last N messages. Default 40."),
    })
    .optional()
    .describe("Message window."),
});

export const reportIssueInput = z.object({
  kind: z.enum(["bug", "feature", "small-change"]).describe("What is being filed."),
  title: z.string().min(4).max(120).describe("Short title."),
  body: z.string().min(10).max(4000).describe("What happened, what you expected, how to reproduce. Never paste note content."),
  area: z.string().optional().describe("Area label if known (e.g. databases, editor, mcp)."),
  errorId: z.string().optional().describe("The errorId from a failed tool result, if this reports one."),
});

/** ChatGPT connector aliases (§8.4). */
export const chatgptSearchInput = z.object({ query: z.string().describe("Search text.") });
export const chatgptFetchInput = z.object({ id: z.string().describe("An id from search results.") });

export type ReadPart = (typeof READ_PARTS)[number];
export type ChatPart = (typeof CHAT_PARTS)[number];

// ── Live Demos (LIVE-DEMOS-PLAN §14.3) ───────────────────────────────────
// Path-based: an AI sees "files in a folder", never item ids.

const demoIdField = z.string().describe("The Live Demo's id (garden_search with types [\"demo\"], or garden_list_tree).");
const demoPathField = z.string().min(1).max(1024).describe('A path inside the demo\'s site, e.g. "index.html" or "css/site.css". Folders are created as needed.');

export const demoFilesInput = z.object({
  demoId: demoIdField,
});

export const demoReadInput = z.object({
  demoId: demoIdField,
  path: demoPathField,
  offset: z.number().int().min(1).optional().describe("First line to return (1-based). Omit to start at the top."),
  limit: z.number().int().min(1).max(5000).optional().describe("How many lines to return. Omit for the whole file."),
});

export const demoSearchInput = z.object({
  demoId: demoIdField,
  query: z.string().min(1).max(500).describe("Text to find in the demo's text files, line by line."),
  regex: z.boolean().optional().describe("Treat query as a JavaScript regular expression. Default false."),
  caseSensitive: z.boolean().optional().describe("Match case exactly. Default false."),
});

export const demoEditInput = z.object({
  demoId: demoIdField,
  path: demoPathField,
  expectUpdatedAt: z.string().describe("The file's updatedAt from your last garden_demo_read (ISO). Refused if the file changed since."),
  edits: z
    .array(
      z.object({
        oldText: z.string().min(1).describe("Exact text to replace, copied from the file. Must occur exactly once (after earlier edits apply)."),
        newText: z.string().describe("Replacement text; empty deletes oldText."),
      })
    )
    .min(1)
    .max(50)
    .describe("Exact-text replacements applied in order; all or nothing."),
});

export const demoWriteInput = z.object({
  demoId: demoIdField,
  files: z
    .array(
      z.object({
        path: demoPathField,
        content: z.string().describe("The whole file's text (max 1 MB). HTML files become pages; everything else a code file."),
        expectUpdatedAt: z.string().optional().describe("Required to REPLACE an existing file: its updatedAt from your last read."),
      })
    )
    .min(1)
    .max(50)
    .describe("Files to create, or replace whole. For small changes to an existing file use garden_demo_edit."),
});

export const demoDeleteInput = z.object({
  demoId: demoIdField,
  paths: z.array(demoPathField).min(1).max(50).describe("Files or folders to move to the trash (restorable from the garden's trash)."),
});

export const demoCreateInput = z.object({
  parentId: z.string().describe("Folder or note to create the demo in (never inside another Live Demo, never the garden root)."),
  title: z.string().min(1).max(255).describe("The demo's name, e.g. \"Acme — Support Portal\"."),
  slugPrefix: z.string().max(58).optional().describe("Start of the web address; a random 4-character ending is added. Defaults to the title."),
  expiresInDays: z.number().int().min(1).max(365).optional().describe("Days until the public address stops serving. Default 14."),
  starter: z.boolean().optional().describe("Add index.html and styles.css to start from. Default true."),
});

export const demoPublishInput = z.object({
  demoId: demoIdField,
  action: z
    .enum(["publish", "unpublish", "extend", "status", "toolchain"])
    .describe("publish the current files (checks run first), unpublish, extend the expiry, report status, or switch toolchain mode (a build step: the demo publishes a build, not its sources)."),
  days: z.number().int().min(1).max(90).optional().describe("For extend: days to add (default 7), counted from the later of now and the current expiry."),
  enabled: z.boolean().optional().describe("For toolchain: on (true, default) or off (false)."),
});

export const demoRunInput = z.object({
  demoId: demoIdField,
  command: z
    .string()
    .max(2000)
    .optional()
    .describe('A shell command run in the demo folder, e.g. "npm install" or "npm run build". Never a dev server (use serve). Omit to only publish, serve, stop or report status.'),
  timeoutSeconds: z.number().int().min(10).max(300).optional().describe("Seconds before the command is stopped. Default and maximum 300."),
  publish: z.boolean().optional().describe("After the command succeeds, publish the build output folder (dist/ unless the demo says otherwise) as a release."),
  serve: z.boolean().optional().describe("Run the demo's dev server in the background; the garden's draft then shows it live."),
  stop: z.boolean().optional().describe("Pause the cloud session now (its files and installs are kept)."),
});

export const dependencyRequestInput = z.object({
  demoId: demoIdField,
  name: z.string().min(1).max(214).describe('The npm package name, e.g. "chart.js" or "@scope/name". Registry packages only — never a git, tarball, file or link spec.'),
  reason: z.string().min(1).max(500).describe("Why the demo needs it — the owner reads this when deciding."),
});

/**
 * The edit card's Revert (MCP-APPS-PLAN §2.3). App-only: the card passes back
 * exactly what the garden gave it, and the garden decides whether it is safe.
 */
export const revertEditInput = z.object({
  id,
  version: z.number().int().min(1).describe("The history version from the edit card (the earlier copy of the note to restore)."),
  expect: z.string().min(1).max(64).describe("The fingerprint from the edit card; the revert only runs if the note still reads exactly as the AI left it."),
});

/**
 * The note card's own call (MCP-APPS-PLAN §2): "is this item still where the
 * card says?" Registered app-only, so the model never sees it in its tool list.
 */
export const itemStatusInput = z.object({
  id,
});

export const dependencyStatusInput = z.object({
  name: z.string().max(214).optional().describe("One package to look up. Omit for your recent requests."),
});

export const demoDataInput = z.object({
  demoId: demoIdField,
  op: z
    .enum(["list", "create", "clear", "save-seed", "reset", "delete"])
    .describe(
      'list: the demo\'s databases, saved seeds and how garden.actions.json resolves. create: a new database INSIDE the demo (title, columns; optional folder path inside the demo). clear: delete every row. save-seed: remember the current rows as the starting point. reset: replace the rows with the saved seed. delete: move the database to the trash. clear/reset/delete work ONLY on databases inside this demo.',
    ),
  database: z.string().max(300).optional().describe("clear · save-seed · reset · delete: the database's title or path inside the demo (from op list)."),
  title: z.string().max(255).optional().describe("create: the new database's title."),
  folder: z.string().max(500).optional().describe('create: a folder path inside the demo, e.g. "data". Default: the demo\'s top level.'),
  columns: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        type: z.string().max(40).describe("text, longText, number, checkbox, date, select, multiSelect, status, url or email."),
        options: z.array(z.string().max(100)).max(50).optional().describe("select · multiSelect · status: the choices."),
        description: z.string().max(280).optional(),
      }),
    )
    .max(30)
    .optional()
    .describe("create: the columns; the first is each row's title."),
});

export const demoRenderInput = z.object({
  demoId: demoIdField,
  path: z.string().max(1024).optional().describe('Page to open, e.g. "about.html" or "pricing". Default: the home page.'),
  width: z.enum(["desktop", "tablet", "phone"]).optional().describe("Viewport: desktop 1280×800 (default), tablet 820×1180, phone 390×844."),
  fullPage: z.boolean().optional().describe("Capture the whole page height (up to 4000 px) instead of one screen. Default false."),
});

export const demoCheckInput = z.object({
  demoId: demoIdField,
});

// ── n8n Flows (N8N-FOR-USERS-PLAN §0 step 6) ─────────────────────────────

const flowIdField = z.string().describe('An n8n Flow\'s content id (UUID). Find flows with garden_search (types: ["workflow"]).');

export const n8nReadInput = z.object({
  flowId: flowIdField,
  nodes: z
    .array(z.string())
    .max(40)
    .optional()
    .describe("Node names to return in full (parameters, credentials, position). Omit for the whole workflow, or for an outline when the workflow is large."),
  outline: z.boolean().optional().describe("true: only the outline (node list + wires) and the version, no node JSON. Default false."),
});

/**
 * ONE flat op object instead of a union per op (the flat-schema rule above):
 * `op` picks which of the optional fields apply, and execute judges.
 */
const n8nEditOp = z.object({
  op: z
    .enum(["add_node", "update_node", "rename_node", "remove_node", "connect", "disconnect", "set_name", "set_settings", "replace"])
    .describe(
      "add_node {node}; update_node {name, parameters?, replaceParameters?, set?}; rename_node {name, to} (wires and $('Name') expressions follow); remove_node {name} (its wires go too); connect / disconnect {from, to, output?, input?, type?}; set_name {name} (the workflow's name); set_settings {settings}; replace {workflow: {nodes, connections, settings?, name?}} — a full rewrite, only when most of the flow changes."
    ),
  name: z.string().optional().describe("The node to change (update_node, rename_node, remove_node), or the new workflow name (set_name)."),
  to: z.string().optional().describe("rename_node: the new node name. connect/disconnect: the target node's name."),
  from: z.string().optional().describe("connect/disconnect: the source node's name."),
  output: z.number().int().min(0).optional().describe("connect/disconnect: the source output index (default 0; an IF node's false branch is 1). disconnect without it removes every wire from→to."),
  input: z.number().int().min(0).optional().describe("connect/disconnect: the target input index (default 0)."),
  type: z.string().optional().describe('connect/disconnect: the connection type (default "main"; AI sub-nodes use e.g. "ai_languageModel", "ai_tool").'),
  node: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("add_node: the node as n8n JSON — name and type required (e.g. \"n8n-nodes-base.httpRequest\"), typeVersion, parameters, credentials ({type: {id, name}}) optional. Position defaults to the right of the flow."),
  parameters: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("update_node: parameter keys to set, merged into the node's parameters (null removes a key). Nested objects are replaced whole, so send the full sub-object."),
  replaceParameters: z.boolean().optional().describe("update_node: true replaces all parameters with `parameters` instead of merging. Default false."),
  set: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("update_node: other node fields — typeVersion, position [x, y], credentials, disabled, notes, onError, retryOnFail, maxTries, alwaysOutputData, executeOnce. null removes one. Not name (use rename_node), id or webhookId."),
  settings: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("set_settings: workflow settings to set (timezone, executionTimeout, saveExecutionProgress, saveManualExecutions, saveDataErrorExecution, saveDataSuccessExecution, executionOrder, timeSavedPerExecution)."),
  workflow: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("replace: {nodes, connections, settings?, name?} in n8n's own JSON shape."),
});

export const n8nEditInput = z.object({
  flowId: flowIdField,
  expectVersion: z.string().describe("The version from your last garden_n8n_read (or the last edit's result). Refused, with the current copy, if the flow changed since."),
  ops: z.array(n8nEditOp).min(1).max(40).describe("Changes applied in order to one copy, then saved once — all or nothing."),
});

export const n8nCreateInput = z.object({
  parentId: z.string().describe("The folder to create the flow in (garden_list_tree). Never the garden root."),
  title: z.string().min(1).max(120).describe("The flow's name, shown in the file tree and in n8n."),
});

export const n8nRunsInput = z.object({
  flowId: flowIdField,
  limit: z.number().int().min(1).max(10).optional().describe("How many recent runs, newest first. Default 5."),
});
