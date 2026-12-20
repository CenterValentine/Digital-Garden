/**
 * Ask mode (RESEARCH-READER-PLAN.md §8): a research question → a short,
 * cited brief in the user's tree. Runs after the response (`after()`), with
 * progress in a ResearchRun row so the user can leave and come back.
 *
 *   plan     the model proposes 2–4 searches (ask-core judges them)
 *   search   the chosen scope, as the Research tab searches it
 *   read     the best sources: full text where it's open, else the abstract
 *   write    the model writes from numbered sources only
 *   save     a folder named for the question: the brief, and every cited
 *            paper as a Work node the brief links to
 *
 * Bounded: ≤ 4 searches, ≤ 8 sources read, one writing call. A cancel is
 * honoured between steps.
 */

import "server-only";
import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { createNoteFromMarkdown } from "@/lib/domain/content/create-note";
import { resolveFeatureRoute } from "@/lib/domain/ai/features";
import { resolveFolderTarget } from "@/lib/domain/reader/server/library";
import { ASK_PLAN_PROMPT, ASK_WRITE_PROMPT, finalizeAskReport, parseAskPlan, type AskSource, ASK_HISTORY_DAYS, ASK_HISTORY_LIMIT } from "../ask-core";
import { toResearchQuery } from "../query-syntax";
import { researchScope } from "../scopes";
import type { Work } from "../types";
import { researchContext } from "./context";
import { loadFullText } from "./fulltext";
import { createFolder } from "./import";
import { researchModelText } from "./model";
import { saveDescribedWork } from "./save";
import { ResearchError, searchWorks } from "./service";

const MAX_SOURCES = 8;
const EXCERPT_CHARS = 3_500;

export interface ResearchRunDto {
  id: string;
  kind: string;
  status: string;
  question: string;
  scopeId: string | null;
  progress: Array<{ at: string; label: string; detail?: string }>;
  result: { folderId?: string; noteContentId?: string; cited?: Array<{ n: number; title: string; contentId?: string }> } | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

type RunRow = NonNullable<Awaited<ReturnType<typeof prisma.researchRun.findFirst>>>;

export function toRunDto(run: RunRow): ResearchRunDto {
  return {
    id: run.id,
    kind: run.kind,
    status: run.status,
    question: run.question,
    scopeId: run.scopeId,
    progress: (run.progress ?? []) as ResearchRunDto["progress"],
    result: (run.result ?? null) as ResearchRunDto["result"],
    error: run.error,
    createdAt: run.createdAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}

export async function startAsk(input: { ownerId: string; question: string; scopeId?: string | null; parentId?: string | null }): Promise<ResearchRunDto> {
  const question = input.question.replace(/\s+/g, " ").trim();
  if (question.length < 8) throw new ResearchError("Ask a full question");
  const scope = researchScope(input.scopeId ?? "scholarly");
  if (!scope || scope.status !== "available" || scope.local) throw new ResearchError("Pick a searchable scope for Ask");
  // No model chosen for Ask: say so now, not from a failed run later.
  if (!(await resolveFeatureRoute(input.ownerId, "research-ask")).length) {
    throw new ResearchError("Choose a model for “Research Ask Mode” in Settings → AI → Feature routing", 409);
  }
  const running = await prisma.researchRun.count({ where: { ownerId: input.ownerId, kind: "ask", status: { in: ["queued", "running"] } } });
  if (running >= 2) throw new ResearchError("Two questions are already being researched — let one finish first", 429);
  const run = await prisma.researchRun.create({
    data: {
      ownerId: input.ownerId,
      kind: "ask",
      question: question.slice(0, 1_000),
      scopeId: scope.id,
      folderId: await resolveFolderTarget(input.ownerId, input.parentId ?? null),
      progress: [{ at: new Date().toISOString(), label: "Queued" }] as unknown as Prisma.InputJsonValue,
    },
  });
  return toRunDto(run);
}

async function step(runId: string, label: string, detail?: string): Promise<boolean> {
  const run = await prisma.researchRun.findUnique({ where: { id: runId }, select: { progress: true, status: true } });
  if (!run || run.status === "cancelled") return false;
  const progress = [...((run.progress ?? []) as ResearchRunDto["progress"]), { at: new Date().toISOString(), label, ...(detail ? { detail } : {}) }];
  await prisma.researchRun.update({ where: { id: runId }, data: { status: "running", progress: progress as unknown as Prisma.InputJsonValue } });
  return true;
}

function byline(work: Work): string {
  const first = work.authors[0]?.name;
  return [first ? `${first}${work.authors.length > 1 ? " et al." : ""}` : null, work.year, work.venue, work.type !== "article" ? work.type : null].filter(Boolean).join(", ");
}

async function excerptOf(work: Work, courtListenerKey: string | null): Promise<string> {
  try {
    const text = await Promise.race([
      loadFullText(work.identifiers, { courtListenerKey }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("slow")), 15_000)),
    ]);
    const plain = text.sections
      .map((section) => `${section.title}\n${section.html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&")}`)
      .join("\n")
      .replace(/[ \t]+/g, " ")
      .replace(/\n\s*\n+/g, "\n");
    // The opening (abstract + introduction) and the close (discussion / conclusion) carry the claims.
    return plain.length > EXCERPT_CHARS ? `${plain.slice(0, EXCERPT_CHARS * 0.65)}\n…\n${plain.slice(-EXCERPT_CHARS * 0.35)}` : plain;
  } catch {
    return work.tldr ? `${work.tldr}\n${work.abstract ?? ""}` : work.abstract ?? "";
  }
}

export async function runAsk(runId: string): Promise<void> {
  const run = await prisma.researchRun.findUnique({ where: { id: runId } });
  if (!run || run.status !== "queued") return;
  const { ownerId, question } = run;
  try {
    if (!(await step(runId, "Planning searches"))) return;
    const plan = await researchModelText({ ownerId, featureId: "research-ask", system: ASK_PLAN_PROMPT, prompt: question, maxOutputTokens: 300 }).catch(() => "");
    const queries = parseAskPlan(plan, question);

    const pool = new Map<string, { work: Work; score: number }>();
    for (const [index, text] of queries.entries()) {
      if (!(await step(runId, `Searching (${index + 1}/${queries.length})`, text))) return;
      const { works } = await searchWorks({ ownerId, scopeId: run.scopeId ?? "scholarly", query: toResearchQuery(text) }).catch(() => ({ works: [] as Work[] }));
      works.slice(0, 15).forEach((work, rank) => {
        const entry = pool.get(work.key) ?? { work, score: 0 };
        entry.score += 1 / (rank + 3);
        pool.set(work.key, entry);
      });
    }
    // Retracted papers are not evidence; papers with nothing to read can't be cited.
    const chosen = [...pool.values()]
      .filter((entry) => entry.work.retraction?.status !== "retracted" && entry.work.retraction?.status !== "withdrawn")
      .filter((entry) => entry.work.abstract || entry.work.tldr || entry.work.copies.length)
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SOURCES)
      .map((entry) => entry.work);
    if (!chosen.length) throw new ResearchError("The searches found nothing with an abstract or text to read — try rephrasing, or another scope");

    if (!(await step(runId, `Reading ${chosen.length} sources`, chosen.map((work) => work.title).slice(0, 3).join(" · ")))) return;
    const keys = await researchContext(ownerId);
    const excerpts = await Promise.all(chosen.map((work) => excerptOf(work, keys.credential("courtlistener"))));
    const evidence = chosen
      .map((work, index) => `[${index + 1}] ${work.title} — ${byline(work)}${work.retraction ? ` (NOTE: ${work.retraction.status})` : ""}\n${excerpts[index].slice(0, EXCERPT_CHARS)}`)
      .join("\n\n");

    if (!(await step(runId, "Writing the brief"))) return;
    const draft = await researchModelText({
      ownerId,
      featureId: "research-ask",
      system: ASK_WRITE_PROMPT,
      prompt: `Question: ${question}\n\nSources:\n\n${evidence}`,
      maxOutputTokens: 2_500,
    });

    if (!(await step(runId, "Saving the brief and its sources"))) return;
    const folderTitle = question.replace(/\?+$/, "").slice(0, 90);
    const folderId = await createFolder(ownerId, run.folderId, folderTitle);
    // Only the sources the brief cites become nodes.
    const sources: AskSource[] = chosen.map((work, index) => ({ n: index + 1, key: work.key, title: work.title, byline: byline(work) }));
    const firstPass = finalizeAskReport(draft, sources);
    for (const source of firstPass.cited) {
      const work = chosen[source.n - 1];
      const saved = await saveDescribedWork({ ownerId, work, folderId, sourceAdapter: "ask" }).catch(() => null);
      if (saved?.contentId) source.contentId = saved.contentId;
    }
    const final = finalizeAskReport(draft, sources);
    const note = await createNoteFromMarkdown({
      ownerId,
      title: `Brief — ${folderTitle}`.slice(0, 255),
      parentId: folderId,
      markdown: `> ${question}\n\n${final.markdown}\n\n_Researched in ${researchScope(run.scopeId ?? "scholarly")?.label ?? "Research"} on ${new Date().toISOString().slice(0, 10)}: ${queries.map((query) => `“${query}”`).join(", ")}._`,
    });
    await prisma.researchRun.update({
      where: { id: runId },
      data: {
        status: "done",
        finishedAt: new Date(),
        result: { folderId, noteContentId: note.id, cited: final.cited.map(({ n, title, contentId }) => ({ n, title, contentId })) } as unknown as Prisma.InputJsonValue,
      },
    });
    await step(runId, "Done").catch(() => true);
    await prisma.researchRun.update({ where: { id: runId }, data: { status: "done" } });
  } catch (error) {
    await prisma.researchRun.update({
      where: { id: runId },
      data: { status: "failed", finishedAt: new Date(), error: (error instanceof Error ? error.message : "Ask failed").slice(0, 1_000) },
    });
  }
}

export async function getRun(ownerId: string, runId: string): Promise<ResearchRunDto> {
  const run = await prisma.researchRun.findFirst({ where: { id: runId, ownerId } });
  if (!run) throw new ResearchError("No such research run", 404);
  return toRunDto(run);
}

export async function listRuns(ownerId: string, kind = "ask"): Promise<ResearchRunDto[]> {
  // What's working, plus the last ASK_HISTORY_DAYS days of finished runs (at most
  // ASK_HISTORY_LIMIT): the card list is recent history, older briefs live in the tree.
  const runs = await prisma.researchRun.findMany({
    where: {
      ownerId,
      kind,
      OR: [{ status: { in: ["queued", "running"] } }, { createdAt: { gt: new Date(Date.now() - ASK_HISTORY_DAYS * 24 * 3_600_000) } }],
    },
    orderBy: { createdAt: "desc" },
    take: ASK_HISTORY_LIMIT,
  });
  return runs.map(toRunDto);
}

export async function cancelRun(ownerId: string, runId: string): Promise<ResearchRunDto> {
  const run = await prisma.researchRun.findFirst({ where: { id: runId, ownerId } });
  if (!run) throw new ResearchError("No such research run", 404);
  if (run.status === "queued" || run.status === "running") {
    return toRunDto(await prisma.researchRun.update({ where: { id: runId }, data: { status: "cancelled", finishedAt: new Date() } }));
  }
  return toRunDto(run);
}
