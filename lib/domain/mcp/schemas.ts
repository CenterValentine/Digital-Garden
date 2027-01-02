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
  .describe("The database's id, or its exact title if unique");

const cellValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()]);

export const CELL_VALUE_LEGEND =
  "Cell values by column type — number: a number or numeric string (\"1,234.50\" is fine); date: YYYY-MM-DD or ISO; checkbox: true/false; select/status: an option label; multiSelect: labels (freeform columns accept new ones); relation: the linked rows' titles or [handles]; file/contentLink: content ids; computed columns (formula, rollup, lookup, autoNumber, created/updated) cannot be written.";

export const searchInput = z.object({
  query: z
    .string()
    .describe("Text to match. Empty = list the most recently updated items of `types`."),
  types: z
    .array(z.enum([...CONTENT_TYPES, "charter"]))
    .optional()
    .describe('Only these types ("data" = a database, "charter" = the user\'s procedures). Default: note, folder, data.'),
  tags: z.array(z.string()).optional().describe("Tag slugs, all required."),
  limit: z.number().int().min(1).max(50).optional().describe("Default 10."),
});

export const listTreeInput = z.object({
  rootId: z
    .string()
    .optional()
    .describe("Folder to list from."),
  depth: z.number().int().min(1).max(3).optional().describe("Levels to descend. Default 1."),
});

export const READ_PARTS = ["body", "tags", "backlinks", "outline", "profile", "context", "images", "charter", "source"] as const;

export const readInput = z.object({
  id,
  parts: z
    .array(z.enum(READ_PARTS))
    .optional()
    .describe('Default ["body", "tags", "context"]; omit "body" for a cheap metadata read. "backlinks": what links here; "outline": headings and blocks with their ids; "profile": a database\'s value distributions; "images": a note\'s images, up to 6, for you to see. A CHARTER reads as its compiled procedure ("charter"); "source" gives its raw note, for editing.'),
  backlinkTypes: z
    .array(z.enum([...CONTENT_TYPES, "conversation"]))
    .optional()
    .describe('Backlink types. Default: all except "conversation" (chats).'),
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
    .describe("Fetch THESE rows by [handle] or id."),
  view: z.string().optional().describe("Apply a saved view's filters and sorts, by name or id."),
  columns: z
    .union([z.literal("all"), z.array(z.string())])
    .optional()
    .describe('Column names, or "all". Default: the index tier (title, a few columns, one linked title per relation).'),
  relations: z
    .enum(["titles", "handles", "counts"])
    .optional()
    .describe('How relation cells render. Default "titles"; "handles" lets you fetch the linked rows.'),
  digests: z.boolean().optional().describe("Append each row's one-line AI digest, if kept."),
  sortBy: z.string().optional().describe("Column to sort by."),
  sortDirection: z.enum(["asc", "desc"]).optional().describe("Default asc."),
  groupBy: z.string().optional().describe("Return counts by this column instead of rows."),
  limit: z.number().int().min(1).max(1000).optional().describe("Rows per page. Default 100."),
  cursor: z.string().optional().describe("Continue from a previous result's nextCursor."),
});

export const insertRowsInput = z.object({
  database,
  rows: z
    .array(z.record(z.string(), cellValue))
    .min(1)
    .max(25)
    .describe("Rows to append, each {columnName: value}."),
  dedupeBy: z
    .string()
    .optional()
    .describe("Column name: a row whose value here already exists is returned instead of inserted."),
});

export const updateRowsInput = z.object({
  database,
  updates: z
    .array(
      z.object({
        row: z.string().describe("The row's [handle] or id from garden_query_rows"),
        cells: z.record(z.string(), cellValue).describe("ONLY the columns to change: {columnName: newValue}"),
        merge: z.array(z.string()).optional().describe("Multi-value columns to MERGE into rather than replace"),
        expect: z
          .record(z.string(), cellValue)
          .describe("The values you last read for the columns you are changing"),
      })
    )
    .min(1)
    .max(25)
    .describe("Rows to change."),
});

export const deleteRowsInput = z.object({
  database,
  rows: z.array(z.string()).min(1).max(25).describe("Rows to delete, by [handle] or id."),
  reason: z.string().min(1).max(280).describe("Why, in the user's words; shown when they are asked to confirm."),
});

/**
 * garden_change_columns (MCP-CHARTERS-AND-SCHEMA-PLAN §B4). Flat: one list
 * per kind of change, every list optional — "omitted means unchanged".
 * Shapes only; limits a model can trip over (description length, option
 * counts, after-XOR-before) are judged in execute and refused with a reason,
 * never at parse time.
 */
const columnRef = z.string().describe("Column id (preferred) or exact name");

export const changeColumnsInput = z.object({
  database,
  mode: z
    .enum(["plan", "apply"])
    .optional()
    .describe('"plan" (default) writes nothing; "apply" writes and requires expectSchema.'),
  expectSchema: z
    .string()
    .optional()
    .describe("For apply: the schema fingerprint (sch_…) from your plan or garden_read. If the schema changed since, a fresh plan comes back instead."),
  add: z
    .array(proposedColumn)
    .optional()
    .describe("New columns, max 30, placed at the end unless a move says otherwise. Names the table already has are reported, never duplicated."),
  describe: z
    .array(
      z.object({
        column: columnRef,
        description: z.string().describe('New description, max 280 characters; "" clears it.'),
      })
    )
    .optional()
    .describe("Overwrite existing columns' descriptions."),
  options: z
    .array(
      z.object({
        column: columnRef,
        add: z.array(proposedOption).describe("Options to add, max 50."),
      })
    )
    .optional()
    .describe("Add options to existing select, multiSelect or status columns."),
  move: z
    .array(
      z.object({
        column: columnRef,
        after: columnRef.optional(),
        before: columnRef.optional(),
      })
    )
    .optional()
    .describe("Place a column after OR before another (exactly one), applied in order."),
});

/**
 * garden_rename_columns / garden_delete_columns — ISOLATED from
 * garden_change_columns on purpose (owner directive 2026-12-01): a model
 * can never reach a rename or a delete through ordinary column writing, and
 * each call carries the user's own request.
 */
const userRequest = z
  .string()
  .describe("What the user asked for, in their words (e.g. \"rename Stage to Pipeline\").");
const restructureMode = z
  .enum(["plan", "apply"])
  .optional()
  .describe('"plan" (default) writes nothing; "apply" writes and requires expectSchema.');
const restructureExpect = z
  .string()
  .optional()
  .describe("For apply: the schema fingerprint (sch_…) from your plan.");

export const renameColumnsInput = z.object({
  database,
  renames: z
    .array(z.object({ column: columnRef, to: z.string().describe("The new name.") }))
    .describe("Columns to rename, max 10."),
  userRequest,
  mode: restructureMode,
  expectSchema: restructureExpect,
});

export const deleteColumnsInput = z.object({
  database,
  columns: z.array(columnRef).describe("Columns to delete, max 10."),
  userRequest,
  mode: restructureMode,
  expectSchema: restructureExpect,
});

/** garden_record_sitting (MCP-CHARTERS-AND-SCHEMA-PLAN §A4). One call at the END of a run. */
export const recordSittingInput = z.object({
  charter: z.string().describe("The charter's id, or its exact title (garden_search with types [\"charter\"] lists them)."),
  quest: z
    .string()
    .describe("The ongoing matter this run worked on (e.g. \"Job hunt 2026\"). CONTINUE an existing quest (garden_read of the master ledger lists them): one matter is one quest, never one per item."),
  items: z.number().describe("How many items this run processed (0 is fine)."),
  objective: z.string().optional().describe("NEW quest only: what each sitting works toward."),
  tokens: z.number().optional().describe("Model tokens this run used, if you know."),
  costUsd: z.number().optional().describe("Estimated USD this run cost, if you know."),
});

export const openInput = z.object({
  id: z.string().describe("The id of the item to show. With `alongside`, the one in focus."),
  alongside: z
    .array(z.string())
    .max(12)
    .optional()
    .describe(
      "Ids of other items to show WITH this one: to compare them, or the few items of one project."
    ),
  arrange: z
    .enum(["side-by-side", "stacked", "tabs"])
    .optional()
    .describe(
      "With `alongside`, only when the user's words suggest a layout; otherwise their saved preference decides."
    ),
  workspaceId: z
    .string()
    .optional()
    .describe(
      "Workspace id or exact name from garden_workspaces. Default: Main."
    ),
});

export const workspacesInput = z.object({});

export const updateWorkspaceInput = z.object({
  workspaceId: z.string().describe("The workspace's id or exact name, or \"main\". Not a workbench."),
  description: z.string().describe("The full new description; it replaces the old one."),
});

export const findClutterInput = z.object({
  kind: z.string().optional().describe('"overview" (default: counts for all four), "stale_tabs", "orphans", "duplicates" or "empty_folders".'),
  days: z.number().optional().describe("Minimum age in days (default: stale_tabs 14, others 7)."),
  folder: z.string().optional().describe("Only inside this folder (id or exact name). Not for orphans."),
  workspace: z.string().optional().describe('stale_tabs only: one workspace\'s id or exact name, or "main".'),
  limit: z.number().optional().describe("Default 15, max 100."),
  offset: z.number().optional().describe("Skip this many."),
});

/**
 * Organizing writes (ORGANIZING-TOOLS-PLAN.md). Batch size, repeats, reach and
 * destinations are judged in execute, which can say why.
 */
const organizeRequest = z
  .string()
  .describe('What the user asked for, in their words (e.g. "put my three trip notes in Travel").');

export const moveItemsInput = z.object({
  items: z.array(z.string()).describe("Item ids in the order they should land; max 25."),
  to: z.string().optional().describe('Id of an existing folder (or note) to move them into; "root" is the top level. Leave out to reorder in place.'),
  after: z.string().optional().describe('Id of the item they should follow, or "first". Default: the end.'),
  mode: z.enum(["plan", "apply"]).optional().describe('"apply" (default) moves them; "plan" only returns each from → to.'),
  userRequest: organizeRequest,
});

export const renameItemsInput = z.object({
  renames: z
    .array(z.object({ id: z.string().describe("The item's id"), title: z.string().describe("Its new title, up to 255 characters") }))
    .describe("Items to rename; max 25."),
  userRequest: organizeRequest,
});

/** Flashcards (#413, #414). Ids, batch sizes and dates are judged in execute. */
export const reviewStatsInput = z.object({
  timezone: z.string().describe('The user\'s IANA zone, e.g. "America/Denver". Ask if unknown.'),
  from: z.string().optional().describe("First day, YYYY-MM-DD. Default: today."),
  to: z.string().optional().describe("Last day, inclusive. Default: today."),
  deckId: z.string().optional().describe("Only this deck."),
  includeSubdecks: z.boolean().optional().describe("With deckId: subdecks too (default true)."),
});

export const flashcardDecksInput = z.object({
  deckId: z.string().optional().describe("List this deck's cards. Leave out to list decks."),
  cardId: z.string().optional().describe("Or one card: its whole front and back."),
  includeSubdecks: z.boolean().optional().describe("With deckId: subdecks' cards too."),
  offset: z.number().optional().describe("Skip this many."),
  limit: z.number().optional().describe("Default 50, max 200."),
});

const cardText = z.string().describe("Plain text.");

export const createFlashcardsInput = z.object({
  deckId: z.string().describe("An existing deck."),
  cards: z
    .array(z.object({ front: cardText, back: cardText, frontLabel: z.string().optional(), backLabel: z.string().optional() }))
    .describe("1 to 50 cards."),
  userRequest: organizeRequest,
});

export const editFlashcardInput = z.object({
  cardId: z.string().describe("From garden_flashcard_decks."),
  front: cardText.optional(),
  back: cardText.optional(),
  frontLabel: z.string().optional().describe("Heading over the front."),
  backLabel: z.string().optional().describe("Heading over the back."),
  userRequest: organizeRequest,
});

export const deleteFlashcardInput = z.object({
  cardId: z.string().describe("From garden_flashcard_decks."),
  restore: z.boolean().optional().describe("Bring a deleted card back."),
  userRequest: organizeRequest,
});

export const organizeFlashcardsInput = z.object({
  cardIds: z.array(z.string()).optional().describe("Cards to move; max 200."),
  deckIds: z.array(z.string()).optional().describe("Or decks to move, with everything in them; max 20."),
  to: z.string().describe('Destination deck id; "root" is the top level.'),
  newDeckName: z.string().optional().describe("Create this deck under `to` and move into it; only if asked."),
  onlyIfIn: z.string().optional().describe('Move only what is still in this deck (or "root"); used by undo.'),
  mode: z.enum(["plan", "apply"]).optional().describe('Default "plan".'),
  fingerprint: z.string().optional().describe("From the plan."),
  userRequest: organizeRequest,
});

export const trashItemsInput = z.object({
  items: z.array(z.string()).describe("Item ids; max 25."),
  userRequest: organizeRequest,
});

export const restoreItemsInput = z.object({
  items: z.array(z.string()).optional().describe("Ids to restore, max 25. Leave out to list what is in the trash."),
  offset: z.number().optional().describe("When listing: skip this many."),
  userRequest: z.string().optional().describe("When restoring: what the user asked for, in their words."),
});

export const recordPhaseInput = z.object({
  charter: z.string().describe("The charter's id, or its exact title (garden_search with types [\"charter\"] lists them)."),
  quest: z.string().describe("The quest's label, the same one garden_record_sitting will use."),
  phase: z.number().int().min(1).describe("The phase's position, starting at 1."),
  status: z.enum(["working", "waiting", "done", "failed"]).describe('"waiting" = you need the user; "failed" = the run stops here.'),
  note: z.string().max(280).optional().describe("One short line for the user on where things stand."),
});

export const writeNoteInput = z.object({
  id: z.string().optional().describe("The item to write to. Omit to CREATE a note."),
  title: z.string().optional().describe("New notes: the title."),
  parentId: z
    .string()
    .optional()
    .describe("New notes: the folder or note to hold it. Use garden_list_tree to find where the user keeps this kind of thing."),
  content: z.string().describe("Markdown. Keep any ```dg-block fences exactly as read."),
  mode: z
    .enum(["append", "replace"])
    .optional()
    .describe('"append" (default) adds at the end; "replace" rewrites the whole note and requires expectUpdatedAt.'),
  expectUpdatedAt: z
    .string()
    .optional()
    .describe("For replace: the updatedAt you last read. Refused if the note changed since."),
});

export const writeCodeInput = z.object({
  id: z.string().optional().describe("The code file to overwrite. Omit to create one."),
  parentId: z.string().optional().describe("New files: the folder or note to hold it."),
  title: z.string().optional().describe("New files: the title."),
  language: z.string().optional().describe("New files: language id, e.g. typescript."),
  code: z.string().describe("The full source text."),
  expectUpdatedAt: z.string().optional().describe("With id: the updatedAt you last read."),
});

export const uploadFileInput = z.object({
  parentId: z.string().describe("Folder or note to upload into."),
  filename: z.string().min(1).max(255).describe("File name with extension."),
  mimeType: z.string().describe("MIME type."),
  base64: z.string().optional().describe("Base64 bytes you generated, max 2 MB decoded."),
  sourceUrl: z.string().url().optional().describe("An https URL for anything already hosted; the server downloads it."),
  overwriteContentId: z.string().optional().describe("Replace this existing file's bytes in place."),
});

export const createFolderInput = z.object({
  parentId: z.string().describe("The folder or note to create it in."),
  title: z.string().min(1).max(255).describe("Folder title."),
});

export const insertBlockInput = z.object({
  noteId: z.string().optional().describe("The note to insert into. Leave out to look up the block's attributes instead."),
  blockType: z.string().describe("A type from the list."),
  attrs: z.record(z.string(), z.unknown()).optional().describe("The block's attributes. Its text goes here too; unknown names are refused."),
  content: z.string().optional().describe("Markdown to put inside an accordion, cardPanel or listContainer."),
  afterBlockId: z.string().optional().describe("Insert after this block id (garden_read parts: [\"outline\"]). Default: at the end."),
});

export const updateBlockInput = z.object({
  noteId: z.string().describe("The note that holds the block."),
  blockId: z.string().describe("The block id from the outline."),
  attrs: z.record(z.string(), z.unknown()).describe("Attributes to change."),
});

export const updateAiContextInput = z.object({
  id,
  oneLiner: z.string().max(280).optional().describe("One line for indexes."),
  sections: z
    .record(z.string(), z.string())
    .optional()
    .describe('{"summary", "structure", "signals"}; summary is required on a first write. "signals" is kept only when the item\'s context mode is Enhanced. Other keys come back under "dropped".'),
  mode: z.enum(["merge", "replace"]).optional().describe("merge (default) updates the keys you give; replace rewrites."),
});

export const chatsSearchInput = z.object({
  query: z.string().optional().describe("Matches titles and messages. Empty = most recent."),
  about: z.string().optional().describe("A content id: only chats about it."),
  since: z.string().optional().describe("ISO date: only chats updated after it."),
  limit: z.number().int().min(1).max(20).optional().describe("Default 10."),
});

export const CHAT_PARTS = ["messages", "associations", "outputs", "diagnostics"] as const;

export const chatReadInput = z.object({
  id: z.string().describe("The conversation id from garden_chats_search."),
  parts: z
    .array(z.enum(CHAT_PARTS))
    .optional()
    .describe('Default ["messages"]. "associations": what it was about; "outputs": what it produced; "diagnostics": per-turn model, tokens, finish reason and flags.'),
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
  body: z.string().min(10).max(4000).describe("What happened, what you expected, how to reproduce."),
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

const demoIdField = z.string().describe("The Live Demo's id (garden_search types [\"demo\"]).");
const demoPathField = z.string().min(1).max(1024).describe('Path inside the site, e.g. "css/site.css".');

export const demoFilesInput = z.object({
  demoId: demoIdField,
});

export const demoReadInput = z.object({
  demoId: demoIdField,
  path: demoPathField,
  offset: z.number().int().min(1).optional().describe("First line to return (1-based)."),
  limit: z.number().int().min(1).max(5000).optional().describe("How many lines. Default: the whole file."),
});

export const demoSearchInput = z.object({
  demoId: demoIdField,
  query: z.string().min(1).max(500).describe("Text to find, line by line."),
  regex: z.boolean().optional().describe("Treat query as a JavaScript regular expression."),
  caseSensitive: z.boolean().optional().describe("Match case exactly."),
});

export const demoEditInput = z.object({
  demoId: demoIdField,
  path: demoPathField,
  expectUpdatedAt: z.string().describe("The updatedAt from your last garden_demo_read. Refused if the file changed since."),
  edits: z
    .array(
      z.object({
        oldText: z.string().min(1).describe("Exact text from the file; must occur exactly once."),
        newText: z.string().describe("Replacement text; empty deletes oldText."),
      })
    )
    .min(1)
    .max(50)
    .describe("Replacements, applied in order."),
});

export const demoWriteInput = z.object({
  demoId: demoIdField,
  files: z
    .array(
      z.object({
        path: demoPathField,
        content: z.string().describe("The whole file's text (max 1 MB)."),
        expectUpdatedAt: z.string().optional().describe("To REPLACE an existing file: its updatedAt from your last read."),
      })
    )
    .min(1)
    .max(50)
    .describe("Files to create, or replace whole."),
});

export const demoDeleteInput = z.object({
  demoId: demoIdField,
  paths: z.array(demoPathField).min(1).max(50).describe("Files or folders to trash."),
});

export const demoCreateInput = z.object({
  parentId: z.string().describe("Folder or note to create it in (never inside another Live Demo)."),
  title: z.string().min(1).max(255).describe("The demo's name, e.g. \"Acme — Support Portal\"."),
  slugPrefix: z.string().max(58).optional().describe("Start of the web address; a random 4-character ending is added. Defaults to the title."),
  expiresInDays: z.number().int().min(1).max(365).optional().describe("Days until the public address stops serving. Default 14."),
  starter: z.boolean().optional().describe("Add index.html and styles.css to start from. Default true."),
});

export const demoPublishInput = z.object({
  demoId: demoIdField,
  action: z
    .enum(["publish", "unpublish", "extend", "status", "toolchain"])
    .describe("toolchain = a build step: the demo publishes a build, not its sources."),
  days: z.number().int().min(1).max(90).optional().describe("extend: days to add. Default 7."),
  enabled: z.boolean().optional().describe("toolchain: on (default) or off."),
});

export const demoRunInput = z.object({
  demoId: demoIdField,
  command: z
    .string()
    .max(2000)
    .optional()
    .describe('A shell command, e.g. "npm run build". Never a dev server (use serve). Omit to only publish, serve, stop or report status.'),
  timeoutSeconds: z.number().int().min(10).max(300).optional().describe("Default 300."),
  publish: z.boolean().optional().describe("After the command succeeds, publish the build output."),
  serve: z.boolean().optional().describe("Run the dev server; the garden's draft then shows it live."),
  stop: z.boolean().optional().describe("Pause the cloud session now."),
});

export const dependencyRequestInput = z.object({
  demoId: demoIdField,
  name: z.string().min(1).max(214).describe('npm registry package name, e.g. "@scope/name".'),
  reason: z.string().min(1).max(500).describe("Why the demo needs it; the owner reads this."),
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
      'create: a new database inside the demo (title, columns, optional folder). clear: delete every row. save-seed: remember the current rows. reset: back to the saved seed. delete: move the database to the trash.',
    ),
  database: z.string().max(300).optional().describe("The database's title or path inside the demo (not for list or create)."),
  title: z.string().max(255).optional().describe("create: the new database's title."),
  folder: z.string().max(500).optional().describe('create: a folder path inside the demo.'),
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
  path: z.string().max(1024).optional().describe('Page to open, e.g. "about.html". Default: the home page.'),
  width: z.enum(["desktop", "tablet", "phone"]).optional().describe("Default desktop."),
  fullPage: z.boolean().optional().describe("Capture the whole page instead of one screen."),
});

export const demoCheckInput = z.object({
  demoId: demoIdField,
});

// ── n8n Flows (N8N-FOR-USERS-PLAN §0 step 6) ─────────────────────────────

const flowIdField = z.string().describe('The n8n Flow\'s content id (garden_search types ["workflow"]).');

export const n8nReadInput = z.object({
  flowId: flowIdField,
  nodes: z
    .array(z.string())
    .max(40)
    .optional()
    .describe("Node names to return in full. Default: the whole workflow."),
  outline: z.boolean().optional().describe("Only the outline and version, no node JSON."),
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
  name: z.string().optional().describe("The node to change, or the new workflow name (set_name)."),
  to: z.string().optional().describe("rename_node: the new node name. connect/disconnect: the target node's name."),
  from: z.string().optional().describe("connect/disconnect: the source node's name."),
  output: z.number().int().min(0).optional().describe("Source output index (default 0; an IF node's false branch is 1). disconnect without it removes every wire from→to."),
  input: z.number().int().min(0).optional().describe("Target input index (default 0)."),
  type: z.string().optional().describe('Connection type (default "main"; AI sub-nodes use e.g. "ai_languageModel", "ai_tool").'),
  node: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("add_node: the node as n8n JSON. name and type (e.g. \"n8n-nodes-base.httpRequest\") required; typeVersion, parameters, position, credentials ({type: {id, name}}) optional."),
  parameters: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("update_node: parameters to merge in (null removes a key; nested objects are replaced whole)."),
  replaceParameters: z.boolean().optional().describe("update_node: replace all parameters instead of merging."),
  set: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("update_node: other node fields (typeVersion, position [x, y], credentials, disabled, notes, onError, retryOnFail, maxTries, alwaysOutputData, executeOnce); null removes one."),
  settings: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("set_settings: n8n workflow settings, e.g. timezone, executionTimeout, executionOrder, saveManualExecutions."),
  workflow: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("replace: the whole workflow in n8n's JSON shape."),
});

export const n8nEditInput = z.object({
  flowId: flowIdField,
  expectVersion: z.string().describe("The version from your last read or edit. Refused, with the current copy, if the flow changed since."),
  ops: z.array(n8nEditOp).min(1).max(40).describe("Changes, applied in order."),
});

export const n8nCreateInput = z.object({
  parentId: z.string().describe("The folder to create the flow in."),
  title: z.string().min(1).max(120).describe("The flow's name, shown in the file tree and in n8n."),
});

export const n8nRunsInput = z.object({
  flowId: flowIdField,
  limit: z.number().int().min(1).max(10).optional().describe("How many recent runs, newest first. Default 5."),
});

// ── Site themes (PUBLISHED-THEMES-PLAN §8) ───────────────────────────────

const themeIdField = z.string().describe("A saved theme's id, from garden_theme_read.");
const themeRevisionField = z.number().int().min(1).describe("The draft's revision from your last read or write.");

export const themeReadInput = z.object({
  site: z.string().max(80).optional().describe("The site's address name or id. Leave out to list your sites."),
  themeId: z.string().optional().describe("Read one saved theme's whole draft."),
  guide: z.boolean().optional().describe("Include the design guide. Default: with a site."),
});

export const themeCreateInput = z.object({
  site: z.string().max(80).describe("The site's address name or id."),
  name: z.string().min(1).max(80).describe("Its own name, not a version."),
  copy: z.string().describe("classic, thinketh, growth-rings or a saved theme's id."),
});

export const themeWriteInput = z.object({
  themeId: themeIdField,
  revision: themeRevisionField,
  patch: z.record(z.string(), z.unknown()).optional().describe("Values to change, as in the guide; null resets."),
  content: z.record(z.string(), z.unknown()).optional().describe("Replace the whole draft. Not with patch."),
  replace: z
    .array(
      z.object({
        field: z.enum(["css", "bandHtml", "backgroundHtml"]).describe("Which text to fix."),
        find: z.string().min(1).describe("Exact text that occurs once."),
        with: z.string().describe("Its replacement."),
      })
    )
    .max(20)
    .optional()
    .describe("Exact-text fixes to CSS or HTML."),
  name: z.string().min(1).max(80).optional().describe("Rename the theme."),
});

export const themeImageInput = z.object({
  themeId: themeIdField,
  use: z.enum(["store", "logo", "logo-dark", "background"]).optional().describe("Default store, for CSS or HTML."),
  revision: themeRevisionField.optional().describe("Needed unless use is store."),
  svg: z.string().max(400_000).optional().describe("SVG code."),
  base64: z.string().optional().describe("Image bytes, max 2 MB."),
  sourceUrl: z.string().url().optional().describe("An https image address; the server downloads it."),
  contentId: z.string().optional().describe("An image file already in the garden."),
  mode: z.enum(["both", "light", "dark"]).optional().describe("Background only: which color mode shows it."),
});

export const themePreviewInput = z.object({
  themeId: themeIdField,
  page: z.enum(["front", "directory", "article"]).optional().describe("Default all three."),
  size: z.enum(["desktop", "tablet", "phone"]).optional().describe("Default all three."),
  compare: z.boolean().optional().describe("Put the live design beside the draft."),
  fullPage: z.boolean().optional().describe("Whole pages instead of one screen."),
  linkOnly: z.boolean().optional().describe("Just the link."),
});

export const themePublishInput = z.object({
  themeId: themeIdField,
  revision: themeRevisionField,
});

// ── Flashcard review ────────────────────────────────────────────────────────

export const flashcardReviewInput = z.object({
  deck: z.string().max(500).optional().describe("Deck name, path or id. Default: every deck."),
  limit: z.number().int().min(1).max(20).optional().describe("Cards in the session. Default 20."),
  reveal: z.string().optional().describe("A cardId: return that card's answer instead."),
});

export const flashcardGradeInput = z.object({
  cardId: z.string().describe("From garden_review_flashcards."),
  stamp: z.string().describe("That card's stamp, unchanged."),
  rating: z.enum(["again", "hard", "good", "easy"]).describe("The rating the user chose."),
  userSaid: z.string().max(200).describe("Their rating reply, word for word."),
  responseTimeMs: z.number().int().min(0).optional().describe("Time taken to answer."),
});

// ── Note editor in the chat ─────────────────────────────────────────────────

export const openEditorInput = z.object({
  id: z.string().optional().describe("An existing note to open."),
  title: z.string().max(255).optional().describe("For a new note. Default Untitled."),
  parentId: z.string().optional().describe("For a new note: the folder it goes in."),
  another: z.boolean().optional().describe("Create it even if that folder has a note with this title."),
});

// The ticket vouches for the id: no uuid pattern here, twice, in every tool list.
const editorTicketField = z.string().max(100).describe("From the editor.");

export const loadEditorInput = z.object({
  id: z.string().max(36).describe("The note."),
  ticket: editorTicketField,
  from: z.number().int().min(0).max(1e6).optional().describe("First block of the page."),
  known: z.string().max(100).optional().describe("Revision the editor has."),
  find: z.string().max(200).optional().describe("Words in a title."),
});

export const saveEditorInput = z.object({
  id: z.string().max(36).describe("The note."),
  ticket: editorTicketField,
  base: z.string().max(100).optional().describe("Revision the change was made to."),
  start: z.number().int().min(0).max(1e6).optional().describe("First changed block."),
  remove: z.number().int().min(0).max(1e6).optional().describe("Blocks replaced."),
  insert: z.string().max(2_000_000).optional().describe("New blocks, as JSON."),
  links: z.string().max(20_000).optional().describe("Notes newly linked."),
  title: z.string().max(255).optional().describe("New title."),
  baseTitle: z.string().max(1000).optional().describe("Title it replaces."),
});
