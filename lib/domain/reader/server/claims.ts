/**
 * Highlight → Claim (RESEARCH-READER-PLAN.md §2.3, Principle 2): the core
 * loop "unrefined → structured". A highlight in a book or paper becomes a
 * row in a Claims database beside it — the claim (the note, or the quote),
 * the quote itself, where it is, the paper or book it came from (a real
 * content link), and a status to work through.
 *
 * One "Claims" table per folder, found by name (and its Annotation column)
 * or created there, so the user's folders decide which claims sit together.
 * Re-sending a highlight updates its row (the Annotation column is the
 * dedupe identity), never a second copy.
 */

import "server-only";
import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import type { CaptureConfig } from "@/lib/domain/data/capture-core";
import { captureUpsertRow } from "@/lib/domain/data/server/capture";
import { createColumn } from "@/lib/domain/data/server/mutations";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { placeExistingRow } from "@/lib/domain/content/sibling-slot";
import { buildDefaultView } from "@/lib/domain/data";
import { readerDb } from "../db";
import { parseContentTargetKey, type ReaderLocator } from "../types";
import { ReaderFetchError } from "./http";

const TABLE_TITLE = "Claims";
const IDENTITY_COLUMN = "Annotation";

const STATUS_OPTIONS = [
  { id: "claim-to-check", label: "To check", color: "gray", group: "todo" },
  { id: "claim-supported", label: "Supported", color: "green", group: "done" },
  { id: "claim-disputed", label: "Disputed", color: "red", group: "done" },
  { id: "claim-background", label: "Background", color: "blue", group: "done" },
];

const CLAIMS_COLUMNS: Array<{ name: string; type: string; description: string; config?: Record<string, unknown>; primary?: boolean }> = [
  { name: "Claim", type: "text", description: "The claim in your words (your note on the highlight), or the quote when there was no note.", primary: true },
  { name: "Status", type: "status", description: "Where this claim stands in your reading.", config: { options: STATUS_OPTIONS } },
  { name: "Source", type: "contentLink", description: "The paper or book the highlight is in." },
  { name: "Quote", type: "longText", description: "The highlighted passage, verbatim." },
  { name: "Where", type: "text", description: "Page, chapter or section." },
  { name: IDENTITY_COLUMN, type: "text", description: "The highlight this row came from (its id) — keeps a re-sent highlight to one row." },
];

async function findClaimsTable(ownerId: string, folderId: string | null): Promise<string | null> {
  const table = await prisma.contentNode.findFirst({
    where: {
      ownerId,
      parentId: folderId,
      title: TABLE_TITLE,
      contentType: "data",
      deletedAt: null,
      dataPayload: { mode: "inline", columns: { some: { name: IDENTITY_COLUMN, deletedAt: null } } },
    },
    select: { id: true },
  });
  return table?.id ?? null;
}

async function createClaimsTable(ownerId: string, folderId: string | null): Promise<string> {
  const view = buildDefaultView();
  const node = await prisma.contentNode.create({
    data: {
      ownerId,
      title: TABLE_TITLE,
      slug: await generateUniqueSlug(TABLE_TITLE, ownerId),
      contentType: "data",
      parentId: folderId,
      displayOrder: 0,
      dataPayload: {
        create: {
          mode: "inline",
          source: {} as unknown as Prisma.InputJsonValue,
          searchText: "claims",
          views: {
            create: [
              {
                ownerId,
                name: "Claims",
                mode: view.mode,
                access: view.access,
                section: view.section,
                filters: view.filters as unknown as Prisma.InputJsonValue,
                sorts: view.sorts as unknown as Prisma.InputJsonValue,
                groupByColumnId: view.groupByColumnId,
                columnPrefs: view.columnPrefs as unknown as Prisma.InputJsonValue,
                config: view.config as unknown as Prisma.InputJsonValue,
                position: view.position,
              },
            ],
          },
        },
      },
    },
    select: { id: true },
  });
  for (const column of CLAIMS_COLUMNS) {
    await createColumn(node.id, {
      name: column.name,
      type: column.type as Parameters<typeof createColumn>[1]["type"],
      description: column.description,
      config: column.config as Parameters<typeof createColumn>[1]["config"],
    });
  }
  await prisma.dataColumn.updateMany({ where: { tableId: node.id, name: "Claim" }, data: { isPrimary: true } });
  await placeExistingRow({ ownerId, rowId: node.id, parentId: folderId, placement: "top" });
  return node.id;
}

export interface ClaimResult {
  tableId: string;
  rowId: string;
  status: "created" | "updated";
  tableCreated: boolean;
  folderTitle: string | null;
}

export async function sendAnnotationToClaims(ownerId: string, annotationId: string): Promise<ClaimResult> {
  const annotation = await readerDb.readerAnnotation.findFirst({ where: { id: annotationId, ownerId } });
  if (!annotation) throw new ReaderFetchError("Annotation not found", 404);
  const sourceId = parseContentTargetKey(annotation.targetKey);
  if (!sourceId) throw new ReaderFetchError("Claims come from highlights in books and papers", 400);
  const source = await prisma.contentNode.findFirst({
    where: { id: sourceId, ownerId, deletedAt: null },
    select: { title: true, parentId: true, parent: { select: { title: true } } },
  });
  if (!source) throw new ReaderFetchError("The book or paper is gone", 404);

  const locator = annotation.locator as ReaderLocator;
  const quote = locator.text?.highlight?.trim() ?? "";
  const note = annotation.body?.trim() ?? "";
  if (!quote && !note) throw new ReaderFetchError("This mark has no text to make a claim from", 400);

  let tableId = await findClaimsTable(ownerId, source.parentId);
  const tableCreated = !tableId;
  if (!tableId) tableId = await createClaimsTable(ownerId, source.parentId);

  const columns = await prisma.dataColumn.findMany({ where: { tableId, deletedAt: null }, select: { key: true, name: true, type: true } });
  const identity = columns.find((column) => column.name === IDENTITY_COLUMN);
  const config: CaptureConfig = {
    tableId,
    tableTitle: TABLE_TITLE,
    admission: "all",
    columns,
    ...(identity ? { dedupeColumnKey: identity.key, dedupeColumnName: identity.name } : {}),
  };
  const claim = (note || quote).replace(/\s+/g, " ");
  const result = await captureUpsertRow({
    userId: ownerId,
    config,
    cells: {
      Claim: claim.length > 280 ? `${claim.slice(0, 279)}…` : claim,
      ...(tableCreated || !note ? { Status: "To check" } : {}),
      Source: [sourceId],
      ...(quote ? { Quote: quote.slice(0, 20_000) } : {}),
      ...(locator.label ? { Where: locator.label.slice(0, 200) } : {}),
    },
    dedupeValue: annotation.id,
  });
  if (result.status === "rejected" || !result.rowId) {
    throw new ReaderFetchError(`Couldn't add the claim: ${(result.errors ?? []).join("; ") || "rejected"}`, 422);
  }
  return { tableId, rowId: result.rowId, status: result.status, tableCreated, folderTitle: source.parent?.title ?? null };
}
