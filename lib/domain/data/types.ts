/**
 * Database content type — the canonical TypeScript contract.
 *
 * These types are the app-layer truth for the `data` content type. They
 * deliberately mirror, but do not import from, the Prisma client: the domain
 * layer stays importable from `"use client"` modules (CLAUDE.md forbids Prisma
 * in client components), and the pure logic below is testable without a
 * database.
 *
 * Plan: docs/notes-feature/work-tracking/DATABASE-CONTENT-TYPE-PLAN.md (B8c)
 */

// ── Column types ─────────────────────────────────────────────────────────
//
// Declared exhaustively (plan D11): several ship with no implementation so
// that adding them later is never a Postgres enum migration.

export const DATA_COLUMN_TYPES = [
  "text",
  "longText",
  "number",
  "checkbox",
  "date",
  "select",
  "multiSelect",
  "status",
  "person",
  "relation",
  "contentLink",
  "file",
  "url",
  "email",
  "phone",
  "autoNumber",
  "formula",
  "rollup",
  "lookup",
  "createdAt",
  "updatedAt",
  "createdBy",
  "updatedBy",
] as const;

export type DataColumnType = (typeof DATA_COLUMN_TYPES)[number];

/**
 * Types a user can pick in Phase 1a. The rest are declared in the enum but
 * not offered — the type picker reads THIS list, never `DATA_COLUMN_TYPES`.
 */
export const IMPLEMENTED_COLUMN_TYPES: readonly DataColumnType[] = [
  "text",
  "longText",
  "number",
  "checkbox",
  "date",
  "select",
  "multiSelect",
  "status",
  "url",
  "email",
  "relation",
  "lookup",
  "rollup",
  "contentLink",
  "person",
  "file",
];

/**
 * The types the AI may PROPOSE, and the only types any create/extend API
 * accepts (plan AI-RELATIONAL-DATABASE-REACH P1).
 *
 * This exists because it did not. The proposal tools and the create route
 * each carried their own hand-copied subset of column types, and when Phase 4
 * added relations, lookups, and rollups, none of those copies grew. A
 * production session then asked for three linked tables, found no relation
 * type in its tool schema, built the links as hand-typed text ids, and wrote
 * the owner a feature request asking for relations the product already had.
 * The parallel lists were the bug; one list, pinned by `ai:drift:check`, is
 * the fix.
 *
 * `person` is the single deliberate exclusion: its cells store an id from
 * either the User table or the people extension (`config.personSource`), a
 * choice a proposal card has no way to put to the user yet. Everything else
 * the grid offers, the AI may propose.
 *
 * ORDER IS THE TOOL-SCHEMA ORDER. Keep the common types first: it is what a
 * model reads first in the enum, and "money → number, paragraphs → longText"
 * should be reachable before the graph types.
 */
export const AI_PROPOSABLE_COLUMN_TYPES = [
  "text",
  "longText",
  "number",
  "checkbox",
  "date",
  "select",
  "multiSelect",
  "status",
  "url",
  "email",
  "file",
  "contentLink",
  "relation",
  "lookup",
  "rollup",
] as const satisfies readonly DataColumnType[];

export type ProposableColumnType = (typeof AI_PROPOSABLE_COLUMN_TYPES)[number];

/** The graph types: a relation, or something computed through one. */
export const RELATION_FAMILY_TYPES: readonly DataColumnType[] = [
  "relation",
  "lookup",
  "rollup",
];

/**
 * Types that store nothing in `DataRow.data` — either because the value lives
 * elsewhere (`relation` → DataRowLink) or because it is derived at read time.
 * Writing a cell for one of these is a bug, not a no-op, so the encoder
 * rejects it rather than silently dropping it.
 */
export const NON_STORING_COLUMN_TYPES: readonly DataColumnType[] = [
  "relation",
  "formula",
  "rollup",
  "lookup",
  "autoNumber",
  "createdAt",
  "updatedAt",
  "createdBy",
  "updatedBy",
];

/** Types a form view can collect. Everything non-storing is unfillable. */
export const FORM_ELIGIBLE_COLUMN_TYPES: readonly DataColumnType[] =
  DATA_COLUMN_TYPES.filter(
    (t) => !NON_STORING_COLUMN_TYPES.includes(t) && t !== "file"
  );

// ── Select options ───────────────────────────────────────────────────────

/**
 * Grouping for `status` columns — what makes a board's columns ordered.
 *
 * ONE list. Every schema that accepts a group (AI tool enums, proposal
 * parsers, the linked-schema guard, the grid's picker) derives from it; the
 * union used to be hand-copied in seven places.
 *
 * `canceled` is the second way to close (owner, 2026-12-01): `done` means
 * finished, `canceled` means closed without finishing — rejected, dropped,
 * won't-do. Folding those into `done` would make "how much got done"
 * dishonest, and leaving them in `todo` would make them look open. Both are
 * terminal; they differ in outcome (the Linear/GitHub "completed" vs
 * "not planned" split).
 */
export const STATUS_GROUPS = ["todo", "active", "done", "canceled"] as const;
export type StatusGroup = (typeof STATUS_GROUPS)[number];

export function isStatusGroup(value: unknown): value is StatusGroup {
  return typeof value === "string" && (STATUS_GROUPS as readonly string[]).includes(value);
}

export interface SelectOption {
  /** Stable opaque id. The cell stores THIS, never the label (plan D3). */
  id: string;
  label: string;
  /** Design-token intent name, resolved by the renderer. */
  color?: string;
  /** `status` columns only; ignored on `select` / `multiSelect`. */
  group?: StatusGroup;
}

/**
 * Ceiling on options a freeform multiSelect may mint. Past this the column
 * is not merely large — it is the wrong shape, and the write refuses with a
 * message that names the promotion path rather than a number.
 */
export const FREEFORM_OPTION_CAP = 200;

/** Rollup aggregations (plan Phase 4). All computed at read time (D6). */
export const ROLLUP_FNS = ["count", "sum", "min", "max", "join"] as const;
export type RollupFn = (typeof ROLLUP_FNS)[number];

/**
 * Prefix marking a relation target that is another table in the SAME
 * proposal (`$new:<Title>`). Lives here, not in the server-only
 * `linked-schema.ts`, so the pure column planner (`column-adds.ts`) can
 * recognise it; `linked-schema.ts` re-exports it.
 */
export const NEW_TABLE_REF_PREFIX = "$new:";

// ── Column config ────────────────────────────────────────────────────────

export interface DataColumnConfig {
  /** `select` · `multiSelect` · `status` */
  options?: SelectOption[];
  /** `number` — decimal places; 0 renders as an integer. */
  precision?: number;
  /**
   * `number` — rendering hint, not storage. Cells always store the raw
   * number; `percent` appends "%" to the value as typed (50 → "50%"),
   * never multiplies.
   */
  numberFormat?: "plain" | "currency" | "percent";
  /** `number` — ISO 4217 code when numberFormat is "currency". Default USD. */
  currencyCode?: string;
  /**
   * `file` — the "Images" column type: accepts only image files and
   * renders thumbnails with a click-to-zoom lightbox. A config
   * specialization rather than a new enum member (plan D11 doctrine —
   * same pattern as currency on number), so it inherits every file-cell
   * path: upload, drop, paste, link, backlinks, AI validation.
   */
  imageOnly?: boolean;
  /** `number` — thousands grouping for plain/percent (currency always groups). */
  useGrouping?: boolean;
  /** `date` — whether the time component is meaningful. */
  includeTime?: boolean;
  /**
   * `text` · `longText` — maximum characters the encoder accepts.
   * Enforced at write time (reject, never truncate); display counters
   * are a UI courtesy.
   */
  maxLength?: number;
  /**
   * Machinery column of a charter ledger (lib/domain/ai/quests.ts). The
   * quest code reads these columns BY NAME and writes option ids it minted,
   * so a rename, retype, option edit, or delete silently detaches the ledger
   * from its charter (owner smoke: one renamed master column → a second
   * quest ledger on the next sitting). The SHAPE is locked server-side
   * (mutations.ts) and greyed in the grid; description and position stay
   * free, and cells stay editable. A config specialization, not a DB column
   * (plan D11 doctrine — same pattern as imageOnly on file).
   */
  system?: boolean;
  /**
   * The USER protected this column from AI changes (owner directive
   * 2026-12-01): no assistant, in chat or over MCP, may rename, delete,
   * move, re-describe or change the options of it. Its cells stay writable —
   * protection is about the schema, not the data. Set only from the grid
   * (the column editor's switch); every AI planner refuses it
   * (`column-protection.ts`), and no AI write path sets or clears it.
   */
  protected?: boolean;
  /**
   * `checkbox` — how the cell renders. Default native checkbox; the icon
   * variants toggle on click like the checkbox does; "text" renders
   * true/false as words. DISPLAY-ONLY — cells store booleans in every
   * mode, so filters and sorts never notice the difference.
   */
  checkDisplay?:
    | "checkbox"
    | "check"
    | "star"
    | "heart"
    | "flag"
    | "thumbsUp"
    | "text";
  /** `checkbox` — accent for the checked glyph. Default follows the theme. */
  checkColor?: "default" | "blue" | "green" | "amber" | "red" | "purple";
  /** `checkbox` — new rows start checked (stamped in createRows, so every
   * creation path — grid, board, forms, AI inserts — agrees). */
  defaultChecked?: boolean;
  /**
   * The value new rows start with, for every type in
   * DEFAULTABLE_COLUMN_TYPES except checkbox (which keeps `defaultChecked`,
   * already in production data). Owner, 2026-12-02: any value type may
   * start populated. Stored ENCODED — exactly what a cell would hold:
   * option id(s) for status/select/multiSelect, ISO for dates, a number
   * for numbers.
   *
   * Stamped in createRows (resolveColumnDefault) and re-encoded there, so a
   * default the column has since outgrown — a removed option, a lowered
   * character limit — is skipped or trimmed, never written as a bad cell.
   */
  defaultValue?: CellValue;
  /**
   * `date` — new rows start at the moment of creation instead of a fixed
   * value: the creator's local day for a date-only column, the instant for
   * one with time. Wins over `defaultValue`.
   */
  defaultToday?: boolean;
  /**
   * `multiSelect` — the vocabulary GROWS as the user types instead of being
   * fixed up front. A label with no matching option mints one on write.
   *
   * This is the shallow-list capability: jot "Redis, Postgres, Zod" now,
   * without stopping to define a vocabulary first. It stays a real
   * `string[]` of option ids underneath, so `hasAny`/`hasAll`/`hasNone`,
   * grouping, board views and digests all keep working — a comma-delimited
   * `text` column would have bought the same typing convenience and lost
   * every one of them.
   *
   * Minting is CAPPED (FREEFORM_OPTION_CAP). `config.options` is a JSON blob
   * on the column row with no garbage collection, and `digest.ts` truncates
   * the vocabulary it shows the AI at OPTION_CAP — past that the model
   * proposes duplicates of options it cannot see. So the cap is not a
   * limitation to hide but the moment to say the list has outgrown a cell
   * and should become a table.
   */
  freeform?: boolean;
  /**
   * `multiSelect` — the cell may hold the SAME value more than once.
   *
   * Off by default, and nonsense for a controlled vocabulary: you cannot
   * tick a checkbox twice, so a picker-driven column that stored duplicates
   * would just be showing a bug. But a FREE-FORM list is not a vocabulary —
   * it is a jotted list, and a repeat in one can be exactly what the author
   * meant (owner, 2026-09-16). The picker only offers this alongside
   * `freeform` for that reason.
   *
   * Set membership is unaffected: hasAny/hasAll/hasNone ask whether a value
   * is present, and twice is still present. What DOES need care is counting
   * — group counts and profiling must count each row once per distinct
   * value, or a row holding "hello" twice reports as two rows.
   */
  allowDuplicates?: boolean;
  /**
   * `select` · `multiSelect` — normalise new option labels to Title Case.
   *
   * With it OFF, case is significant: typing `how` where `How` exists mints
   * a SECOND option, because what you typed is what you meant. With it ON,
   * both collapse to `How`. That is the whole mental model — either case
   * carries meaning or it is normalised away — and it replaces the silent
   * case-insensitive reuse that used to title-case a value behind the
   * user's back (owner, 2026-09-16).
   *
   * Only the FIRST letter of each word is touched, so `iPhone` and `macOS`
   * survive; a rule that lowercased the rest would mangle them.
   */
  titleCase?: boolean;
  /**
   * `multiSelect` — a delimiter that splits a typed or pasted STRING into
   * the list this column stores. A parse hint, never a storage format: the
   * cell still holds `string[]`, and nothing downstream learns about the
   * comma. Quoted fields are honoured, so "Portland, OR" stays one item.
   */
  splitOn?: string;
  /** `relation` — the DataPayload.contentId this column points at. */
  relationTableId?: string;
  /** `relation` — the column id on the far side that mirrors this one. */
  symmetricColumnId?: string;
  /**
   * `person` — which id-space the cell stores (plan Phase 4 decision,
   * 2026-08-23). Default "person": the people extension's Person entities,
   * the contact graph — in a mostly-single-user knowledge base, `User`
   * points at nearly nothing. Config is Json, so this cost no migration.
   */
  personSource?: "user" | "person";
  /** `lookup` · `rollup` — which relation column on THIS table to traverse. */
  relationColumnId?: string;
  /** `lookup` — the column on the target table whose value shows through. */
  lookupColumnId?: string;
  /** `rollup` — the aggregation. `count` needs no target column. */
  rollupFn?: RollupFn;
  /** `rollup` — the target-table column the aggregate runs over. */
  rollupColumnId?: string;
  /**
   * `relation` — TRUE on the mirrored half of a pair. The pair is
   * cross-referenced both ways, so symmetricColumnId alone cannot tell the
   * directions apart; this flag is the discriminator. Backlinks own no
   * links — hydration reads the forward column's links in reverse, and the
   * links API refuses direct writes through them.
   */
  isBacklink?: boolean;
  /**
   * `status` · `select` — where the Kanban's "No <column>" lane sits among
   * the options: after this option id; null = first; absent = last
   * (board-lanes.ts).
   */
  noValueAfter?: string | null;
}

export interface DataColumn {
  id: string;
  /** Opaque, immutable, ≤16 chars. The key inside `DataRow.data`. */
  key: string;
  name: string;
  type: DataColumnType;
  position: string;
  isPrimary: boolean;
  config: DataColumnConfig;
  /** AI-facing help (plan D9). Form views override it per-view. */
  description: string | null;
  deletedAt?: string | null;
}

// ── Cells ────────────────────────────────────────────────────────────────

/**
 * Everything a cell may hold, once encoded. JSON-native throughout so that
 * `->>` casts cheaply and JSONB ordering matches display ordering.
 *
 * `undefined` is not a member: an empty cell has NO KEY (plan B8c). "Never
 * set" and "explicitly cleared" collapse into one state deliberately — it
 * removes a class of three-valued-logic bugs from filters, and no product
 * surface distinguishes them.
 */
export type CellValue = string | number | boolean | string[];

/** A row's cells, keyed by `DataColumn.key`. Absent key = empty. */
export type RowData = Record<string, CellValue>;

/**
 * One hydrated relation target (plan Phase 4). `restricted` is the V1-3
 * redaction: a link whose target table the viewer cannot read shows a
 * placeholder, NEVER the row's title — the existence of a private row must
 * not leak through a relation someone else drew to it.
 */
export interface RelationLinkRef {
  linkId: string;
  rowId: string;
  title: string;
  restricted: boolean;
}

/**
 * One hydrated contentLink target (plan Phase 4): a real ContentNode the
 * cell points at. Same V1-3 redaction stance as relations — a target the
 * viewer cannot open shows restricted with NO title. `contentType` rides
 * along so the click can open the node in a workspace tab.
 */
export interface ContentRef {
  id: string;
  title: string;
  contentType: string | null;
  restricted: boolean;
  /**
   * `file` cells only (plan B8b): the display quartet FilePayload already
   * carries — aspect ratio known before the image loads, blur while it
   * does. null for non-file nodes and unprocessed files.
   */
  file?: {
    thumbnailUrl: string | null;
    width: number | null;
    height: number | null;
    blurDataUrl: string | null;
    mimeType: string | null;
  } | null;
}

/** One hydrated person cell — same redaction stance as every other ref. */
export interface PersonRef {
  id: string;
  name: string;
  restricted: boolean;
}

export interface DataRow {
  id: string;
  tableId: string;
  sortKey: string;
  data: RowData;
  /**
   * Relation cells, hydrated server-side and keyed by COLUMN ID. Links live
   * only in DataRowLink (plan D4) — never mirrored into `data` — so this is
   * a read-model attachment, not stored cell state.
   */
  links?: Record<string, RelationLinkRef[]>;
  /**
   * contentLink cells hydrated to nodes, keyed by column id. Cell storage
   * stays an id array (plan B8c); titles and types are read-model.
   */
  contentRefs?: Record<string, ContentRef[]>;
  /** Person cells hydrated to display names, keyed by column id. */
  personRefs?: Record<string, PersonRef>;
  /**
   * AI row digest (AI-BULK-ROW-READING-PLAN §5) — read-model attachment
   * from the DataRowDigest sidecar; `fresh` is the hash verdict now.
   */
  digest?: { text: string; fresh: boolean; generatedAt: string };
  /**
   * Lookup/rollup results, computed server-side at read time (plan D6 —
   * derived columns store NOTHING) and keyed by column id. Display-ready:
   * strings and numbers only, aggregated over targets the viewer can see.
   */
  derived?: Record<string, string | number>;
  /** Non-null once the row has been promoted to a ContentNode (plan D2). */
  contentId: string | null;
  /**
   * Query-mode only: the underlying node's content type, so opening the
   * "row" opens the REAL note/file rather than a row page.
   */
  nodeContentType?: string;
  createdAt: string;
  updatedAt: string;
}

// ── Filters ──────────────────────────────────────────────────────────────
//
// One recursive shape with TWO consumers that must agree — the view layer and
// the `query_database` AI tool (Phase 6). Divergence here is a silent
// correctness bug, which is why the operator list is closed and validated
// rather than free-form.

export const FILTER_OPERATORS = [
  "isEmpty",
  "isNotEmpty",
  "is",
  "isNot",
  "contains",
  "notContains",
  "startsWith",
  "gt",
  "gte",
  "lt",
  "lte",
  "hasAny",
  "hasAll",
  "hasNone",
  "isWithin",
] as const;

export type FilterOperator = (typeof FILTER_OPERATORS)[number];

/** Relative date windows for `isWithin`. Resolved server-side, never cached. */
export type RelativeDateWindow =
  | "today"
  | "yesterday"
  | "last7Days"
  | "last30Days"
  | "thisMonth"
  | "thisYear";

export interface FilterCondition {
  columnId: string;
  operator: FilterOperator;
  /** Omitted for `isEmpty` / `isNotEmpty`. */
  value?: CellValue | RelativeDateWindow;
}

export interface FilterGroup {
  op: "and" | "or";
  children: FilterNode[];
}

export type FilterNode = FilterGroup | FilterCondition;

export function isFilterGroup(node: FilterNode): node is FilterGroup {
  return "op" in node && "children" in node;
}

/** An empty group means "no filter" — the read path skips it entirely. */
export const EMPTY_FILTER: FilterGroup = { op: "and", children: [] };

// ── Sorts ────────────────────────────────────────────────────────────────

export interface DataSort {
  columnId: string;
  direction: "asc" | "desc";
}

// ── Views ────────────────────────────────────────────────────────────────

export const DATA_VIEW_MODES = [
  "grid",
  "board",
  "gallery",
  "list",
  "split",
  "form",
  "dashboard",
  "canvas",
] as const;

export type DataViewMode = (typeof DATA_VIEW_MODES)[number];

/**
 * Modes with a renderer — what the views route accepts. One list, read by
 * the route, the view menu's Layout picker and the "View as" button, so a
 * new renderer is added once (the column is a VarChar: never a migration).
 */
export const IMPLEMENTED_DATA_VIEW_MODES: readonly DataViewMode[] = [
  "grid",
  "board",
  "list",
  "form",
  "gallery",
  "split",
  "dashboard",
  "canvas",
];

/** One tile of a dashboard view, in react-grid-layout units (12 columns). */
export interface DashboardTile {
  /** The row id. */
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Airtable's three-state model (plan O14). */
export type DataViewAccess = "collaborative" | "personal" | "locked";

export interface ColumnPref {
  hidden?: boolean;
  width?: number;
  /** Overrides the column's own position within this view only. */
  position?: string;
}

/**
 * Column width bounds — shared by the resize grip (clamps while dragging)
 * and the views PATCH route (clamps what it stores), so a hand-crafted
 * request cannot persist a width the UI could never produce.
 */
export const COLUMN_WIDTH_MIN = 60;
export const COLUMN_WIDTH_MAX = 1200;

/**
 * Column types whose cell renders a LIST of chips rather than one value.
 * Shared by the width floor below and the grid's overflow accounting, so
 * "is this a list cell?" is answered in one place instead of by three
 * hand-kept `type === …` chains in DataGridRow.
 */
export const CHIP_LIST_COLUMN_TYPES: readonly DataColumnType[] = [
  "multiSelect",
  "relation",
  "contentLink",
  "file",
];

/**
 * The narrowest a column may be dragged, BY TYPE.
 *
 * `COLUMN_WIDTH_MIN` (60) is the absolute floor and stays the contract the
 * views PATCH route clamps to. But 60px is a legibility cliff for a chip
 * list: flex children in those cells shrink rather than overflow, so a
 * narrow list column does not clip — it compresses every chip to a single
 * letter ("O." "I." "W."), which reads as broken rather than as truncated
 * (owner report, 2026-09-15). A list column therefore floors high enough to
 * show one readable chip plus the overflow pill.
 */
export function columnWidthMin(column: {
  type: DataColumnType;
  config?: { imageOnly?: boolean };
}): number {
  if (column.type === "file" && column.config?.imageOnly) return 96;
  return CHIP_LIST_COLUMN_TYPES.includes(column.type) ? 140 : COLUMN_WIDTH_MIN;
}

/** Per-field overrides for a form view (plan O15) — view-scoped, not column. */
export interface FormFieldConfig {
  label?: string;
  help?: string;
  required?: boolean;
  hidden?: boolean;
  placeholder?: string;
}

export interface DataViewConfig {
  /** `form` only. Keyed by column id. */
  fields?: Record<string, FormFieldConfig>;
  /** `form` only. */
  formTitle?: string;
  formDescription?: string;
  submitLabel?: string;
  confirmationMessage?: string;
  /** `gallery` — which column supplies the cover; falls back per B8b. */
  coverColumnId?: string;
  cardSize?: "small" | "medium" | "large";
  /** `grid` — affects row height only, never stored data. */
  rowHeight?: "short" | "medium" | "tall";
  /** `dashboard` — where each row's tile sits. Rows without one are placed
   * after the saved tiles. */
  dashboardLayout?: DashboardTile[];
  /** `canvas` — where each row's node sits, by row id. */
  canvasPositions?: Record<string, { x: number; y: number }>;
  /** `board` — lanes hidden in this view: option ids, or NO_VALUE_LANE. */
  hiddenGroups?: string[];
  /** `board` · `gallery` · `dashboard` — the fields a card shows, in order
   * (column ids). Absent = automatic (planCardFields). */
  cardFields?: string[];
  /** `canvas` — relation columns drawn as lines. Absent = all of them. */
  canvasRelationColumnIds?: string[];
}

export interface DataView {
  id: string;
  tableId: string;
  ownerId: string;
  name: string;
  mode: DataViewMode;
  access: DataViewAccess;
  section: string | null;
  filters: FilterNode;
  sorts: DataSort[];
  groupByColumnId: string | null;
  columnPrefs: Record<string, ColumnPref>;
  config: DataViewConfig;
  position: string;
}

// ── Table ────────────────────────────────────────────────────────────────

export type DataTableMode = "inline" | "external" | "query";

/**
 * The saved query behind a `mode: "query"` table (plan Phase 3).
 *
 * A query table owns nothing — it is a saved search rendered as a table.
 * Rows ARE the matching ContentNodes; nothing is copied, so tagging a new
 * note makes it appear and deleting the table harms no note. Kept
 * deliberately small in v1: tags are ALL-of (matching the tag-filter
 * semantics of search), types are ANY-of.
 */
export interface ContentQuery {
  /** Tag slugs the node must carry ALL of. */
  tags: string[];
  /** Content types to include (ANY of). Empty = notes only. */
  contentTypes: string[];
  /** Only items in this folder (null/absent = anywhere). */
  folderId?: string | null;
  /** With `folderId`: its subfolders too. */
  subtree?: boolean;
  /**
   * Only saved research Works, projected with their metadata (authors, year,
   * venue, reading status, access) — the reader's "Papers" table
   * (RESEARCH-READER-PLAN.md §2.3). Read from the WorkMeta side row.
   */
  works?: boolean;
  /** Display only, filled on load: the scoped folder's title. */
  folderTitle?: string | null;
}

export const DEFAULT_CONTENT_QUERY: ContentQuery = {
  tags: [],
  contentTypes: ["note"],
};

import type { DataAiPolicy } from "./ai-policy";

/**
 * A system table minted by the charter/quest machinery (lib/domain/ai/quests.ts),
 * stamped into `DataPayload.source` at creation.
 *
 * Before this existed the only marker was the D6 icon plus charter ownership,
 * which the machinery could infer but no AI read ever stated — so a model
 * looking at a master ledger saw an ordinary table and treated its rows as
 * ordinary rows. The digest now names it, which is what lets `insert_rows`
 * and friends be told the table is special (owner follow-up, 2026-09-12).
 *
 * `source` is a Json column, so this cost no migration (plan D11 doctrine:
 * config specialization over new enum members / schema changes).
 */
export interface LedgerMarker {
  /** master = one row per quest; quest = one row per item of one quest. */
  kind: "master" | "quest";
  /** The charter this ledger serves. */
  charterId: string;
}

export interface DataTable {
  contentId: string;
  title: string;
  mode: DataTableMode;
  /** Present when mode === "query" — the saved query the table renders. */
  query?: ContentQuery;
  description: string | null;
  defaultViewId: string | null;
  rowCount: number;
  /** AI row digests opt-in (plan §5); owner-controlled in the schema rail. */
  rowDigests: boolean;
  /**
   * What the assistant may do beyond cells (MCP-DATABASE-REACH-PLAN §2.8):
   * today the deletion policy; owner-controlled in the schema rail. Read
   * tolerantly from the stored bag, so always present and always valid.
   */
  aiPolicy: DataAiPolicy;
  /** Present when this table is a charter/quest ledger (see LedgerMarker). */
  ledger?: LedgerMarker;
  columns: DataColumn[];
  views: DataView[];
}

// ── Pagination ───────────────────────────────────────────────────────────

/**
 * Cursor-based on `(sortKey, id)` wherever the order IS the sort key: offset
 * pagination skips and duplicates rows under concurrent insertion, which is
 * exactly what a shared table has (plan B8d).
 *
 * A view sorted by cell values has no keyset to continue from (the order is
 * a JSONB expression), so its continuation is an `offset` into the sorted
 * matching set — the known trade-off, accepted so a sorted view can page at
 * all (before 2026-10-21 it served its first page and stopped). One flat
 * shape rather than a union: this repo's tsconfig does not narrow unions.
 */
export interface RowPageCursor {
  sortKey?: string;
  id?: string;
  /** Sorted views only: rows already served. */
  offset?: number;
}

export interface RowPage {
  rows: DataRow[];
  nextCursor: RowPageCursor | null;
  /** Total matching the current filter — for the header, not for paging. */
  total: number;
}

export const DEFAULT_ROW_PAGE_SIZE = 100;
/** The most rows one request serves — the grid and the rows route share it. */
export const MAX_ROW_PAGE_SIZE = 500;
