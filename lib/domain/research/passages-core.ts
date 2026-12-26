/**
 * "Ask this folder", the pure half (RESEARCH-READER-PLAN.md §8): split a
 * Work's full text into passages and rank them for a question with BM25.
 *
 * Why in-memory BM25 rather than Postgres full-text search: a folder holds
 * tens to hundreds of papers, a few thousand passages at most; ranking them
 * per question is milliseconds, needs no extension or generated column (which
 * Prisma's migration drift check can't express), and keeps the index a plain
 * cache table (WorkChunk) that can be dropped and rebuilt at any time.
 */

export interface Passage {
  contentId: string;
  ordinal: number;
  section: string | null;
  text: string;
}

const STOP = new Set("a an and are as at be by for from has have in into is it its of on or that the their this to was were which with not but also than then there these those can may such".split(" "));

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? ([] as string[])).filter((word) => word.length > 2 && !STOP.has(word)).map((word) => word.replace(/(ies|es|s)$/, (ending) => (ending === "ies" ? "y" : "")));
}

/** Sections → passages of ~`size` characters, split on paragraph breaks, never mid-word. */
export function chunkSections(sections: Array<{ title: string | null; text: string }>, size = 1_200): Array<{ section: string | null; text: string }> {
  const out: Array<{ section: string | null; text: string }> = [];
  for (const section of sections) {
    const paragraphs = section.text.split(/\n{1,}/).map((paragraph) => paragraph.trim()).filter(Boolean);
    let current = "";
    const flush = () => {
      if (current.trim().length > 40) out.push({ section: section.title, text: current.trim() });
      current = "";
    };
    for (const paragraph of paragraphs) {
      if (current && current.length + paragraph.length > size) flush();
      if (paragraph.length > size * 1.5) {
        // A wall of text: cut at sentence ends near the size.
        for (const sentence of paragraph.split(/(?<=[.!?])\s+/)) {
          if (current && current.length + sentence.length > size) flush();
          current += `${sentence} `;
        }
      } else {
        current += `${paragraph}\n`;
      }
    }
    flush();
  }
  return out;
}

/** BM25 (k1 1.2, b 0.75) over the passages; the top `limit` with a positive score. */
export function rankPassages<T extends { text: string; section?: string | null }>(question: string, passages: T[], limit = 12): Array<T & { score: number }> {
  const terms = [...new Set(tokens(question))];
  if (!terms.length || !passages.length) return [];
  const docs = passages.map((passage) => tokens(`${passage.section ?? ""} ${passage.text}`));
  const avg = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;
  const df = new Map(terms.map((term) => [term, docs.filter((doc) => doc.includes(term)).length]));
  const scored = passages.map((passage, index) => {
    const doc = docs[index];
    let score = 0;
    for (const term of terms) {
      const tf = doc.filter((word) => word === term).length;
      if (!tf) continue;
      const idf = Math.log(1 + (docs.length - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5));
      score += idf * ((tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * (doc.length / avg))));
    }
    return { ...passage, score };
  });
  return scored.filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}
