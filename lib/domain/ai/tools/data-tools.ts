/**
 * Database tools — plan Phase 6 (replanned 2026-08-27), SERVER-ONLY.
 *
 * The token contract, enforced here rather than hoped for in prompts
 * (AI-BULK-ROW-READING-PLAN §4, 2026-09-15): `query_database` sizes the
 * REAL formatted result in tokens against the user's threshold
 * (`ai.bulkReadTokenThreshold`, default 6k) and a per-model ceiling. Under
 * it the read returns whole; over it the model gets the index tier plus
 * the exact price and asks for `budget`, which pauses for the user's
 * approval above the threshold. Rows never ride the mention capsule;
 * these tools are the only row path. Rows are addressed by 8-hex
 * handles everywhere (read and write) — a UUID was half the result.
 *
 * Jurisdiction is structural (plan Phase 6): every tool resolves its
 * database through the conversation's associations — a chat scoped to
 * Job Leads cannot reach Contacts, regardless of prompting. Association
 * happens by mention/attachment; sidechat auto-associates.
 *
 * The write tier is append-only `insert_rows` (O3 as amended): it cannot
 * touch existing rows, every cell passes the strict encoder with per-row
 * results, `dedupeBy` makes co-browse itineraries idempotent, and
 * batches over 10 require the model to attest explicit user confirmation
 * (`confirmedByUser`) — v1's stand-in for a proposal card, documented in
 * the plan.
 */

import { tool } from "ai";
import { z } from "zod/v4";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { canAlterSchema, canWrite } from "@/lib/domain/data/server/access";
import { loadRowPage } from "@/lib/domain/data/server/queries";
import {
  charterReferencedTableIds,
  charterRegistryAuthorizes,
  findColumn,
  normalizeCellInput,
  resolveDatabaseRef,
  resolveJurisdiction,
  resolveRowRef,
  resolveRowRefs,
  translateOptionValue,
  writeBlockReason,
} from "@/lib/domain/data/server/resolve";
import {
  GROUPABLE_TYPES,
  READ_LIFETIMES,
  allBulkColumns,
  cellDisplayValue,
  columnProfile,
  formatRows,
  groupCountsLine,
  indexTierColumns,
  overBudgetFooter,
  readHeaderLine,
  type FormatRowsResult,
  type ReadLifetime,
  type RelationMode,
  type RenderOptions,
} from "@/lib/domain/data/read-format";
import { estimateTokens } from "@/lib/domain/ai-context/tokens";
import {
  ON_ACCESS_MAX_ROWS,
  describeRefresh,
  loadRowDigests,
  refreshRowDigests,
} from "@/lib/domain/data/server/digests";
import { PROVIDER_CATALOG } from "@/lib/domain/ai/providers/catalog";
import { getUserSettings } from "@/lib/features/settings";
import { buildDataSchemaDigest } from "@/lib/domain/data/server/digest";
import {
  createRelationTargetCache,
  resolveRelationCell,
  writeRelationLinks,
} from "@/lib/domain/data/server/relation-cells";
import { NEW_TABLE_REF_PREFIX } from "@/lib/domain/data/server/linked-schema";
import { STATUS_GROUPS } from "@/lib/domain/data/types";
import {
  proposedColumn,
  checkProposedColumn,
  serialiseProposedColumn,
  planColumnAdds,
  relationTargetsToResolve,
  type ProposedColumn,
} from "@/lib/domain/data/column-adds";
import { planOptionAdds } from "@/lib/domain/data/column-edits";
import {
  createRows,
  softDeleteRows,
  writeCells,
  type CellWrite,
} from "@/lib/domain/data/server/mutations";
import { readAiPolicy, type AiDeletePolicy } from "@/lib/domain/data/ai-policy";
import type { RowDrafter } from "@/lib/domain/data/authorship";
import { splitRowsByAuthorship } from "@/lib/domain/data/server/authorship";
import { publishEvent } from "@/lib/domain/notifications/service";
import { ensureLedgersForMasterRows } from "@/lib/domain/ai/quests";
import {
  cellToText,
  deriveRowTitle,
  operatorsForType,
  resolveColumnDefault,
  type CellValue,
  type DataColumn,
  type DataTable,
  type DataRow,
  type DataView,
  type FilterCondition,
  type FilterOperator,
  planColumnChanges,
} from "@/lib/domain/data";
import type { ToolExecuteContext } from "./types";
import { summarizeRejections } from "@/lib/domain/data/cells";
import { findLedgerHit } from "@/lib/domain/ai/scribe/ledger";
import {
  describeDirectness,
  shouldLandDirectly,
  type DirectnessVerdict,
} from "@/lib/domain/ai/scribe/directness";
import { getContentWriteReceiptEnvelope } from "@/lib/domain/ai/content-write-receipts.server";
import {
  BULK_READ_DEFAULT_TOKENS,
  effectiveBulkReadThreshold,
} from "@/lib/features/settings/validation";


const DEFAULT_LIMIT = 100;
/** The token budget is the governor; the page is a safety rail (plan D1 scale). */
const MAX_LIMIT = 1000;
/** Cells in the index tier and in "all" clip here; named columns come whole. */
const BULK_CLIP_CHARS = 120;
/** Index-tier relation rendering: one short linked title, then "+N more". */
const INDEX_RELATION_RENDER = { maxLinkedTitles: 1, linkedTitleClip: 40 } as const;
/** Default threshold when the user has not set one (plan D3; 25k since 2026-09-30). */
export const DEFAULT_BULK_READ_THRESHOLD = BULK_READ_DEFAULT_TOKENS;
/**
 * Bulk reads up to this many tokens need no approval inside a charter turn
 * (the attachment is the consent). Above it the user's threshold applies.
 */
export const CHARTER_RUN_READ_CEILING = 15_000;
/** Share of the executed model's window one read may take (plan §4.5). */
const BULK_READ_CEILING_SHARE = 0.1;
const BULK_READ_CEILING_FALLBACK = 20_000;

/** `columns` as the model sends it: array, "all", a JSON-array string, or a comma list. */
function parseColumnsArg(raw: unknown): "all" | string[] | undefined {
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.toLowerCase() === "all") return "all";
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      /* fall through to the comma split */
    }
  }
  return trimmed.split(",").map((s) => s.trim()).filter(Boolean);
}

function numberOf(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? Math.floor(n) : null;
}

export async function bulkReadThresholdFor(userId: string): Promise<number> {
  const settings = await getUserSettings(userId).catch(() => null);
  return effectiveBulkReadThreshold(settings?.ai?.bulkReadTokenThreshold);
}

export function bulkReadCeilingFor(modelId: string | undefined): number {
  if (!modelId) return BULK_READ_CEILING_FALLBACK;
  for (const provider of PROVIDER_CATALOG) {
    const model = provider.models.find((m) => m.id === modelId);
    if (model) return Math.max(1_000, Math.floor(model.contextWindow * BULK_READ_CEILING_SHARE));
  }
  return BULK_READ_CEILING_FALLBACK;
}
const INSERT_CAP = 25;
const CONFIRM_THRESHOLD = 10;

// ── Proposed-column schema ────────────────────────────────────────────────
//
// `proposedColumn`, `checkProposedColumn` and `serialiseProposedColumn` live
// in lib/domain/data/column-adds.ts (MCP-CHARTERS-AND-SCHEMA-PLAN §B3): ONE
// schema and ONE planner for every surface that adds columns, chat and MCP.
// `ai:drift:check` gate6 fails if a literal column-type list comes back here.

/**
 * Resolve a relation target for a proposal, or return the refusal the model
 * should read. Done at PROPOSE time so a target typo costs a tool result
 * instead of a failed Apply the user has to interpret.
 */
async function resolveRelationTarget(
  ctx: ToolExecuteContext,
  target: string
): Promise<{ id: string; title: string } | string> {
  const ref = target.trim();
  const node = await prisma.contentNode.findFirst({
    where: {
      ownerId: ctx.userId,
      contentType: "data",
      deletedAt: null,
      OR: [{ id: UUID_RE.test(ref) ? ref : undefined }, { title: ref }],
    },
    select: { id: true, title: true },
  });
  if (!node) {
    return `Relation target "${ref}" is not one of the user's databases. Use its exact title (describe_database or the mention capsule shows it), or propose the target table too.`;
  }
  return node;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;



/**
 * The refusal for a spec that draws both directions of one relation, or null
 * when it does not. A relation is two-sided already: proposing "A → B" mints
 * the mirrored column on B, so also proposing "B → A" asks for four columns
 * where two were meant.
 *
 * Mirrors the hard check in `applyLinkedSchema` (which protects every
 * caller); this copy exists so the MODEL is told at propose time, while it
 * can still fix the spec inside the same turn.
 */
function findReciprocalRelation(
  newSides: Array<{ key: string; label: string; columns: ProposedColumn[] }>,
  extendSides: Array<{ key: string; label: string; columns: ProposedColumn[] }>,
  newTitles: Set<string>,
  resolveExisting: (lowerTitle: string) => string | null
): string | null {
  const keyOf = (target: string): string | null => {
    const ref = target.trim();
    const bare = ref.startsWith(NEW_TABLE_REF_PREFIX)
      ? ref.slice(NEW_TABLE_REF_PREFIX.length)
      : ref;
    const lower = bare.toLowerCase();
    if (newTitles.has(lower)) return `new:${lower}`;
    return resolveExisting(lower);
  };

  const seen = new Map<string, { label: string; column: string }>();
  for (const side of [...newSides, ...extendSides]) {
    for (const column of side.columns) {
      if (column.type !== "relation" || !column.target) continue;
      const to = keyOf(column.target);
      // An unresolvable target is another check's job; a self-relation is
      // legitimate (a table pointing at its own rows).
      if (!to || to === side.key) continue;
      const mirror = seen.get(`${to}->${side.key}`);
      if (mirror) {
        return `"${side.label}" and "${mirror.label}" each propose a relation to the other ("${column.name.trim()}" and "${mirror.column}"). A relation is TWO-SIDED — creating one mints the mirrored column on the far table automatically. Keep only one of them, and set its backlinkName to what the other side should be called.`;
      }
      seen.set(`${side.key}->${to}`, {
        label: side.label,
        column: column.name.trim(),
      });
    }
  }
  return null;
}

export interface ProposalPlacement {
  /** Storage folder for the new node. */
  parentId: string | null;
  parentTitle: string | null;
  /**
   * The chat (or content) the new table should be REFERENCED under, when the
   * user's Target-output selection asks for that. Display parentage only —
   * the node still stores in `parentId`, and the user can drag it out.
   */
  ownerContentId: string | null;
  ownerTitle: string | null;
}

/**
 * Where a proposed table should live.
 *
 * The database tools used to read only `targetFolderId`, so a chat whose
 * Target output said "Under this chat" still got its tables as plain
 * siblings — the setting was visible, promised nesting, and was silently
 * ignored (owner report, prod 2026-09-13). They now honor the same
 * precedence the note tools do:
 *
 *   1. an explicitly chosen output FOLDER (plain node there);
 *   2. the output OWNER — nest as a reference under the chat/content;
 *   3. beside the active charter (no root scatter);
 *   4. the chat's target folder.
 *
 * A referenced table stores in its owner's folder, which keeps path and
 * cascade invariants intact and is exactly what the move route expects when
 * the user later drags it somewhere else.
 */
async function resolveProposalPlacement(
  ctx: ToolExecuteContext
): Promise<ProposalPlacement> {
  const empty: ProposalPlacement = {
    parentId: null,
    parentTitle: null,
    ownerContentId: null,
    ownerTitle: null,
  };

  // 1. An explicit folder choice outranks everything below it.
  if (ctx.outputParentOverride) {
    const folder = await prisma.contentNode.findFirst({
      where: { id: ctx.outputParentOverride, ownerId: ctx.userId, deletedAt: null },
      select: { id: true, title: true },
    });
    if (folder) {
      return { ...empty, parentId: folder.id, parentTitle: folder.title };
    }
  }

  // 2. Nest under the chat (or the content the chat is on).
  if (ctx.outputOwnerId) {
    const owner = await prisma.contentNode.findFirst({
      where: { id: ctx.outputOwnerId, ownerId: ctx.userId, deletedAt: null },
      select: { id: true, title: true, parentId: true },
    });
    if (owner) {
      const parent = owner.parentId
        ? await prisma.contentNode.findFirst({
            where: { id: owner.parentId, ownerId: ctx.userId, deletedAt: null },
            select: { id: true, title: true },
          })
        : null;
      return {
        parentId: parent?.id ?? null,
        parentTitle: parent?.title ?? null,
        ownerContentId: owner.id,
        ownerTitle: owner.title,
      };
    }
  }

  // 3/4. Charter folder, else the chat's target folder.
  let parentId: string | null = null;
  if (ctx.activeCharter) {
    const charterNode = await prisma.contentNode.findFirst({
      where: {
        id: ctx.activeCharter.contentId,
        ownerId: ctx.userId,
        deletedAt: null,
      },
      select: { id: true, parentId: true, contentType: true },
    });
    // A folder charter IS the charter's folder (same rule as the quest
    // ledgers in lib/domain/ai/quests.ts).
    parentId = charterNode
      ? charterNode.contentType === "folder"
        ? charterNode.id
        : charterNode.parentId
      : null;
  }
  if (!parentId && ctx.targetFolderId) parentId = ctx.targetFolderId;
  if (!parentId) return empty;
  const parent = await prisma.contentNode.findFirst({
    where: { id: parentId, ownerId: ctx.userId, deletedAt: null },
    select: { id: true, title: true },
  });
  return parent
    ? { ...empty, parentId: parent.id, parentTitle: parent.title }
    : empty;
}


/**
 * The preamble every row write shares: resolve the database reference,
 * clear jurisdiction, confirm write access, and refuse query-mode tables.
 * Extracted so update_row and update_rows cannot answer these four
 * questions differently.
 */
async function openForWrite(
  ctx: ToolExecuteContext,
  databaseId: string | undefined
): Promise<{ databaseId: string; table: DataTable } | { refusal: string }> {
  const dbRef = await resolveDatabaseRef(ctx, databaseId);
  if ("refusal" in dbRef) return { refusal: dbRef.refusal };
  const gate = await resolveJurisdiction(ctx, dbRef.id);
  if ("refusal" in gate) return { refusal: gate.refusal };
  if (!canWrite(gate.level)) {
    return { refusal: "You have read access here but not write — tell the user." };
  }
  if (gate.table.mode === "query") {
    return {
      refusal:
        "Query databases project existing notes — edit the note itself, not rows.",
    };
  }
  return { databaseId: dbRef.id, table: gate.table };
}

/** Cap on rows a single bulk update may touch. Mirrors INSERT_CAP. */
const UPDATE_ROW_CAP = 25;
/** Cap on rows a single delete may touch. Mirrors UPDATE_ROW_CAP. */
const DELETE_ROW_CAP = 25;

/**
 * The table's delete policy for `needsApproval`, which runs BEFORE execute
 * and cannot refuse — it can only decide whether to pause. Anything that
 * fails to resolve reads as "confirm": the card then shows a request the
 * user can reject, and execute reports the real problem if they approve.
 */
async function deletePolicyFor(
  ctx: ToolExecuteContext,
  databaseId: string | undefined
): Promise<AiDeletePolicy> {
  try {
    const dbRef = await resolveDatabaseRef(ctx, databaseId);
    if ("refusal" in dbRef) return "confirm";
    const payload = await prisma.dataPayload.findUnique({
      where: { contentId: dbRef.id },
      select: { aiPolicy: true },
    });
    return readAiPolicy(payload?.aiPolicy).delete;
  } catch {
    return "confirm";
  }
}

/**
 * True when EVERY named row is one an assistant drafted (chat or MCP —
 * lib/domain/data/authorship.ts), so the "confirm" policy has nothing to
 * ask about: the card exists to protect the user's rows, not the
 * assistant's own scratch. Anything unresolvable reads as false — the card
 * then shows, and execute reports the real problem.
 */
async function allRowsAiDrafted(
  ctx: ToolExecuteContext,
  databaseId: string | undefined,
  refs: string[] | undefined
): Promise<boolean> {
  try {
    const cleaned = (refs ?? []).map((r) => r.trim()).filter(Boolean);
    if (cleaned.length === 0) return false;
    const dbRef = await resolveDatabaseRef(ctx, databaseId);
    if ("refusal" in dbRef) return false;
    const resolved = await resolveRowRefs(dbRef.id, cleaned);
    if (resolved.some((r) => "refusal" in r)) return false;
    const ids = resolved.map((r) => (r as { id: string }).id);
    const split = await splitRowsByAuthorship(dbRef.id, ids);
    return split.userWritten.length === 0 && split.aiDrafted.length === ids.length;
  } catch {
    return false;
  }
}
/** Cells one row may change in a single update. */
const UPDATE_CELL_CAP = 10;

export interface RowUpdateInput {
  rowId: string;
  cells: Record<string, string | number | boolean | string[] | null>;
  expect?: Record<string, string | number | boolean | string[] | null>;
  /** Column names whose cells MERGE (union / token-append) instead of replace. */
  merge?: string[];
}

/**
 * Apply cell updates across ONE OR MANY rows.
 *
 * `update_row` and `update_rows` are the same operation at different arity,
 * so they are the same function — `update_row` passes an array of one. The
 * alternative was a second near-copy of relation resolution, stale-expect
 * handling, link writing and quest-ledger minting, which is precisely the
 * parallel-table pattern `ai:drift:check` exists to prevent.
 *
 * Atomicity is inherited, not added: `writeCells` is already all-or-nothing
 * across every CellWrite handed to it, and a CellWrite names its own row. A
 * twenty-row edit is therefore one transaction and one undo entry, which is
 * the real reason to prefer it over twenty calls — twenty calls are twenty
 * independently-failing writes the user must unpick by hand.
 *
 * Links stay last and per-row, matching single-row behaviour: a relation
 * cell REPLACES that column's links for its row, and links are only touched
 * once every cell write has landed.
 */
export async function applyRowUpdates(
  ctx: ToolExecuteContext,
  databaseId: string,
  table: DataTable,
  updates: RowUpdateInput[]
): Promise<string> {
  const live = table.columns.filter((c) => !c.deletedAt);
  const writes: CellWrite[] = [];
  const relationWrites: Array<{
    columnId: string;
    rowId: string;
    rowIds: string[];
  }> = [];
  const errors: string[] = [];
  const touchedRowIds: string[] = [];
  const rowLabel = new Map<string, string>();
  // P5: a coercion the normalizer applied is reported, never silent.
  const normalizations: string[] = [];

  for (const update of updates) {
    const entries = Object.entries(update.cells ?? {});
    if (entries.length === 0) {
      errors.push(`${update.rowId}: no cells given.`);
      continue;
    }
    if (entries.length > UPDATE_CELL_CAP) {
      errors.push(
        `${update.rowId}: at most ${UPDATE_CELL_CAP} cells per row — split it, or reconsider whether this is really one edit.`
      );
      continue;
    }

    // Handles (plan §4.3): the [ab12cd34] from a read resolves to the row;
    // an ambiguous or dead handle is a refusal, never a guess.
    const rowRef = await resolveRowRef(databaseId, update.rowId);
    if ("refusal" in rowRef) {
      errors.push(`${update.rowId}: ${rowRef.refusal}`);
      continue;
    }
    const rowId = rowRef.id;
    touchedRowIds.push(rowId);
    rowLabel.set(rowId, update.rowId);

    for (const [ref, raw] of entries) {
      const column = findColumn(live, ref);
      if (!column) {
        errors.push(`${update.rowId}: no column named "${ref}".`);
        continue;
      }
      if (column.type === "relation") {
        const resolved = await resolveRelationCell(
          column,
          raw === null || raw === "" ? [] : raw,
          ctx.userId
        );
        if ("error" in resolved) {
          errors.push(`${update.rowId}: ${resolved.error}`);
          continue;
        }
        relationWrites.push({
          columnId: column.id,
          rowId,
          rowIds: resolved.rowIds,
        });
        continue;
      }
      const blocked = writeBlockReason(column);
      if (blocked) {
        errors.push(`${update.rowId}: ${blocked}`);
        continue;
      }
      // null / "" = clear (empty-is-absent, plan B8c): the key is deleted,
      // exactly what the grid does.
      const value =
        raw === null || raw === ""
          ? undefined
          : normalizeCellInput(column, raw);
      if (typeof raw === "string" && Array.isArray(value)) {
        normalizations.push(
          `${column.name} wrapped as a ${value.length === 1 ? "one-item" : `${value.length}-item`} list`,
        );
      }
      const write: CellWrite = { rowId, columnKey: column.key, value };
      // Merge (owner scenario 2026-09-21): an alias/keyword column must
      // ACCUMULATE — "GTM" + "Revenue Ops" → "GTM, Revenue Ops" — without a
      // read step and without a second writer racing the first.
      if (update.merge?.some((n) => n.trim().toLowerCase() === ref.trim().toLowerCase() || n.trim().toLowerCase() === column.name.toLowerCase())) {
        if (value === undefined) {
          errors.push(`${update.rowId}: "${column.name}" is listed in merge but its value is empty — nothing to merge.`);
          continue;
        }
        write.merge = true;
      }
      if (update.expect && ref in update.expect) {
        const rawExpect = update.expect[ref];
        write.expect = (
          rawExpect === null || rawExpect === ""
            ? undefined
            : normalizeCellInput(column, rawExpect)
        ) as CellWrite["expect"];
        write.hasExpectation = true;
      }
      writes.push(write);
    }
  }

  if (errors.length > 0) {
    return `Nothing updated — fix these first:\n${errors.join("\n")}\nColumns here: ${live
      .map((c) => c.name)
      .join(", ")}.`;
  }

  const result = await writeCells(databaseId, live, writes);
  const stale = result.results.filter((r) => r.status === "stale");
  if (stale.length > 0) {
    const details = stale
      .map((s) => {
        const col = live.find((c) => c.key === s.columnKey);
        const current = col
          ? cellToText(col, s.current) || "(empty)"
          : String(s.current ?? "(empty)");
        const who = rowLabel.get(s.rowId) ?? s.rowId;
        return `${who}: ${col?.name ?? s.columnKey} is now: ${current}`;
      })
      .join("; ");
    return `Not updated — ${stale.length === 1 ? "a row" : `${stale.length} rows`} changed since you read ${updates.length === 1 ? "it" : "them"} (${details}). Nothing changed (all-or-nothing) — re-query and retry with fresh expect values, or ask the user which value should win.`;
  }
  const failed = result.results.filter((r) => r.status === "error");
  if (failed.length > 0) {
    return `Not updated — validation rejected (nothing changed, all-or-nothing):\n${summarizeRejections(failed.map((f) => f.message))}`;
  }

  // Links last, and only once every cell write succeeded.
  let added = 0;
  let removed = 0;
  for (const link of relationWrites) {
    const delta = await writeRelationLinks(
      link.columnId,
      link.rowId,
      link.rowIds
    );
    added += delta.added;
    removed += delta.removed;
  }

  // Hard rule (quests): naming a master-ledger row makes it a quest.
  const questLedgers = await ensureLedgersForMasterRows(
    ctx.userId,
    databaseId,
    touchedRowIds
  ).catch(() => 0);

  const rowCount = touchedRowIds.length;
  const cellPart =
    writes.length > 0
      ? `Updated ${writes.length} cell${writes.length === 1 ? "" : "s"} across ${rowCount} row${rowCount === 1 ? "" : "s"}.`
      : `Updated ${rowCount} row${rowCount === 1 ? "" : "s"}.`;
  const linkPart =
    added > 0 || removed > 0
      ? ` Links: ${added} added, ${removed} removed.`
      : "";
  const questPart =
    questLedgers > 0
      ? ` ${questLedgers} row${questLedgers === 1 ? " is a quest" : "s are quests"} now — quest ledgers were minted under the charter.`
      : "";
  const normalizedPart =
    normalizations.length > 0 ? ` (normalized: ${normalizations.join("; ")})` : "";
  return `${cellPart}${normalizedPart}${linkPart}${questPart} The user sees the change in the grid and can undo it there.`;
}

/**
 * Append rows to a table — ONE write path for chat's `insert_rows` and the
 * MCP server's `garden_insert_rows` (MCP-DATABASE-REACH-PLAN §2.3). Every
 * cell is translated and validated before anything is created, relation
 * cells are linked after the rows exist, and master-ledger rows mint their
 * quest ledgers. Returns the prose receipt chat shows; callers that need
 * structure parse the leading "Inserted N" line.
 */
/**
 * Scribe directness (SCRIBE-PLAN P3, D5): decides whether a landing on this
 * database may run without an approval card. Inputs are harness-known —
 * the ledger's newest verdict for this intent → target, the target's capsule
 * coverage (`AgenticMetadata`), and a dry check that every named column
 * exists and is writable. Model confidence never enters.
 */
export async function scribeDirectnessFor(
  ctx: ToolExecuteContext,
  databaseId: string,
  table: DataTable,
  keysPerRow: string[][],
): Promise<DirectnessVerdict> {
  const scribe = ctx.scribe;
  if (!scribe) return { direct: true };
  const hit = findLedgerHit(scribe.ledger, scribe.intentText);
  const ledgerLanded =
    !!hit && hit.status === "landed" && hit.targetId === databaseId;
  const am = await prisma.agenticMetadata.findUnique({
    where: { nodeId: databaseId },
    select: { contextDirty: true, generatedAt: true },
  });
  const coverage = !am?.generatedAt ? "none" : am.contextDirty ? "stale" : "fresh";
  const live = table.columns.filter((c) => !c.deletedAt);
  const dryRunClean = keysPerRow.every((keys) =>
    keys.every((k) => {
      const col = findColumn(live, k);
      return !!col && col.type !== "relation" && !writeBlockReason(col);
    }),
  );
  return shouldLandDirectly({ ledgerLanded, coverage, dryRunClean });
}

/** Tool-level `needsApproval` for a Scribe landing; non-Scribe turns never pause here. */
async function scribeLandingNeedsApproval(
  ctx: ToolExecuteContext,
  databaseId: string | undefined,
  keysPerRow: string[][],
): Promise<boolean> {
  if (!ctx.scribe) return false;
  const gate = await openForWrite(ctx, databaseId);
  // Unresolvable → ask; execute then refuses with the real reason.
  if ("refusal" in gate) return true;
  const verdict = await scribeDirectnessFor(ctx, gate.databaseId, gate.table, keysPerRow);
  return !verdict.direct;
}

/** The `__rowWrites` receipt a Scribe landing attaches (SCRIBE-PLAN §5). */
export const ROW_WRITES_KEY = "__rowWrites";

export async function applyRowInserts(
  ctx: ToolExecuteContext,
  databaseId: string,
  table: DataTable,
  rows: Array<Record<string, unknown>>,
  dedupeBy: string | undefined,
  /**
   * Who is drafting: chat passes its conversation, the MCP its token. The
   * stamp is what later lets the same assistant delete these rows without
   * asking (lib/domain/data/authorship.ts). Null = unstamped, user-written.
   */
  drafter: RowDrafter | null = null,
  /** Out-param: the ids of the rows this call created (Scribe's Undo receipt). */
  sink?: { rowIds: string[] }
): Promise<string> {
  const live = table.columns.filter((c) => !c.deletedAt);

  // Dedupe against existing values of one column (co-browse
  // idempotency). Design scale (plan D1) makes a full scan fine.
  const seen = new Set<string>();
  let dedupeColumn: DataColumn | undefined;
  if (dedupeBy) {
    dedupeColumn = findColumn(live, dedupeBy);
    if (!dedupeColumn) {
      // Name the choices (prod 36237eb8: a bare refusal cost a
      // guessed retry — "Name" was "Gap Name"). Nothing inserted.
      return `Nothing inserted — no column named "${dedupeBy}" to dedupe by. Columns here: ${live.map((c) => c.name).join(", ")}.`;
    }
    const existing = await prisma.dataRow.findMany({
      where: { tableId: databaseId, deletedAt: null },
      select: { data: true },
    });
    for (const r of existing) {
      const v = ((r.data ?? {}) as Record<string, unknown>)[
        dedupeColumn.key
      ];
      if (typeof v === "string" && v) seen.add(v.trim().toLowerCase());
    }
  }

  // Translate + validate every row BEFORE creating anything, so a
  // bad batch fails whole instead of half-landing.
  const prepared: Array<Record<string, unknown>> = [];
  // Relation cells are resolved per row but written AFTER the row
  // exists — a link needs both ends (plan P4).
  const preparedLinks: Array<
    Array<{ columnId: string; rowIds: string[] }>
  > = [];
  const skipped: string[] = [];
  const errors: string[] = [];
  // One read per target table for the whole batch, not per cell.
  const relationCache = createRelationTargetCache();
  for (let i = 0; i < rows.length; i++) {
    const rowInput = rows[i];
    const cells: Record<string, unknown> = {};
    const links: Array<{ columnId: string; rowIds: string[] }> = [];
    for (const [ref, raw] of Object.entries(rowInput)) {
      const column = findColumn(live, ref);
      if (!column) {
        errors.push(`Row ${i + 1}: no column named "${ref}".`);
        continue;
      }
      if (column.type === "relation") {
        const resolved = await resolveRelationCell(
          column,
          raw,
          ctx.userId,
          relationCache
        );
        if ("error" in resolved) {
          errors.push(`Row ${i + 1}: ${resolved.error}`);
          continue;
        }
        if (resolved.rowIds.length > 0) {
          links.push({ columnId: column.id, rowIds: resolved.rowIds });
        }
        continue;
      }
      const blocked = writeBlockReason(column);
      if (blocked) {
        errors.push(`Row ${i + 1}: ${blocked}`);
        continue;
      }
      cells[column.key] = normalizeCellInput(column, raw);
    }
    if (dedupeColumn) {
      const v = cells[dedupeColumn.key];
      if (
        typeof v === "string" &&
        seen.has(v.trim().toLowerCase())
      ) {
        skipped.push(
          `Row ${i + 1} (${String(v).slice(0, 60)}) — already present`
        );
        continue;
      }
      if (typeof v === "string" && v) seen.add(v.trim().toLowerCase());
    }
    prepared.push(cells);
    preparedLinks.push(links);
  }
  if (errors.length > 0) {
    return `Nothing inserted — fix these first:\n${errors.join("\n")}\nColumns here: ${live.map((c) => c.name).join(", ")}.`;
  }
  if (prepared.length === 0) {
    return `Nothing to insert — all ${rows.length} rows were duplicates by ${dedupeColumn?.name}.${skipped.length ? `\nSkipped:\n${skipped.join("\n")}` : ""}`;
  }

  const rowIds: string[] = await createRows(
    databaseId,
    live,
    prepared.length,
    ctx.userId,
    null,
    drafter
  );
  if (sink) sink.rowIds = rowIds;
  const writes: CellWrite[] = [];
  rowIds.forEach((rowId, i) => {
    for (const [key, value] of Object.entries(prepared[i])) {
      writes.push({ rowId, columnKey: key, value });
    }
  });
  const result = await writeCells(databaseId, live, writes);
  const failed = result.results.filter((r) => r.status === "error");

  // Links last: the rows they point FROM had to exist first.
  let linksWritten = 0;
  for (const [i, rowId] of rowIds.entries()) {
    for (const link of preparedLinks[i] ?? []) {
      const { added } = await writeRelationLinks(
        link.columnId,
        rowId,
        link.rowIds
      );
      linksWritten += added;
    }
  }
  // Hard rule (quests): named rows inserted into a charter's master
  // ledger are quests the moment they exist — each gets its ledger.
  const questLedgers = await ensureLedgersForMasterRows(
    ctx.userId,
    databaseId,
    rowIds,
  ).catch(() => 0);

  const parts = [
    `Inserted ${rowIds.length} row${rowIds.length === 1 ? "" : "s"}${
      linksWritten > 0
        ? ` and ${linksWritten} link${linksWritten === 1 ? "" : "s"}`
        : ""
    }.`,
  ];
  if (questLedgers > 0) {
    parts.push(
      `${questLedgers} quest ledger${questLedgers === 1 ? "" : "s"} minted under the charter — these rows are quests now; a run proposed with that quest name continues them.`,
    );
  }
  // Column defaults (PR #325) fill the cells a row left out, so "left out"
  // no longer means "empty". Report what the rows ACTUALLY hold, read back
  // from the database — a model told nothing would describe those cells as
  // blank, or write over a default the user chose.
  const defaulted = live.filter((c) => resolveColumnDefault(c) !== null);
  if (defaulted.length > 0) {
    const stored = await prisma.dataRow.findMany({
      where: { id: { in: rowIds } },
      select: { id: true, data: true },
    });
    const dataById = new Map(
      stored.map((r) => [r.id, (r.data ?? {}) as Record<string, CellValue>])
    );
    const notes: string[] = [];
    for (const column of defaulted) {
      const shown = new Set<string>();
      let count = 0;
      rowIds.forEach((rowId, i) => {
        if (column.key in (prepared[i] ?? {})) return; // the row sent its own value
        const value = dataById.get(rowId)?.[column.key];
        if (value === undefined) return;
        count += 1;
        shown.add(cellToText(column, value) || String(value));
      });
      if (count > 0) {
        notes.push(
          `${column.name} → ${[...shown].join(" / ")}${rowIds.length > 1 ? ` (${count} row${count === 1 ? "" : "s"})` : ""}`
        );
      }
    }
    if (notes.length > 0) {
      parts.push(
        `Columns left out started at their defaults: ${notes.join("; ")}. Change them with update_rows if they should differ.`
      );
    }
  }
  if (skipped.length > 0) {
    parts.push(`Skipped ${skipped.length} duplicate${skipped.length === 1 ? "" : "s"}:\n${skipped.join("\n")}`);
  }
  if (failed.length > 0) {
    parts.push(
      `${failed.length} cell${failed.length === 1 ? "" : "s"} rejected by validation (rows created anyway; those cells hold their column's default if it has one, otherwise nothing) — fix with update_rows:\n${summarizeRejections(failed.map((f) => f.message))}`
    );
  }
  parts.push(
    "The user can review them in the database grid and delete or edit any of them."
  );
  return parts.join("\n");
}

export function createDataTools(ctx: ToolExecuteContext) {
  return {
    describe_database: tool({
      description:
        "PROFILE a reachable database: per column, the fill rate, value counts or ranges, and the token cost of reading it across the table; then three sample rows and AI-digest coverage (~700 tokens). The schema itself (columns, types, options, relations) is ALREADY in your context for every mentioned or open database — do NOT call this to confirm column names or relations; query_database's results also show them. Call it only when deciding which columns are worth a bulk read, or to check digest coverage.",
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
      }),
      execute: async ({ databaseId }) => {
        try {
          const dbRef = await resolveDatabaseRef(ctx, databaseId);
          if ("refusal" in dbRef) return dbRef.refusal;
          const gate = await resolveJurisdiction(ctx, dbRef.id);
          if ("refusal" in gate) return gate.refusal;
          const digest = await buildDataSchemaDigest(dbRef.id, {
            profile: true,
            viewerId: ctx.userId,
          });
          const body = digest ?? "This database has no schema yet.";
          // Scribe (SCRIBE-PLAN P12): the harness writes the link the model
          // must use when it names this database.
          return ctx.scribe
            ? `→ @[${gate.table.title}](${dbRef.id})\n${body}`
            : body;
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:describe_caught",
            summary: "describe_database failed",
            error,
          });
          return "Describing the database failed with an internal error — continue without it and tell the user.";
        }
      },
    }),

    query_database: tool({
      description:
        "Read rows from a reachable database, filtered and sorted SERVER-SIDE. Default result = the INDEX TIER: every matching row as `[handle] Title · short cells` (~30 tokens a row; no long text, no mirrored backlinks). The index tier ALREADY includes every select, status, number, date, url and RELATION column (linked titles with handles) — do not name columns to get those; name columns only for long text you need in full, or pass `columns: \"all\"` for every column clipped at 120 chars. Narrow before you widen: `search` (any text in the row), `filters`, `rowIds` (the [handles] from an earlier read), `groupBy` (counts only, ~50 tokens). The mention capsule already lists the columns; call describe_database only for profiles, samples, or digest coverage. REACHABLE means the open or mentioned databases AND every database they link to through a relation column — if a column reads `relation \u2192 Experiences`, you can query Experiences by name right now; never ask the user to @-mention a table this one already links to. Results are sized in tokens against the user's threshold; over it you get the index tier plus the exact price of the full read and how to ask for it (`budget` — the user is asked to approve above their threshold). `lifetime` says how long the rows stay in context: \"turn\" (default) folds at the next user message; \"run\" keeps them for every item of an iteration you are about to propose or are inside (pin the INDEX with digests, not narratives); \"chat\" only when the user asked to keep the table at hand. A pin costs its size on every later turn — if you cannot name the future step that needs the rows, use \"turn\". Filter ops by type: text-likes take is/isNot/contains/notContains/startsWith; numbers and dates is/gt/gte/lt/lte; select/status is/isNot (option label or id); multiSelect/relation-likes hasAny/hasAll/hasNone; every column isEmpty/isNotEmpty. Sorted queries return the top rows (no cursor); unsorted queries return a cursor.",
      // Deliberately LENIENT schema (owner failure report, 2026-08-28): a
      // strict shape fails the whole call before execute with an opaque
      // validation error the model can't learn from. Validation lives in
      // execute, where every miss returns a teaching message instead.
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
        filters: z
          .union([
            z.array(z.record(z.string(), z.unknown())),
            // A single condition object (weak models skip the array).
            z.record(z.string(), z.unknown()),
          ])
          .optional()
          .describe(
            'ANDed conditions: [{column, op, value?}] — value omitted for isEmpty/isNotEmpty; option labels ok for select-likes'
          ),
        search: z
          .string()
          .optional()
          .describe("Text to find anywhere in a row (case-insensitive); ANDed with filters"),
        rowIds: z
          .array(z.string())
          .optional()
          .describe("Exactly these rows — [handles] or ids from an earlier result"),
        sortBy: z.string().optional().describe("Column name to sort by"),
        sortDirection: z.string().optional().describe("asc or desc"),
        columns: z
          .union([z.array(z.string()), z.string()])
          .optional()
          .describe(
            'Column names to return in full, or "all" (every column, clipped). Default: the index tier'
          ),
        relations: z
          .string()
          .optional()
          .describe('How relation cells render: "titles" (default, up to 3 as Title [handle]), "handles", or "counts"'),
        groupBy: z
          .string()
          .optional()
          .describe("Count rows per value of this select/status/checkbox/multiSelect/relation column — no rows returned"),
        limit: z
          .union([z.number(), z.string()])
          .optional()
          .describe("Rows per page, default 100, max 1000 — the token budget is the real ceiling"),
        budget: z
          .union([z.number(), z.string()])
          .optional()
          .describe("Token budget for this read; above the user's threshold the user is asked to approve"),
        lifetime: z
          .string()
          .optional()
          .describe('"turn" (default) · "run" (for an iteration) · "chat" (only when the user asked)'),
        digests: z
          .union([z.boolean(), z.string()])
          .optional()
          .describe("Append each row's one-line AI digest (tables with digests on); stale ones are omitted and counted"),
        cursorSortKey: z.string().optional(),
        cursorId: z
          .string()
          .optional()
          .describe("Continue from a previous result's cursor"),
      }),
      // The approval card carries the number because it is in the input:
      // the model quotes the price the previous call gave it, and the user
      // approves that figure (plan §4.1). Reads under the threshold never
      // pause.
      needsApproval: async (input) => {
        const budget = numberOf(input.budget);
        if (budget === null) return false;
        // A charter run's attachment is consent for its evidence reads (§9,
        // prod 62ac2b76 2026-09-29: five approval clicks for 9–11k-token
        // reads of Experiences/Sources/Claims, each one splitting the turn
        // and shrinking what was left of its cap). Under the charter
        // ceiling no prompt; a genuinely large read still asks.
        if (ctx.activeCharter && budget <= CHARTER_RUN_READ_CEILING) return false;
        return budget > (await bulkReadThresholdFor(ctx.userId));
      },
      execute: async (input) => {
        try {
          const dbRef = await resolveDatabaseRef(ctx, input.databaseId);
          if ("refusal" in dbRef) return dbRef.refusal;
          const gate = await resolveJurisdiction(ctx, dbRef.id);
          if ("refusal" in gate) return gate.refusal;
          const databaseId = dbRef.id;
          const { table } = gate;
          const live = table.columns.filter((c) => !c.deletedAt);
          const columnNames = () => live.map((c) => c.name).join(", ");

          // Compile the model's flat conditions through the ONE filter
          // compiler (plan Phase 2) — no third implementation. Key aliases
          // tolerated (column/field/name, op/operator) — weak models mix
          // them, and a naming slip shouldn't cost a turn.
          const conditions: FilterCondition[] = [];
          const filterList = Array.isArray(input.filters)
            ? input.filters
            : input.filters
              ? [input.filters]
              : [];
          for (const raw of filterList) {
            const f = raw as Record<string, unknown>;
            const columnRef = [f.column, f.field, f.name].find(
              (v): v is string => typeof v === "string"
            );
            const opRef = [f.op, f.operator].find(
              (v): v is string => typeof v === "string"
            );
            if (!columnRef || !opRef) {
              return 'Each filter needs {column, op} (value optional). Example: {"column": "Status", "op": "is", "value": "Done"}.';
            }
            const value = f.value === null ? undefined : f.value;
            const column = findColumn(live, columnRef);
            if (!column) {
              return `No column named "${columnRef}" here. Columns: ${columnNames()}.`;
            }
            const allowed = operatorsForType(column.type);
            if (!allowed.includes(opRef as FilterOperator)) {
              return `Operator "${opRef}" does not apply to ${column.name} (${column.type}). Allowed: ${allowed.join(", ")}.`;
            }
            conditions.push({
              columnId: column.id,
              operator: opRef as FilterOperator,
              value: translateOptionValue(column, value) as CellValue,
            });
          }

          let sorts: DataView["sorts"] = [];
          if (input.sortBy) {
            const column = findColumn(live, input.sortBy);
            if (!column) return `No column named "${input.sortBy}" here. Columns: ${columnNames()}.`;
            sorts = [
              {
                columnId: column.id,
                direction: input.sortDirection?.toLowerCase().startsWith("desc")
                  ? "desc"
                  : "asc",
              },
            ];
          }

          // Column selection (plan §4.1): index tier by default, named
          // columns in full, "all" clipped.
          // Lenient (prod smoke 2026-09-15, DeepSeek): the model passed
          // columns as a JSON-array STRING, then as a comma list — two
          // wasted calls. Accept both, like the filter aliases.
          const columnsArg = parseColumnsArg(input.columns);
          let selection: "index" | "all" | "named" = "index";
          let shown: DataColumn[];
          const fullColumns = new Set<string>();
          if (columnsArg === "all") {
            selection = "all";
            shown = allBulkColumns(live);
          } else if (Array.isArray(columnsArg) && columnsArg.length > 0) {
            selection = "named";
            const unknown: string[] = [];
            shown = [];
            for (const ref of columnsArg) {
              const c = findColumn(live, ref);
              if (!c) unknown.push(ref);
              else if (!shown.includes(c)) {
                shown.push(c);
                fullColumns.add(c.id);
              }
            }
            if (unknown.length > 0) {
              return `No column named ${unknown.map((u) => `"${u}"`).join(", ")} here. Columns: ${columnNames()}.`;
            }
          } else {
            shown = indexTierColumns(live);
          }

          const relationsArg = (input.relations ?? "titles").trim().toLowerCase();
          if (!["titles", "handles", "counts"].includes(relationsArg)) {
            return 'relations must be "titles", "handles", or "counts".';
          }
          const render: RenderOptions = {
            relations: relationsArg as RelationMode,
            clipChars: BULK_CLIP_CHARS,
            fullColumns,
            // Index tier: ONE linked title (clipped to 40) plus "+N more"
            // per cell — measured on the claims table 2026-09-15: two full
            // titles cost 83 tokens/row, one short title 65, handles 43.
            ...(selection === "index" ? INDEX_RELATION_RENDER : {}),
          };

          // Row handles (plan §4.3): resolve before loading so a bad
          // handle is a teaching refusal, not an empty page.
          let rowIds: string[] | undefined;
          if (input.rowIds && input.rowIds.length > 0) {
            const resolved = await resolveRowRefs(databaseId, input.rowIds);
            const refusals = resolved.filter(
              (r): r is { refusal: string } => "refusal" in r
            );
            if (refusals.length > 0) {
              return `Nothing read — fix these row references first:\n${refusals.map((r) => r.refusal).join("\n")}`;
            }
            rowIds = resolved.map((r) => (r as { id: string }).id);
          }

          // Synthetic view: loadRowPage reads only filters/sorts from it.
          const view = {
            filters: { op: "and", children: conditions },
            sorts,
          } as unknown as DataView;

          const requestedLimit = numberOf(input.limit);
          const limit = Math.min(
            Math.max(requestedLimit ?? DEFAULT_LIMIT, 1),
            MAX_LIMIT
          );

          // Group-by (plan §4.1): counts over every matching row, no rows.
          if (input.groupBy) {
            const column = findColumn(live, input.groupBy);
            if (!column) return `No column named "${input.groupBy}" here. Columns: ${columnNames()}.`;
            if (!GROUPABLE_TYPES.has(column.type)) {
              return `groupBy needs a select, status, checkbox, multiSelect, relation, or person column — ${column.name} is ${column.type}.`;
            }
            const all = await loadRowPage({
              tableId: databaseId,
              view,
              columns: live,
              cursor: null,
              limit: MAX_LIMIT,
              viewerId: ctx.userId,
              search: input.search,
              rowIds,
            });
            const line = groupCountsLine(all.rows, column);
            const header = readHeaderLine({
              table: table.title,
              rows: all.rows.length,
              total: all.total,
              columns: 1,
              tokens: estimateTokens(line),
              lifetime: "turn",
              mode: "groupBy",
            });
            const capNote =
              all.total > all.rows.length
                ? `\n[Counted the first ${all.rows.length} of ${all.total} rows — narrow with filters for exact counts.]`
                : "";
            return `${header}\n${line}${capNote}`;
          }

          const page = await loadRowPage({
            tableId: databaseId,
            view,
            columns: live,
            cursor:
              input.cursorSortKey && input.cursorId
                ? { sortKey: input.cursorSortKey, id: input.cursorId }
                : null,
            limit,
            viewerId: ctx.userId,
            search: input.search,
            rowIds,
          });
          // rowIds: keep the order the model gave.
          const rows = rowIds
            ? rowIds
                .map((id) => page.rows.find((r) => r.id === id))
                .filter((r): r is DataRow => !!r)
            : page.rows;

          // Lifetime (plan §4.6a): the harness decides what it can. A
          // charter-linked table during a charter chat is the rubric —
          // `run` unless the model explicitly said `turn` (following the
          // charter's own instruction). Everything else is as requested,
          // defaulting to `turn`.
          const requestedLifetime = (input.lifetime ?? "").trim().toLowerCase();
          const validLifetime = READ_LIFETIMES.includes(requestedLifetime as ReadLifetime)
            ? (requestedLifetime as ReadLifetime)
            : null;
          let lifetime: ReadLifetime = validLifetime ?? "turn";
          let lifetimeOrigin: "charter" | "requested" | "default" = validLifetime
            ? "requested"
            : "default";
          // Charter-NAMED tables count as charter-linked here too (§9): the
          // evidence library the charter's Inputs list names is read once
          // per RUN and carried across jobs and continuations, not
          // re-read every turn (prod 62ac2b76: its read was `turn`, folded
          // at "continue", read again).
          if (
            ctx.activeCharter &&
            validLifetime !== "turn" &&
            ((await charterRegistryAuthorizes(ctx, databaseId)) ||
              (await charterReferencedTableIds(ctx)).includes(databaseId))
          ) {
            lifetime = validLifetime === "chat" ? "chat" : "run";
            lifetimeOrigin = validLifetime === "chat" ? "requested" : "charter";
          }

          // Budget (plan §4.1): tokens, not chars. Threshold from the
          // user's settings; ceiling from the executed model's window.
          const threshold = await bulkReadThresholdFor(ctx.userId);
          const ceiling = bulkReadCeilingFor(ctx.executedModel?.modelId);
          const requestedBudget = numberOf(input.budget);
          if (requestedBudget !== null && requestedBudget > ceiling) {
            return `budget ${requestedBudget.toLocaleString("en-US")} exceeds this model's ceiling of ${ceiling.toLocaleString("en-US")} tokens for one read. Narrow the read (columns, filters, search, rowIds) or ask for at most ${ceiling.toLocaleString("en-US")}.`;
          }
          const budget = Math.min(requestedBudget ?? threshold, ceiling);
          const approved = requestedBudget !== null && requestedBudget > threshold;

          // P8: `columns: "all"` is a preview only when nothing says the
          // caller wants the cells whole. A budget or rowIds says exactly
          // that (prod 2026-09-27: a one-row "all" read with budget 5000
          // came back at ~377 tokens, every long cell clipped, and cost a
          // second call). The over-budget ladder below still clips a read
          // that does not fit.
          if (selection === "all" && (rowIds || requestedBudget !== null)) {
            for (const c of shown) fullColumns.add(c.id);
          }

          const footers: string[] = [];
          // P9: zero rows teach the column instead of ending the thought.
          // The model guessed `Interest Level is 0` on a 6–9 column and got
          // a bare header back; the second call was a sort it could have
          // made first had the range been in front of it. Only on the empty
          // path, over a bounded unfiltered sample.
          const searchTerm = typeof input.search === "string" ? input.search.trim() : "";
          if (rows.length === 0 && (conditions.length > 0 || searchTerm)) {
            try {
              const sample = await loadRowPage({
                tableId: databaseId,
                view: { filters: { op: "and", children: [] }, sorts: [] } as unknown as DataView,
                columns: live,
                cursor: null,
                limit: MAX_LIMIT,
                viewerId: ctx.userId,
              });
              const lines: string[] = [];
              // A search miss teaches the table's size (prod ecf1d0e5,
              // 2026-09-28: `search: "ticketing"` on a one-row table came
              // back as a bare header; the next call re-read the table).
              if (searchTerm) {
                lines.push(
                  `search "${searchTerm}" matched no row (the table holds ${sample.total} row${sample.total === 1 ? "" : "s"}${sample.total > 0 && sample.total <= 3 ? `: ${sample.rows.map((r) => deriveRowTitle(live, r.data) || "Untitled").join(", ")}` : ""})`,
                );
              }
              const seenCols = new Set<string>();
              for (const cond of conditions) {
                const column = live.find((c) => c.id === cond.columnId);
                if (!column || seenCols.has(column.id)) continue;
                seenCols.add(column.id);
                const profile = columnProfile(sample.rows, column);
                if (profile.min !== undefined && profile.filled > 0) {
                  lines.push(
                    `${column.name} holds ${profile.min} … ${profile.max} (${profile.filled} of ${profile.total} rows filled${sample.total > sample.rows.length ? ", sampled" : ""})`,
                  );
                } else if (profile.counts && profile.counts.length > 0) {
                  lines.push(
                    `${column.name} values with rows: ${profile.counts.map(([l, n]) => `${l} (${n})`).join(", ")}`,
                  );
                } else if (profile.filled === 0) {
                  lines.push(`${column.name} is empty in every row`);
                }
              }
              if (lines.length > 0) {
                footers.push(`[0 rows matched. ${lines.join(" · ")}. Adjust the filter to these values, or sort by the column instead.]`);
              }
            } catch {
              // Teaching footer only — never fails the read.
            }
          }
          // Named columns: say what else is here, so the model never
          // spends a describe_database call re-learning names it could
          // have read off the capsule (prod smoke 2026-09-15: one filtered
          // read, then describe, then the same read again for Experience).
          if (selection === "named") {
            const others = live
              .filter((c) => !shown.includes(c) && !c.isPrimary)
              .map((c) => `${c.name} (${c.type})`);
            if (others.length > 0) footers.push(`Other columns here: ${others.join(", ")}.`);
          }
          if (page.nextCursor && !rowIds) {
            footers.push(
              `More rows: pass cursorSortKey="${page.nextCursor.sortKey}" cursorId="${page.nextCursor.id}".`
            );
          } else if (sorts.length > 0 && page.total > rows.length) {
            footers.push(
              "[Sorted queries return the top rows only — tighten filters to see the rest.]"
            );
          }

          // AI digests (plan §5.4): on-access refresh within a small time
          // budget, then append fresh digests; stale/missing are counted.
          let suffixByRow: Map<string, string> | undefined;
          const digestFooters: string[] = [];
          const wantDigests =
            input.digests === true ||
            (typeof input.digests === "string" && /^(true|yes|1)$/i.test(input.digests));
          if (wantDigests) {
            if (!table.rowDigests) {
              digestFooters.push(
                "[AI digests are off for this table — the owner can turn them on in the schema rail.]"
              );
            } else {
              const refresh = await refreshRowDigests(ctx.userId, databaseId, {
                trigger: "access",
                maxRows: ON_ACCESS_MAX_ROWS,
                budgetMs: 3000,
              });
              const digests = await loadRowDigests(rows, live);
              suffixByRow = new Map();
              let stale = 0;
              let missing = 0;
              for (const row of rows) {
                const d = digests.get(row.id);
                if (!d) missing++;
                else if (!d.fresh) stale++;
                else suffixByRow.set(row.id, d.text);
              }
              if (stale > 0 || missing > 0) {
                digestFooters.push(
                  `[${stale} digest${stale === 1 ? "" : "s"} stale, ${missing} missing — omitted; they refresh in the nightly sweep or via the schema rail.]`
                );
              }
              if (refresh.refreshed > 0 || refresh.status === "no-route" || refresh.status === "budget-exhausted") {
                digestFooters.push(describeRefresh(refresh));
              }
            }
          }
          footers.unshift(...digestFooters);

          // P8: when the preview clip actually bit, say so and say the way
          // out — the header alone reads like a full result.
          if (selection === "all" && fullColumns.size === 0) {
            const clipped = rows.some((r) =>
              shown.some(
                (c) =>
                  c.type !== "relation" &&
                  cellDisplayValue(r, c).length > BULK_CLIP_CHARS,
              ),
            );
            if (clipped) {
              footers.push(
                `[Cells clipped at ${BULK_CLIP_CHARS} chars (columns: "all" is a preview) — name the columns you need, or pass rowIds or a budget, for full text.]`,
              );
            }
          }

          const full = formatRows({ rows, columns: shown, live, render, suffixByRow });
          const emit = (
            body: FormatRowsResult,
            mode: "index" | FormatRowsResult["mode"],
            extra: string[]
          ) => {
            const header = readHeaderLine({
              table: table.title,
              rows: body.rows,
              total: page.total,
              columns: body.columns,
              tokens: body.tokens,
              lifetime,
              lifetimeOrigin,
              mode,
              budgetTokens: requestedBudget ?? undefined,
              approved,
            });
            return [header, body.text, ...extra, ...footers].filter(Boolean).join("\n");
          };

          if (full.tokens <= budget) {
            return emit(full, selection === "index" ? "index" : full.mode, []);
          }

          // Over budget: serve the index tier for the same rows plus the
          // exact price of what was asked (plan §4.1 sizing pass).
          const priceFooter = overBudgetFooter({
            fullTokens: full.tokens,
            rows: full.rows,
            columns: full.columns,
            largest: full.columnTokens,
            budget,
            threshold,
          });
          if (selection !== "index") {
            const index = formatRows({
              rows,
              columns: indexTierColumns(live),
              live,
              render: { ...render, fullColumns: undefined, ...INDEX_RELATION_RENDER },
              suffixByRow,
            });
            if (index.tokens <= budget) {
              return emit(index, "index", [priceFooter]);
            }
          }

          // Even the index tier is over budget (a huge table): the rows
          // that fit, the total, and the cheapest ways forward.
          let kept = rows;
          let partial = full;
          let lo = 0;
          let hi = rows.length;
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2);
            const trial = formatRows({
              rows: rows.slice(0, mid),
              columns: selection === "index" ? shown : indexTierColumns(live),
              live,
              render: { ...render, fullColumns: undefined, ...INDEX_RELATION_RENDER },
              suffixByRow,
            });
            if (trial.tokens <= budget) {
              lo = mid;
              partial = trial;
              kept = rows.slice(0, mid);
            } else {
              hi = mid - 1;
            }
          }
          const omitted = rows.length - kept.length;
          return emit(partial, "index", [
            `[${omitted} fetched rows omitted for size — narrow with filters, search, or groupBy; or raise budget (the user approves above ${threshold.toLocaleString("en-US")}).]`,
            selection !== "index" ? priceFooter : "",
          ]);
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:query_caught",
            summary: "query_database failed",
            error,
          });
          return "Querying the database failed with an internal error — tell the user.";
        }
      },
    }),

    insert_rows: tool({
      description:
        "Append new rows to a reachable database. APPEND-ONLY: cannot modify or delete existing rows. Each row is {columnName: value}; select/status/multiSelect accept option labels; dates are ISO strings; file/contentLink cells take arrays of content ids. A RELATION cell takes the linked rows' titles (or their [handles] from query_database) — one value or an array — and the link is written after the row exists, so you can create a row and link it in the same call; the target row must already exist, and the mirrored column on the other table fills in by itself. Max 25 rows per call; batches over 10 require confirmedByUser: true, which you may set ONLY after the user explicitly approved the batch in conversation. Use dedupeBy with a url column when collecting from the web so re-runs never duplicate rows.",
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
        rows: z
          .array(z.record(z.string(), z.unknown()))
          .describe("Rows to append: [{columnName: value, …}]"),
        dedupeBy: z
          .string()
          .optional()
          .describe(
            "Column name — skip rows whose value already exists in it (case-insensitive)"
          ),
        confirmedByUser: z
          .boolean()
          .optional()
          .describe("Required true for more than 10 rows — only after explicit user approval"),
      }),
      // Scribe (SCRIBE-PLAN D5): a landing pauses for the card unless the
      // directness rule says the ledger already knows this target and its
      // context is fresh. Note chats never pause here.
      needsApproval: async (input) =>
        scribeLandingNeedsApproval(
          ctx,
          input.databaseId,
          (input.rows ?? []).map((r) => Object.keys(r ?? {})),
        ),
      execute: async (input) => {
        try {
          const dbRef = await resolveDatabaseRef(ctx, input.databaseId);
          if ("refusal" in dbRef) return dbRef.refusal;
          const gate = await resolveJurisdiction(ctx, dbRef.id);
          if ("refusal" in gate) return gate.refusal;
          const databaseId = dbRef.id;
          const { table, level } = gate;
          if (!canWrite(level)) {
            return "You have read access here but not write — tell the user.";
          }
          if (table.mode === "query") {
            return "Query databases project existing notes — they have no rows to insert. Create notes instead.";
          }
          if (input.rows.length === 0) return "No rows given.";
          if (input.rows.length > INSERT_CAP) {
            return `At most ${INSERT_CAP} rows per call — split the batch.`;
          }
          if (
            input.rows.length > CONFIRM_THRESHOLD &&
            !input.confirmedByUser
          ) {
            return `Batches over ${CONFIRM_THRESHOLD} rows need explicit user approval first. Show the user what you're about to add, get their yes, then retry with confirmedByUser: true.`;
          }

          const sink = { rowIds: [] as string[] };
          const text = await applyRowInserts(
            ctx,
            databaseId,
            table,
            input.rows,
            input.dedupeBy,
            { kind: "ai-chat", ref: ctx.conversationId ?? null },
            sink,
          );
          // Scribe landing (SCRIBE-PLAN P3, §5): record the ledger entry the
          // harness knows (intent = the user's own message), and attach the
          // `__rowWrites` receipt the Undo chip reads. The prose stays the
          // model-facing result.
          if (ctx.scribe && sink.rowIds.length > 0) {
            const verdict = await scribeDirectnessFor(
              ctx,
              databaseId,
              table,
              input.rows.map((r) => Object.keys(r)),
            );
            await ctx.scribe.record({
              intent: ctx.scribe.intentText,
              targetId: databaseId,
              targetTitle: table.title,
              targetType: "data",
              status: "landed",
            });
            return JSON.stringify({
              text,
              [ROW_WRITES_KEY]: {
                tableId: databaseId,
                tableTitle: table.title,
                rowIds: sink.rowIds,
                operation: "inserted",
                directness: describeDirectness(verdict),
                link: `@[${table.title}](${databaseId})`,
              },
              ...(await getContentWriteReceiptEnvelope(
                ctx.userId,
                databaseId,
                "updated",
                "database",
              )),
            });
          }
          return text;
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:insert_caught",
            summary: "insert_rows failed",
            error,
          });
          return "Inserting rows failed with an internal error — nothing may have been written; tell the user.";
        }
      },
    }),

    update_row: tool({
      description:
        "Update cells in ONE existing row. For the SAME edit across several rows — one column set on many rows, a status swept, a field backfilled — use update_rows instead: one call is one transaction and one undo entry for the user, where N calls are N independently-failing writes they must unpick by hand. Only the columns you pass change — when the user under-specifies, OMIT everything they didn't mention, never guess a value. Pass null to CLEAR a cell, and only when the user asked for it to be blank. Get the rowId from query_database (each result line starts with its [handle]); pass expect with the current values from that same read — a stale expect fails safe instead of overwriting someone's edit, and the result tells you to re-query. All-or-nothing: if any cell is stale or invalid, no cell changes. A RELATION cell takes the linked rows' titles (or their [handles]) and REPLACES that cell's links, exactly like writing any other cell — pass the full set you want, and null to unlink everything; this is also how you link two rows that already exist. Computed columns (lookup, rollup) have no stored value and cannot be written, and this tool cannot create or delete rows. File cells accept ONLY ids of file nodes (uploaded attachments, or files you created with a file tool) — other content belongs in a contentLink cell; to attach something from the user's disk, ask them to upload via the cell's + first.",
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
        rowId: z
          .string()
          .describe("The row to update — the [handle] or id from a query_database result line"),
        cells: z.record(z.string(), z.union([
            z.string(),
            z.number(),
            z.boolean(),
            z.array(z.string()),
            z.null(),
          ]))
          .describe(
            "ONLY the columns to change: {columnName: newValue}. null clears the cell (user-requested blanks only). Option labels ok for select-likes; dates ISO (M/D/YYYY tolerated)."
          ),
        merge: z
          .array(z.string())
          .optional()
          .describe(
            "Column names (from cells) to MERGE into rather than replace: a list column gains the values (union), a text/longText column gains the phrases it does not already contain (\"GTM\" + \"Revenue Ops\" → \"GTM, Revenue Ops\"). Use for alias / keyword / wording columns that accumulate across runs. No read needed; safe against another writer.",
          ),
        expect: z.record(z.string(), z.union([
            z.string(),
            z.number(),
            z.boolean(),
            z.array(z.string()),
            z.null(),
          ]))
          .optional()
          .describe(
            "Current values you last read, per column you're changing (null = you believe it's empty). Strongly recommended: protects the user's concurrent edits."
          ),
      }),
      needsApproval: async (input) =>
        scribeLandingNeedsApproval(ctx, input.databaseId, [
          Object.keys(input.cells ?? {}),
        ]),
      execute: async (input) => {
        try {
          const gate = await openForWrite(ctx, input.databaseId);
          if ("refusal" in gate) return gate.refusal;
          const text = await applyRowUpdates(ctx, gate.databaseId, gate.table, [
            { rowId: input.rowId, cells: input.cells, expect: input.expect, merge: input.merge },
          ]);
          // Scribe landing (P3): only a successful update records a ledger
          // entry; the result string is the contract ("Updated …").
          if (ctx.scribe && text.startsWith("Updated")) {
            const verdict = await scribeDirectnessFor(ctx, gate.databaseId, gate.table, [
              Object.keys(input.cells ?? {}),
            ]);
            await ctx.scribe.record({
              intent: ctx.scribe.intentText,
              targetId: gate.databaseId,
              targetTitle: gate.table.title,
              targetType: "data",
              status: "landed",
            });
            return JSON.stringify({
              text,
              [ROW_WRITES_KEY]: {
                tableId: gate.databaseId,
                tableTitle: gate.table.title,
                rowIds: [input.rowId],
                operation: "updated",
                directness: describeDirectness(verdict),
                link: `@[${gate.table.title}](${gate.databaseId})`,
              },
              ...(await getContentWriteReceiptEnvelope(
                ctx.userId,
                gate.databaseId,
                "updated",
                "database",
              )),
            });
          }
          return text;
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:update_caught",
            summary: "update_row failed",
            error,
          });
          return "Updating the row failed with an internal error — nothing may have been written; tell the user.";
        }
      },
    }),

    update_rows: tool({
      description:
        "Update cells across SEVERAL existing rows in ONE transaction — the tool for sweeping a column, backfilling a field, or applying the same change to a set of rows you just read. Strongly preferred over repeated update_row calls: this is ONE write and ONE undo entry for the user, and it is all-or-nothing across every row, so a single stale or invalid cell changes nothing at all rather than leaving a half-applied sweep. Each entry is {rowId, cells, expect?} with the same semantics as update_row: rowIds are the [handles] from query_database, only the columns you pass change, null clears a cell, expect protects the user's concurrent edits, and a relation cell REPLACES that column's links for its row. Max 25 rows and 10 cells per row; more than 10 rows requires confirmedByUser: true, which you may set ONLY after the user explicitly approved the batch in conversation. Cannot create or delete rows.",
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
        updates: z
          .array(
            z.object({
              rowId: z
                .string()
                .describe("The [handle] or id from a query_database result line"),
              cells: z.record(z.string(), z.union([
            z.string(),
            z.number(),
            z.boolean(),
            z.array(z.string()),
            z.null(),
          ])).describe(
                "ONLY the columns to change on this row: {columnName: newValue}."
              ),
              merge: z
                .array(z.string())
                .optional()
                .describe("Column names (from cells) to MERGE into rather than replace — see update_row."),
              expect: z.record(z.string(), z.union([
            z.string(),
            z.number(),
            z.boolean(),
            z.array(z.string()),
            z.null(),
          ])).optional().describe(
                "Current values you last read for the columns you're changing on this row."
              ),
            })
          )
          .describe("One entry per row. Rows may change different columns."),
        confirmedByUser: z
          .boolean()
          .optional()
          .describe(
            "Required true for more than 10 rows, and only after the user approved the batch in conversation."
          ),
      }),
      execute: async (input) => {
        try {
          const updates = input.updates ?? [];
          if (updates.length === 0) return "No rows given — nothing to change.";
          if (updates.length > UPDATE_ROW_CAP) {
            return `At most ${UPDATE_ROW_CAP} rows per call — split the sweep, or narrow it with a filter first.`;
          }
          if (updates.length > CONFIRM_THRESHOLD && input.confirmedByUser !== true) {
            return `That is ${updates.length} rows — ask the user to confirm the sweep in conversation, then call again with confirmedByUser: true. Say which column changes and to what.`;
          }
          // One row per rowId: two entries for the same row would make the
          // later one silently win, and a sweep that quietly drops an edit
          // is worse than one that refuses.
          const seen = new Set<string>();
          for (const u of updates) {
            const key = u.rowId.trim().toLowerCase();
            if (seen.has(key)) {
              return `Row ${u.rowId} appears twice — give each row one entry with all of its cells.`;
            }
            seen.add(key);
          }
          const gate = await openForWrite(ctx, input.databaseId);
          if ("refusal" in gate) return gate.refusal;
          return await applyRowUpdates(
            ctx,
            gate.databaseId,
            gate.table,
            updates
          );
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:update_rows_caught",
            summary: "update_rows failed",
            error,
          });
          return "Updating the rows failed with an internal error — nothing may have been written; tell the user.";
        }
      },
    }),

    // ─── delete_rows ─────────────────────────────────────────
    // Consent is the whole design (MCP-DATABASE-REACH-PLAN §2.8, owner
    // 2026-10-12). The TABLE's policy decides: "confirm" (default) parks the
    // loop on an approval card the USER answers — never a model-set flag,
    // which is attestation, not consent; "allow" deletes and posts an inbox
    // notice with the undo hint; "deny" refuses and names the setting.
    // Deletes are soft (restoreRows is the inverse; the grid's Undo knows
    // it), so a wrong approval costs a restore, not a loss.
    //
    // Authorship (owner 2026-10-21): under "confirm", rows an assistant
    // drafted itself (lib/domain/data/authorship.ts) skip the card — the
    // card protects the user's rows, and an assistant that cannot remove
    // its own scratch is stuck. One user-written row in the set brings the
    // whole request to the card.
    delete_rows: tool({
      description:
        "Soft-delete rows from a reachable database. rowIds are the [handles] (or ids) from a query_database result; max 25 per call. The database's owner sets its AI deletion policy in the schema rail: 'confirm' (the default) pauses this call on an approval card the user answers — except when every row was inserted by an assistant (insert_rows or an MCP client), which deletes at once with an inbox notice; 'allow' deletes at once and posts a notice to the user's inbox; 'deny' refuses. Give `reason` in the user's own words — it appears on the card and in the notice. Deleted rows can be restored from the grid's Undo. Never delete rows the user did not name or clearly describe, and never retry a request the user rejected.",
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
        rowIds: z
          .array(z.string())
          .describe("The [handles] or ids of the rows to delete, from a query_database result"),
        reason: z
          .string()
          .describe(
            "Why these rows are being deleted, in the user's words (≤280 chars)"
          ),
      }),
      // The card is the consent. Resolution failures read as "confirm" so
      // an unresolvable table can never slip through as "allow"; execute
      // then refuses with the real reason.
      needsApproval: async (input) => {
        const policy = await deletePolicyFor(ctx, input.databaseId);
        if (policy !== "confirm") return false;
        return !(await allRowsAiDrafted(ctx, input.databaseId, input.rowIds));
      },
      execute: async (input) => {
        try {
          const refs = (input.rowIds ?? []).map((r) => r.trim()).filter(Boolean);
          if (refs.length === 0) return "No rows given — nothing to delete.";
          if (refs.length > DELETE_ROW_CAP) {
            return `At most ${DELETE_ROW_CAP} rows per call — narrow the set with a filter first, or delete in batches the user approves one at a time.`;
          }
          const reason = (input.reason ?? "").trim().slice(0, 280);
          if (reason.length === 0) {
            return "Say why these rows go (reason) — the user sees it on the card and in the notice.";
          }
          const gate = await openForWrite(ctx, input.databaseId);
          if ("refusal" in gate) return gate.refusal;
          const { databaseId, table } = gate;
          const policy = table.aiPolicy.delete;
          if (policy === "deny") {
            return `Deleting rows in "${table.title}" is turned off for the assistant (schema rail → "AI deletes rows": Never). Tell the user; they can delete in the grid or change that setting.`;
          }

          const resolved = await resolveRowRefs(databaseId, refs);
          const ids: string[] = [];
          const refusals: string[] = [];
          resolved.forEach((r, i) => {
            if ("refusal" in r) refusals.push(`${refs[i]}: ${r.refusal}`);
            else ids.push(r.id);
          });
          if (refusals.length > 0) {
            // All-or-nothing on the reference set: a request naming a row
            // that does not exist is a request the user did not read back.
            return `Nothing deleted — ${refusals.length} reference(s) did not resolve:\n${refusals.slice(0, 8).join("\n")}\nRe-read the rows with query_database and try again with handles from that result.`;
          }

          // Under "confirm" the card was skipped exactly when every row is
          // the assistant's own (needsApproval); say so in the receipt and
          // notify, since no card means the user has not seen it yet.
          const split = policy === "confirm" ? await splitRowsByAuthorship(databaseId, ids) : null;
          const ownRowsOnly = split !== null && split.userWritten.length === 0;

          const deleted = await softDeleteRows(databaseId, ids, ctx.userId);
          const handles = ids.map((id) => `[${id.slice(0, 8)}]`).join(" ");

          if (policy === "allow" || ownRowsOnly) {
            try {
              await publishEvent(prisma, {
                kind: "ai.notify",
                actorType: "ai",
                actorLabel: "Assistant",
                payload: {
                  title: ownRowsOnly
                    ? `Assistant deleted ${deleted} row${deleted === 1 ? "" : "s"} it had added to ${table.title}`
                    : `Assistant deleted ${deleted} row${deleted === 1 ? "" : "s"} from ${table.title}`,
                  body: `${reason}\nRows: ${handles}\nIf this was wrong, open the table and use Undo to restore them. Change what the assistant may delete in the schema rail ("AI deletes rows").`,
                  ...(ctx.conversationId ? { conversationId: ctx.conversationId } : {}),
                },
                subjectType: "content",
                subjectId: databaseId,
                recipients: [{ userId: ctx.userId }],
              });
            } catch (error) {
              logger.warn({
                layer: "ai",
                event: "data_tools:delete_rows_notice_failed",
                summary: "delete_rows could not post the inbox notice",
                error,
              });
            }
          }

          const consent =
            policy === "allow"
              ? " (an inbox notice was posted)"
              : ownRowsOnly
                ? " (these were rows an assistant had inserted, so no card was needed; an inbox notice was posted)"
                : " (the user approved this on the card)";
          return `Deleted ${deleted} of ${ids.length} row${ids.length === 1 ? "" : "s"} from "${table.title}": ${handles}. Policy: ${policy}${consent}. The user can restore them from the grid's Undo.`;
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:delete_rows_caught",
            summary: "delete_rows failed",
            error,
          });
          return "Deleting the rows failed with an internal error — nothing may have changed; tell the user.";
        }
      },
    }),

    // ─── propose_column_options ─────────────────────────────
    // Proposal, not a write: the sentinel renders as an interactive card
    // (ColumnOptionsProposalCard) and the USER's Apply click does the
    // columns PATCH — same contract as the flashcards propose_* tools.
    // Validation still happens here so the card never renders something
    // that would fail on apply.
    propose_column_options: tool({
      description:
        "Propose a set of options (categories) for a select, multi-select, or status column in a reachable database. Renders a review card — NOTHING is written until the user clicks Apply, so never claim the options were added. Use when a column has no options yet or the user asks for category suggestions; consider query_database first so proposals reflect the values actually in the table. Once you call this, stop — the card in the chat is the confirmation.",
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
        column: z
          .string()
          .describe(
            "The target column — its name (case-insensitive) or id. Must be a select, multiSelect, or status column."
          ),
        options: z
          .array(
            z.object({
              label: z.string().describe("The option's display label"),
              color: z
                .string()
                .optional()
                .describe(
                  "Optional color intent name (e.g. blue, green, amber, red)"
                ),
              group: z
                .enum(STATUS_GROUPS)
                .optional()
                .describe(
                  "Status columns only: which board group. done = finished; canceled = closed WITHOUT finishing (rejected, dropped, won't do)"
                ),
            })
          )
          .describe("The proposed options, in display order (at most 50)"),
        replace: z
          .boolean()
          .optional()
          .describe(
            "true = propose REPLACING the existing options (removed options blank their cells without erasing data); default adds to them"
          ),
        rationale: z
          .string()
          .optional()
          .describe("One sentence on why these options fit — shown on the card"),
      }),
      execute: async (input) => {
        try {
          const dbRef = await resolveDatabaseRef(ctx, input.databaseId);
          if ("refusal" in dbRef) return dbRef.refusal;
          const gate = await resolveJurisdiction(ctx, dbRef.id);
          if ("refusal" in gate) return gate.refusal;
          const { table, level } = gate;
          if (table.mode === "query") {
            return "Query databases synthesize their columns — there are no options to configure.";
          }
          // Schema access is stricter than cell writes (plan Phase 6); the
          // Apply PATCH would 403, so teach that now instead of rendering a
          // dead card.
          if (!canAlterSchema(level)) {
            return "Only this database's owner can change column options — tell the user, and suggest they ask the owner.";
          }

          const live = table.columns.filter((c) => !c.deletedAt);
          const column = findColumn(live, input.column);
          if (!column) {
            return `No column named "${input.column}". Columns here: ${live.map((c) => c.name).join(", ")}.`;
          }
          // The cleaning is shared with MCP (`planOptionAdds`): locked
          // charter-ledger columns, select-family only, trimmed and
          // de-duplicated labels, add-mode duplicates REPORTED (the model
          // should learn the vocabulary already exists), slug-only colours.
          const existing = column.config.options ?? [];
          const replace = input.replace === true;
          const optionPlan = planOptionAdds({ column, live, options: input.options, replace });
          if (optionPlan.refusalKind === "system") {
            return `"${column.name}" is a SYSTEM column of a charter ledger — its options are written by the quest machinery and are locked. Propose a NEW column for a user-controlled vocabulary instead (propose_database_columns).`;
          }
          if (optionPlan.refusal) return optionPlan.refusal;
          const { cleaned, skippedExisting } = optionPlan;

          if (cleaned.length === 0) {
            return skippedExisting.length > 0
              ? `Every proposed option already exists on "${column.name}" (${skippedExisting.join(", ")}) — nothing to propose.`
              : "No usable options after cleaning (blank labels) — propose real labels.";
          }

          return JSON.stringify({
            __columnOptionsProposal: true,
            databaseId: dbRef.id,
            databaseTitle: table.title,
            columnId: column.id,
            columnName: column.name,
            columnType: column.type,
            replace,
            rationale: input.rationale?.trim() || null,
            options: cleaned,
            existingLabels: existing.map((o) => o.label),
            skippedExisting,
          });
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:propose_options_caught",
            summary: "propose_column_options failed",
            error,
          });
          return "Proposing options failed with an internal error — nothing was changed; tell the user.";
        }
      },
    }),
    // ─── propose_database_columns ───────────────────────────
    // D3 (owner report 2026-09-10). The toolkit could read a database,
    // write its cells, and mint a whole new one — but it could not add a
    // column to a table that already existed. "Update the charter database
    // to ensure it has these 26 columns" was, until now, unanswerable by
    // construction; the model could only discover that after spending its
    // whole step budget.
    //
    // Deliberately ADD-ONLY. Rename/retype/remove are a different risk
    // class: a retype can invalidate every cell in a column and a remove
    // hides data, so those stay a human action in the grid. Adding a column
    // cannot damage an existing row — it only widens the shape.
    //
    // Proposal, not a write: the sentinel renders as
    // DatabaseColumnsProposalCard and the USER's Apply click POSTs each
    // column. Same contract as every other propose_* tool.
    propose_database_columns: tool({
      description:
        "Propose NEW columns for an EXISTING database — the way to answer \"make sure this database has these fields\". Renders a review card; NOTHING is written until the user clicks Apply, so never claim the columns exist. Add-only by design: to rename or remove a column use propose_column_changes; retyping is impossible either way (add a new column, move the values, then propose removing the old one). Call describe_database first; columns the table already has are reported as present and dropped from the proposal, so propose the FULL wanted set and let the diff sort it out. Every column needs a real description (what goes in it, where values come from), and select/multiSelect/status need their initial options or they reject every value. This is also how a table gains a LINK to another one: propose a relation column with `target` set to that database's exact title — its mirrored column appears there automatically. When the table to link to does not exist yet, use propose_linked_databases instead.",
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
        columns: z
          .array(proposedColumn)
          .min(1)
          .max(30)
          .describe("The columns you want the database to have, in display order."),
        rationale: z
          .string()
          .max(300)
          .optional()
          .describe("One sentence on why these fit — shown on the card."),
      }),
      execute: async (input) => {
        try {
          const dbRef = await resolveDatabaseRef(ctx, input.databaseId);
          if ("refusal" in dbRef) return dbRef.refusal;
          const gate = await resolveJurisdiction(ctx, dbRef.id);
          if ("refusal" in gate) return gate.refusal;
          const { table, level } = gate;
          if (table.mode === "query") {
            return "Query databases synthesize their columns from the query — they have no schema to extend.";
          }
          // Schema access is stricter than cell writes; the Apply POST would
          // 403, so teach that now instead of rendering a dead card.
          if (!canAlterSchema(level)) {
            return "Only this database's owner can add columns — tell the user, and suggest they ask the owner.";
          }

          const live = table.columns.filter((c) => !c.deletedAt);

          // The "ensure it has" diff: a column the table already has is
          // reported as present, never re-proposed. This is what lets the
          // model send the whole wanted schema without checking first.
          // The judgement is shared with MCP (`planColumnAdds`); only the
          // relation lookup and the wording of chat-specific refusals live
          // here.
          const targetProblems = new Map<string, string>();
          for (const target of relationTargetsToResolve(input.columns)) {
            const resolved = await resolveRelationTarget(ctx, target);
            if (typeof resolved === "string") targetProblems.set(target, resolved);
          }
          const plan = planColumnAdds({
            tableTitle: table.title,
            liveColumns: live,
            proposed: input.columns,
            relationTargetProblem: (target) => targetProblems.get(target) ?? null,
          });
          if (plan.refusalKind === "new-table-ref" && plan.refusalColumn) {
            const offender = plan.refusalColumn;
            return `"${offender.name.trim().slice(0, 120)}" targets ${offender.target}, but this tool only adds columns to a table that already exists. Use propose_linked_databases to create the target alongside it.`;
          }
          if (plan.refusal) return plan.refusal;
          const { additions, alreadyPresent } = plan;

          // Nothing to do is an ANSWER, not an error — and a valuable one:
          // "the database already has everything you asked for" is exactly
          // what the user wanted to know. Returning text (not a card) keeps
          // the model from claiming it changed anything.
          if (additions.length === 0) {
            return (
              `"${table.title}" already has every column you listed` +
              (alreadyPresent.length > 0
                ? `: ${alreadyPresent.join(", ")}. `
                : ". ") +
              "Nothing to add — tell the user the schema is already complete. " +
              "To RENAME or REMOVE a column, use propose_column_changes. Retyping is not possible at all: add a new column, have the user move the values across, then propose removing the old one."
            );
          }

          return JSON.stringify({
            __databaseColumnsProposal: true,
            databaseId: dbRef.id,
            databaseTitle: table.title,
            rationale: input.rationale?.trim() || null,
            columns: additions,
            alreadyPresent,
            existingCount: live.length,
          });
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:propose_columns_caught",
            summary: "propose_database_columns failed",
            error,
          });
          return "Proposing the columns failed with an internal error — nothing was changed; tell the user.";
        }
      },
    }),
    // ─── propose_column_changes ─────────────────────────────
    // The reshape counterpart to propose_database_columns, which is
    // add-only by design. Rename and remove only: changing a column's TYPE
    // is forbidden (plan O4 — coercing every existing cell is lossy in ways
    // no preview conveys), so the tool refuses it and says the real answer.
    // System columns of a charter ledger are refused at PROPOSE time, which
    // is the whole point of proposing: the refusal reaches the model while
    // it can still revise, instead of a dead card the Apply would 403.
    propose_column_changes: tool({
      description:
        "Rename or remove columns THE USER ASKED YOU TO CHANGE. Use this ONLY when the user has asked for a rename or a removal — this is not a tool you reach for on your own initiative. Noticing that a column looks redundant, misnamed, empty or superseded is NOT a reason to call it: SAY what you noticed in prose and let the user decide, and call this only once they ask. A schema the user did not ask you to change is theirs, and a tidier one is not worth a change they did not want. Never re-propose a change they rejected. When they do ask: call describe_database first and use each column's exact current name. Renders a review card; NOTHING changes until the user clicks Apply, so never claim a column was renamed or removed. A removal is SOFT — the cells keep their data and the column can be restored — but it is still destructive, so removals arrive unchecked on the card and the user opts into each one. You CANNOT change a column's type: propose a new column with propose_database_columns, tell the user to move the values across, then propose removing the old one. System columns of a charter ledger (master or quest) are refused — their names are what the machinery reads.",
      inputSchema: z.object({
        databaseId: z
          .string()
          .optional()
          .describe(
            "The database's id or exact name; omit in a chat open on the database"
          ),
        changes: z
          .array(
            z.object({
              column: z
                .string()
                .min(1)
                .max(120)
                .describe("The column's exact current name, or its id."),
              op: z
                .enum(["rename", "remove"])
                .describe(
                  "rename = change its name only; remove = soft-delete it (cells keep their data, restorable)."
                ),
              to: z
                .string()
                .max(120)
                .optional()
                .describe("rename ONLY: the new name."),
              reason: z
                .string()
                .max(200)
                .optional()
                .describe("One line the user sees on the card: why this change."),
            })
          )
          .min(1)
          .max(20)
          .describe("The changes, in the order they should be reviewed."),
        rationale: z
          .string()
          .max(300)
          .optional()
          .describe("One sentence on why this reshape — shown on the card."),
      }),
      execute: async (input) => {
        try {
          const dbRef = await resolveDatabaseRef(ctx, input.databaseId);
          if ("refusal" in dbRef) return dbRef.refusal;
          const gate = await resolveJurisdiction(ctx, dbRef.id);
          if ("refusal" in gate) return gate.refusal;
          const { table, level } = gate;
          if (table.mode === "query") {
            return "Query databases synthesize their columns from the query — there is nothing here to rename or remove.";
          }
          if (!canAlterSchema(level)) {
            return "Only this database's owner can rename or remove columns — tell the user, and suggest they ask the owner.";
          }

          const live = table.columns.filter((c) => !c.deletedAt);
          // Every judgement lives in planColumnChanges (pure, pinned by
          // `pnpm column:changes:check`) — this tool resolves the database
          // and the permission level, nothing more.
          const { changes, refused } = planColumnChanges(live, input.changes);

          // Nothing survived the diff: an ANSWER, not a card. Returning text
          // keeps the model from claiming it changed anything.
          if (changes.length === 0) {
            return (
              `Nothing to change on "${table.title}".` +
              (refused.length > 0
                ? ` ${refused.map((r) => `${r.column}: ${r.reason}`).join("; ")}.`
                : "") +
              " Tell the user exactly this — do not re-propose the same changes."
            );
          }

          return JSON.stringify({
            __columnChangesProposal: true,
            databaseId: dbRef.id,
            databaseTitle: table.title,
            rationale: input.rationale?.trim() || null,
            changes,
            refused,
          });
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:propose_column_changes_caught",
            summary: "propose_column_changes failed",
            error,
          });
          return "Proposing the column changes failed with an internal error — nothing was changed; tell the user.";
        }
      },
    }),
    // ─── propose_output_database ────────────────────────────
    // P5 (EXTRACTION-TO-DATABASE-PLAN §3.7, D1 reversed): the AI structures
    // the output database — schema derived from the charter's objective,
    // with an AI-written description on EVERY column (the load-bearing
    // capture context of §3.1) and initial vocabularies inline. Proposal,
    // not a write: the sentinel renders as OutputDatabaseProposalCard and
    // the USER's Apply click creates the table (POST /api/content/data).
    propose_output_database: tool({
      description:
        "Propose ONE new database for capturing results when no suitable table exists (or the user asks for one). Renders a review card — NOTHING is created until the user clicks Apply, so never claim the database exists. Derive the schema from the run's objective and write a real description on EVERY column (what goes in it, where values come from) — descriptions are the capture mapping context. Type rule: select/status ONLY for vocabularies the user controls (pipeline stages, your own categories) and ALWAYS with initial options; text for anything the web invents (titles, companies, locations); a relation (with `target`) to point at rows of a database that ALREADY exists — never a text column of ids standing in for a link. Include a url column when items have pages — it becomes the dedupe identity. Prefer binding to an EXISTING table when one fits; propose creation only when none does. If the user wants SEVERAL tables that reference each other, use propose_linked_databases — this tool creates one. After the user applies, bind the new table via captureTo in propose_item_iteration.",
      inputSchema: z.object({
        title: z
          .string()
          .min(1)
          .max(120)
          .describe("The database's name (e.g. \"Job Leads\")."),
        purpose: z
          .string()
          .max(300)
          .optional()
          .describe("One sentence on what this table captures — shown on the card."),
        columns: z
          .array(
            proposedColumn.extend({
              primary: z
                .boolean()
                .optional()
                .describe("Mark exactly ONE column as the primary (the row's title — usually the item's name/title column)."),
            }),
          )
          .min(1)
          // Mirrors the create route's cap (app/api/content/data POST rejects
          // more than 30). A lower cap here forced a lossy consolidation of a
          // 26-column spec for no reason (prod, 2026-09-11).
          .max(30)
          .describe("The schema, in display order."),
        dedupeColumn: z
          .string()
          .max(120)
          .optional()
          .describe("Which column holds each item's stable identity (defaults to the first url column)."),
      }),
      execute: async (input) => {
        try {
          const seen = new Set<string>();
          const columns = [];
          for (const raw of input.columns) {
            const name = raw.name.trim();
            if (!name) continue;
            const lower = name.toLowerCase();
            if (seen.has(lower)) {
              return `Duplicate column name "${name}" — every column needs a distinct name.`;
            }
            seen.add(lower);
            const problem = checkProposedColumn(raw);
            if (problem) return problem;
            // A single new table cannot host a `$new:` reference — there is
            // no sibling in this proposal to point at.
            if (raw.target?.startsWith(NEW_TABLE_REF_PREFIX)) {
              return `"${name}" targets ${raw.target}, but this tool creates ONE table. Use propose_linked_databases to create tables that reference each other.`;
            }
            if (raw.type === "relation") {
              const target = await resolveRelationTarget(ctx, raw.target!);
              if (typeof target === "string") return target;
            }
            columns.push({
              ...serialiseProposedColumn(raw),
              ...(raw.primary ? { primary: true } : {}),
            });
          }
          if (columns.length === 0) {
            return "No usable columns after cleaning — propose real column names.";
          }
          const primaries = columns.filter((c) => c.primary);
          if (primaries.length > 1) {
            return `Only one column can be primary (got: ${primaries.map((c) => c.name).join(", ")}).`;
          }
          if (primaries.length === 0) {
            // Default: first text column, else the first column.
            const firstText = columns.find((c) => c.type === "text");
            (firstText ?? columns[0]).primary = true;
          }
          if (input.dedupeColumn) {
            const match = columns.find(
              (c) => c.name.toLowerCase() === input.dedupeColumn!.trim().toLowerCase(),
            );
            if (!match) {
              return `dedupeColumn "${input.dedupeColumn}" is not one of the proposed columns.`;
            }
          }
          const placement = await resolveProposalPlacement(ctx);
          const parentId = placement.parentId;
          const parentTitle = placement.parentTitle;
          return JSON.stringify({
            __outputDatabaseProposal: true,
            title: input.title.trim().slice(0, 120),
            purpose: input.purpose?.trim() || null,
            columns,
            dedupeColumn:
              input.dedupeColumn?.trim() ||
              columns.find((c) => c.type === "url")?.name ||
              null,
            parentId,
            parentTitle,
            ownerContentId: placement.ownerContentId,
            ownerTitle: placement.ownerTitle,
          });
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:propose_output_db_caught",
            summary: "propose_output_database failed",
            error,
          });
          return "Proposing the database failed with an internal error — nothing was created; tell the user.";
        }
      },
    }),
    // ─── propose_linked_databases ───────────────────────────
    // P2 (plan AI-RELATIONAL-DATABASE-REACH). Origin: a production session
    // asked for three tables that reference each other. The model could only
    // answer with four independent proposal cards — three tables plus a
    // column addition — so nothing could point at anything, and it fell back
    // to hand-typed text ids (EXP-012) for every link.
    //
    // A linked schema is one decision, so it is one card and one transaction.
    // Deliberately a SEPARATE tool from propose_output_database: that tool's
    // one-table contract is named in several prompts and by the capture flow,
    // and widening it would change what every one of those already means.
    propose_linked_databases: tool({
      description:
        "Propose a SET of databases that reference each other — the way to answer \"build these tables and link them\". Renders ONE review card; nothing is created until the user clicks Apply, which creates every table, relation and rollup in a single transaction (all of it, or none). Use this whenever two or more tables need to point at each other, or when a table the user ALREADY has should link to new ones — put that one in `extend` rather than rebuilding it as an index of the others. Inside `tables`, a relation targets a sibling with \"$new:<Title>\"; anywhere, it targets an existing database by exact title. Relations are two-sided: the mirrored column appears on the target automatically, so never propose both halves. NEVER invent text \"ID\" columns to stand in for links.",
      inputSchema: z.object({
        tables: z
          .array(
            z.object({
              title: z.string().min(1).max(120),
              purpose: z
                .string()
                .max(300)
                .optional()
                .describe("One sentence on what this table holds — shown on the card and kept as its description."),
              columns: z
                .array(
                  proposedColumn.extend({
                    primary: z
                      .boolean()
                      .optional()
                      .describe("Mark exactly ONE column as the primary (the row's title)."),
                  }),
                )
                .min(1)
                .max(30),
            }),
          )
          .max(6)
          .optional()
          .describe("New tables to create, in order. Omit when you are only linking tables that already exist."),
        extend: z
          .array(
            z.object({
              database: z
                .string()
                .min(1)
                .max(160)
                .describe("An EXISTING database — its exact title or id."),
              columns: z
                .array(proposedColumn)
                .min(1)
                .max(30)
                .describe("Columns to ADD to it — usually the relation(s) joining it to the new tables."),
            }),
          )
          .max(6)
          .optional()
          .describe("Tables the user already has that should join this set. Add-only: this never renames, retypes, or removes a column."),
        rationale: z
          .string()
          .max(300)
          .optional()
          .describe("One sentence on how these fit together — shown on the card."),
      }),
      execute: async (input) => {
        try {
          const tables = input.tables ?? [];
          const extend = input.extend ?? [];
          if (tables.length === 0 && extend.length === 0) {
            return "Nothing proposed — give at least one new table, or one existing database to extend.";
          }

          const newTitles = tables.map((t) => t.title.trim());
          const newTitleSet = new Set(newTitles.map((t) => t.toLowerCase()));
          if (newTitleSet.size !== newTitles.length) {
            return "Two proposed tables share a title — each needs a distinct one, since relations address them by name.";
          }

          // Resolve every existing database ONCE: the extend targets, and
          // every relation target that is not a sibling in this proposal.
          const extendTargets: Array<{ id: string; title: string; columns: unknown[] }> = [];
          for (const entry of extend) {
            const dbRef = await resolveDatabaseRef(ctx, entry.database);
            if ("refusal" in dbRef) return dbRef.refusal;
            const gate = await resolveJurisdiction(ctx, dbRef.id);
            if ("refusal" in gate) return gate.refusal;
            if (gate.table.mode === "query") {
              return `"${gate.table.title}" is a query database — it synthesizes its columns from the query and has no schema to extend.`;
            }
            if (!canAlterSchema(gate.level)) {
              return `Only "${gate.table.title}"'s owner can add columns to it — tell the user, and suggest they ask the owner.`;
            }
            extendTargets.push({
              id: dbRef.id,
              title: gate.table.title,
              columns: [],
            });
          }

          // Validate every column of every table, new and extended.
          const specs: Array<{
            label: string;
            columns: ProposedColumn[];
            relationNames: Set<string>;
          }> = [
            ...tables.map((t) => ({
              label: t.title.trim(),
              columns: t.columns as ProposedColumn[],
              relationNames: new Set<string>(),
            })),
            ...extend.map((e, i) => ({
              label: extendTargets[i].title,
              columns: e.columns as ProposedColumn[],
              relationNames: new Set<string>(),
            })),
          ];

          for (const spec of specs) {
            const seen = new Set<string>();
            for (const column of spec.columns) {
              const name = column.name.trim();
              const lower = name.toLowerCase();
              if (seen.has(lower)) {
                return `"${spec.label}" proposes two columns called "${name}" — every column needs a distinct name.`;
              }
              seen.add(lower);
              const problem = checkProposedColumn(column);
              if (problem) return `"${spec.label}": ${problem}`;
              if (column.type === "relation") {
                spec.relationNames.add(lower);
                const target = column.target!.trim();
                if (target.startsWith(NEW_TABLE_REF_PREFIX)) {
                  const wanted = target.slice(NEW_TABLE_REF_PREFIX.length).toLowerCase();
                  if (!newTitleSet.has(wanted)) {
                    return `"${spec.label}": relation "${name}" targets ${target}, but no table in this proposal is called "${target.slice(NEW_TABLE_REF_PREFIX.length)}".`;
                  }
                } else if (!newTitleSet.has(target.toLowerCase())) {
                  const resolved = await resolveRelationTarget(ctx, target);
                  if (typeof resolved === "string") {
                    return `"${spec.label}": ${resolved}`;
                  }
                }
              }
            }
            // Lookups and rollups resolve against this table's relations —
            // the ones proposed here, plus (for an extended table) any it
            // already has. Checked now so Apply cannot fail on a typo.
            for (const column of spec.columns) {
              if (column.type !== "lookup" && column.type !== "rollup") continue;
              const through = column.through!.trim().toLowerCase();
              if (spec.relationNames.has(through)) continue;
              const existing = extendTargets.find((t) => t.title === spec.label);
              const live = existing
                ? await prisma.dataColumn.findFirst({
                    where: {
                      tableId: existing.id,
                      type: "relation",
                      deletedAt: null,
                      name: column.through!.trim(),
                    },
                    select: { id: true },
                  })
                : null;
              if (!live) {
                return `"${spec.label}": ${column.type} "${column.name}" reads through "${column.through}", which is not a relation column there or in this proposal.`;
              }
            }
          }

          // Both halves of the same relation is the mistake a model makes
          // here (prod 2026-09-12: all six directions between three tables).
          // A relation already mints its mirror on the far side, so the spec
          // would describe four columns where two were meant, with the
          // duplicates colliding into "Sources 2". Caught at PROPOSE time so
          // the model fixes it now, not on the user's failed Apply.
          const reciprocal = findReciprocalRelation(
            tables.map((t, i) => ({
              key: `new:${newTitles[i].toLowerCase()}`,
              label: newTitles[i],
              columns: t.columns as ProposedColumn[],
            })),
            extend.map((e, i) => ({
              key: `id:${extendTargets[i].id}`,
              label: extendTargets[i].title,
              columns: e.columns as ProposedColumn[],
            })),
            newTitleSet,
            (title) => {
              const match = extendTargets.find(
                (t) => t.title.toLowerCase() === title
              );
              return match ? `id:${match.id}` : null;
            }
          );
          if (reciprocal) return reciprocal;

          // Placement: the shared rule — an explicit output folder, else
          // nested under the chat/content, else beside the charter, else the
          // chat's target folder. Never root.
          const placement = await resolveProposalPlacement(ctx);

          return JSON.stringify({
            __linkedDatabasesProposal: true,
            rationale: input.rationale?.trim() || null,
            parentId: placement.parentId,
            parentTitle: placement.parentTitle,
            ownerContentId: placement.ownerContentId,
            ownerTitle: placement.ownerTitle,
            tables: tables.map((t) => ({
              title: t.title.trim().slice(0, 120),
              purpose: t.purpose?.trim() || null,
              columns: (t.columns as Array<ProposedColumn & { primary?: boolean }>).map(
                (c) => ({
                  ...serialiseProposedColumn(c),
                  ...(c.primary ? { primary: true } : {}),
                }),
              ),
            })),
            extend: extend.map((e, i) => ({
              databaseId: extendTargets[i].id,
              databaseTitle: extendTargets[i].title,
              columns: (e.columns as ProposedColumn[]).map(serialiseProposedColumn),
            })),
          });
        } catch (error) {
          logger.warn({
            layer: "ai",
            event: "data_tools:propose_linked_dbs_caught",
            summary: "propose_linked_databases failed",
            error,
          });
          return "Proposing the linked schema failed with an internal error — nothing was created; tell the user.";
        }
      },
    }),
  };
}
