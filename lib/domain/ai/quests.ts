/**
 * Quests (EXTRACTION-TO-DATABASE-PLAN P4a — D5/D6/D9/D10).
 *
 * The database-backed successor of the markdown-only run state:
 *
 *  - Each CHARTER owns one MASTER LEDGER ("a ledger of other ledgers"):
 *    a standardized data table, one row per quest, with MANDATORY
 *    contentLinks to the quest ledger / output table / quest log. Found
 *    via `metadata.masterLedgerId` stamped on the charter note (the D10
 *    lazy transition — created on the charter's next run, idempotent).
 *  - Each QUEST (an ongoing matter — one job hunt for months) has ONE
 *    quest ledger: item-state rows upserted by item key, continuous
 *    across sittings. Separate matters never co-mingle; one matter never
 *    fragments. Continue-or-create per run (D9) resolves by quest label
 *    against the master.
 *  - SITTINGS have no artifacts: they are stamps on rows and master
 *    counters (per site, per attempt, per agent).
 *
 * P4a is ADDITIVE: rows accumulate beside the markdown ledger note (the
 * quest log's predecessor); enforcement cutover is P4b. Ledger schemas are
 * a fixed sensible core in this phase — AI sculpting + D8 single-column
 * grace ride PR 4 with the generation machinery.
 *
 * Icons (D6, owner-approved "all distinct"): master = lucide:LibraryBig,
 * quest ledger = lucide:Map — set via `customIcon`, which the tree renders
 * ahead of the contentType switch, so no FileNode changes are needed.
 */

import { canHoldContent } from "@/lib/domain/content/containers";
import "server-only";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { logger } from "@/lib/core/logger";
import {
  createColumn,
  createRelationPair,
  createRows,
  writeCells,
  type CellWrite,
} from "@/lib/domain/data/server/mutations";
import { keyAtEnd } from "@/lib/domain/data/ordering";
import { generateUniqueSlug } from "@/lib/domain/content";
import { parseLedgerMarker } from "@/lib/domain/data/server/queries";
import type { DataColumn } from "@/lib/domain/data";

/**
 * v2 (2026-09-11): row-level attachment. Every quest ledger carries a system
 * "Quest" relation to its master row, and ONE relation per output table it
 * captures into ("Output row · <table>") — a relation targets a single
 * table, so several output tables mean several columns. Links live in
 * DataRowLink and survive any cell edit. v1 ledgers upgrade in place on
 * their next sitting (ensureQuestRelation / ensureOutputRelation are
 * find-or-create).
 *
 * 2026-10-09 (owner): the USER's output table carries ONE "Quest" column for
 * every quest that captures into it (`ensureOutputQuestColumn` → the master
 * ledger, whose rows ARE the quests). The ledger's "Output row" relation is
 * one-way. Before, each ledger's relation pair dropped a "Quest · <label>"
 * backlink on the user's table, so a table shared by N quests grew N columns.
 */
export const QUEST_SCHEMA_VERSION = 2;
/** Charter-note metadata key holding its master ledger's node id (D10 stamp). */
export const MASTER_LEDGER_META_KEY = "masterLedgerId";

// ── Standardized master-ledger schema (versioned constant; never sculpted) ──

const MASTER_COLUMNS: Array<{
  name: string;
  type: "text" | "longText" | "select" | "date" | "number" | "contentLink";
  description: string;
  config?: Record<string, unknown>;
  primary?: boolean;
}> = [
  { name: "Quest", type: "text", description: "The matter's name — one ongoing endeavor (e.g. Job Hunt 2026).", primary: true },
  { name: "Objective", type: "longText", description: "What each sitting works toward, from the proposal." },
  {
    name: "Status",
    type: "select",
    description: "Quest lifecycle — active while sittings continue.",
    config: {
      options: [
        { id: "opt-active", label: "Active", color: "green" },
        { id: "opt-dormant", label: "Dormant", color: "amber" },
        { id: "opt-closed", label: "Closed", color: "gray" },
      ],
    },
  },
  { name: "Started", type: "date", description: "First sitting's date." },
  { name: "Last sitting", type: "date", description: "Most recent sitting's date." },
  { name: "Sittings", type: "number", description: "How many sittings this quest has had." },
  { name: "Items", type: "number", description: "Cumulative items processed across sittings." },
  { name: "Qualified", type: "number", description: "Unique items currently qualified — derived from the quest ledger's rows at each sitting close, never model-asserted." },
  { name: "Tokens", type: "number", description: "Cumulative model tokens across sittings (approximate)." },
  { name: "Est. cost", type: "number", description: "Cumulative estimated USD across sittings." },
  { name: "Quest ledger", type: "contentLink", description: "MANDATORY link — the quest's item-state database." },
  { name: "Output table", type: "contentLink", description: "MANDATORY link when capturing — where admitted rows land." },
  { name: "Quest log", type: "contentLink", description: "MANDATORY link — the quest's narrative note." },
  // Standing context (AI-BULK-ROW-READING-PLAN D9): the reference tables a
  // quest's items are judged against, and how much of each stays in
  // context for the run. Declared here so it is versioned with the charter
  // and visible in the grid, never a hidden setting.
  { name: "Reference tables", type: "contentLink", description: "Databases every item of this quest is judged against (e.g. an evidence library). Read once at the declared tier and kept for the run." },
  {
    name: "Standing context",
    type: "select",
    description: "How much of each reference table stays in context for a run: none · index · index with digests (default) · full.",
    config: {
      options: [
        { id: "opt-sc-none", label: "none", color: "gray" },
        { id: "opt-sc-index", label: "index", color: "blue" },
        { id: "opt-sc-index-digests", label: "index with digests", color: "green" },
        { id: "opt-sc-full", label: "full", color: "amber" },
      ],
    },
  },
  { name: "Context columns", type: "text", description: "Optional — comma-separated column names to read from the reference tables (defaults to the tier's columns)." },
  { name: "Context filter", type: "text", description: "Optional — one filter clause `Column op value` applied to the reference tables (e.g. Readiness is Ready for applications)." },
];

/** Labels of the Standing context column, in tier order. */
export type StandingContextTier = "none" | "index" | "index with digests" | "full";

export interface StandingContextDeclaration {
  tableId: string;
  tier: StandingContextTier;
  columns: string[];
  filter: string | null;
}

/**
 * Existing masters predate columns added later (the standing-context set,
 * 2026-09-15). Lazy mint on attach: add any MASTER_COLUMNS the table lacks,
 * system-locked, without touching the ones it has.
 */
async function ensureMasterColumns(masterId: string): Promise<void> {
  const have = new Set(
    (await liveColumns(masterId)).map((c) => c.name.toLowerCase()),
  );
  for (const col of MASTER_COLUMNS) {
    if (have.has(col.name.toLowerCase())) continue;
    await createColumn(masterId, {
      name: col.name,
      type: col.type as Parameters<typeof createColumn>[1]["type"],
      description: col.description,
      config: { ...(col.config ?? {}), system: true } as Parameters<typeof createColumn>[1]["config"],
    });
  }
}

/**
 * The standing-context declaration on a quest's master row (plan §4.6b).
 * Missing column or empty cell → no declarations (the ordinary rules apply).
 */
export async function readStandingContext(
  masterId: string,
  questRowId: string,
  masterCols: Record<string, string>,
): Promise<StandingContextDeclaration[]> {
  const refKey = masterCols["Reference tables"];
  if (!refKey) return [];
  const row = await prisma.dataRow.findFirst({
    where: { id: questRowId, tableId: masterId, deletedAt: null },
    select: { data: true },
  });
  const data = (row?.data ?? {}) as Record<string, unknown>;
  const refs = data[refKey];
  if (!Array.isArray(refs) || refs.length === 0) return [];
  const tierRaw = masterCols["Standing context"] ? data[masterCols["Standing context"]] : undefined;
  const tierCol = MASTER_COLUMNS.find((c) => c.name === "Standing context");
  const tierOptions = (tierCol?.config?.options ?? []) as Array<{ id: string; label: string }>;
  const tierLabel =
    tierOptions.find((o) => o.id === tierRaw)?.label ??
    (typeof tierRaw === "string" ? tierRaw : "");
  const tiers: StandingContextTier[] = ["none", "index", "index with digests", "full"];
  const tier: StandingContextTier = tiers.includes(tierLabel as StandingContextTier)
    ? (tierLabel as StandingContextTier)
    : "index with digests";
  const columnsRaw = masterCols["Context columns"] ? data[masterCols["Context columns"]] : undefined;
  const columns =
    typeof columnsRaw === "string"
      ? columnsRaw.split(",").map((c) => c.trim()).filter(Boolean)
      : [];
  const filterRaw = masterCols["Context filter"] ? data[masterCols["Context filter"]] : undefined;
  const filter = typeof filterRaw === "string" && filterRaw.trim() ? filterRaw.trim() : null;
  return refs
    .filter((r): r is string => typeof r === "string")
    .map((tableId) => ({ tableId, tier, columns, filter }));
}

// ── Quest-ledger machinery core (fixed in P4a; sculpting arrives PR 4) ─────

const QUEST_LEDGER_COLUMNS: Array<{
  name: string;
  type: "text" | "longText" | "select" | "url" | "number" | "checkbox";
  description: string;
  config?: Record<string, unknown>;
  primary?: boolean;
}> = [
  { name: "Item", type: "text", description: "The item's stable key — its URL when available (upsert identity across sittings).", primary: true },
  { name: "Label", type: "text", description: "Human label — title/company as shown at the source." },
  { name: "URL", type: "url", description: "The item's own page." },
  {
    name: "Key tier",
    type: "select",
    description: "Identity strength: url survives reshuffles; label is weak; row = a database row id.",
    config: {
      options: [
        { id: "opt-url", label: "url", color: "green" },
        { id: "opt-label", label: "label", color: "amber" },
        { id: "opt-row", label: "row", color: "blue" },
      ],
    },
  },
  {
    name: "Status",
    type: "select",
    description: "This item's latest outcome — done means analyzed, whatever the verdict.",
    config: {
      options: [
        { id: "opt-pending", label: "pending", color: "gray" },
        { id: "opt-done", label: "done", color: "green" },
        { id: "opt-unreadable", label: "unreadable", color: "amber" },
        { id: "opt-blocked", label: "blocked", color: "red" },
        { id: "opt-capture-failed", label: "capture-failed", color: "red" },
      ],
    },
  },
  { name: "Pass", type: "number", description: "Refinement pass count — how many sittings have touched this item." },
  { name: "Fit", type: "number", description: "Score when the objective scores items (0–100)." },
  { name: "Qualified", type: "checkbox", description: "Met the objective's bar." },
  { name: "Verdict", type: "longText", description: "Latest one-to-three sentence rationale." },
  { name: "Output row", type: "text", description: "DataRow id of the captured row in the output table, when admitted." },
  { name: "Sitting", type: "text", description: "Sitting id of the latest touch — the per-run enforcement stamp." },
];

// ── Shapes ────────────────────────────────────────────────────────────────

/** Column name → storage key maps, stamped into run metadata so per-item
 *  writes never reload the table. */
export interface QuestInfo {
  sittingId: string;
  masterId: string;
  questRowId: string;
  questLedgerId: string;
  questLabel: string;
  itemBudget: number;
  batchSize: number | null;
  sittingClosed?: boolean;
  /**
   * ISO stamp of the proposal that opened this sitting (ITERATION-RUN-
   * HARNESS-FIXES P11) — so the next sitting can say WHEN an unclosed
   * predecessor was opened. Absent on sittings stamped before 2026-09-27.
   */
  openedAt?: string;
  masterCols: Record<string, string>;
  ledgerCols: Record<string, string>;
  /** v2: the ledger's "Quest" relation column id (ledger row → master row). */
  questRelationColumnId?: string;
  /** v2: output-table id → the ledger's relation column id into that table. */
  outputRelations?: Record<string, string>;
  /** Output-table id → that table's ONE shared "Quest" column (→ master). */
  outputQuestColumns?: Record<string, string>;
}

export function parseQuestInfo(value: unknown): QuestInfo | null {
  if (!value || typeof value !== "object") return null;
  const q = value as Record<string, unknown>;
  if (
    typeof q.sittingId !== "string" ||
    typeof q.questLedgerId !== "string" ||
    typeof q.questRowId !== "string" ||
    !q.ledgerCols ||
    typeof q.ledgerCols !== "object"
  ) {
    return null;
  }
  return value as unknown as QuestInfo;
}

/** Column name → key map for a table (exported for questInfo stamping). */
export async function tableColumnKeys(
  tableId: string,
): Promise<Record<string, string>> {
  return columnKeysByName(tableId);
}

async function columnKeysByName(tableId: string): Promise<Record<string, string>> {
  const cols = await prisma.dataColumn.findMany({
    where: { tableId, deletedAt: null },
    select: { key: true, name: true },
  });
  return Object.fromEntries(cols.map((c) => [c.name, c.key]));
}

async function liveColumns(tableId: string): Promise<DataColumn[]> {
  const cols = await prisma.dataColumn.findMany({
    where: { tableId, deletedAt: null },
    select: {
      id: true,
      tableId: true,
      key: true,
      name: true,
      type: true,
      position: true,
      isPrimary: true,
      config: true,
      description: true,
    },
  });
  // Prisma types config as JsonValue; these are system tables whose configs
  // this module itself authored — the shape is by construction.
  return cols.map((c) => ({
    ...c,
    config: (c.config ?? {}) as DataColumn["config"],
    deletedAt: null,
  })) as unknown as DataColumn[];
}

/** Stamp DataColumnConfig.system onto an existing column (relation pairs
 *  are minted by createRelationPair, which owns their config). */
async function markColumnSystem(columnId: string): Promise<void> {
  const col = await prisma.dataColumn.findUnique({
    where: { id: columnId },
    select: { config: true },
  });
  const config = (
    col?.config && typeof col.config === "object" ? col.config : {}
  ) as Record<string, unknown>;
  await prisma.dataColumn.update({
    where: { id: columnId },
    data: { config: { ...config, system: true } as unknown as Prisma.InputJsonValue },
  });
}

/** The ledger's live FORWARD relation columns, keyed by target table id. */
async function ledgerRelations(
  questLedgerId: string,
): Promise<Record<string, string>> {
  const cols = await prisma.dataColumn.findMany({
    where: { tableId: questLedgerId, type: "relation", deletedAt: null },
    select: { id: true, config: true },
    orderBy: { createdAt: "asc" },
  });
  const out: Record<string, string> = {};
  for (const c of cols) {
    const cfg = (c.config ?? {}) as { relationTableId?: unknown; isBacklink?: unknown };
    if (
      typeof cfg.relationTableId === "string" &&
      cfg.isBacklink !== true &&
      !(cfg.relationTableId in out)
    ) {
      out[cfg.relationTableId] = c.id;
    }
  }
  return out;
}

/**
 * Ledger → master-row relation ("Quest"), find-or-create — the v2 upgrade
 * path for v1 ledgers. Its backlink on the master ("Ledger rows") lists
 * every item of the quest. Both are system columns.
 */
export async function ensureQuestRelation(
  questLedgerId: string,
  masterId: string,
): Promise<string> {
  const existing = (await ledgerRelations(questLedgerId))[masterId];
  if (existing) return existing;
  const pair = await createRelationPair(
    questLedgerId,
    masterId,
    {
      name: "Quest",
      description:
        "The quest this item belongs to — its row in the master ledger. Linked by the machinery on every recorded item.",
    },
    "Ledger rows",
  );
  await markColumnSystem(pair.forwardId);
  await markColumnSystem(pair.backlinkId);
  return pair.forwardId;
}

/**
 * Ledger → output-table-row relation, ONE PER OUTPUT TABLE (a relation
 * targets a single table, so a quest capturing into several tables gets
 * several columns), minted when a sitting first captures into that table.
 * System, and ONE-WAY: it adds nothing to the user's table. The user's side
 * of the link is the table's single shared "Quest" column
 * (`ensureOutputQuestColumn`). Ledgers minted before 2026-10-09 keep their
 * old pair — found here and reused; the old backlink is the user's to delete.
 */
export async function ensureOutputRelation(
  questLedgerId: string,
  outputTableId: string,
): Promise<string> {
  const existing = (await ledgerRelations(questLedgerId))[outputTableId];
  if (existing) return existing;
  const target = await prisma.contentNode.findFirst({
    where: { id: outputTableId, deletedAt: null },
    select: { title: true },
  });
  const title = target?.title ?? "Output";
  return createColumn(questLedgerId, {
    name: `Output row · ${title}`.slice(0, 255),
    type: "relation",
    description: `The captured row in "${title}" for this item, when admitted. Linked by the machinery.`.slice(0, 280),
    config: { relationTableId: outputTableId, system: true },
  });
}

/**
 * The user's output table → the quest that captured each row: ONE column per
 * table, shared by every quest of the charter (its target is the master
 * ledger, whose rows are the quests). Find-or-create by TARGET, not by name,
 * so a column the user renamed is still the one — never a second. Not locked:
 * the table is the user's. One-way, so the master gains no column per table.
 */
export async function ensureOutputQuestColumn(
  outputTableId: string,
  masterId: string,
): Promise<string> {
  const cols = await prisma.dataColumn.findMany({
    where: { tableId: outputTableId, deletedAt: null },
    select: { id: true, name: true, type: true, config: true },
    orderBy: { createdAt: "asc" },
  });
  const existing = cols.find((c) => {
    if (c.type !== "relation") return false;
    const cfg = (c.config ?? {}) as { relationTableId?: unknown; isBacklink?: unknown };
    return cfg.relationTableId === masterId && cfg.isBacklink !== true;
  });
  if (existing) return existing.id;
  // "Quest" unless the user already has a column by that name for something
  // else — then say whose quests these are.
  const taken = new Set(cols.map((c) => c.name.trim().toLowerCase()));
  let name = "Quest";
  if (taken.has("quest")) {
    const master = await prisma.contentNode.findFirst({
      where: { id: masterId },
      select: { title: true },
    });
    name = `Quest · ${master?.title ?? "ledger"}`.slice(0, 255);
  }
  return createColumn(outputTableId, {
    name,
    type: "relation",
    description:
      "The quest whose run captured or last updated this row — its row in the charter's master ledger. Linked by the machinery; one column for every quest.",
    config: { relationTableId: masterId },
  });
}

/**
 * The quest labels on a master ledger, newest first — what the model is shown
 * so it CONTINUES a quest instead of minting one per item (owner rule
 * 2026-10-09: reuse by default).
 */
export async function listQuestLabels(
  masterId: string,
  masterCols: Record<string, string>,
): Promise<string[]> {
  const questKey = masterCols["Quest"];
  if (!questKey) return [];
  const rows = await prisma.dataRow.findMany({
    where: { tableId: masterId, deletedAt: null },
    select: { data: true },
    orderBy: { updatedAt: "desc" },
  });
  const labels: string[] = [];
  for (const row of rows) {
    const value = ((row.data ?? {}) as Record<string, unknown>)[questKey];
    if (typeof value === "string" && value.trim() && !labels.includes(value.trim())) {
      labels.push(value.trim());
    }
  }
  return labels;
}

/** Every output relation on a ledger (output-table id → column id) —
 *  recomputed each sitting so tables from earlier sittings stay linkable. */
export async function ledgerOutputRelations(
  questLedgerId: string,
  masterId: string,
): Promise<Record<string, string>> {
  const all = await ledgerRelations(questLedgerId);
  delete all[masterId];
  return all;
}

/** Idempotent row link — the same upsert as POST /data/[id]/links. */
async function linkRows(
  columnId: string,
  fromRowId: string,
  toRowId: string,
): Promise<void> {
  const last = await prisma.dataRowLink.findFirst({
    where: { columnId, fromRowId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  await prisma.dataRowLink.upsert({
    where: { columnId_fromRowId_toRowId: { columnId, fromRowId, toRowId } },
    create: { columnId, fromRowId, toRowId, position: keyAtEnd(last?.position ?? null) },
    update: {},
    select: { id: true },
  });
}

/** Create a system data node (mode inline, no seed rows) with an icon. */
async function createSystemTable(input: {
  userId: string;
  title: string;
  parentId: string | null;
  ownedByNoteId?: string;
  icon: string;
  /**
   * Stamped into `DataPayload.source` so every AI read of this table says
   * what it is (the digest prints it). Until this existed the only marker
   * was the D6 icon plus charter ownership — enough for this module to
   * infer, invisible to the model.
   */
  ledger?: { kind: "master" | "quest"; charterId: string };
  columns: Array<{
    name: string;
    type: string;
    description: string;
    config?: Record<string, unknown>;
    primary?: boolean;
    /**
     * Machinery core column: stamped DataColumnConfig.system so the grid,
     * the column routes and the AI tools refuse to rename / retype / re-
     * option / delete it — this module reads it BY NAME and writes the
     * option ids minted here. Sculpted (AI-shaped, per-matter) columns are
     * NOT system: the user owns those.
     */
    system?: boolean;
  }>;
}): Promise<string> {
  const slug = await generateUniqueSlug(input.title, input.userId);
  const node = await prisma.contentNode.create({
    data: {
      ownerId: input.userId,
      title: input.title,
      slug,
      contentType: "data",
      parentId: input.parentId,
      displayOrder: 0,
      customIcon: input.icon,
      ...(input.ownedByNoteId
        ? { role: "referenced" as const, ownedByNoteId: input.ownedByNoteId }
        : {}),
      dataPayload: {
        create: {
          mode: "inline",
          source: (input.ledger
            ? { ledger: input.ledger }
            : {}) as unknown as Prisma.InputJsonValue,
          searchText: input.title.toLowerCase(),
        },
      },
    },
    select: { id: true },
  });
  // Primary column first (createColumn appends positions in call order and
  // never sets isPrimary, so flip it after creation).
  for (const col of input.columns) {
    await createColumn(node.id, {
      name: col.name,
      type: col.type as Parameters<typeof createColumn>[1]["type"],
      description: col.description,
      config: (col.system
        ? { ...(col.config ?? {}), system: true }
        : col.config) as Parameters<typeof createColumn>[1]["config"],
    });
  }
  const primaryName = input.columns.find((c) => c.primary)?.name;
  if (primaryName) {
    await prisma.dataColumn.updateMany({
      where: { tableId: node.id, name: primaryName },
      data: { isPrimary: true },
    });
  }
  return node.id;
}

// ── Master ledger (D10 find-or-create) ────────────────────────────────────

export async function ensureMasterLedger(
  userId: string,
  charter: { contentId: string; title: string },
): Promise<{
  masterId: string;
  masterCols: Record<string, string>;
  /** Where quest artifacts (ledgers, logs) home: the charter itself when it
   *  is a folder, else its containing folder — one findable cluster, never
   *  root scatter (owner policy 2026-09-02; folder rule 2026-09-11). */
  questHomeFolderId: string | null;
  /** True when THIS call minted the master (mark-time creation reports it). */
  created: boolean;
} | null> {
  const note = await prisma.contentNode.findFirst({
    where: { id: charter.contentId, ownerId: userId, deletedAt: null },
    select: {
      id: true,
      parentId: true,
      contentType: true,
      notePayload: { select: { metadata: true } },
    },
  });
  if (!note) return null;
  // A charter holds its own quest artifacts. A FOLDER charter always did
  // (storing beside it left "Career Hunt I" empty while its ledgers sat in
  // the parent, prod 2026-09-11); a NOTE charter does too since notes hold
  // content (containers.ts; owner D7, 2026-12-02 — #327's own reason: the
  // work a charter commissions belongs under it). The master is ALSO
  // referenced to the charter (ownedByNoteId), so its chip shows it.
  // Where a charter's OUTPUTS go is the user's call in the charter text
  // (output-directives.ts); this is only the quest's own home.
  const questHomeFolderId = canHoldContent(note) ? note.id : note.parentId;
  const meta =
    note.notePayload?.metadata && typeof note.notePayload.metadata === "object"
      ? (note.notePayload.metadata as Record<string, unknown>)
      : {};

  const stamped = meta[MASTER_LEDGER_META_KEY];
  if (typeof stamped === "string") {
    const alive = await prisma.contentNode.findFirst({
      where: { id: stamped, ownerId: userId, contentType: "data", deletedAt: null },
      select: { id: true },
    });
    if (alive) {
      await ensureMasterColumns(alive.id);
      return {
        masterId: alive.id,
        masterCols: await columnKeysByName(alive.id),
        questHomeFolderId,
        created: false,
      };
    }
    // Stamp points at a deleted node — self-heal by re-creating below.
  }

  // ADOPT before minting (prod 2026-09-11): a wiped stamp — the starter
  // scaffold used to replace the payload's metadata — must never cost a
  // second master. The master is referenced to the charter and carries the
  // D6 icon, so find it the way the tree does and re-stamp.
  const adoptable = await prisma.contentNode.findFirst({
    where: {
      ownerId: userId,
      ownedByNoteId: charter.contentId,
      contentType: "data",
      customIcon: "lucide:LibraryBig",
      deletedAt: null,
    },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  if (adoptable) {
    await prisma.notePayload.update({
      where: { contentId: charter.contentId },
      data: {
        metadata: {
          ...meta,
          [MASTER_LEDGER_META_KEY]: adoptable.id,
        } as unknown as Prisma.InputJsonValue,
      },
    });
    logger.info({
      layer: "ai",
      event: "quests:master_adopted",
      summary: `master ledger re-stamped for charter ${charter.title}`,
      attrs: { masterId: adoptable.id, charterId: charter.contentId },
    });
    await ensureMasterColumns(adoptable.id);
    return {
      masterId: adoptable.id,
      masterCols: await columnKeysByName(adoptable.id),
      questHomeFolderId,
      created: false,
    };
  }

  const masterId = await createSystemTable({
    userId,
    title: `${charter.title} — Master Ledger`,
    parentId: questHomeFolderId,
    ownedByNoteId: charter.contentId,
    icon: "lucide:LibraryBig",
    ledger: { kind: "master", charterId: charter.contentId },
    columns: MASTER_COLUMNS.map((c) => ({ ...c, system: true })),
  });
  await prisma.notePayload.update({
    where: { contentId: charter.contentId },
    data: {
      metadata: {
        ...meta,
        [MASTER_LEDGER_META_KEY]: masterId,
      } as unknown as Prisma.InputJsonValue,
    },
  });
  logger.info({
    layer: "ai",
    event: "quests:master_created",
    summary: `master ledger created for charter ${charter.title}`,
    attrs: { masterId, charterId: charter.contentId },
  });
  return {
    masterId,
    masterCols: await columnKeysByName(masterId),
    questHomeFolderId,
    created: true,
  };
}

// ── Hard rule: a quest row never exists without its ledger ───────────────

/**
 * Is this table a charter's master ledger? A cheap gate for the row and cell
 * hooks: one PK lookup on the table, one on its charter (the stamp confirms
 * it).
 *
 * Two markers, in order. The stamped one (`DataPayload.source.ledger`) is
 * authoritative and is what every AI read now names. The older heuristic —
 * D6 icon plus charter ownership — remains the fallback for ledgers minted
 * before the stamp existed, and finding one that way BACKFILLS the stamp, so
 * a ledger upgrades itself the first time anything touches it.
 */
async function masterLedgerCharter(
  userId: string,
  tableId: string,
): Promise<{ contentId: string; questHomeFolderId: string | null } | null> {
  const table = await prisma.contentNode.findFirst({
    where: {
      id: tableId,
      ownerId: userId,
      contentType: "data",
      deletedAt: null,
      ownedByNoteId: { not: null },
      OR: [
        { customIcon: "lucide:LibraryBig" },
        { dataPayload: { source: { path: ["ledger", "kind"], equals: "master" } } },
      ],
    },
    select: {
      ownedByNoteId: true,
      dataPayload: { select: { source: true } },
    },
  });
  if (!table?.ownedByNoteId) return null;
  const stamped = parseLedgerMarker(table.dataPayload?.source);
  // A stamp that says "quest" is a definite NO — the icon query can only
  // have matched a stale icon, and acting on it would mint quests inside an
  // item ledger.
  if (stamped && stamped.kind !== "master") return null;
  const charter = await prisma.contentNode.findFirst({
    where: { id: table.ownedByNoteId, ownerId: userId, deletedAt: null },
    select: {
      id: true,
      parentId: true,
      contentType: true,
      notePayload: { select: { metadata: true } },
    },
  });
  if (!charter) return null;
  const meta = (charter.notePayload?.metadata ?? {}) as Record<string, unknown>;
  if (meta[MASTER_LEDGER_META_KEY] !== tableId) return null;
  // Confirmed a master by the old heuristic — stamp it so the next read (and
  // every AI read of the table) sees the marker instead of re-deriving it.
  if (!stamped) {
    const existingSource =
      table.dataPayload?.source && typeof table.dataPayload.source === "object"
        ? (table.dataPayload.source as Record<string, unknown>)
        : {};
    await prisma.dataPayload
      .update({
        where: { contentId: tableId },
        data: {
          source: {
            ...existingSource,
            ledger: { kind: "master", charterId: charter.id },
          } as unknown as Prisma.InputJsonValue,
        },
      })
      .catch(() => null);
  }
  return {
    contentId: charter.id,
    questHomeFolderId: canHoldContent(charter) ? charter.id : charter.parentId,
  };
}

/**
 * Hard rule (owner, 2026-09-11): a quest row never exists without its quest
 * ledger — "creating the thing creates its ledger", the same rule marking a
 * charter follows. Called by every path that can put a NAMED row into a
 * master ledger outside a run: the grid's cell writes (blank rows are
 * created first and named after), insert_rows, update_row. Rows with a
 * blank Quest name wait for their name. Re-links an existing ledger before
 * minting. Returns how many ledgers were minted or re-linked; a cheap no-op
 * for any other table.
 */
export async function ensureLedgersForMasterRows(
  userId: string,
  tableId: string,
  rowIds: string[],
): Promise<number> {
  if (rowIds.length === 0) return 0;
  const charter = await masterLedgerCharter(userId, tableId);
  if (!charter) return 0;
  const masterCols = await columnKeysByName(tableId);
  const questKey = masterCols["Quest"];
  const ledgerLinkKey = masterCols["Quest ledger"];
  if (!questKey || !ledgerLinkKey) return 0;
  const rows = await prisma.dataRow.findMany({
    where: { id: { in: rowIds }, tableId, deletedAt: null },
    select: { id: true, data: true },
  });
  let count = 0;
  for (const row of rows) {
    const d = (row.data ?? {}) as Record<string, unknown>;
    const label =
      typeof d[questKey] === "string"
        ? (d[questKey] as string).trim().slice(0, 120)
        : "";
    if (!label) continue;
    const links = d[ledgerLinkKey];
    const linked =
      Array.isArray(links) && typeof links[0] === "string" ? links[0] : null;
    if (linked) {
      const alive = await prisma.contentNode.findFirst({
        where: { id: linked, ownerId: userId, contentType: "data", deletedAt: null },
        select: { id: true },
      });
      if (alive) continue;
    }
    const orphan = await prisma.contentNode.findFirst({
      where: {
        ownerId: userId,
        ownedByNoteId: charter.contentId,
        contentType: "data",
        deletedAt: null,
        title: `${label} — Quest Ledger`,
      },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    });
    const ledgerId =
      orphan?.id ??
      (await createSystemTable({
        userId,
        title: `${label} — Quest Ledger`,
        parentId: charter.questHomeFolderId,
        ownedByNoteId: charter.contentId,
        icon: "lucide:Map",
        ledger: { kind: "quest", charterId: charter.contentId },
        columns: QUEST_LEDGER_COLUMNS.map((c) => ({ ...c, system: true })),
      }));
    await ensureQuestRelation(ledgerId, tableId);
    const stamped = await writeCells(tableId, await liveColumns(tableId), [
      { rowId: row.id, columnKey: ledgerLinkKey, value: [ledgerId] },
    ] as CellWrite[]);
    if (!stamped.ok) {
      logger.warn({
        layer: "ai",
        event: "quests:ledger_for_row_refused",
        summary: `master refused the ledger link for quest "${label}"`,
        attrs: { masterId: tableId, questRowId: row.id, questLedgerId: ledgerId },
      });
      continue;
    }
    count += 1;
    logger.info({
      layer: "ai",
      event: "quests:ledger_for_row",
      summary: `quest "${label}" declared in the master — ledger ${orphan ? "re-linked" : "minted"}`,
      attrs: { masterId: tableId, questRowId: row.id, questLedgerId: ledgerId },
    });
  }
  return count;
}

// ── Continue-or-create a quest (D9) ───────────────────────────────────────

type EnsureQuestInput = Parameters<typeof ensureQuestUnlocked>[0];

/**
 * Continue-or-create, SERIALISED per (master ledger, label) (MCP-CHARTERS-
 * AND-SCHEMA-PLAN, owner 2026-12-01). The continue path scans the master for
 * the label and the create path mints a ledger table + master row across
 * several transactions, so two runs starting the same NEW quest at the same
 * moment both missed it and each minted a ledger. A transaction-scoped
 * advisory lock on the pair makes the second caller wait, re-scan, find the
 * first's quest and continue it. Different quests (or masters) never wait
 * on each other. The lock is released when the holding transaction ends,
 * so a crashed caller cannot leave it held.
 */
export async function ensureQuest(input: EnsureQuestInput): ReturnType<typeof ensureQuestUnlocked> {
  const key = `quest:${input.masterId}:${input.questLabel.trim().slice(0, 120).toLowerCase()}`;
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${key})::bigint)`;
      return ensureQuestUnlocked(input);
    },
    // Creating a quest mints a table: the transaction (and so the lock) may
    // be held for a while; a waiter's wait counts against its own timeout.
    { timeout: 60_000, maxWait: 30_000 },
  );
}

async function ensureQuestUnlocked(input: {
  userId: string;
  charterTitle: string;
  /** The charter this quest belongs to — its ledger is referenced to it. */
  charterId: string;
  masterId: string;
  masterCols: Record<string, string>;
  questLabel: string;
  objective: string;
  targetFolderId: string | null;
  outputTableId?: string;
  questLogId?: string;
  /**
   * AI-sculpted ledger columns (§3.6): shaped per matter at CREATION only —
   * a scoring task adds its criteria, a collection task adds none. Merged
   * after the machinery core; names colliding with core columns are
   * dropped. Ignored when continuing a quest that already has a ledger.
   */
  extraColumns?: Array<{ name: string; type: string; description: string }>;
}): Promise<{
  questRowId: string;
  questLedgerId: string;
  /** v2: the ledger's "Quest" relation column (ledger row → master row). */
  questRelationColumnId: string;
  continued: boolean;
} | null> {
  const { userId, masterId, masterCols } = input;
  const label = input.questLabel.trim().slice(0, 120);
  const questKey = masterCols["Quest"];
  const ledgerLinkKey = masterCols["Quest ledger"];
  if (!questKey || !ledgerLinkKey) return null;

  // Quest-ledger schema: machinery core (SYSTEM columns) + sculpted extras.
  const coreNames = new Set(
    QUEST_LEDGER_COLUMNS.map((c) => c.name.toLowerCase()),
  );
  const sculpted = (input.extraColumns ?? [])
    .filter((c) => c.name.trim() && !coreNames.has(c.name.trim().toLowerCase()))
    .slice(0, 8)
    .map((c) => ({
      name: c.name.trim().slice(0, 60),
      type: c.type,
      description: c.description.trim().slice(0, 300),
    }));
  const mintQuestLedger = () =>
    createSystemTable({
      userId,
      title: `${label} — Quest Ledger`,
      parentId: input.targetFolderId,
      // Referenced to the charter like the master, so the charter's
      // reference chip is the one place every quest artifact is found.
      ownedByNoteId: input.charterId,
      icon: "lucide:Map",
      ledger: { kind: "quest", charterId: input.charterId },
      columns: [
        ...QUEST_LEDGER_COLUMNS.map((c) => ({ ...c, system: true })),
        ...sculpted,
      ],
    });
  const today = new Date().toISOString().slice(0, 10);

  // Continue: case-insensitive label match over the master's rows (a master
  // holds dozens of quests at most — a scan is the simple, correct lookup).
  const rows = await prisma.dataRow.findMany({
    where: { tableId: masterId, deletedAt: null },
    select: { id: true, data: true },
  });
  const existing = rows.find((r) => {
    const v = ((r.data ?? {}) as Record<string, unknown>)[questKey];
    return typeof v === "string" && v.trim().toLowerCase() === label.toLowerCase();
  });
  if (existing) {
    const d = (existing.data ?? {}) as Record<string, unknown>;
    const links = d[ledgerLinkKey];
    let ledgerId =
      Array.isArray(links) && typeof links[0] === "string" ? links[0] : null;
    if (ledgerId) {
      const alive = await prisma.contentNode.findFirst({
        where: { id: ledgerId, ownerId: userId, contentType: "data", deletedAt: null },
        select: { id: true },
      });
      if (!alive) ledgerId = null;
    }
    // A quest row with no live ledger is the user's own declaration of a
    // quest — typed into the master grid or inserted by the AI (the master
    // is visible from mark time now) — or a row whose ledger was trashed.
    // This used to return null, and the run silently fell back to the
    // markdown-only path. Mint the ledger and complete the row instead.
    const healed = !ledgerId;
    let relinked = false;
    if (!ledgerId) {
      // RE-LINK before re-minting: cells are the user's to edit (owner,
      // 2026-09-11), so a cleared link cell must not cost a duplicate
      // ledger. The ledger is found the way the tree finds it — referenced
      // to this charter, under the quest's name.
      const orphan = await prisma.contentNode.findFirst({
        where: {
          ownerId: userId,
          ownedByNoteId: input.charterId,
          contentType: "data",
          deletedAt: null,
          title: `${label} — Quest Ledger`,
        },
        select: { id: true },
        orderBy: { createdAt: "asc" },
      });
      relinked = !!orphan;
      ledgerId = orphan?.id ?? (await mintQuestLedger());
    }
    // Output tables ACCUMULATE (owner question, 2026-09-11: "what if there
    // are multiple output tables?"): the contentLink cell is an array, so a
    // sitting that captures into a new table appends it; nothing is dropped.
    const priorOutputs = Array.isArray(d[masterCols["Output table"]])
      ? (d[masterCols["Output table"]] as unknown[]).filter(
          (x): x is string => typeof x === "string",
        )
      : [];
    const outputs =
      input.outputTableId && !priorOutputs.includes(input.outputTableId)
        ? [...priorOutputs, input.outputTableId]
        : null;
    // Sittings is ADDED under compare-and-set: two runs continuing the same
    // quest at once must count two sittings (MCP-CHARTERS-AND-SCHEMA-PLAN
    // §A4). A stale read re-reads the row and adds again.
    let current = d;
    let stamped: Awaited<ReturnType<typeof writeCells>> = { ok: false, results: [] };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const sittingsCell = current[masterCols["Sittings"]];
      const sittings = typeof sittingsCell === "number" ? sittingsCell : 0;
      const objectiveBlank =
        typeof d[masterCols["Objective"]] !== "string" ||
        !(d[masterCols["Objective"]] as string).trim();
      const writes: CellWrite[] = [
        {
          rowId: existing.id,
          columnKey: masterCols["Sittings"],
          value: sittings + 1,
          expect: sittingsCell as CellWrite["expect"],
          hasExpectation: true,
        },
        { rowId: existing.id, columnKey: masterCols["Last sitting"], value: today },
        { rowId: existing.id, columnKey: masterCols["Status"], value: "opt-active" },
        ...(healed
          ? [
              { rowId: existing.id, columnKey: ledgerLinkKey, value: [ledgerId] },
              ...(typeof d[masterCols["Started"]] === "string"
                ? []
                : [{ rowId: existing.id, columnKey: masterCols["Started"], value: today }]),
              ...(objectiveBlank
                ? [{ rowId: existing.id, columnKey: masterCols["Objective"], value: input.objective.slice(0, 2000) }]
                : []),
            ]
          : []),
        ...(input.questLogId
          ? [{ rowId: existing.id, columnKey: masterCols["Quest log"], value: [input.questLogId] }]
          : []),
        ...(outputs
          ? [{ rowId: existing.id, columnKey: masterCols["Output table"], value: outputs }]
          : []),
      ] as CellWrite[];
      stamped = await writeCells(masterId, await liveColumns(masterId), writes);
      if (stamped.ok || !stamped.results.some((r) => r.status === "stale")) break;
      const fresh = await prisma.dataRow.findFirst({
        where: { id: existing.id, tableId: masterId, deletedAt: null },
        select: { data: true },
      });
      if (!fresh) break;
      current = (fresh.data ?? {}) as Record<string, unknown>;
    }
    if (!stamped.ok) {
      // A refused stamp means the master no longer matches this module (a
      // column the machinery needs is gone or retyped). Say so loudly rather
      // than run a sitting the master will never record.
      logger.warn({
        layer: "ai",
        event: "quests:master_stamp_refused",
        summary: `master ledger refused the sitting stamp for quest "${label}"`,
        attrs: {
          masterId,
          questRowId: existing.id,
          refused: JSON.stringify(stamped.results).slice(0, 2000),
        },
      });
      return null;
    }
    if (healed) {
      logger.info({
        layer: "ai",
        event: "quests:ledger_healed",
        summary: relinked
          ? `quest "${label}" had a cleared ledger link — re-linked its ledger`
          : `quest "${label}" had no live ledger — minted and linked`,
        attrs: { masterId, questRowId: existing.id, questLedgerId: ledgerId, relinked },
      });
    }
    // v2 upgrade path: a v1 ledger gains its "Quest" relation here.
    const questRelationColumnId = await ensureQuestRelation(ledgerId, masterId);
    return {
      questRowId: existing.id,
      questLedgerId: ledgerId,
      questRelationColumnId,
      continued: true,
    };
  }

  // Create: quest ledger (+ its "Quest" relation to the master) + master row.
  const questLedgerId = await mintQuestLedger();
  const questRelationColumnId = await ensureQuestRelation(questLedgerId, masterId);
  const [questRowId] = await createRows(masterId, await liveColumns(masterId), 1, userId);
  const writes: CellWrite[] = [
    { rowId: questRowId, columnKey: questKey, value: label },
    { rowId: questRowId, columnKey: masterCols["Objective"], value: input.objective.slice(0, 2000) },
    { rowId: questRowId, columnKey: masterCols["Status"], value: "opt-active" },
    { rowId: questRowId, columnKey: masterCols["Started"], value: today },
    { rowId: questRowId, columnKey: masterCols["Last sitting"], value: today },
    { rowId: questRowId, columnKey: masterCols["Sittings"], value: 1 },
    { rowId: questRowId, columnKey: ledgerLinkKey, value: [questLedgerId] },
    ...(input.outputTableId
      ? [{ rowId: questRowId, columnKey: masterCols["Output table"], value: [input.outputTableId] }]
      : []),
    ...(input.questLogId
      ? [{ rowId: questRowId, columnKey: masterCols["Quest log"], value: [input.questLogId] }]
      : []),
  ] as CellWrite[];
  const written = await writeCells(masterId, await liveColumns(masterId), writes);
  if (!written.ok) {
    logger.warn({
      layer: "ai",
      event: "quests:master_row_refused",
      summary: `master ledger refused the new quest row for "${label}"`,
      attrs: {
        masterId,
        questRowId,
        questLedgerId,
        refused: JSON.stringify(written.results).slice(0, 2000),
      },
    });
    return null;
  }
  logger.info({
    layer: "ai",
    event: "quests:created",
    summary: `quest "${label}" created (ledger + master row)`,
    attrs: { masterId, questRowId, questLedgerId },
  });
  return { questRowId, questLedgerId, questRelationColumnId, continued: false };
}

// ── Per-item dual-write (upsert by item key; continuous across sittings) ──

export async function recordQuestItem(input: {
  userId: string;
  quest: QuestInfo;
  item: {
    key: string;
    label?: string;
    url?: string;
    keyTier?: "url" | "label" | "row";
    status: "done" | "unreadable" | "blocked" | "capture-failed";
    fit?: number;
    qualified?: boolean;
    verdict?: string;
    outputRowId?: string;
    /** The output table that row lives in — selects the v2 relation column. */
    outputTableId?: string;
    /**
     * Values for SCULPTED ledger columns (name → value) — resolved through
     * the quest's column map; unknown names are skipped, and the cell
     * encoder inside writeCells still validates every value.
     */
    extraCells?: Record<string, unknown>;
  };
}): Promise<{ rowId: string; updated: boolean } | null> {
  const { quest, item } = input;
  const cols = quest.ledgerCols;
  const itemKeyCol = cols["Item"];
  if (!itemKeyCol) return null;

  const existing = await prisma.dataRow.findFirst({
    where: {
      tableId: quest.questLedgerId,
      deletedAt: null,
      data: { path: [itemKeyCol], equals: item.key },
    },
    select: { id: true, data: true },
  });
  const priorPass = existing
    ? Number(((existing.data ?? {}) as Record<string, unknown>)[cols["Pass"]]) || 0
    : 0;
  const rowId =
    existing?.id ??
    (await createRows(quest.questLedgerId, await liveColumns(quest.questLedgerId), 1, input.userId))[0];

  const statusOption = `opt-${item.status}`;
  const tierOption = item.keyTier ? `opt-${item.keyTier}` : undefined;
  const writes: CellWrite[] = [
    { rowId, columnKey: itemKeyCol, value: item.key },
    ...(item.label ? [{ rowId, columnKey: cols["Label"], value: item.label.slice(0, 255) }] : []),
    ...(item.url ? [{ rowId, columnKey: cols["URL"], value: item.url }] : []),
    ...(tierOption ? [{ rowId, columnKey: cols["Key tier"], value: tierOption }] : []),
    { rowId, columnKey: cols["Status"], value: statusOption },
    { rowId, columnKey: cols["Pass"], value: priorPass + 1 },
    ...(typeof item.fit === "number" ? [{ rowId, columnKey: cols["Fit"], value: Math.round(item.fit) }] : []),
    ...(typeof item.qualified === "boolean" ? [{ rowId, columnKey: cols["Qualified"], value: item.qualified }] : []),
    ...(item.verdict ? [{ rowId, columnKey: cols["Verdict"], value: item.verdict.slice(0, 2000) }] : []),
    ...(item.outputRowId ? [{ rowId, columnKey: cols["Output row"], value: item.outputRowId }] : []),
    { rowId, columnKey: cols["Sitting"], value: quest.sittingId },
    ...(item.extraCells
      ? Object.entries(item.extraCells).flatMap(([name, value]) => {
          const key = cols[name];
          return key ? [{ rowId, columnKey: key, value }] : [];
        })
      : []),
  ] as CellWrite[];
  const result = await writeCells(
    quest.questLedgerId,
    await liveColumns(quest.questLedgerId),
    writes,
  );
  if (!result.ok) return null;
  // Row-level attachment (v2): the item links to its quest row, and an
  // admitted item links to its captured row in THAT output table. Links are
  // additive and survive cell edits; a link failure never unwrites the row.
  try {
    if (quest.questRelationColumnId) {
      await linkRows(quest.questRelationColumnId, rowId, quest.questRowId);
    }
    const outCol =
      item.outputRowId && item.outputTableId
        ? quest.outputRelations?.[item.outputTableId]
        : undefined;
    if (outCol && item.outputRowId) {
      await linkRows(outCol, rowId, item.outputRowId);
    }
    // The user's side: the captured row names its quest in the table's one
    // shared "Quest" column.
    const questCol =
      item.outputRowId && item.outputTableId
        ? quest.outputQuestColumns?.[item.outputTableId]
        : undefined;
    if (questCol && item.outputRowId) {
      await linkRows(questCol, item.outputRowId, quest.questRowId);
    }
  } catch (error) {
    logger.warn({
      layer: "ai",
      event: "quests:link_failed",
      summary: "quest item row written, but its relation link failed",
      error,
      attrs: { questLedgerId: quest.questLedgerId, rowId },
    });
  }
  return { rowId, updated: !!existing };
}

/** Item keys this quest has already scored (REJECTS INCLUDED) — the
 *  plan-time dedup memory that the output table alone cannot provide. */
export async function questSeenKeys(
  userId: string,
  quest: Pick<QuestInfo, "questLedgerId" | "ledgerCols">,
): Promise<Set<string>> {
  const itemKeyCol = quest.ledgerCols["Item"];
  const statusCol = quest.ledgerCols["Status"];
  const seen = new Set<string>();
  if (!itemKeyCol) return seen;
  const rows = await prisma.dataRow.findMany({
    where: { tableId: quest.questLedgerId, deletedAt: null },
    select: { data: true },
  });
  for (const r of rows) {
    const d = (r.data ?? {}) as Record<string, unknown>;
    const key = d[itemKeyCol];
    const status = statusCol ? d[statusCol] : undefined;
    if (typeof key === "string" && key && status !== "opt-pending") {
      seen.add(key.trim().toLowerCase());
    }
  }
  return seen;
}

/** Count of rows this SITTING has touched — P4b's row-derived enforcement. */
export async function sittingRecordedCount(
  quest: Pick<QuestInfo, "questLedgerId" | "ledgerCols" | "sittingId">,
): Promise<number> {
  const sittingCol = quest.ledgerCols["Sitting"];
  if (!sittingCol) return 0;
  return prisma.dataRow.count({
    where: {
      tableId: quest.questLedgerId,
      deletedAt: null,
      data: { path: [sittingCol], equals: quest.sittingId },
    },
  });
}

/** Link the quest-log note onto the master row (called once the ledger
 *  note exists — the note is created after the quest in the propose flow). */
export async function setQuestLog(input: {
  masterId: string;
  questRowId: string;
  masterCols: Record<string, string>;
  questLogId: string;
}): Promise<void> {
  const col = input.masterCols["Quest log"];
  if (!col) return;
  await writeCells(input.masterId, await liveColumns(input.masterId), [
    { rowId: input.questRowId, columnKey: col, value: [input.questLogId] },
  ] as CellWrite[]);
}

// ── Sitting close (cumulative master facts) ───────────────────────────────

export async function closeSitting(input: {
  userId: string;
  quest: Pick<QuestInfo, "masterId" | "questRowId" | "questLedgerId" | "masterCols" | "ledgerCols">;
  totals: { items: number; qualified?: number; tokens?: number; costUsd?: number };
}): Promise<boolean> {
  const { quest, totals } = input;
  const cols = quest.masterCols;
  // Qualified is DERIVED from ledger rows, never model-asserted arithmetic
  // (checkable-reconciliation doctrine, §3.6): the count of unique items
  // currently marked qualified in the quest ledger. A model-passed total
  // was both trust-the-narrator and double-counting under refresh sittings
  // (owner smoke: 10 "qualified" for 4 unique items).
  const qualifiedKey = quest.ledgerCols["Qualified"];
  const derivedQualified = qualifiedKey
    ? await prisma.dataRow.count({
        where: {
          tableId: quest.questLedgerId,
          deletedAt: null,
          data: { path: [qualifiedKey], equals: true },
        },
      })
    : null;
  const columns = await liveColumns(quest.masterId);

  // Counters are ADDED under compare-and-set: each write carries the value
  // it was computed from, so two runs closing the same quest at once (an
  // MCP routine and an in-app run) cannot lose one another's increment —
  // the loser re-reads and adds again (MCP-CHARTERS-AND-SCHEMA-PLAN §A4).
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const row = await prisma.dataRow.findFirst({
      where: { id: quest.questRowId, tableId: quest.masterId, deletedAt: null },
      select: { id: true, data: true },
    });
    if (!row) return false;
    const d = (row.data ?? {}) as Record<string, unknown>;
    const num = (key: string) => (typeof d[key] === "number" ? (d[key] as number) : 0);
    const add = (key: string | undefined, value: number): CellWrite[] =>
      key ? [{ rowId: row.id, columnKey: key, value, expect: d[key] as CellWrite["expect"], hasExpectation: true }] : [];
    const writes: CellWrite[] = [
      ...add(cols["Items"], num(cols["Items"]) + totals.items),
      ...(derivedQualified !== null && cols["Qualified"]
        ? [{ rowId: row.id, columnKey: cols["Qualified"], value: derivedQualified }]
        : typeof totals.qualified === "number"
          ? add(cols["Qualified"], num(cols["Qualified"]) + totals.qualified)
          : []),
      ...(typeof totals.tokens === "number" ? add(cols["Tokens"], num(cols["Tokens"]) + totals.tokens) : []),
      ...(typeof totals.costUsd === "number"
        ? add(cols["Est. cost"], Math.round((num(cols["Est. cost"]) + totals.costUsd) * 1000) / 1000)
        : []),
    ];
    const result = await writeCells(quest.masterId, columns, writes);
    if (result.ok) return true;
    if (!result.results.some((r) => r.status === "stale")) return false;
  }
  return false;
}
