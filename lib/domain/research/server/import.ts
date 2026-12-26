/**
 * Citation-file import (RESEARCH-READER-PLAN.md §5.6): a BibTeX, RIS or
 * CSL-JSON export from any reference manager becomes a folder of Works.
 *
 * The import lands in ONE new folder named after the file, inside the folder
 * the tree points at — the user's structure decides where, and three hundred
 * references don't scatter among their notes. Each entry is saved as the file
 * describes it (no source lookups per entry); opening one later resolves it
 * once and finds a copy to read (`work.ts` upgradeImported). Entries the user
 * already has are recognised by identifier and not duplicated.
 */

import "server-only";
import { prisma } from "@/lib/database/client";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { placeExistingRow } from "@/lib/domain/content/sibling-slot";
import { resolveFolderTarget } from "@/lib/domain/reader/server/library";
import { candidateFromCsl, parseCitationFile, workFromCandidate, type CitationFormat } from "../import/csl";
import { saveDescribedWork } from "./save";
import { ResearchError } from "./service";

/** Above this, an import is split by the user (one request must finish inside the function limit). */
export const MAX_IMPORT_ENTRIES = 2_000;

export interface CitationImportSummary {
  format: CitationFormat;
  total: number;
  created: number;
  duplicates: number;
  skipped: Array<{ title: string; reason: string }>;
  /** null when nothing new arrived (the empty folder is removed again). */
  folderId: string | null;
  folderTitle: string | null;
}

/** A plain folder (list view) under `parentId`, placed at the top. */
export async function createFolder(ownerId: string, parentId: string | null, title: string): Promise<string> {
  const name = title.trim().slice(0, 255) || "Imported references";
  const created = await prisma.contentNode.create({
    data: {
      ownerId,
      title: name,
      slug: await generateUniqueSlug(name, ownerId),
      contentType: "folder",
      parentId,
      displayOrder: 0,
      folderPayload: { create: { viewMode: "list", sortMode: null, viewPrefs: {}, includeReferencedContent: false } },
    },
    select: { id: true },
  });
  await placeExistingRow({ ownerId, rowId: created.id, parentId, placement: "top" });
  return created.id;
}

const FORMAT_LABEL: Record<CitationFormat, string> = { bibtex: "BibTeX", ris: "RIS", "csl-json": "CSL-JSON" };

export async function importCitationFile(input: {
  ownerId: string;
  text: string;
  fileName?: string;
  parentId?: string | null;
}): Promise<CitationImportSummary> {
  let parsed: ReturnType<typeof parseCitationFile>;
  try {
    parsed = parseCitationFile(input.text);
  } catch (error) {
    throw new ResearchError(error instanceof Error ? error.message : "Couldn't read that file", 400);
  }
  if (parsed.items.length > MAX_IMPORT_ENTRIES) {
    throw new ResearchError(`That file has ${parsed.items.length} references — split it into files of ${MAX_IMPORT_ENTRIES} or fewer`, 413);
  }

  const parentId = await resolveFolderTarget(input.ownerId, input.parentId);
  const folderTitle = (input.fileName ?? "").replace(/\.(bib|bibtex|ris|json|txt|nbib)$/i, "").trim() || `Imported references (${FORMAT_LABEL[parsed.format]})`;
  const folderId = await createFolder(input.ownerId, parentId, folderTitle);

  const ownerId = input.ownerId;
  const summary: CitationImportSummary = { format: parsed.format, total: parsed.items.length, created: 0, duplicates: 0, skipped: [], folderId, folderTitle };
  for (const item of parsed.items) {
    const candidate = candidateFromCsl(item, `import:${parsed.format}`);
    if (!candidate) {
      summary.skipped.push({ title: String(item["citation-key"] ?? item.id ?? "untitled"), reason: "no title" });
      continue;
    }
    // A Work needs one identifier (DOI, arXiv, PMID, ISBN, URL…) to be a node we can open.
    const work = workFromCandidate(candidate);
    if (!work) {
      summary.skipped.push({ title: candidate.title ?? "untitled", reason: "no DOI, ISBN or link" });
      continue;
    }
    const result = await saveDescribedWork({ ownerId: input.ownerId, work, folderId, sourceAdapter: `import:${parsed.format}` });
    if (result.outcome === "created") summary.created++;
    else if (result.outcome === "duplicate") summary.duplicates++;
    else summary.skipped.push({ title: work.title, reason: result.reason ?? "skipped" });
  }
  if (summary.created === 0) {
    // Nothing new (a re-import, or every entry unusable): don't leave an empty folder behind.
    await prisma.contentNode.deleteMany({ where: { id: folderId, ownerId, children: { none: {} } } });
    summary.folderId = null;
    summary.folderTitle = null;
  }
  return summary;
}
