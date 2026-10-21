/**
 * GET /api/reader/research/copy?contentId=… — a saved paper's open copy,
 * read on demand (RESEARCH-READER-PLAN.md §7.2, §9.6): fetched through the
 * reader's SSRF-guarded fetch each time and passed straight through, never
 * stored. Used only when the copy's host refuses a direct (CORS) fetch from
 * the browser. The URL is the server's own (WorkMeta.copyUrl), never the
 * client's, and only PDFs pass.
 *
 * Limit: serverless responses are capped (Vercel ~4.5 MB); a larger copy
 * fails here and the reader offers "open in a new tab" instead.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/database/client";
import { isUuid } from "@/lib/domain/content/uuid";
import { readerRoute } from "@/lib/domain/reader/server/route";
import { MAX_BOOK_BYTES, readerFetch } from "@/lib/domain/reader/server/http";
import { ResearchError } from "@/lib/domain/research/server/service";
import { ZOTERO_COPY_PREFIX, zoteroAttachmentBytes } from "@/lib/domain/research/server/zotero";

const params = z.object({ contentId: z.string().refine(isUuid, "Not a content id") });

export const GET = readerRoute("/api/reader/research/copy", async ({ ownerId, request }) => {
  const { contentId } = params.parse(Object.fromEntries(request.nextUrl.searchParams));
  const meta = await prisma.workMeta.findFirst({
    where: { contentId, ownerId, content: { deletedAt: null } },
    select: { copyUrl: true, copyPolicy: true },
  });
  if (!meta?.copyUrl || meta.copyPolicy === "link") throw new ResearchError("This paper has no open copy to read here", 404);
  // A PDF in the user's own Zotero storage streams with their key; anything else is a public open copy.
  const body = meta.copyUrl.startsWith(ZOTERO_COPY_PREFIX)
    ? await zoteroAttachmentBytes(ownerId, meta.copyUrl, MAX_BOOK_BYTES)
    : (await readerFetch(meta.copyUrl, { accept: "application/pdf", maxBytes: MAX_BOOK_BYTES, timeoutMs: 30_000 })).body;
  if (body.subarray(0, 5).toString("latin1") !== "%PDF-") {
    throw new ResearchError("The open copy's host didn't return a PDF (it may need a browser visit)", 502);
  }
  return new NextResponse(new Uint8Array(body), {
    headers: { "Content-Type": "application/pdf", "Cache-Control": "private, no-store" },
  });
});
