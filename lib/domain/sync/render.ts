import "server-only";

/**
 * The bytes Finder downloads for one node (FILE-PROVIDER-SYNC-API.md D7).
 *
 * A PRIVATE-CONTENT SEAM (pnpm private:content:check): a note leaves the garden here as a
 * `.dgnote`, so it renders exactly like the MCP reader — private content and comment marks
 * stripped. Phase 2's write-back merge must therefore keep private blocks the downloaded
 * file never contained.
 */

import type { JSONContent } from "@tiptap/core";
import { prisma } from "@/lib/database/client";
import { stripPrivateContent } from "@/lib/domain/content/private-content";
import { stripCommentMarks } from "@/lib/domain/content/comments";
import { tiptapToMarkdown } from "@/lib/domain/content/markdown";
import { exportDatabaseCsv } from "@/lib/domain/data/server/export";
import { getUserStorageProvider } from "@/lib/infrastructure/storage";
import { versionOf, weblocBody } from "./feed-logic";

export type RenderedContent =
  | { kind: "body"; body: string; contentType: string; version: string }
  | { kind: "redirect"; url: string; version: string }
  | { kind: "missing" }
  | { kind: "unsupported" };

export function renderNoteForFinder(tiptapJson: JSONContent): string {
  return tiptapToMarkdown(stripCommentMarks(stripPrivateContent(tiptapJson)));
}

/** Null-safe: `missing` covers not found, trashed, hidden and not owned. */
export async function renderForFinder(id: string, userId: string): Promise<RenderedContent> {
  const node = await prisma.contentNode.findFirst({
    where: { id, ownerId: userId, deletedAt: null, role: "primary" },
    select: {
      id: true,
      contentType: true,
      notePayload: { select: { tiptapJson: true, updatedAt: true } },
      filePayload: { select: { storageKey: true, storageProvider: true, updatedAt: true } },
      htmlPayload: { select: { html: true, updatedAt: true } },
      codePayload: { select: { code: true, updatedAt: true } },
      externalPayload: { select: { url: true, updatedAt: true } },
      syncState: { select: { changedAt: true } },
    },
  });
  if (!node) return { kind: "missing" };

  switch (node.contentType) {
    case "note":
      if (!node.notePayload) return { kind: "missing" };
      return {
        kind: "body",
        body: renderNoteForFinder(node.notePayload.tiptapJson as JSONContent),
        contentType: "text/markdown; charset=utf-8",
        version: versionOf(node.notePayload.updatedAt),
      };
    case "file": {
      if (!node.filePayload) return { kind: "missing" };
      const provider = await getUserStorageProvider(
        userId,
        node.filePayload.storageProvider as "r2" | "s3" | "vercel",
      );
      // Bytes go straight from storage to the Mac; they never pass through Vercel.
      const url = await provider.generateDownloadUrl(node.filePayload.storageKey, 3600);
      return { kind: "redirect", url, version: versionOf(node.filePayload.updatedAt) };
    }
    case "data": {
      const csv = await exportDatabaseCsv(node.id, userId, userId);
      if (!csv) return { kind: "missing" };
      return {
        kind: "body",
        body: csv.csv,
        contentType: "text/csv; charset=utf-8",
        version: versionOf(node.syncState?.changedAt),
      };
    }
    case "external":
      if (!node.externalPayload) return { kind: "missing" };
      return {
        kind: "body",
        body: weblocBody(node.externalPayload.url),
        contentType: "application/x-webloc",
        version: versionOf(node.externalPayload.updatedAt),
      };
    case "html":
      if (!node.htmlPayload) return { kind: "missing" };
      return {
        kind: "body",
        body: node.htmlPayload.html,
        contentType: "text/html; charset=utf-8",
        version: versionOf(node.htmlPayload.updatedAt),
      };
    case "code":
      if (!node.codePayload) return { kind: "missing" };
      return {
        kind: "body",
        body: node.codePayload.code,
        contentType: "text/plain; charset=utf-8",
        version: versionOf(node.codePayload.updatedAt),
      };
    default:
      return { kind: "unsupported" };
  }
}

/** True when `id` sits under one of the token's roots (or is one). Empty roots = everywhere. */
export async function isInSyncScope(id: string, ownerId: string, rootIds: string[]): Promise<boolean> {
  if (rootIds.length === 0) return true;
  const rows = await prisma.$queryRaw<Array<{ hit: boolean }>>`
    WITH RECURSIVE up AS (
      SELECT id, "parentId" FROM "ContentNode" WHERE id = ${id}::uuid AND "ownerId" = ${ownerId}::uuid
      UNION
      SELECT p.id, p."parentId" FROM "ContentNode" p JOIN up ON p.id = up."parentId"
    )
    SELECT EXISTS (SELECT 1 FROM up WHERE id = ANY(${rootIds}::uuid[])) AS hit`;
  return rows[0]?.hit === true;
}
