/**
 * Research paper tools (server-only) — RESEARCH-READER-PLAN.md §8.
 *
 * Thin over the research service the Find tab uses (lib/domain/research/
 * server): the same scopes, sources, quotas, cache and save rules, so the AI
 * sees exactly what the user would. Every result says where it came from
 * and what the user already has, and nothing throws: failures come back as
 * sentences the model can relay ("Semantic Scholar is rate-limiting…").
 *
 * Schemas describe shape only; execute judges (AI-ARCHITECTURE §5).
 */

import "server-only";
import { tool } from "ai";
import { z } from "zod/v4";
import { logger } from "@/lib/core/logger";
import { getContentWriteReceiptEnvelope } from "@/lib/domain/ai/content-write-receipts.server";
import { addAutoAssociation } from "@/lib/features/conversations";
import { isUuid } from "@/lib/domain/content/uuid";
import { plainText } from "@/lib/domain/research/adapter";
import { identifierKey, normalizeIdentifier, parseIdentifierKey, parseIdentifierQuery } from "@/lib/domain/research/identifiers";
import { toResearchQuery } from "@/lib/domain/research/query-syntax";
import { RESEARCH_SCOPES, researchScope } from "@/lib/domain/research/scopes";
import { researchSource } from "@/lib/domain/research/sources";
import { IDENTIFIER_SCHEMES, type Work, type WorkIdentifier } from "@/lib/domain/research/types";
import { FullTextUnavailable, loadFullText } from "@/lib/domain/research/server/fulltext";
import { savedRefsFor, saveWork } from "@/lib/domain/research/server/save";
import { connectionsOf, resolveIdentifiers, searchWorks } from "@/lib/domain/research/server/service";
import { getResearchWorkNode } from "@/lib/domain/research/server/work";
import { searchSavedPapers } from "@/lib/domain/research/server/passages";
import { researchContext } from "@/lib/domain/research/server/context";
import type { ToolExecuteContext } from "./types";

/**
 * What a "claim" is, for the model (RESEARCH-READER-PLAN §2.3). The app files one when the user
 * presses Add to Claims on a highlight (lib/domain/reader/server/claims.ts); this lets the AI file
 * the same row through the ordinary database tools when asked. It deliberately forbids inventing a
 * differently shaped table: the app finds the table by its name and its Annotation column, so a
 * lookalike would split the user's claims in two.
 */
const CLAIMS_NOTE =
  " CLAIMS: when the user asks you to file, log or keep a finding as a claim, it is a row in the database named \"Claims\" in the SAME folder as the paper (look at it with describe_database first; never create a differently shaped table). Its columns: Claim (the user's wording, not yours), Status (an option label: To check, Supported, Disputed, Background), Source (the paper's content id, as an array), Quote (the exact passage as you read it here, verbatim), Where (the section or page), Annotation (the app's highlight id: leave it empty). Add it with insert_rows with Status \"To check\" unless they say otherwise; never mark a claim Supported or Disputed yourself. If that folder has no Claims table, tell the user to highlight the passage and press Add to Claims once, which creates it. You cannot create highlights.";

const MAX_RESULTS = 15;
const SECTION_CHARS = 14_000;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "an internal error";
}

function authors(work: Work, max = 4): string {
  const names = work.authors.map((author) => author.name);
  return names.length > max ? `${names.slice(0, max).join(", ")} et al.` : names.join(", ");
}

function access(work: Work): string {
  const copy = work.copies.find((candidate) => candidate.storable) ?? work.copies.find((candidate) => candidate.format === "pdf") ?? work.copies[0];
  if (copy?.storable) return `open (${copy.license ?? "open licence"}) — can be stored`;
  if (copy) return `free copy at ${copy.host} — read on demand`;
  return work.abstract ? "abstract only" : "link only";
}

function workLine(work: Work, index: number, saved: string | null): string {
  const facts = [work.type, work.year, authors(work, 3), work.venue].filter(Boolean).join(" · ");
  const cited = work.citedByCount !== null ? ` · cited ${work.citedByCount.toLocaleString()}` : "";
  const flag = work.retraction ? ` · ⚠ ${work.retraction.status.toUpperCase()}` : "";
  return `${index}. ${work.title}\n   ${facts}${cited}${flag}\n   key ${work.key} · ${access(work)}${saved ? ` · already saved (${saved})` : ""}`;
}

/** A paper reference from the model → identifiers: a saved node id, an identifier key, or pasted text (DOI, arXiv, citation, URL). */
async function identifiersFor(ctx: ToolExecuteContext, ref: string): Promise<{ identifiers: WorkIdentifier[]; contentId?: string } | { refusal: string }> {
  const text = (ref ?? "").trim();
  if (!text) return { refusal: "Give a paper: a DOI, arXiv id, PubMed id, citation, URL, a work key from search results, or a saved paper's content id." };
  if (isUuid(text)) {
    try {
      const node = await getResearchWorkNode(ctx.userId, text);
      return { identifiers: Object.entries(node.work.identifiers).flatMap(([scheme, values]) => (values ?? []).map((value) => ({ scheme, value }))), contentId: text };
    } catch {
      return { refusal: `No saved paper has content id ${text}. Use a DOI or a work key instead.` };
    }
  }
  // Pasted text first (a DOI, arXiv id, URL, citation)…
  const parsed = parseIdentifierQuery(text);
  if (parsed?.length) return { identifiers: parsed };
  // …then a work key from search results ("s2:…", "openalex:W…", "nct:…").
  const key = parseIdentifierKey(text);
  const value = key && (IDENTIFIER_SCHEMES as readonly string[]).includes(key.scheme) ? normalizeIdentifier(key.scheme, key.value) : null;
  if (key && value) return { identifiers: [{ scheme: key.scheme, value }] };
  return { refusal: `"${text.slice(0, 80)}" isn't an identifier. Search for it with search_papers, then use the result's key.` };
}

async function workFor(ctx: ToolExecuteContext, ref: string): Promise<{ work: Work; contentId?: string } | { refusal: string }> {
  const target = await identifiersFor(ctx, ref);
  if ("refusal" in target) return target;
  try {
    const { work } = await resolveIdentifiers(ctx.userId, target.identifiers);
    if (work) return { work, contentId: target.contentId };
    if (target.contentId) return { work: (await getResearchWorkNode(ctx.userId, target.contentId)).work, contentId: target.contentId };
    return { refusal: "No source describes that paper. Check the identifier, or search for it by title." };
  } catch (error) {
    return { refusal: `Looking it up failed: ${errorText(error)}` };
  }
}

/** Sections of HTML → plain text, paragraph breaks kept. */
function sectionText(html: string): string {
  return (
    plainText(
      html
        .replace(/<\/(p|li|h[1-6]|tr|figcaption|div)>/gi, "\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<math[\s\S]*?<\/math>/gi, " [math] ")
        .replace(/\n/g, " ¶ ")
    ) ?? ""
  )
    .replace(/\s*¶\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function createPaperTools(ctx: ToolExecuteContext) {
  return {
    search_papers: tool({
      description:
        "Search scholarly sources for papers, preprints, clinical trials and books — the same federated search as the reader's Research tab. The query takes words plus optional tokens: author:smith venue:\"nature\" after:2015 before:2020 type:preprint oa:yes cites>=50 sort:cited|recent. Pick a scope for the field (default \"scholarly\"; e.g. \"biomedicine\" adds PubMed, Europe PMC and ClinicalTrials.gov; \"computer-science\" adds arXiv and OpenReview; \"preprints\"). Returns up to 15 merged results with keys for get_paper, read_paper_text, list_paper_connections and add_paper, and marks the ones the user already saved.",
      inputSchema: z.object({
        query: z.string().describe("Words and optional tokens, as typed in the Research box"),
        scope: z.string().optional().describe("Scope id: scholarly, preprints, biomedicine, computer-science, or another field id"),
      }),
      execute: async ({ query, scope }) => {
        const scopeId = scope && researchScope(scope) ? scope : "scholarly";
        const chosen = researchScope(scopeId)!;
        if (chosen.status !== "available" || chosen.local) {
          return `Scope "${scopeId}" can't be searched here. Use one of: ${RESEARCH_SCOPES.filter((option) => option.status === "available" && !option.local).map((option) => option.id).join(", ")}.`;
        }
        const parsed = toResearchQuery(query ?? "");
        if (!parsed.text.trim() && !parsed.author) return "Give some words to search for.";
        try {
          const { works, reports } = await searchWorks({ ownerId: ctx.userId, scopeId, query: parsed });
          const shown = works.slice(0, MAX_RESULTS);
          const saved = await savedRefsFor(ctx.userId, shown);
          const sourceLine = reports
            .map((report) => `${researchSource(report.source)?.label ?? report.source}: ${report.status === "ok" ? report.count : report.status}${report.error ? ` (${report.error})` : ""}`)
            .join("; ");
          if (!shown.length) return `No results in ${chosen.label}. Sources — ${sourceLine}. Try fewer words or another scope.`;
          return [
            `${works.length} merged results in ${chosen.label} (showing ${shown.length}). Sources — ${sourceLine}.`,
            ...shown.map((work, index) => workLine(work, index + 1, saved[work.key]?.[0] ? `in ${saved[work.key][0].folderTitle ?? "the top level"}` : null)),
          ].join("\n");
        } catch (error) {
          logger.warn({ layer: "ai", event: "paper_tools:search_caught", summary: "search_papers failed", error });
          return `The search failed: ${errorText(error)}. Tell the user; don't invent results.`;
        }
      },
    }),

    get_paper: tool({
      description:
        "Look up ONE paper: by DOI, arXiv id, PubMed/PMC id, trial number, a citation like \"410 U.S. 113\", a URL, a key from search_papers, or a saved paper's content id. Returns metadata, abstract or one-line TLDR, identifiers, retraction notices, where it can be read, and whether the user saved it.",
      inputSchema: z.object({
        paper: z.string().describe("Identifier, key, URL or saved content id"),
      }),
      execute: async ({ paper }) => {
        const found = await workFor(ctx, paper);
        if ("refusal" in found) return found.refusal;
        const { work } = found;
        const saved = (await savedRefsFor(ctx.userId, [work]))[work.key] ?? [];
        const identifiers = Object.entries(work.identifiers)
          .filter(([scheme]) => scheme !== "url" && scheme !== "zotero")
          .map(([scheme, values]) => `${scheme}:${values?.[0]}`)
          .filter((key) => key !== work.key);
        return [
          `${work.title}`,
          [work.type, work.year, work.venue].filter(Boolean).join(" · "),
          work.authors.length ? `Authors: ${authors(work, 12)}` : null,
          `Key ${work.key}${identifiers.length ? ` · ${identifiers.join(", ")}` : ""}`,
          work.retraction ? `⚠ ${work.retraction.status.toUpperCase()}${work.retraction.date ? ` (${work.retraction.date})` : ""}${work.retraction.notice ? ` — notice ${work.retraction.notice}` : ""}. Say so whenever you cite it.` : null,
          work.citedByCount !== null ? `Cited ${work.citedByCount.toLocaleString()} times${work.referenceCount !== null ? `; cites ${work.referenceCount}` : ""}.` : null,
          `Access: ${access(work)}.${work.landingUrl ? ` Page: ${work.landingUrl}` : ""}`,
          saved.length ? `The user already has it (content id ${saved[0].contentId}, in ${saved[0].folderTitle ?? "the top level"}).` : "Not in the user's library.",
          work.tldr ? `TLDR (Semantic Scholar): ${work.tldr}` : null,
          work.abstract ? `Abstract: ${work.abstract}` : "No abstract from the sources.",
          `Described by: ${work.provenance.map((source) => researchSource(source)?.label ?? source).join(", ")}.`,
        ]
          .filter(Boolean)
          .join("\n");
      },
    }),

    read_paper_text: tool({
      description:
        "Read a paper's open full text, when one exists (open-access PubMed Central articles, arXiv papers with an HTML version, CFR sections, and court opinions when the user connected CourtListener). Without `section` it returns the outline and the opening sections; with `section` (a title or its number from the outline) it returns that section. Not every paper has readable full text — then say so and work from get_paper's abstract." + CLAIMS_NOTE,
      inputSchema: z.object({
        paper: z.string().describe("Identifier, key from search_papers, or saved content id"),
        section: z.string().optional().describe("Section title or outline number to read"),
      }),
      execute: async ({ paper, section }) => {
        const found = await workFor(ctx, paper);
        if ("refusal" in found) return found.refusal;
        try {
          const keys = await researchContext(ctx.userId);
          const text = await loadFullText(found.work.identifiers, { courtListenerKey: keys.credential("courtlistener") });
          const sections = text.sections.map((entry, index) => {
            const title = entry.title || `Section ${index + 1}`;
            // The section's HTML opens with its own heading; the outline already names it.
            const body = sectionText(entry.html);
            return { number: index + 1, title, body: body.startsWith(title) ? body.slice(title.length).trimStart() : body };
          });
          const outline = sections.map((entry) => `${entry.number}. ${entry.title} (${Math.round(entry.body.length / 1000)}k chars)`).join("\n");
          const head = `"${text.title || found.work.title}" — full text from ${text.host} (${text.sourceUrl}).`;
          if (section?.trim()) {
            const wanted = section.trim().toLowerCase();
            const match = sections.find((entry) => String(entry.number) === wanted || entry.title.toLowerCase() === wanted) ?? sections.find((entry) => entry.title.toLowerCase().includes(wanted));
            if (!match) return `${head}\nNo section matches "${section}". Outline:\n${outline}`;
            const body = match.body.length > SECTION_CHARS ? `${match.body.slice(0, SECTION_CHARS)}\n[… section continues — ${match.body.length - SECTION_CHARS} more characters]` : match.body;
            return `${head}\n## ${match.number}. ${match.title}\n${body}`;
          }
          let budget = SECTION_CHARS;
          const opening: string[] = [];
          for (const entry of sections) {
            if (budget <= 0) break;
            const body = entry.body.slice(0, budget);
            opening.push(`## ${entry.number}. ${entry.title}\n${body}${body.length < entry.body.length ? "\n[…]" : ""}`);
            budget -= body.length;
          }
          return `${head}\nOutline:\n${outline}\n\n${opening.join("\n\n")}\n\n(Read more with the section parameter.)`;
        } catch (error) {
          if (error instanceof FullTextUnavailable) {
            return `No open full text is readable for "${found.work.title}" (${access(found.work)}). Work from its abstract (get_paper), and tell the user the full text isn't available here.`;
          }
          return `Reading the full text failed: ${errorText(error)}.`;
        }
      },
    }),

    list_paper_connections: tool({
      description:
        "A paper's connections: kind \"references\" (what it cites), \"citedBy\" (papers citing it — newest work building on it), or \"related\" (recommendations). Returns up to 25 with keys; pass `cursor` from a previous answer for more.",
      inputSchema: z.object({
        paper: z.string().describe("Identifier, key or saved content id"),
        kind: z.string().describe("references, citedBy or related"),
        cursor: z.string().optional().describe("From a previous answer, for the next page"),
        source: z.string().optional().describe("From a previous answer, with its cursor"),
      }),
      execute: async ({ paper, kind, cursor, source }) => {
        const normalized = (kind ?? "").toLowerCase().replace(/[^a-z]/g, "");
        const which = normalized === "references" ? "references" : normalized.startsWith("cited") || normalized === "citations" ? "citedBy" : normalized === "related" ? "related" : null;
        if (!which) return 'kind must be "references", "citedBy" or "related".';
        const target = await identifiersFor(ctx, paper);
        if ("refusal" in target) return target.refusal;
        try {
          const page = await connectionsOf(ctx.userId, target.identifiers, which, { cursor: cursor ?? null, source: source ?? null });
          if (!page.works.length) return `No ${which === "citedBy" ? "citing papers" : which} listed by the sources.`;
          const saved = await savedRefsFor(ctx.userId, page.works);
          const label = researchSource(page.source ?? "")?.label ?? page.source ?? "the sources";
          return [
            `${which === "citedBy" ? "Papers citing it" : which === "references" ? "Its references" : "Related papers"} — from ${label}${page.total !== null ? ` (${page.total.toLocaleString()} in all)` : ""}:`,
            ...page.works.map((work, index) => workLine(work, index + 1, saved[work.key]?.[0] ? "yes" : null)),
            page.next ? `More: cursor "${page.next}", source "${page.source}".` : "That's all of them.",
            label === "OpenAlex" ? "(OpenAlex's reference lists occasionally mis-link a reference; check dates that look impossible.)" : null,
          ]
            .filter(Boolean)
            .join("\n");
        } catch (error) {
          return `Couldn't list them: ${errorText(error)}.`;
        }
      },
    }),

    search_saved_papers: tool({
      description:
        "Search the full text of papers the USER has saved — one folder (and its subfolders) or their whole library — for the passages that answer a question. Use it when they ask about \"my papers\", \"this folder\", or what their reading says. Returns ranked passages with each paper's content id and section: answer from them, cite each claim as a wiki link to its paper, and say when the passages don't settle it. The first question over a folder reads its papers (later ones are faster)." + CLAIMS_NOTE,
      inputSchema: z.object({
        question: z.string().describe("What to find, in plain words"),
        folderId: z.string().optional().describe("Folder content id; omit for the chat's target folder, or \"library\" for every saved paper"),
      }),
      execute: async ({ question, folderId }) => {
        const scope = folderId === "library" ? null : folderId && isUuid(folderId) ? folderId : ctx.targetFolderId ?? null;
        try {
          const found = await searchSavedPapers({ ownerId: ctx.userId, question: question ?? "", folderId: scope, limit: 10 });
          const where = found.folderTitle ? `“${found.folderTitle}” and its subfolders` : "the whole library";
          if (!found.papers) return `No saved papers in ${where}. Search for papers with search_papers, or ask the user which folder holds them.`;
          if (!found.passages.length) return `None of the ${found.papers} saved papers in ${where} has a passage matching that. Say so; don't answer from memory as if from their papers.`;
          return [
            `${found.passages.length} passages from ${found.papers} saved papers in ${where}${found.waiting ? ` (${found.waiting} papers not read yet — ask again to include them)` : ""}:`,
            ...found.passages.map((passage, index) => `[${index + 1}] "${passage.title}" (content id ${passage.contentId})${passage.section ? ` — ${passage.section}` : ""}\n${passage.text.slice(0, 1_500)}`),
          ].join("\n\n");
        } catch (error) {
          return `Searching the saved papers failed: ${errorText(error)}.`;
        }
      },
    }),

    add_paper: tool({
      description:
        "Add a paper to the user's tree — only when the user asked to save or add it. It lands in `folderId` (or the chat's target folder): a stored PDF when its licence allows, otherwise a link node whose open copy is read on demand. A paper the user already has is NOT duplicated unless `again` is true. Reports what actually happened.",
      inputSchema: z.object({
        paper: z.string().describe("Identifier or key from search_papers"),
        folderId: z.string().optional().describe("Folder content id; omit for the chat's target folder"),
        again: z.boolean().optional().describe("Add another copy although it's already saved"),
      }),
      execute: async ({ paper, folderId, again }) => {
        const target = await identifiersFor(ctx, paper);
        if ("refusal" in target) return target.refusal;
        const [primary, ...rest] = target.identifiers;
        try {
          const result = await saveWork({
            ownerId: ctx.userId,
            key: identifierKey(primary),
            identifiers: rest,
            parentId: folderId && isUuid(folderId) ? folderId : ctx.targetFolderId ?? null,
            again: Boolean(again),
            sourceAdapter: "ai",
          });
          const where = result.folderTitle ? `in “${result.folderTitle}”` : "at the top level";
          if (result.duplicate) {
            return `Already in the library ${where} (content id ${result.openId}) — nothing new added. Pass again: true only if the user wants a second copy.`;
          }
          if (ctx.conversationId) await addAutoAssociation(ctx.userId, ctx.conversationId, result.contentId, "tool-call").catch(() => null);
          const how =
            result.kind === "shortcut"
              ? "a shortcut to the PDF already stored"
              : result.copyPolicy === "stored"
                ? "its open-licence PDF, stored"
                : result.copyPolicy === "on-demand"
                  ? "a link whose open copy is read on demand (not stored)"
                  : "a link only (nothing readable here)";
          return JSON.stringify({
            __notePayload: true,
            kind: "created",
            noun: "paper",
            contentId: result.openId,
            title: result.title,
            parentId: result.parentId,
            ...(await getContentWriteReceiptEnvelope(ctx.userId, result.contentId, "created", "paper")),
            note: `Added ${where} as ${how}.`,
          });
        } catch (error) {
          return `Adding it failed: ${errorText(error)}. Nothing was saved.`;
        }
      },
    }),
  };
}
