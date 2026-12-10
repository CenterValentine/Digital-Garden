/**
 * A saved Work as the reader opens it: the WorkMeta row rebuilt into a `Work`
 * (so the Find tab's sidebar view and the node's viewer share one shape) plus
 * what the node is — a stored PDF, an open copy read on demand, or a link.
 */

import "server-only";
import { prisma } from "@/lib/database/client";
import type { Prisma } from "@/lib/database/generated/prisma";
import { identifierKeys } from "../identifiers";
import { reflowCandidates } from "./fulltext";
import { ResearchError, resolveIdentifiers } from "./service";
import type { ResearchWorkNodeDto, Work, WorkCopyPolicy, WorkIdentifiers, WorkRetraction } from "../types";

export async function getResearchWorkNode(ownerId: string, contentId: string): Promise<ResearchWorkNodeDto> {
  let meta = await prisma.workMeta.findFirst({
    where: { contentId, ownerId, content: { deletedAt: null } },
    include: { content: { select: { externalPayload: { select: { url: true } } } } },
  });
  if (!meta) throw new ResearchError("This item isn't a saved research work", 404);
  if (meta.sourceAdapter.startsWith("import:") && !meta.sourceAdapter.endsWith("+resolved")) {
    meta = (await upgradeImported(ownerId, meta)) ?? meta;
  }

  const copyPolicy = meta.copyPolicy as WorkCopyPolicy;
  const work: Work = {
    key: meta.workKey,
    type: meta.type,
    title: meta.title,
    authors: meta.authors.map((name) => ({ name })),
    year: meta.year,
    venue: meta.venue,
    abstract: meta.abstract,
    tldr: null,
    identifiers: (meta.identifiers ?? {}) as WorkIdentifiers,
    copies:
      meta.copyUrl && copyPolicy !== "link"
        ? [
            {
              url: meta.copyUrl,
              format: "pdf",
              license: meta.license,
              host: meta.copyUrl.startsWith("zotero:") ? "Your Zotero storage" : hostOf(meta.copyUrl),
              source: meta.provenance[0] ?? "saved",
              storable: copyPolicy === "stored",
            },
          ]
        : [],
    license: meta.license,
    citedByCount: null,
    referenceCount: null,
    retraction: (meta.retraction as unknown as WorkRetraction | null) ?? null,
    face: (meta.face ?? {}) as Record<string, unknown>,
    provenance: meta.provenance,
    landingUrl: meta.content.externalPayload?.url ?? null,
  };
  return {
    contentId,
    work,
    copyPolicy,
    copyUrl: meta.copyUrl,
    url: meta.content.externalPayload?.url ?? null,
    readingStatus: meta.readingStatus,
    reflow: reflowCandidates(work.identifiers),
  };
}

type MetaRow = Prisma.WorkMetaGetPayload<{ include: { content: { select: { externalPayload: { select: { url: true } } } } } }>;

/**
 * An imported Work (citation file, Zotero) was saved from the import's own
 * description. The first time it's opened, ask the sources once: fill the
 * abstract, licence and identifiers it lacked, and find an open copy to read
 * here. Marked `+resolved` either way, so it's one lookup per Work, ever.
 */
async function upgradeImported(ownerId: string, meta: MetaRow): Promise<MetaRow | null> {
  const identifiers = Object.entries((meta.identifiers ?? {}) as WorkIdentifiers).flatMap(([scheme, values]) =>
    scheme === "url" || scheme === "zotero" ? [] : (values ?? []).map((value) => ({ scheme, value }))
  );
  const resolved = identifiers.length ? await resolveIdentifiers(ownerId, identifiers).catch(() => null) : null;
  const work = resolved?.work;
  const data: Prisma.WorkMetaUpdateInput = { sourceAdapter: `${meta.sourceAdapter}+resolved`.slice(0, 80) };
  if (work) {
    const copy = work.copies.find((candidate) => candidate.format === "pdf");
    const merged = { ...work.identifiers, ...((meta.identifiers ?? {}) as WorkIdentifiers) };
    for (const [scheme, values] of Object.entries(work.identifiers) as Array<[string, string[] | undefined]>) {
      merged[scheme] = [...new Set([...(merged[scheme] ?? []), ...(values ?? [])])];
    }
    data.identifiers = merged as unknown as Prisma.InputJsonValue;
    data.identifierKeys = [...new Set([...meta.identifierKeys, ...identifierKeys(merged).filter((key) => !key.startsWith("url:"))])];
    if (!meta.abstract && work.abstract) data.abstract = work.abstract;
    if (!meta.license && work.license) data.license = work.license.slice(0, 60);
    if (!meta.venue && work.venue) data.venue = work.venue.slice(0, 500);
    if (work.retraction) data.retraction = work.retraction as unknown as Prisma.InputJsonValue;
    data.provenance = [...new Set([...meta.provenance, ...work.provenance])];
    if (meta.copyPolicy === "link" && copy) {
      data.copyPolicy = "on-demand";
      data.copyUrl = copy.url;
    }
  }
  return (await prisma.workMeta.update({
    where: { contentId: meta.contentId },
    data,
    include: { content: { select: { externalPayload: { select: { url: true } } } } },
  })) as MetaRow;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
