/**
 * AI schema digest for a database (plan B1).
 *
 * This is what the self-healing context engine reads for a `data` node —
 * SCHEMA, never rows. Because the digest is derived only from schema-level
 * facts, `sourceContentHash` is schema-derived, and cell edits cannot dirty
 * context *by construction* rather than by convention. Editing a column or
 * table description DOES change the digest, which is correct: descriptions
 * are semantic (plan D9).
 *
 * Deterministic on purpose: same schema in, same string out, so the hash is
 * stable. Two deliberate choices serve that:
 *  - columns are emitted in position order (their stable display order);
 *  - the row count is BUCKETED to an order of magnitude. The plan lists
 *    "row count" in the digest, but an exact count would shift the hash on
 *    every row add and re-trigger regeneration — precisely the churn B1
 *    exists to prevent. "About 10 rows" carries the signal a model needs.
 *
 * SERVER-ONLY (Prisma).
 */

import { prisma } from "@/lib/database/client";
import {
  loadRowPage,
  loadTable,
  parseLedgerMarker,
} from "@/lib/domain/data/server/queries";
import {
  columnProfile,
  formatRows,
  indexTierColumns,
  profileClause,
} from "@/lib/domain/data/read-format";
import type { DataColumn, DataRow } from "@/lib/domain/data";
import { coverageLine, digestCoverageForRows } from "@/lib/domain/data/server/digest-read";
import {
  describeColumnDefault,
  type DataColumnConfig,
  type DataColumnType,
  type SelectOption,
} from "@/lib/domain/data";

function bucketRowCount(n: number): string {
  if (n === 0) return "empty";
  if (n <= 10) return "about 10 rows";
  if (n <= 100) return "tens of rows";
  if (n <= 1000) return "hundreds of rows";
  return "thousands of rows";
}

/** Option vocab, capped (Phase 6 token contract): 50 labels, then a count. */
const OPTION_CAP = 50;

function describeOptions(options: SelectOption[] | undefined): string {
  if (!options || options.length === 0) return "";
  const shown = options.slice(0, OPTION_CAP).map((o) => o.label).join(", ");
  const more =
    options.length > OPTION_CAP ? ` (+${options.length - OPTION_CAP} more)` : "";
  return ` — options: ${shown}${more}`;
}


// ── Relation graph (plan AI-RELATIONAL-DATABASE-REACH P3) ────────────────
//
// A relation rendered as "- Claims (relation)" told a model nothing: not the
// target, not which half of the pair it is, not what a rollup counts. A
// production session read exactly that and concluded the product had no
// relations at all, then wrote the owner a feature request asking for them.
// The graph IS the schema for a linked set of tables, so the digest names it.
//
// Determinism holds: every name here is a schema-level fact, so the hash
// moves only when the schema does. Renaming a target table does re-hash this
// table's digest — correct, since this digest's text genuinely changed.

interface GraphNames {
  /** DataPayload.contentId → table title. */
  tables: Map<string, string>;
  /** DataColumn.id → column name (targets AND same-table relations). */
  columns: Map<string, string>;
}

type DigestColumn = {
  id: string;
  name: string;
  type: string;
  config: unknown;
};

/**
 * One batched lookup for every table/column id the graph columns point at.
 * Two queries regardless of column count; skipped entirely (no queries) for
 * a table with no relation-family columns, which is most tables.
 */
async function resolveGraphNames(
  columns: DigestColumn[]
): Promise<GraphNames> {
  const tableIds = new Set<string>();
  const columnIds = new Set<string>();
  for (const column of columns) {
    if (!GRAPH_TYPES.has(column.type)) continue;
    const config = (column.config ?? {}) as unknown as DataColumnConfig;
    if (config.relationTableId) tableIds.add(config.relationTableId);
    for (const id of [
      config.symmetricColumnId,
      config.relationColumnId,
      config.lookupColumnId,
      config.rollupColumnId,
    ]) {
      if (id) columnIds.add(id);
    }
  }
  if (tableIds.size === 0 && columnIds.size === 0) {
    return { tables: new Map(), columns: new Map() };
  }

  const [tables, targetColumns] = await Promise.all([
    tableIds.size > 0
      ? prisma.contentNode.findMany({
          where: { id: { in: [...tableIds] } },
          select: { id: true, title: true },
        })
      : Promise.resolve([]),
    columnIds.size > 0
      ? prisma.dataColumn.findMany({
          where: { id: { in: [...columnIds] } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);

  const names: GraphNames = {
    tables: new Map(tables.map((t) => [t.id, t.title])),
    columns: new Map(targetColumns.map((c) => [c.id, c.name])),
  };
  // Same-table relations (what a lookup/rollup traverses) are already in
  // hand — no query needed, and they win over a stale fetch.
  for (const column of columns) names.columns.set(column.id, column.name);
  return names;
}

const GRAPH_TYPES = new Set(["relation", "lookup", "rollup"]);

/** The bracketed graph clause for a relation, lookup, or rollup column. */
function describeGraph(
  column: DigestColumn,
  config: DataColumnConfig,
  graph: GraphNames
): string {
  const table = (id: string | undefined) =>
    (id && graph.tables.get(id)) || "an unavailable database";
  const col = (id: string | undefined) =>
    (id && graph.columns.get(id)) || "an unavailable column";

  if (column.type === "relation") {
    const target = table(config.relationTableId);
    // The backlink half owns no links; saying so is what stops a model
    // from trying to write through it (the links route refuses).
    return config.isBacklink
      ? ` [backlink → ${target}; mirrors "${col(config.symmetricColumnId)}" there, filled by linking from that side]`
      : ` [relation → ${target}; linked rows, mirrored as "${col(config.symmetricColumnId)}" there]`;
  }
  if (column.type === "lookup") {
    return ` [lookup: reads "${col(config.lookupColumnId)}" through "${col(config.relationColumnId)}" — computed, not writable]`;
  }
  if (column.type === "rollup") {
    const fn = config.rollupFn ?? "count";
    const over =
      fn === "count" ? "" : ` of "${col(config.rollupColumnId)}"`;
    return ` [rollup: ${fn}${over} through "${col(config.relationColumnId)}" — computed, not writable]`;
  }
  return "";
}

/**
 * Build the digest text, or null when the node has no data payload.
 * User-authored descriptions (D9) make this a genuinely good context
 * document with zero LLM spend — a well-described table may never need a
 * generation pass at all.
 */
export interface DigestOptions {
  /**
   * AI bulk reads (plan §4.4): append per-column profiles (fill rate,
   * vocabularies, ranges, token cost), three sample rows in the index tier,
   * and the AI-digest coverage line. describe_database asks for it; the
   * mention capsule never does (its cost must not move per turn).
   */
  profile?: boolean;
  /** Needed to hydrate relations for the profile/samples. */
  viewerId?: string;
}

/** Profiles scan at most this many rows; the digest says so when hit. */
export const PROFILE_ROW_CAP = 5_000;

export async function buildDataSchemaDigest(
  nodeId: string,
  options: DigestOptions = {}
): Promise<string | null> {
  const payload = await prisma.dataPayload.findUnique({
    where: { contentId: nodeId },
    select: {
      mode: true,
      description: true,
      rowCount: true,
      rowDigests: true,
      // Carries the charter/quest ledger marker (see LedgerMarker).
      source: true,
      content: { select: { title: true } },
      columns: {
        where: { deletedAt: null },
        // Ordered by the IMMUTABLE key, not position: drag-reordering
        // columns is presentational, and ordering the digest by position
        // would shift the context hash on every drag — churn with no
        // semantic change. Same reasoning as the bucketed row count.
        orderBy: { key: "asc" },
        select: {
          id: true,
          name: true,
          type: true,
          description: true,
          config: true,
        },
      },
      views: {
        orderBy: { position: "asc" },
        select: { name: true, mode: true },
      },
    },
  });
  if (!payload) return null;

  const lines: string[] = [
    // The id is the address query_database/insert_rows take — without it
    // a mention capsule names a database the tools cannot reach.
    `# ${payload.content.title} (database, ${payload.mode}) [id: ${nodeId}]`,
  ];
  if (payload.description) lines.push(payload.description);
  // A charter/quest ledger says so in every AI read of it. Without this the
  // machinery knew the table was special and the model never did — it saw an
  // ordinary table and treated the rows as ordinary rows (owner follow-up,
  // 2026-09-12). The sentence is what `insert_rows` and friends act on.
  const ledger = parseLedgerMarker(payload.source);
  if (ledger) {
    lines.push(
      ledger.kind === "master"
        ? "SYSTEM TABLE — this charter's MASTER LEDGER: one row per QUEST (an ongoing matter), maintained by the quest machinery. Naming a row here creates that quest and mints its quest ledger. Its system columns are locked (no rename, retype, option edit or delete); cells and rows are not."
        : "SYSTEM TABLE — a QUEST LEDGER: one row per item of one quest, written by the run harness each sitting. Its system columns are locked (no rename, retype, option edit or delete); cells and rows are not."
    );
  }
  lines.push(`Size: ${bucketRowCount(payload.rowCount)}`);

  const graph = await resolveGraphNames(payload.columns);

  // Profiles read the live rows once (hydrated, so relations count).
  let profileRows: DataRow[] | null = null;
  let profileColumns: DataColumn[] = [];
  if (options.profile) {
    const table = await loadTable(nodeId, options.viewerId);
    if (table) {
      profileColumns = table.columns.filter((c) => !c.deletedAt);
      const page = await loadRowPage({
        tableId: nodeId,
        view: null,
        columns: profileColumns,
        cursor: null,
        limit: PROFILE_ROW_CAP,
        viewerId: options.viewerId,
      });
      profileRows = page.rows;
    }
  }
  const profileFor = (columnId: string): string => {
    if (!profileRows) return "";
    const column = profileColumns.find((c) => c.id === columnId);
    if (!column) return "";
    return ` — ${profileClause(columnProfile(profileRows, column))}`;
  };

  lines.push("", "Columns:");
  for (const column of payload.columns) {
    const config = (column.config ?? {}) as unknown as DataColumnConfig;
    const desc = column.description ? ` — ${column.description}` : "";
    // The intent split the type names alone don't teach (owner
    // clarification 2026-08-31): file = external content brought INTO the
    // app; contentLink = references to content already in it. Without
    // this, models reasoned "same id arrays, same thing".
    const intent =
      column.type === "file"
        ? config.imageOnly
          ? " [uploaded IMAGE attachments — cell ids must be image file nodes; the user uploads via the cell's +]"
          : " [uploaded attachments — cell ids must be FILE nodes; the user uploads via the cell's +, or attach a file you created]"
        : column.type === "contentLink"
          ? " [references to existing app content — notes, folders, any node]"
          : describeGraph(column, config, graph);
    // A column default changes what an insert writes: a cell the model
    // leaves out is NOT empty. Schema-level wording ("the day it is
    // created", never a resolved date) keeps the digest hash deterministic.
    const start = describeColumnDefault({
      name: column.name,
      type: column.type as DataColumnType,
      config,
    });
    const startClause = start ? ` — new rows start as ${start}` : "";
    lines.push(
      `- ${column.name} (${column.type})${intent}${desc}${describeOptions(config.options)}${startClause}${profileFor(column.id)}`
    );
  }

  if (profileRows) {
    const total = profileRows.length;
    const capped = total >= PROFILE_ROW_CAP;
    lines.push(
      "",
      `Profile: ${total} row${total === 1 ? "" : "s"} scanned${capped ? ` (capped at ${PROFILE_ROW_CAP} — counts are of the scanned rows)` : ""}.`
    );
    if (total > 0) {
      const pick = [0, Math.floor((total - 1) / 2), total - 1].filter(
        (i, idx, arr) => arr.indexOf(i) === idx
      );
      const sample = formatRows({
        rows: pick.map((i) => profileRows![i]),
        columns: indexTierColumns(profileColumns),
        live: profileColumns,
        render: { relations: "titles", clipChars: 120, maxLinkedTitles: 1, linkedTitleClip: 40 },
        mode: "labelled",
      });
      lines.push("", "Samples (index tier):", sample.text);
    }
    lines.push(
      "",
      coverageLine(
        payload.rowDigests,
        await digestCoverageForRows(profileRows, profileColumns)
      )
    );
  }

  if (payload.views.length > 0) {
    lines.push(
      "",
      `Views: ${payload.views.map((v) => `${v.name} (${v.mode})`).join(", ")}`
    );
  }

  // The token contract, stated where the model reads it: schema rides
  // the capsule; rows arrive ONLY through query_database, sized in tokens
  // (AI-BULK-ROW-READING-PLAN §4.4).
  lines.push(
    "",
    "This schema is COMPLETE — every column, type, option and relation is listed above; never call describe_database to confirm names. Rows: query_database reads them — index tier by default ([handle] Title · every select/number/date/relation cell), columns/rowIds/search/groupBy to narrow, budget to read more (the user approves above their threshold). describe_database only adds fill rates, value counts, sample rows and digest coverage — call it for those, not for the schema."
  );

  return lines.join("\n");
}

/**
 * Row properties block for a PROMOTED row's note (Phase 6b): the page's
 * cells, serialized compactly, appended to the note's own context so a
 * row-page mention carries its data instead of an empty body. Bounded by
 * construction — one row, cellToText strings, empties skipped.
 */
export async function buildRowPropertiesBlock(
  contentId: string
): Promise<string | null> {
  const row = await prisma.dataRow.findFirst({
    where: { contentId, deletedAt: null },
    select: {
      data: true,
      table: {
        select: {
          content: { select: { title: true } },
          columns: {
            where: { deletedAt: null },
            orderBy: { position: "asc" },
            select: {
              id: true,
              key: true,
              name: true,
              type: true,
              position: true,
              isPrimary: true,
              config: true,
              description: true,
            },
          },
        },
      },
    },
  });
  if (!row) return null;

  const { cellToText } = await import("@/lib/domain/data");
  const data = (row.data ?? {}) as Record<string, unknown>;
  const lines: string[] = [
    `Row of database "${row.table.content.title}" — properties:`,
  ];
  for (const c of row.table.columns) {
    const column = {
      id: c.id,
      key: c.key,
      name: c.name,
      type: c.type,
      position: c.position,
      isPrimary: c.isPrimary,
      config: (c.config ?? {}) as unknown as DataColumnConfig,
      description: c.description,
      deletedAt: null,
    };
    const text = cellToText(column, data[c.key] as never);
    if (text) lines.push(`- ${c.name}: ${text}`);
  }
  return lines.length > 1 ? lines.join("\n") : null;
}
