/**
 * A demo's own databases: create, clear, save a seed, reset to it, delete
 * (L3; owner decision 2026-12-08 — "nuking is on the table, but only for Live
 * Demo databases").
 *
 * Every operation goes through `demoOwnsDatabase`: a database outside the
 * demo is refused, whoever asks (the MCP's garden_demo_data, the Live Demo
 * tab). Databases elsewhere keep their ordinary rules — row deletes only,
 * under each table's AI deletion policy. Pinned by `demos:gateway:check`.
 *
 * Seeds are a JSON file of row data (keyed by the immutable column keys) in
 * the owner's storage, so "Reset to seed" survives column renames; cells of
 * columns removed since are dropped. Deleting a database moves it to the
 * trash (Put Back restores it); clearing soft-deletes the rows.
 */

import { prisma } from "@/lib/database/client";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { trashContent } from "@/lib/domain/content/trash-content";
import { applyLinkedSchema, LinkedSchemaError, type LinkedColumnSpec } from "@/lib/domain/data/server/linked-schema";
import { createRows, softDeleteRows, writeCells } from "@/lib/domain/data/server/mutations";
import { loadTable } from "@/lib/domain/data/server/queries";
import { GATEWAY_WRITABLE_TYPES } from "../lib/actions";
import { demoOwnsDatabase, listDemoDatabases, matchDatabase } from "./actions";
import { patchDemoSettings, type DemoRecord } from "./service";

export type DemoDataOp = "create" | "clear" | "save-seed" | "reset" | "delete";
export const DEMO_DATA_OPS: readonly DemoDataOp[] = ["create", "clear", "save-seed", "reset", "delete"];

export const SEED_MAX_ROWS = 1_000;
export const SEED_MAX_BYTES = 512 * 1024;

export interface DemoDataInput {
  op: DemoDataOp;
  /** clear · save-seed · reset · delete: a database inside the demo (title, path or id). */
  database?: string;
  /** create */
  title?: string;
  folder?: string;
  columns?: Array<{ name: string; type: string; options?: string[]; description?: string }>;
}

export interface DemoDataOutcome {
  ok: boolean;
  message: string;
  databaseId?: string;
}

function seedKey(demoId: string, databaseId: string): string {
  return `live-demos/${demoId}/seeds/${databaseId}.json`;
}

async function liveRowIds(tableId: string): Promise<string[]> {
  const rows = await prisma.dataRow.findMany({ where: { tableId, deletedAt: null }, select: { id: true } });
  return rows.map((r) => r.id);
}

async function resolveFolder(demo: DemoRecord, folder: string | undefined): Promise<{ id?: string; error?: string }> {
  if (!folder || !folder.trim() || folder.trim() === "/") return { id: demo.contentId };
  let parentId = demo.contentId;
  for (const part of folder.split("/").map((p) => p.trim()).filter(Boolean)) {
    const next = await prisma.contentNode.findFirst({
      where: { parentId, title: part, contentType: "folder", deletedAt: null, ownerId: demo.ownerId },
      select: { id: true },
    });
    if (!next) return { error: `No folder "${folder}" inside the demo. Leave folder out to put the database at the demo's top level.` };
    parentId = next.id;
  }
  return { id: parentId };
}

async function create(demo: DemoRecord, input: DemoDataInput): Promise<DemoDataOutcome> {
  const title = input.title?.trim();
  if (!title) return { ok: false, message: "create needs a title." };
  const columns = input.columns ?? [];
  if (columns.length === 0) return { ok: false, message: "create needs at least one column (the first is the row's title)." };
  // Demo databases hold plain values only: everything a visitor can send or a page can show.
  const refused = columns.filter((c) => !GATEWAY_WRITABLE_TYPES.has(c.type));
  if (refused.length) {
    return {
      ok: false,
      message: `Demo databases use plain columns (${[...GATEWAY_WRITABLE_TYPES].join(", ")}). Not allowed: ${refused.map((c) => `${c.name} (${c.type})`).join(", ")}.`,
    };
  }
  const existing = await listDemoDatabases(demo);
  if (existing.some((d) => d.title.trim().toLowerCase() === title.toLowerCase())) {
    return { ok: false, message: `The demo already has a database called "${title}".` };
  }
  const folder = await resolveFolder(demo, input.folder);
  if (folder.error) return { ok: false, message: folder.error };
  const specs: LinkedColumnSpec[] = columns.map((c, i) => ({
    name: c.name,
    type: c.type as LinkedColumnSpec["type"],
    description: c.description ?? null,
    primary: i === 0,
    ...(c.options?.length ? { options: c.options.map((label) => ({ label })) } : {}),
  }));
  try {
    const result = await applyLinkedSchema(demo.ownerId, { tables: [{ title, parentId: folder.id, columns: specs }] });
    const created = result.tables[0];
    return { ok: true, databaseId: created.id, message: `Created the database "${created.title}" inside the demo with ${columns.length} column${columns.length === 1 ? "" : "s"}.` };
  } catch (error) {
    if (error instanceof LinkedSchemaError) return { ok: false, message: error.message };
    throw error;
  }
}

export async function runDemoDataOp(demo: DemoRecord, input: DemoDataInput, userId: string): Promise<DemoDataOutcome> {
  if (input.op === "create") return create(demo, input);

  if (!input.database?.trim()) return { ok: false, message: `${input.op} needs the database (its title or path inside the demo).` };
  const databases = await listDemoDatabases(demo);
  const match = matchDatabase(input.database, databases);
  // Not inside this demo — refused whatever it is. Other databases keep their own rules.
  if (!match.db) {
    return { ok: false, message: `Only databases inside this Live Demo can be cleared, reset or deleted here: ${match.error}` };
  }
  const db = match.db;
  if (!(await demoOwnsDatabase(demo, db.id))) return { ok: false, message: `"${db.title}" isn't inside this demo.` };

  switch (input.op) {
    case "clear": {
      const ids = await liveRowIds(db.id);
      const removed = await softDeleteRows(db.id, ids, userId);
      return { ok: true, databaseId: db.id, message: `Cleared ${removed} row${removed === 1 ? "" : "s"} from "${db.title}".` };
    }
    case "save-seed": {
      const rows = await prisma.dataRow.findMany({
        where: { tableId: db.id, deletedAt: null },
        orderBy: { sortKey: "asc" },
        select: { data: true },
        take: SEED_MAX_ROWS + 1,
      });
      if (rows.length > SEED_MAX_ROWS) return { ok: false, message: `A seed holds at most ${SEED_MAX_ROWS} rows; "${db.title}" has more.` };
      const bytes = Buffer.from(JSON.stringify({ version: 1, rows: rows.map((r) => r.data) }), "utf8");
      if (bytes.length > SEED_MAX_BYTES) return { ok: false, message: `"${db.title}" is too large to save as a seed (over ${SEED_MAX_BYTES / 1024} KB).` };
      const key = seedKey(demo.contentId, db.id);
      const storage = await getUserStorageProvider(demo.ownerId);
      await storage.uploadFile(key, bytes, "application/json");
      await patchDemoSettings(demo, { seeds: { ...demo.settings.seeds, [db.id]: { key, savedAt: new Date().toISOString(), rows: rows.length } } });
      return { ok: true, databaseId: db.id, message: `Saved ${rows.length} row${rows.length === 1 ? "" : "s"} of "${db.title}" as its seed. Reset to seed restores exactly these.` };
    }
    case "reset": {
      const seed = demo.settings.seeds[db.id];
      if (!seed) return { ok: false, message: `"${db.title}" has no saved seed. Save one first (save-seed) when its rows look the way a pitch should start.` };
      const storage = await getUserStorageProvider(demo.ownerId);
      const text = await new Response(await storage.getFileStream(seed.key)).text();
      const parsed = JSON.parse(text) as { rows?: Array<Record<string, unknown>> };
      const seedRows = Array.isArray(parsed.rows) ? parsed.rows : [];
      const table = await loadTable(db.id);
      if (!table) return { ok: false, message: `"${db.title}" couldn't be loaded.` };
      const live = table.columns.filter((c) => !c.deletedAt);
      const keys = new Set(live.map((c) => c.key));
      const removed = await softDeleteRows(db.id, await liveRowIds(db.id), userId);
      const ids = await createRows(db.id, live, seedRows.length, demo.ownerId);
      const writes = ids.flatMap((rowId, i) =>
        Object.entries(seedRows[i] ?? {})
          .filter(([key]) => keys.has(key))
          .map(([columnKey, value]) => ({ rowId, columnKey, value })),
      );
      await writeCells(db.id, live, writes);
      return { ok: true, databaseId: db.id, message: `Reset "${db.title}" to its seed: removed ${removed} row${removed === 1 ? "" : "s"}, restored ${ids.length}.` };
    }
    case "delete": {
      await trashContent({ userId, id: db.id });
      if (demo.settings.seeds[db.id]) {
        const { [db.id]: _dropped, ...rest } = demo.settings.seeds;
        await patchDemoSettings(demo, { seeds: rest });
      }
      return { ok: true, databaseId: db.id, message: `Moved "${db.title}" to the trash (Put Back restores it). Actions that use it stop working until it's back.` };
    }
    default:
      return { ok: false, message: `Unknown operation. One of: ${DEMO_DATA_OPS.join(", ")}.` };
  }
}
