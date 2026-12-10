/**
 * "Ask this folder" (RESEARCH-READER-PLAN.md §8): the passages of the user's
 * saved papers that best answer a question, for the AI to answer from and
 * cite. Full text is fetched once per Work (open JATS, arXiv HTML, a CFR
 * section, a court opinion with the user's key) and kept as WorkChunk rows;
 * a Work with no readable text contributes its abstract. Ranking is BM25 in
 * memory (passages-core.ts).
 *
 * Bounded per call: ≤ 150 Works in scope, ≤ 10 newly indexed (the rest are
 * indexed by later questions — each question makes the folder better read).
 */

import "server-only";
import { prisma } from "@/lib/database/client";
import { folderSubtreeIds } from "@/lib/domain/data/server/query-mode";
import { chunkSections, rankPassages } from "../passages-core";
import type { WorkIdentifiers } from "../types";
import { researchContext } from "./context";
import { loadFullText } from "./fulltext";

const MAX_WORKS = 150;
const INDEX_PER_CALL = 10;

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|math)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(p|li|h\d|tr|div|figcaption)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n");
}

async function indexWork(ownerId: string, contentId: string, identifiers: WorkIdentifiers, abstract: string | null, courtListenerKey: string | null): Promise<number> {
  let sections: Array<{ title: string | null; text: string }> = [];
  try {
    const text = await Promise.race([
      loadFullText(identifiers, { courtListenerKey }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("slow")), 15_000)),
    ]);
    sections = text.sections.map((section) => ({ title: section.title, text: htmlToText(section.html) }));
  } catch {
    sections = abstract ? [{ title: "Abstract", text: abstract }] : [];
  }
  const chunks = chunkSections(sections);
  if (!chunks.length) return 0;
  await prisma.workChunk.createMany({
    data: chunks.slice(0, 400).map((chunk, ordinal) => ({ ownerId, contentId, ordinal, section: chunk.section?.slice(0, 300) ?? null, text: chunk.text.slice(0, 8_000) })),
    skipDuplicates: true,
  });
  return chunks.length;
}

export interface SavedPassage {
  contentId: string;
  title: string;
  section: string | null;
  text: string;
  score: number;
}

export async function searchSavedPapers(input: { ownerId: string; question: string; folderId?: string | null; limit?: number }): Promise<{
  passages: SavedPassage[];
  papers: number;
  indexedNow: number;
  waiting: number;
  folderTitle: string | null;
}> {
  const { ownerId } = input;
  const parentIds = input.folderId ? await folderSubtreeIds(ownerId, input.folderId) : null;
  const folder = input.folderId ? await prisma.contentNode.findFirst({ where: { id: input.folderId, ownerId }, select: { title: true } }) : null;
  const works = await prisma.workMeta.findMany({
    where: { ownerId, content: { deletedAt: null, ...(parentIds ? { parentId: { in: parentIds } } : {}) } },
    select: { contentId: true, title: true, identifiers: true, abstract: true },
    orderBy: { updatedAt: "desc" },
    take: MAX_WORKS,
  });
  if (!works.length) return { passages: [], papers: 0, indexedNow: 0, waiting: 0, folderTitle: folder?.title ?? null };

  const ids = works.map((work) => work.contentId);
  const indexed = new Set((await prisma.workChunk.groupBy({ by: ["contentId"], where: { contentId: { in: ids } } })).map((row) => row.contentId));
  const pending = works.filter((work) => !indexed.has(work.contentId));
  const keys = await researchContext(ownerId);
  const batch = pending.slice(0, INDEX_PER_CALL);
  let indexedNow = 0;
  for (let index = 0; index < batch.length; index += 4) {
    const results = await Promise.all(
      batch.slice(index, index + 4).map((work) => indexWork(ownerId, work.contentId, (work.identifiers ?? {}) as WorkIdentifiers, work.abstract, keys.credential("courtlistener")).catch(() => 0))
    );
    indexedNow += results.filter((count) => count > 0).length;
  }

  const chunks = await prisma.workChunk.findMany({ where: { contentId: { in: ids } }, select: { contentId: true, ordinal: true, section: true, text: true }, take: 8_000 });
  // Works still waiting to be indexed answer with their abstracts this time.
  const waiting = pending.slice(INDEX_PER_CALL);
  const abstracts = waiting.filter((work) => work.abstract).map((work) => ({ contentId: work.contentId, ordinal: -1, section: "Abstract", text: work.abstract! }));
  const titles = new Map(works.map((work) => [work.contentId, work.title]));
  const ranked = rankPassages(input.question, [...chunks, ...abstracts], input.limit ?? 10);
  return {
    passages: ranked.map((passage) => ({ contentId: passage.contentId, title: titles.get(passage.contentId) ?? "", section: passage.section ?? null, text: passage.text, score: passage.score })),
    papers: works.length,
    indexedNow,
    waiting: waiting.length,
    folderTitle: folder?.title ?? null,
  };
}
