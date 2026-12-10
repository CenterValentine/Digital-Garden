/**
 * Hypothesis — the user's web and PDF annotations (RESEARCH-READER-PLAN.md §5.6).
 *
 * Hypothesis anchors exactly as we do (W3C TextQuoteSelector: exact + prefix
 * + suffix), so an annotation made on a paper's publisher page or PDF lands
 * on the saved Work as a quote the reader re-finds in the PDF or reflowed text
 * (`lib/domain/reader/anchoring.ts`). Works are matched by the identifiers
 * the annotated URL carries (DOI in the path, arXiv, PubMed, the URL itself).
 *
 * Annotations on pages that aren't saved Works collect, per page, into an
 * ordinary note "<Page title> — Hypothesis" in the folder the user imported
 * into — into the notes, never silently dropped (Principle 2).
 *
 * Incremental: rows are read oldest-updated first, and the last `updated`
 * seen is the cursor (`search_after`). Imported rows are ordinary editable
 * annotations here; re-importing skips what's already in (the source +
 * external id ledger), so edits here aren't overwritten.
 */

import "server-only";
import type { JSONContent } from "@tiptap/core";
import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { extractSearchTextFromTipTap } from "@/lib/domain/content/search-text";
import { placeExistingRow } from "@/lib/domain/content/sibling-slot";
import { writeNoteContent } from "@/lib/domain/content/write-note-content";
import { readerDb } from "@/lib/domain/reader/db";
import { connectionState, updateConnectionState } from "@/lib/domain/reader/server/integrations";
import { readerFetchJson } from "@/lib/domain/reader/server/http";
import { resolveFolderTarget } from "@/lib/domain/reader/server/library";
import { contentTargetKey } from "@/lib/domain/reader/types";
import { locatorFromHypothesis, quoteOf, rowKeys, type HypothesisRow } from "../import/hypothesis-map";
import { createFolder } from "./import";
import { ResearchError } from "./service";

const API = "https://api.hypothes.is/api";
const PAGE = 200;
const MAX_PAGES = 25;

export interface HypothesisImportSummary {
  read: number;
  matched: number;
  /** Annotations on pages that aren't saved Works, written into notes. */
  toNotes: number;
  notes: number;
  skipped: number;
}

function noteBlocks(rows: HypothesisRow[]): JSONContent[] {
  return rows.flatMap<JSONContent>((row) => {
    const quote = quoteOf(row);
    const blocks: JSONContent[] = [];
    if (quote) blocks.push({ type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: quote.exact.slice(0, 5_000) }] }] });
    if (row.text?.trim()) blocks.push({ type: "paragraph", content: [{ type: "text", text: row.text.trim().slice(0, 5_000) }] });
    return blocks;
  });
}

async function appendToNote(ownerId: string, folderId: string | null, page: { uri: string; title: string }, rows: HypothesisRow[]): Promise<boolean> {
  const title = `${page.title} — Hypothesis`.slice(0, 255);
  const blocks = noteBlocks(rows);
  if (!blocks.length) return false;
  const existing = await prisma.contentNode.findFirst({
    where: { ownerId, parentId: folderId, title, contentType: "note", deletedAt: null },
    select: { id: true },
  });
  if (existing) {
    await writeNoteContent({ contentId: existing.id, ownerId, mode: "append", content: { type: "doc", content: blocks } });
    return false;
  }
  const doc: JSONContent = {
    type: "doc",
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Annotations from Hypothesis on ", marks: [] }, { type: "text", text: page.uri, marks: [{ type: "link", attrs: { href: page.uri } }] }] },
      ...blocks,
    ],
  };
  const created = await prisma.contentNode.create({
    data: {
      ownerId,
      title,
      slug: await generateUniqueSlug(title, ownerId),
      contentType: "note",
      parentId: folderId,
      displayOrder: 0,
      notePayload: {
        create: {
          tiptapJson: doc as unknown as Prisma.InputJsonValue,
          searchText: extractSearchTextFromTipTap(doc),
          metadata: { readerImport: "Hypothesis" },
        },
      },
    },
    select: { id: true },
  });
  await placeExistingRow({ ownerId, rowId: created.id, parentId: folderId, placement: "top" });
  return true;
}

async function topFolder(ownerId: string, title: string): Promise<string> {
  const existing = await prisma.contentNode.findFirst({
    where: { ownerId, parentId: null, contentType: "folder", title, deletedAt: null },
    select: { id: true },
  });
  return existing?.id ?? createFolder(ownerId, null, title);
}

export async function importHypothesis(ownerId: string, parentId: string | null): Promise<HypothesisImportSummary> {
  const state = await connectionState<{ userId?: string; searchAfter?: string }>(ownerId, "hypothesis");
  if (!state?.userId) throw new ResearchError("Connect Hypothesis first (Settings → Reader → Connections)", 400);
  const summary: HypothesisImportSummary = { read: 0, matched: 0, toNotes: 0, notes: 0, skipped: 0 };

  const rows: HypothesisRow[] = [];
  let after = state.searchAfter ?? null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams({ user: state.userId, limit: String(PAGE), sort: "updated", order: "asc" });
    if (after) params.set("search_after", after);
    const result = await readerFetchJson<{ rows?: HypothesisRow[] }>(`${API}/search?${params.toString()}`, {
      headers: { Authorization: `Bearer ${state.token}` },
      timeoutMs: 30_000,
    });
    const batch = result.rows ?? [];
    rows.push(...batch);
    if (batch.length) after = batch[batch.length - 1].updated;
    if (batch.length < PAGE) break;
  }
  summary.read = rows.length;

  const known = new Set(
    (
      await readerDb.readerAnnotation.findMany({
        where: { ownerId, source: "hypothesis", externalId: { in: rows.map((row) => `hypothesis:${row.id}`) } },
        take: rows.length || 1,
      })
    ).map((row) => row.externalId)
  );
  const fresh = rows.filter((row) => !known.has(`hypothesis:${row.id}`));
  summary.skipped = rows.length - fresh.length;

  // One query for every saved Work these pages could be.
  const allKeys = [...new Set(fresh.flatMap(rowKeys))];
  const metas = allKeys.length
    ? await prisma.workMeta.findMany({
        where: { ownerId, identifierKeys: { hasSome: allKeys.filter((key) => !key.startsWith("url:")) }, content: { deletedAt: null } },
        select: { contentId: true, identifierKeys: true },
      })
    : [];
  const linkNodes = allKeys.some((key) => key.startsWith("url:"))
    ? await prisma.workMeta.findMany({
        where: { ownerId, content: { deletedAt: null, externalPayload: { normalizedUrl: { in: allKeys.filter((key) => key.startsWith("url:")).map((key) => key.slice(4)) } } } },
        select: { contentId: true, identifierKeys: true, content: { select: { externalPayload: { select: { normalizedUrl: true } } } } },
      })
    : [];

  const unmatched = new Map<string, { uri: string; title: string; rows: HypothesisRow[] }>();
  for (const row of fresh) {
    const keys = rowKeys(row);
    const meta =
      metas.find((candidate) => keys.some((key) => candidate.identifierKeys.includes(key))) ??
      linkNodes.find((candidate) => keys.includes(`url:${candidate.content.externalPayload?.normalizedUrl}`));
    if (meta) {
      await readerDb.readerAnnotation.create({
        data: {
          ownerId,
          targetKey: contentTargetKey(meta.contentId),
          kind: quoteOf(row) ? "highlight" : "note",
          locator: locatorFromHypothesis(row) as unknown as Prisma.InputJsonValue,
          color: "yellow",
          body: row.text?.trim() || null,
          source: "hypothesis",
          externalId: `hypothesis:${row.id}`,
        },
      });
      summary.matched++;
      continue;
    }
    const group = unmatched.get(row.uri) ?? { uri: row.uri, title: row.document?.title?.[0]?.trim() || new URL(row.uri.startsWith("http") ? row.uri : "https://hypothes.is").hostname, rows: [] };
    group.rows.push(row);
    unmatched.set(row.uri, group);
  }

  if (unmatched.size) {
    // From Settings there's no tree target: the notes collect in one "Hypothesis" folder.
    const folderId = (await resolveFolderTarget(ownerId, parentId)) ?? (await topFolder(ownerId, "Hypothesis"));
    for (const group of unmatched.values()) {
      if (!group.uri.startsWith("http")) {
        // A local PDF's fingerprint (urn:x-pdf:…): nothing to link to; still kept, in the ledger, for a later match.
        summary.skipped += group.rows.length;
        continue;
      }
      if (await appendToNote(ownerId, folderId, group, group.rows)) summary.notes++;
      summary.toNotes += group.rows.length;
      // Record them so a re-import doesn't append them again.
      for (const row of group.rows) {
        await readerDb.readerAnnotation.create({
          data: {
            ownerId,
            targetKey: `import:hypothesis:${group.uri.slice(0, 200)}`,
            kind: quoteOf(row) ? "highlight" : "note",
            locator: locatorFromHypothesis(row) as unknown as Prisma.InputJsonValue,
            color: "yellow",
            body: row.text?.trim() || null,
            source: "hypothesis",
            externalId: `hypothesis:${row.id}`,
          },
        });
      }
    }
  }

  await updateConnectionState(ownerId, "hypothesis", { searchAfter: after }, { synced: true });
  return summary;
}
