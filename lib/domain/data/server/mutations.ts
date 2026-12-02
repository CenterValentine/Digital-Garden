/**
 * Write paths for the database content type.
 *
 * Everything here is transactional and CAS-aware. The compare-and-swap is not
 * an optimization — it is what makes undo safe under per-cell last-write-wins
 * (plan D5/B4). Without it, undoing your own edit silently overwrites whatever
 * someone else did to that cell in the meantime, and nobody finds out.
 *
 * `rowCount` is maintained inside the same transaction as the row writes, so
 * the header can never disagree with the table.
 *
 * SERVER-ONLY (Prisma).
 */

import { prisma } from "@/lib/database/client";
import { onlyUuids } from "@/lib/domain/content/uuid";
import { canonicalJson } from "@/lib/domain/data/digest-hash";
import { draftedRowFields, type RowDrafter } from "@/lib/domain/data/authorship";
import type { Prisma } from "@/lib/database/generated/prisma";
import {
  applyCell,
  buildDefaultStatusConfig,
  resolveColumnDefault,
  type DefaultContext,
  cellsEqual,
  deriveRowSearchText,
  deriveRowTitle,
  deriveTableSearchText,
  encodeCell,
  isEncodeError,
  generateColumnKey,
  generateUniqueColumnKey,
  splitDelimited,
  titleCaseLabel,
  optionMatchKey,
  FREEFORM_OPTION_CAP,
  type SelectOption,
  keyAtEnd,
  keyBetween,
  keysBetween,
  NON_STORING_COLUMN_TYPES,
  type CellValue,
  type DataColumn,
  type DataColumnConfig,
  type RowData,
} from "@/lib/domain/data";
import { writeRelationLinks } from "./relation-cells";
// Not re-exported from the barrel (capture-core is capture-path code), but
// pure and client-safe — it is the label/delimiter tolerance seam.
import { translateOptionValue } from "@/lib/domain/data/capture-core";
import { mergeCellValue } from "@/lib/domain/data/cell-merge";

// ── Results ──────────────────────────────────────────────────────────────

export type CellWriteResult =
  | { status: "applied"; rowId: string; data: RowData }
  /** The precondition failed. Report; never overwrite (plan B4.2). */
  | { status: "stale"; rowId: string; columnKey: string; current: CellValue | undefined }
  | { status: "error"; rowId: string; message: string };

export interface CellWrite {
  rowId: string;
  columnKey: string;
  /** The value to store. `undefined` clears (deletes the key). */
  value: unknown;
  /**
   * CAS precondition — what the caller believes is there now. Omit for a
   * plain edit; undo ALWAYS supplies it.
   */
  expect?: CellValue | undefined;
  /** Set when `expect` is a meaningful `undefined` rather than "not checking". */
  hasExpectation?: boolean;
  /**
   * MERGE into the current value instead of replacing it (cell-merge.ts):
   * union for list columns, token-append for text. Computed against the row
   * as it is inside this transaction — no read step, no race, idempotent.
   */
  merge?: boolean;
}

// ── Cells ────────────────────────────────────────────────────────────────

/** Reason shared by every system-column refusal (grid, route, AI tools). */
export const SYSTEM_COLUMN_LOCK_REASON =
  "This is a system column of a charter ledger — its name, type, options and existence are locked. The description and position can change; add a new column for anything else.";

/** DataColumnConfig.system — the charter-ledger machinery lock. */
export function isSystemColumnConfig(config: unknown): boolean {
  return (
    !!config &&
    typeof config === "object" &&
    (config as { system?: unknown }).system === true
  );
}

// canonicalJson lives in digest-hash.ts (shared with the row source hash).

/**
 * Grow a freeform multiSelect's vocabulary to cover the labels being written.
 *
 * MUTATES the column objects in `byKey` as well as the database row, because
 * the validation pass that follows reads `column.config.options` to resolve
 * labels — handing it the pre-mint column would reject the very options just
 * created.
 *
 * Returns an error message (aborting the whole write) only when the cap is
 * hit. That refusal is deliberate and is the feature's honest edge: an
 * unbounded `config.options` blob degrades every schema read and silently
 * truncates the vocabulary the AI can see, so the right answer past the cap
 * is a table, not a bigger cell.
 */
async function mintFreeformOptions(
  tx: Prisma.TransactionClient,
  byKey: Map<string, DataColumn>,
  writes: CellWrite[]
): Promise<string | null> {
  for (const [, column] of byKey) {
    if (column.type !== "multiSelect" || !column.config.freeform) continue;

    const relevant = writes.filter((w) => w.columnKey === column.key);
    if (relevant.length === 0) continue;

    const existing = column.config.options ?? [];
    const keyOf = (label: string) => optionMatchKey(label, column.config);
    const seen = new Set(existing.map((o) => keyOf(o.label)));
    const byId = new Set(existing.map((o) => o.id));
    const minted: SelectOption[] = [];

    for (const write of relevant) {
      // The value has already been through translateOptionValue, so known
      // labels arrive as ids and only genuinely new labels are still text.
      const raw =
        typeof write.value === "string" && column.config.splitOn
          ? splitDelimited(write.value, column.config.splitOn)
          : write.value;
      if (!Array.isArray(raw)) continue;
      for (const entry of raw) {
        if (typeof entry !== "string") continue;
        const raw = entry.trim();
        if (!raw || byId.has(raw)) continue;
        const label = column.config.titleCase ? titleCaseLabel(raw) : raw;
        const key = keyOf(label);
        if (seen.has(key)) continue;
        seen.add(key);
        minted.push({ id: generateColumnKey(), label: label.slice(0, 120) });
      }
    }

    if (minted.length === 0) continue;
    if (existing.length + minted.length > FREEFORM_OPTION_CAP) {
      return `"${column.name}" would exceed ${FREEFORM_OPTION_CAP} options. A list this varied has outgrown a cell — turn it into its own database and link to it with a relation column.`;
    }

    const options = [...existing, ...minted];
    column.config = { ...column.config, options };
    await tx.dataColumn.update({
      where: { id: column.id },
      data: { config: column.config as unknown as Prisma.InputJsonValue },
    });
  }
  return null;
}

/**
 * Write cells, optionally under CAS.
 *
 * All-or-nothing per call: a pasted range is one undo entry, so a partially
 * applied paste would leave the stack describing a state that never existed.
 * If any write is stale, none are applied.
 */
export async function writeCells(
  tableId: string,
  columns: DataColumn[],
  writes: CellWrite[]
): Promise<{ ok: boolean; results: CellWriteResult[] }> {
  if (writes.length === 0) return { ok: true, results: [] };

  const byKey = new Map(columns.map((c) => [c.key, c]));
  const rowIds = [...new Set(writes.map((w) => w.rowId))];

  return prisma.$transaction(async (tx) => {
    // Lock the rows BEFORE reading them. Each row's `data` is written back
    // as a whole document, and `expect` is checked against what this
    // transaction reads — without the lock, two concurrent writers both
    // read the old row, both pass, and the second silently overwrites the
    // first (a lost update under READ COMMITTED: a compare-and-set that
    // does not compare, and a cell edit that erases a neighbour's). Locked
    // in id order so two multi-row writers can never deadlock. Found by the
    // MCP sittings smoke (2026-12-01): three concurrent counter adds kept 1.
    const lockIds = onlyUuids(rowIds).sort();
    if (lockIds.length > 0) {
      await tx.$queryRaw`SELECT id FROM "DataRow" WHERE id = ANY(${lockIds}::uuid[]) ORDER BY id FOR UPDATE`;
    }
    const rows = await tx.dataRow.findMany({
      where: { id: { in: rowIds }, tableId, deletedAt: null },
      select: { id: true, data: true, contentId: true },
    });
    const rowById = new Map(
      rows.map((r) => [r.id, (r.data ?? {}) as RowData])
    );

    const results: CellWriteResult[] = [];
    const nextByRow = new Map<string, RowData>();

    // Pass 0 — freeform multiSelect: mint options for labels that do not
    // exist yet, IN THIS TRANSACTION, before anything is encoded.
    //
    // Minting cannot live in translateOptionValue with the rest of the
    // label tolerance: that function is pure and cannot persist a
    // vocabulary. It cannot live after encoding either, because the strict
    // encoder rejects an unknown option — so the vocabulary has to grow
    // first, and the column objects the loop below reads have to be the
    // grown ones. Hence a pass of its own.
    const mintError = await mintFreeformOptions(tx, byKey, writes);
    if (mintError) {
      return {
        ok: false,
        results: [{ status: "error", rowId: writes[0].rowId, message: mintError }],
      };
    }

    // Pass 1 — validate and check preconditions. Nothing is written yet.
    for (const write of writes) {
      const column = byKey.get(write.columnKey);
      if (!column) {
        results.push({
          status: "error",
          rowId: write.rowId,
          message: `Unknown column "${write.columnKey}"`,
        });
        continue;
      }

      const current = nextByRow.get(write.rowId) ?? rowById.get(write.rowId);
      if (!current) {
        results.push({
          status: "error",
          rowId: write.rowId,
          message: "Row not found",
        });
        continue;
      }

      if (write.hasExpectation) {
        const actual = current[write.columnKey];
        if (!cellsEqual(actual, write.expect)) {
          results.push({
            status: "stale",
            rowId: write.rowId,
            columnKey: write.columnKey,
            current: actual,
          });
          continue;
        }
      }

      // Shallow-list columns accept LABELS and delimited strings, not just
      // option ids. translateOptionValue is the label-tolerance seam, but it
      // only ran on the AI capture path (capture-core's normalizeCellInput)
      // — the grid writes straight through here, so a user typing
      // "Redis, Postgres" into a freeform cell would mint the options in
      // pass 0 and then fail the strict encoder anyway. Applied narrowly to
      // multiSelect rather than normalizing every type, so the grid's
      // existing strictness elsewhere is unchanged.
      const translated =
        column.type === "multiSelect" &&
        (column.config.freeform || column.config.splitOn)
          ? translateOptionValue(column, write.value)
          : write.value;
      // Merge AFTER label translation (so list merges compare option ids)
      // and BEFORE encoding (so the union is validated like any value).
      let value: unknown = translated;
      if (write.merge) {
        const merged = mergeCellValue(column, current[write.columnKey], translated);
        if ("error" in merged) {
          results.push({ status: "error", rowId: write.rowId, message: merged.error });
          continue;
        }
        value = merged.value;
      }

      const encoded = encodeCell(column, value);
      if (isEncodeError(encoded)) {
        results.push({
          status: "error",
          rowId: write.rowId,
          message: encoded.error,
        });
        continue;
      }

      nextByRow.set(
        write.rowId,
        applyCell(current, write.columnKey, encoded.value)
      );
    }

    // File cells hold UPLOADED ATTACHMENTS — every id must be a file node
    // (owner clarification, 2026-08-31: File = external content brought in;
    // Content Link = references to app content). Enforced HERE so every
    // write path — grid, peek, AI update_row/insert_rows — agrees. Note
    // ids created by AI file tools pass (they ARE file nodes); a note or
    // folder id is a category error. Legacy cells keep displaying; only
    // new writes are held to the contract.
    const fileIdsToCheck = new Set<string>();
    for (const write of writes) {
      if (byKey.get(write.columnKey)?.type !== "file") continue;
      if (!Array.isArray(write.value)) continue;
      for (const id of write.value) {
        if (typeof id === "string") fileIdsToCheck.add(id);
      }
    }
    if (fileIdsToCheck.size > 0) {
      const nodes = await tx.contentNode.findMany({
        where: { id: { in: [...fileIdsToCheck] }, deletedAt: null },
        select: {
          id: true,
          contentType: true,
          title: true,
          filePayload: { select: { mimeType: true } },
        },
      });
      const nodeById = new Map(nodes.map((n) => [n.id, n]));
      for (const write of writes) {
        const column = byKey.get(write.columnKey);
        if (column?.type !== "file") continue;
        if (!Array.isArray(write.value)) continue;
        for (const id of write.value) {
          if (typeof id !== "string") continue;
          const node = nodeById.get(id);
          if (!node || node.contentType !== "file") {
            results.push({
              status: "error",
              rowId: write.rowId,
              message: node
                ? `"${node.title}" is a ${node.contentType}, not an uploaded file — File cells hold uploaded attachments; use a Content Link column for other content`
                : "File cells hold uploaded attachments — one of the ids is not a file in this garden",
            });
            break;
          }
          // Images columns (config.imageOnly): image mime types only.
          if (
            column.config?.imageOnly &&
            !node.filePayload?.mimeType?.startsWith("image/")
          ) {
            results.push({
              status: "error",
              rowId: write.rowId,
              message: `"${node.title}" is not an image — this Images column accepts image files only`,
            });
            break;
          }
        }
      }
    }

    const failed = results.some((r) => r.status !== "applied");
    if (failed) {
      // Abandon the whole batch. Returning without writing is the point.
      return { ok: false, results };
    }

    // Pass 2 — commit.
    const primary = columns.find((c) => c.isPrimary && !c.deletedAt);
    // `file` cells are contentLink-shaped (plan B8b) and want the same
    // backlink dual-write: an attachment IS a reference to that node.
    const contentLinkColumns = columns.filter(
      (c) => (c.type === "contentLink" || c.type === "file") && !c.deletedAt
    );
    for (const [rowId, data] of nextByRow) {
      const row = rows.find((r) => r.id === rowId);
      await tx.dataRow.update({
        where: { id: rowId },
        data: {
          data: data as unknown as Prisma.InputJsonValue,
          searchText: deriveRowSearchText(columns, data),
        },
      });
      // AI digest discovery bit (plan §5.2): read-time truth is the hash;
      // this only makes "what needs work" an indexed query for the sweep.
      await tx.dataRowDigest.updateMany({
        where: { rowId, dirty: false },
        data: { dirty: true },
      });

      // Title sync: the primary column is canonical, and writes through to
      // the promoted node so search, backlinks and the tree agree (plan
      // Phase 5). One direction only — the page header edits the cell.
      if (row?.contentId && primary) {
        await tx.contentNode.update({
          where: { id: row.contentId },
          data: { title: deriveRowTitle(columns, data).slice(0, 255) },
        });
      }

      // Backlinks dual-write (plan Phase 4): a contentLink cell pointing at
      // a node makes the TABLE a backlink source for that node, via a
      // distinct linkType the tree's embed-ownership inference ignores
      // (only image-ref/audio-ref feed it — verified 2026-08-23). Cell is
      // the source of truth; ContentLink rows follow it. Removal only when
      // NO live row in the table still references the target.
      if (contentLinkColumns.length > 0 && row) {
        const before = rowById.get(rowId) ?? {};
        for (const column of contentLinkColumns) {
          const prev = new Set(
            Array.isArray(before[column.key])
              ? (before[column.key] as string[])
              : []
          );
          const next = new Set(
            Array.isArray(data[column.key])
              ? (data[column.key] as string[])
              : []
          );
          for (const targetId of next) {
            if (prev.has(targetId)) continue;
            await tx.contentLink.upsert({
              where: {
                sourceId_targetId_linkType: {
                  sourceId: tableId,
                  targetId,
                  linkType: "data-cell",
                },
              },
              create: { sourceId: tableId, targetId, linkType: "data-cell" },
              update: {},
            });
          }
          for (const targetId of prev) {
            if (next.has(targetId)) continue;
            // A reference may survive through ANY contentLink column —
            // including another column of THIS row's new state — so the
            // existence check spans all of them, not just the edited one.
            const stillInThisRow = contentLinkColumns.some((c) => {
              const cell = data[c.key];
              return Array.isArray(cell) && cell.includes(targetId);
            });
            if (stillInThisRow) continue;
            const stillReferenced = await tx.dataRow.count({
              where: {
                tableId,
                deletedAt: null,
                id: { not: rowId },
                OR: contentLinkColumns.map((c) => ({
                  data: {
                    path: [c.key],
                    array_contains: [
                      targetId,
                    ] as unknown as Prisma.InputJsonValue,
                  },
                })),
              },
            });
            if (stillReferenced === 0) {
              await tx.contentLink.deleteMany({
                where: { sourceId: tableId, targetId, linkType: "data-cell" },
              });
            }
          }
        }
      }

      results.push({ status: "applied", rowId, data });
    }

    return { ok: true, results };
  });
}

// ── Rows ─────────────────────────────────────────────────────────────────

/**
 * Append rows. `rowCount` moves inside the same transaction so the header
 * cannot drift from reality.
 */
export async function createRows(
  tableId: string,
  columns: DataColumn[],
  count: number,
  createdBy: string,
  afterSortKey: string | null = null,
  /**
   * Set by the AI insert paths only (chat `insert_rows`, MCP
   * `garden_insert_rows`): records that an assistant drafted these rows, so
   * it may later delete them without asking (lib/domain/data/authorship.ts).
   * The grid, forms, duplicates and quest ledgers leave it unset.
   */
  drafter: RowDrafter | null = null,
  /**
   * Resolves time-relative defaults ("Today"). The grid passes the
   * browser's local day; paths with no browser behind them leave it unset
   * and get the UTC day.
   */
  defaultContext: DefaultContext = {}
): Promise<string[]> {
  if (count <= 0) return [];
  const drafted = draftedRowFields(drafter);

  // Column defaults stamped at creation — HERE, so every creation path
  // (grid add-row, board "+ New", forms, AI insert_rows) agrees. A caller
  // that then writes its own value simply overwrites the stamp.
  const defaults: RowData = {};
  for (const column of columns) {
    const value = resolveColumnDefault(column, defaultContext);
    if (value !== null) defaults[column.key] = value;
  }

  return prisma.$transaction(async (tx) => {
    const last = afterSortKey
      ? { sortKey: afterSortKey }
      : await tx.dataRow.findFirst({
          where: { tableId, deletedAt: null },
          orderBy: { sortKey: "desc" },
          select: { sortKey: true },
        });

    const keys =
      count === 1
        ? [keyAtEnd(last?.sortKey ?? null)]
        : keysBetween(last?.sortKey ?? null, null, count);

    const ids: string[] = [];
    for (const sortKey of keys) {
      const created = await tx.dataRow.create({
        data: {
          tableId,
          sortKey,
          data: defaults as unknown as Prisma.InputJsonValue,
          searchText: deriveRowSearchText(columns, defaults),
          createdBy,
          ...drafted,
        },
        select: { id: true },
      });
      ids.push(created.id);
    }

    await tx.dataPayload.update({
      where: { contentId: tableId },
      data: { rowCount: { increment: ids.length } },
    });

    return ids;
  });
}

/**
 * Duplicate rows in place: each copy lands DIRECTLY BELOW its source (a key
 * between the source and its next neighbour — `createRows` can only append,
 * which would scatter copies to the bottom of a 29-row table), carrying
 * every stored cell of a live column. Derived and non-storing columns
 * (formula, rollup, lookup, autoNumber, createdAt/By, updatedAt/By) recompute on
 * their own; forward relation links are re-pointed at the copy afterwards
 * (backlinks mirror automatically); promotion (`contentId`) is a page, not
 * a cell, and is NOT copied. Sources are processed in storage order so a
 * multi-select duplicates as a block, copies interleaved after each source.
 */
export async function duplicateRows(
  tableId: string,
  columns: DataColumn[],
  rowIds: string[],
  createdBy: string
): Promise<{ rowIds: string[]; sourceIds: string[] }> {
  const wanted = [...new Set(rowIds)].slice(0, 200);
  if (wanted.length === 0) return { rowIds: [], sourceIds: [] };
  const live = columns.filter((c) => !c.deletedAt);
  const storing = new Set(
    live
      .filter((c) => !NON_STORING_COLUMN_TYPES.includes(c.type))
      .map((c) => c.key)
  );
  const forwardRelations = live.filter(
    (c) => c.type === "relation" && c.config.isBacklink !== true
  );

  const created = await prisma.$transaction(async (tx) => {
    const sources = await tx.dataRow.findMany({
      where: { id: { in: wanted }, tableId, deletedAt: null },
      orderBy: [{ sortKey: "asc" }, { id: "asc" }],
      select: { id: true, sortKey: true, data: true },
    });
    const out: Array<{ sourceId: string; rowId: string }> = [];
    for (const source of sources) {
      const next = await tx.dataRow.findFirst({
        where: { tableId, deletedAt: null, sortKey: { gt: source.sortKey } },
        orderBy: { sortKey: "asc" },
        select: { sortKey: true },
      });
      const sortKey = keyBetween(source.sortKey, next?.sortKey ?? null);
      const data: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(
        (source.data ?? {}) as Record<string, unknown>
      )) {
        if (storing.has(key)) data[key] = value;
      }
      const row = await tx.dataRow.create({
        data: {
          tableId,
          sortKey,
          data: data as unknown as Prisma.InputJsonValue,
          searchText: deriveRowSearchText(columns, data as RowData),
          createdBy,
        },
        select: { id: true },
      });
      out.push({ sourceId: source.id, rowId: row.id });
    }
    if (out.length > 0) {
      await tx.dataPayload.update({
        where: { contentId: tableId },
        data: { rowCount: { increment: out.length } },
      });
    }
    return out;
  });

  // Links live beside the row, not in `data` — copy the forward halves.
  if (forwardRelations.length > 0 && created.length > 0) {
    const links = await prisma.dataRowLink.findMany({
      where: {
        fromRowId: { in: created.map((c) => c.sourceId) },
        columnId: { in: forwardRelations.map((c) => c.id) },
      },
      orderBy: { position: "asc" },
      select: { columnId: true, fromRowId: true, toRowId: true },
    });
    for (const copy of created) {
      for (const column of forwardRelations) {
        const targets = links
          .filter((l) => l.fromRowId === copy.sourceId && l.columnId === column.id)
          .map((l) => l.toRowId);
        if (targets.length > 0) {
          await writeRelationLinks(column.id, copy.rowId, targets);
        }
      }
    }
  }

  return {
    rowIds: created.map((c) => c.rowId),
    sourceIds: created.map((c) => c.sourceId),
  };
}

/**
 * Soft-delete rows, and their promoted nodes with them.
 *
 * Cascade keys off `DataRow`, NOT off `ownedByNoteId` (plan Phase 5): a row
 * page filed elsewhere in the tree has detached its ownership edge, and
 * keying off that edge would let it survive its own table's deletion as an
 * orphan node pointing at nothing.
 */
export async function softDeleteRows(
  tableId: string,
  rowIds: string[],
  deletedBy: string
): Promise<number> {
  if (rowIds.length === 0) return 0;

  return prisma.$transaction(async (tx) => {
    const rows = await tx.dataRow.findMany({
      where: { id: { in: rowIds }, tableId, deletedAt: null },
      select: { id: true, contentId: true },
    });
    if (rows.length === 0) return 0;

    const now = new Date();
    await tx.dataRow.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: { deletedAt: now },
    });

    const nodeIds = rows
      .map((r) => r.contentId)
      .filter((id): id is string => id !== null);
    if (nodeIds.length > 0) {
      await tx.contentNode.updateMany({
        where: { id: { in: nodeIds }, deletedAt: null },
        data: { deletedAt: now, deletedBy },
      });
    }

    await tx.dataPayload.update({
      where: { contentId: tableId },
      data: { rowCount: { decrement: rows.length } },
    });

    return rows.length;
  });
}

/** Undo of a delete: idempotent, no CAS needed (plan B4.5). */
export async function restoreRows(
  tableId: string,
  rowIds: string[]
): Promise<number> {
  if (rowIds.length === 0) return 0;

  return prisma.$transaction(async (tx) => {
    const rows = await tx.dataRow.findMany({
      where: { id: { in: rowIds }, tableId, deletedAt: { not: null } },
      select: { id: true, contentId: true },
    });
    if (rows.length === 0) return 0;

    await tx.dataRow.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: { deletedAt: null },
    });

    const nodeIds = rows
      .map((r) => r.contentId)
      .filter((id): id is string => id !== null);
    if (nodeIds.length > 0) {
      await tx.contentNode.updateMany({
        where: { id: { in: nodeIds } },
        data: { deletedAt: null, deletedBy: null },
      });
    }

    await tx.dataPayload.update({
      where: { contentId: tableId },
      data: { rowCount: { increment: rows.length } },
    });

    return rows.length;
  });
}

/** Move one row. Fractional keys mean this rewrites exactly one row (D7). */
export async function moveRow(
  tableId: string,
  rowId: string,
  sortKey: string
): Promise<void> {
  await prisma.dataRow.update({
    where: { id: rowId, tableId },
    data: { sortKey },
  });
}

// ── Columns ──────────────────────────────────────────────────────────────

/**
 * Add a column.
 *
 * The `key` is generated once and is immutable for the column's life — it is
 * the JSONB key, and the display name is free to change without touching a
 * single row (plan D3). `status` columns are seeded with options because a
 * status column with none is useless: a board built on it renders zero groups.
 */
export async function createColumn(
  tableId: string,
  input: {
    name: string;
    type: DataColumn["type"];
    description?: string | null;
    config?: DataColumnConfig;
  }
): Promise<string> {
  return prisma.$transaction((tx) => createColumnTx(tx, tableId, input));
}

/**
 * The body of `createColumn`, on a caller-supplied transaction.
 *
 * Exists so a multi-table schema can be created as ONE transaction (plan
 * AI-RELATIONAL-DATABASE-REACH P2): a linked set of tables that half-applies
 * is worse than one that fails, and nested `prisma.$transaction` calls cannot
 * give that guarantee.
 */
export async function createColumnTx(
  tx: Prisma.TransactionClient,
  tableId: string,
  input: {
    name: string;
    type: DataColumn["type"];
    description?: string | null;
    config?: DataColumnConfig;
  }
): Promise<string> {
  {
    const existing = await tx.dataColumn.findMany({
      where: { tableId },
      select: { key: true, position: true },
      orderBy: { position: "desc" },
    });

    const key = generateUniqueColumnKey(existing.map((c) => c.key));
    const position = keyAtEnd(existing[0]?.position ?? null);

    const config: DataColumnConfig =
      input.config ??
      (input.type === "status" ? buildDefaultStatusConfig() : {});

    const created = await tx.dataColumn.create({
      data: {
        tableId,
        key,
        name: input.name.slice(0, 255),
        type: input.type,
        position,
        isPrimary: false,
        config: config as unknown as Prisma.InputJsonValue,
        description: input.description?.slice(0, 280) ?? null,
      },
      select: { id: true },
    });

    await refreshTableSearchText(tx, tableId);
    return created.id;
  }
}

/**
 * Create a forward relation column here AND its backlink on the target, as
 * one transaction (plan Phase 4, appendix: symmetry is a property of the
 * columns, not the storage). The backlink is a relation column whose
 * config.symmetricColumnId names the forward column; it owns no links —
 * hydration reads the forward column's links with the direction flipped.
 * The pair cross-references both ways so either side can find its mirror.
 */
export async function createRelationPair(
  tableId: string,
  targetTableId: string,
  input: { name: string; description?: string | null },
  backlinkName: string
): Promise<{ forwardId: string; backlinkId: string }> {
  return prisma.$transaction((tx) =>
    createRelationPairTx(tx, tableId, targetTableId, input, backlinkName)
  );
}

/** `createRelationPair` on a caller-supplied transaction (see createColumnTx). */
export async function createRelationPairTx(
  tx: Prisma.TransactionClient,
  tableId: string,
  targetTableId: string,
  input: { name: string; description?: string | null },
  backlinkName: string
): Promise<{ forwardId: string; backlinkId: string }> {
  {
    const makeColumn = async (
      onTableId: string,
      name: string,
      config: DataColumnConfig,
      description: string | null
    ) => {
      const existing = await tx.dataColumn.findMany({
        where: { tableId: onTableId },
        select: { key: true, position: true },
        orderBy: { position: "desc" },
      });
      return tx.dataColumn.create({
        data: {
          tableId: onTableId,
          key: generateUniqueColumnKey(existing.map((c) => c.key)),
          name: name.slice(0, 255),
          type: "relation",
          position: keyAtEnd(existing[0]?.position ?? null),
          isPrimary: false,
          config: config as unknown as Prisma.InputJsonValue,
          description,
        },
        select: { id: true },
      });
    };

    const forward = await makeColumn(
      tableId,
      input.name,
      { relationTableId: targetTableId },
      input.description?.slice(0, 280) ?? null
    );
    const backlink = await makeColumn(
      targetTableId,
      backlinkName,
      { relationTableId: tableId, symmetricColumnId: forward.id, isBacklink: true },
      null
    );
    await tx.dataColumn.update({
      where: { id: forward.id },
      data: {
        config: {
          relationTableId: targetTableId,
          symmetricColumnId: backlink.id,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    await refreshTableSearchText(tx, tableId);
    await refreshTableSearchText(tx, targetTableId);
    return { forwardId: forward.id, backlinkId: backlink.id };
  }
}

/**
 * Rename a column, or edit its description and config.
 *
 * Note what is NOT here: `type`. Changing a column's type is forbidden
 * (plan O4) — coercing every existing cell is lossy in ways no preview
 * really conveys, and "create a new column and migrate" is both cheaper to
 * build and more honest about what is happening to the data.
 */
export async function updateColumn(
  columnId: string,
  patch: {
    name?: string;
    description?: string | null;
    config?: DataColumnConfig;
    /** Fractional key. A drag rewrites ONE column — the point of D7. */
    position?: string;
  }
): Promise<{ ok: boolean; reason?: string }> {
  // System columns (DataColumnConfig.system — charter ledger machinery) are
  // read BY NAME and by the option ids the quest code minted, so their shape
  // is locked: a changed name or config is refused, never applied.
  // Description and position stay free. Compared against the live row so an
  // unchanged round-trip from the grid's Save (which resends both) passes.
  const current = await prisma.dataColumn.findUnique({
    where: { id: columnId },
    select: { name: true, config: true },
  });
  if (!current) return { ok: false, reason: "Column not found" };
  if (isSystemColumnConfig(current.config)) {
    if (patch.name !== undefined && patch.name !== current.name) {
      return { ok: false, reason: SYSTEM_COLUMN_LOCK_REASON };
    }
    if (
      patch.config !== undefined &&
      canonicalJson(patch.config) !== canonicalJson(current.config ?? {})
    ) {
      return { ok: false, reason: SYSTEM_COLUMN_LOCK_REASON };
    }
  }
  await prisma.$transaction(async (tx) => {
    const column = await tx.dataColumn.update({
      where: { id: columnId },
      data: {
        ...(patch.name !== undefined ? { name: patch.name.slice(0, 255) } : {}),
        ...(patch.description !== undefined
          ? { description: patch.description?.slice(0, 280) ?? null }
          : {}),
        ...(patch.config !== undefined
          ? { config: patch.config as unknown as Prisma.InputJsonValue }
          : {}),
        ...(patch.position !== undefined
          ? { position: patch.position.slice(0, 64) }
          : {}),
      },
      select: { tableId: true },
    });
    await refreshTableSearchText(tx, column.tableId);
  });
  return { ok: true };
}

/**
 * Soft-delete a column. Cell data is left in place deliberately — that is
 * what makes undo a metadata flip rather than a restore, and `DataRowLink`
 * survives because its FK is `Restrict`, not `Cascade` (plan V1-2).
 *
 * The primary column cannot be deleted: titles, promotion and the tree all
 * read through it, and a table without one has no way to name a row.
 */
export async function softDeleteColumn(
  columnId: string
): Promise<{ ok: boolean; reason?: string }> {
  const column = await prisma.dataColumn.findUnique({
    where: { id: columnId },
    select: { isPrimary: true, tableId: true, config: true },
  });
  if (!column) return { ok: false, reason: "Column not found" };
  if (column.isPrimary) {
    return { ok: false, reason: "The primary column cannot be deleted" };
  }
  // The charter-ledger machinery reads system columns by name; deleting one
  // would detach the ledger from its charter at the next sitting.
  if (isSystemColumnConfig(column.config)) {
    return { ok: false, reason: SYSTEM_COLUMN_LOCK_REASON };
  }

  await prisma.$transaction(async (tx) => {
    await tx.dataColumn.update({
      where: { id: columnId },
      data: { deletedAt: new Date() },
    });
    await refreshTableSearchText(tx, column.tableId);
  });
  return { ok: true };
}

/**
 * Recompute the table's schema-derived search text (plan B2), so a table
 * stays findable by its column names after any schema edit.
 */
export async function refreshTableSearchText(
  tx: Prisma.TransactionClient,
  tableId: string
): Promise<void> {
  const payload = await tx.dataPayload.findUnique({
    where: { contentId: tableId },
    select: {
      content: { select: { title: true } },
      columns: { where: { deletedAt: null }, orderBy: { position: "asc" } },
    },
  });
  if (!payload) return;

  await tx.dataPayload.update({
    where: { contentId: tableId },
    data: {
      searchText: deriveTableSearchText(
        payload.content.title,
        payload.columns.map((c) => ({
          id: c.id,
          key: c.key,
          name: c.name,
          type: c.type,
          position: c.position,
          isPrimary: c.isPrimary,
          config: (c.config ?? {}) as DataColumnConfig,
          description: c.description,
          deletedAt: null,
        }))
      ),
    },
  });
}

export async function restoreColumn(columnId: string): Promise<void> {
  await prisma.dataColumn.update({
    where: { id: columnId },
    data: { deletedAt: null },
  });
}
