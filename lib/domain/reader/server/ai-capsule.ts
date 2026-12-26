/**
 * AI context for e-books (server-only).
 *
 * A book file's generic mention capsule used to be "(no text content
 * available)" — the chat route reads note payloads only. For a library book
 * the useful context isn't the first 2,000 characters of chapter one; it's
 * what the book is, where the user is in it, and what they marked. This
 * builds that capsule from BookMeta, ReadingProgress and ReaderAnnotation.
 *
 * Annotation bodies are plain strings (not TipTap JSON), so no private-content
 * seam applies here.
 */

import "server-only";
import { prisma } from "@/lib/database/client";
import { readerDb } from "../db";
import {
  contentTargetKey,
  READER_MIME_TYPES,
  type ReaderLocator,
} from "../types";

const BOOK_MIME_TYPES = new Set<string>(Object.values(READER_MIME_TYPES));
const MAX_HIGHLIGHTS = 25;
const MAX_DESCRIPTION = 1200;

export function isBookMimeType(mimeType: string | null | undefined): boolean {
  return Boolean(mimeType && BOOK_MIME_TYPES.has(mimeType) && mimeType !== READER_MIME_TYPES.pdf);
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * Model-facing summary of a library book, or null when the reader tables
 * aren't migrated / the file has no book record (callers fall back).
 */
export async function buildBookCapsule(
  ownerId: string,
  contentId: string,
  options: { includeHighlights?: boolean } = {}
): Promise<string | null> {
  const targetKey = contentTargetKey(contentId);
  let meta;
  try {
    meta = await readerDb.bookMeta.findFirst({ where: { contentId, ownerId } });
  } catch {
    return null;
  }
  if (!meta) return buildWorkCapsule(ownerId, contentId, options);

  const [progress, annotations] = await Promise.all([
    readerDb.readingProgress
      .findUnique({ where: { ownerId_targetKey: { ownerId, targetKey } } })
      .catch(() => null),
    options.includeHighlights === false
      ? Promise.resolve([])
      : readerDb.readerAnnotation
          .findMany({ where: { ownerId, targetKey }, orderBy: { createdAt: "asc" }, take: 500 })
          .catch(() => []),
  ]);

  const facts = [
    meta.authors.length ? `by ${meta.authors.join(", ")}` : null,
    meta.publishedYear ? String(meta.publishedYear) : null,
    meta.publisher,
    meta.language ? `language ${meta.language}` : null,
    meta.isbn ? `ISBN ${meta.isbn}` : null,
  ].filter(Boolean);

  const node = await prisma.contentNode.findFirst({
    where: { id: contentId, ownerId },
    select: { contentType: true },
  });
  const isLink = node?.contentType === "external";
  const lines: string[] = isLink
    ? [
        `Book in the user's library, kept as a reference link (no local copy): "${meta.title}"${facts.length ? ` — ${facts.join(" · ")}` : ""}.`,
        `Content id ${contentId}. Its source page: ${meta.sourceUrl ?? "unknown"}. The full text is not in Digital Garden — don't quote from memory.`,
      ]
    : [
        `E-book in the user's library: "${meta.title}"${facts.length ? ` — ${facts.join(" · ")}` : ""}.`,
        `Content id ${contentId}. read_content returns an excerpt of its text; the user reads and highlights it in Digital Garden's reader.`,
      ];
  if (meta.readingStatus) {
    lines.push(
      `Reading status: ${
        meta.readingStatus === "want"
          ? "want to read"
          : meta.readingStatus === "reference"
            ? "reference (kept to consult, not read straight through)"
            : meta.readingStatus
      }.`
    );
  }
  if (progress) {
    const locator = progress.locator as ReaderLocator;
    const where = locator.label ? ` (at "${clip(locator.label, 120)}")` : "";
    lines.push(
      `Reading position: ${Math.round(progress.percent * 100)}% through${where}, last read ${progress.updatedAt.toISOString().slice(0, 10)}.`
    );
  }
  if (meta.description) {
    lines.push(`About the book: ${clip(meta.description, MAX_DESCRIPTION)}`);
  }

  const marks = annotations
    .filter((annotation) => annotation.kind !== "bookmark")
    .map((annotation) => ({
      annotation,
      locator: annotation.locator as ReaderLocator,
    }))
    .sort(
      (a, b) =>
        (a.locator.locations.totalProgression ?? Number.POSITIVE_INFINITY) -
        (b.locator.locations.totalProgression ?? Number.POSITIVE_INFINITY)
    );
  pushHighlights(lines, marks, "book");
  return lines.join("\n");
}

type Mark = { annotation: { body: string | null; source: string }; locator: ReaderLocator };

function pushHighlights(lines: string[], marks: Mark[], noun: string): void {
  if (!marks.length) return;
  const shown = marks.slice(-MAX_HIGHLIGHTS);
  lines.push(
    `The user's highlights and notes (${marks.length}${marks.length > shown.length ? `, latest ${shown.length} in ${noun} order` : ""}) — their own words are after "note:":`
  );
  for (const { annotation, locator } of shown) {
    const quote = locator.text?.highlight ? `"${clip(locator.text.highlight, 280)}"` : "(no quoted text)";
    const where = locator.label ? ` [${clip(locator.label, 60)}]` : "";
    const from = annotation.source !== "reader" ? ` (from ${annotation.source})` : "";
    const note = annotation.body ? ` — note: ${clip(annotation.body, 280)}` : "";
    lines.push(`- ${quote}${where}${from}${note}`);
  }
}

/**
 * A saved research Work (RESEARCH-READER-PLAN.md §8 "paper context"):
 * what it is, its identifiers (so research tools can fetch its full text or
 * connections), how it's readable here, where the user is, and their marks.
 */
async function buildWorkCapsule(
  ownerId: string,
  contentId: string,
  options: { includeHighlights?: boolean }
): Promise<string | null> {
  const meta = await prisma.workMeta.findFirst({ where: { contentId, ownerId } }).catch(() => null);
  if (!meta) return null;
  const targetKey = contentTargetKey(contentId);
  const [progress, annotations] = await Promise.all([
    readerDb.readingProgress.findUnique({ where: { ownerId_targetKey: { ownerId, targetKey } } }).catch(() => null),
    options.includeHighlights === false
      ? Promise.resolve([])
      : readerDb.readerAnnotation.findMany({ where: { ownerId, targetKey }, orderBy: { createdAt: "asc" }, take: 500 }).catch(() => []),
  ]);
  const identifiers = Object.entries((meta.identifiers ?? {}) as Record<string, string[]>)
    .filter(([scheme]) => scheme !== "url" && scheme !== "zotero")
    .map(([scheme, values]) => `${scheme}:${values[0]}`);
  const facts = [
    meta.authors.length ? `by ${meta.authors.slice(0, 8).join(", ")}${meta.authors.length > 8 ? " et al." : ""}` : null,
    meta.year ? String(meta.year) : null,
    meta.venue,
  ].filter(Boolean);
  const access =
    meta.copyPolicy === "stored"
      ? "a PDF stored in the user's library"
      : meta.copyPolicy === "on-demand"
        ? "an open copy read on demand (not stored)"
        : "a link only — the full text isn't readable here; don't quote from memory";
  const lines = [
    `Research ${meta.type} in the user's library: "${meta.title}"${facts.length ? ` — ${facts.join(" · ")}` : ""}.`,
    `Content id ${contentId}. Work key ${meta.workKey}${identifiers.length ? `; identifiers ${identifiers.join(", ")}` : ""}. Readable here as ${access}.`,
  ];
  const retraction = meta.retraction as { status?: string } | null;
  if (retraction?.status) lines.push(`⚠ This work has a ${retraction.status} notice — say so when citing it.`);
  if (meta.readingStatus) lines.push(`Reading status: ${meta.readingStatus}.`);
  if (progress) {
    const locator = progress.locator as ReaderLocator;
    lines.push(`Reading position: ${Math.round(progress.percent * 100)}%${locator.label ? ` (at "${clip(locator.label, 120)}")` : ""}.`);
  }
  if (meta.abstract) lines.push(`Abstract: ${clip(meta.abstract, MAX_DESCRIPTION)}`);
  pushHighlights(
    lines,
    annotations
      .filter((annotation) => annotation.kind !== "bookmark")
      .map((annotation) => ({ annotation, locator: annotation.locator as ReaderLocator }))
      .sort((a, b) => (a.locator.locations.page ?? 0) - (b.locator.locations.page ?? 0)),
    "page"
  );
  return lines.join("\n");
}
