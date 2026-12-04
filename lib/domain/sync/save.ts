import "server-only";

/**
 * A file's contents saved in Finder, written back to the garden (Phase 1b saves + Phase 2
 * merge; FILE-PROVIDER-SYNC-API D10).
 *
 * Every save names the version it started from. Nothing a user typed is ever lost to a
 * collision (owner decision 2026-12-03, "keeping both copies is fine"):
 *
 * - `.dgnote` → merged block by block into the note (note-merge.ts), written THROUGH the
 *   live document (writeNoteContent) so open editors see it. A conflict, a missing base,
 *   or the shrink guard → keep both: the Mac's text becomes "Title (conflict from this
 *   Mac)" beside the note, and the Mac's file reverts to the garden's version.
 * - files, code, HTML → replaced when the garden still holds the version the Mac started
 *   from (files overwrite in place, keeping every reference); otherwise keep both.
 * - `.webloc` → the bookmark takes the new URL.
 * - `.csv` → a database is never rewritten from a CSV (types, relations, row ids would be
 *   guessed): the edit is kept as a copy beside it, and the Mac's file reverts.
 *
 * `refetch` tells the extension to download again because what the garden now holds isn't
 * byte-for-byte what the Mac saved (a merge normalised it, or the save became a copy).
 */

import type { JSONContent } from "@tiptap/core";
import { prisma } from "@/lib/database/client";
import { createNoteFromMarkdown } from "@/lib/domain/content/create-note";
import { extractSearchTextFromCode, extractSearchTextFromHtml } from "@/lib/domain/content/search-text";
import { storeNewFile } from "@/lib/domain/content/store-file";
import { validateExternalUrl } from "@/lib/domain/content/external-validation";
import { overwriteFileNode } from "@/lib/features/content/overwrite-file";
import { logger } from "@/lib/core/logger";
import type { FeedScope } from "./feed";
import { finderName, isUuid, versionOf } from "./feed-logic";
import { recallNoteBase } from "./note-base";
import { writeFinderNoteSave } from "./note-write";
import { renderNoteForFinder } from "./render";
import { answer, inScope, type WriteOutcome } from "./writes";

export interface SaveRequest {
  id: string;
  /** The content version the Mac's edit started from. */
  baseVersion: string | null;
  bytes: Buffer;
  mimeType?: string;
}

export interface SaveOutcome extends WriteOutcome {
  refetch?: boolean;
  /** Set when the save was kept as a copy beside the item. */
  conflictCopyId?: string;
}

const CONFLICT_SUFFIX = " (conflict from this Mac)";
const EDITED_SUFFIX = " (edited on this Mac)";

function withSuffix(name: string, suffix: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)}${suffix}${name.slice(dot)}` : `${name}${suffix}`;
}

/** A webloc is a plist with one URL in it. */
export function weblocUrl(body: string): string | null {
  const match = /<key>URL<\/key>\s*<string>([^<]*)<\/string>/.exec(body);
  if (!match) return null;
  return match[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
}

export async function saveFromFinder(scope: FeedScope, request: SaveRequest): Promise<SaveOutcome> {
  if (!isUuid(request.id)) return { error: { code: "BAD_REQUEST", message: "Not a content id", status: 400 } };
  const node = await prisma.contentNode.findFirst({
    where: { id: request.id, ownerId: scope.ownerId, deletedAt: null, role: "primary" },
    select: {
      id: true,
      title: true,
      parentId: true,
      contentType: true,
      notePayload: { select: { tiptapJson: true, updatedAt: true } },
      filePayload: { select: { fileName: true, fileExtension: true, mimeType: true, updatedAt: true } },
      htmlPayload: { select: { updatedAt: true } },
      codePayload: { select: { language: true, updatedAt: true } },
      externalPayload: { select: { updatedAt: true } },
    },
  });
  if (!node || !(await inScope(scope, node.id))) {
    return { error: { code: "NOT_FOUND", message: "Content not found", status: 404 } };
  }

  const shownName = finderName({
    title: node.title,
    contentType: node.contentType as "note",
    fileExtension: node.filePayload?.fileExtension,
    language: node.codePayload?.language,
  });

  /** The Mac's bytes become a new item beside this one; the Mac's file reverts. */
  const keepBoth = async (reason: string, suffix = CONFLICT_SUFFIX): Promise<SaveOutcome> => {
    logger.info({
      layer: "content",
      event: "sync.save.kept_both",
      summary: `Finder save of ${node.id} kept as a copy: ${reason}`,
      attrs: { content_id: node.id, reason },
    });
    let copyId: string;
    if (node.contentType === "note") {
      const copy = await createNoteFromMarkdown({
        ownerId: scope.ownerId,
        title: `${node.title}${suffix}`,
        parentId: node.parentId,
        markdown: request.bytes.toString("utf8"),
      });
      copyId = copy.id;
    } else {
      const copy = await storeNewFile({
        userId: scope.ownerId,
        parentId: node.parentId,
        fileName: withSuffix(shownName, suffix),
        mimeType: request.mimeType || node.filePayload?.mimeType || "application/octet-stream",
        buffer: request.bytes,
      });
      copyId = copy.id;
    }
    const outcome = await answer(scope, node.id, [node.id, node.parentId, copyId]);
    return { ...outcome, refetch: true, conflictCopyId: copyId };
  };

  switch (node.contentType) {
    case "note": {
      if (!node.notePayload) return { error: { code: "NOT_FOUND", message: "Content not found", status: 404 } };
      const current = node.notePayload.tiptapJson as JSONContent;
      // The base is ALWAYS what the Mac downloaded — never "the note as it is now". A live
      // document can hold web edits from the last few seconds that the payload doesn't yet;
      // with the current note as the base they'd look like deletions by the Mac. Remembered
      // at download (note-base.ts); failing that, the payload IS that download when the
      // versions still match.
      const sameVersion = request.baseVersion === versionOf(node.notePayload.updatedAt);
      const base =
        (request.baseVersion ? await recallNoteBase(node.id, request.baseVersion) : null) ??
        (sameVersion ? renderNoteForFinder(current) : null);
      if (base === null) return keepBoth("the note changed and this Mac's starting point is unknown");

      const edited = request.bytes.toString("utf8");
      const write = await writeFinderNoteSave({ contentId: node.id, ownerId: scope.ownerId, current, edited, base });
      if (write.conflict) return keepBoth(write.conflict);
      // What the garden holds now, rendered as the Mac would download it. Refetch only when
      // that differs from what the Mac saved (a merge brought in web-app changes, or the
      // renderer normalised the markdown).
      const rendered = renderNoteForFinder(write.after ?? current);
      const outcome = await answer(scope, node.id, [node.id]);
      return { ...outcome, refetch: rendered !== edited };
    }

    case "file": {
      if (!node.filePayload) return { error: { code: "NOT_FOUND", message: "Content not found", status: 404 } };
      if (request.baseVersion !== versionOf(node.filePayload.updatedAt)) return keepBoth("the file changed since this Mac's copy");
      const result = await overwriteFileNode(scope.ownerId, node.id, {
        buffer: request.bytes,
        fileName: node.filePayload.fileName,
        mimeType: request.mimeType || node.filePayload.mimeType,
        keepTitle: true, // new bytes, same name — a garden title the user chose stays
      });
      if (result.error) return keepBoth(result.error);
      const outcome = await answer(scope, node.id, [node.id]);
      return { ...outcome, refetch: false };
    }

    case "code":
    case "html": {
      const payloadVersion = versionOf((node.codePayload ?? node.htmlPayload)?.updatedAt);
      if (request.baseVersion !== payloadVersion) return keepBoth("it changed since this Mac's copy");
      const body = request.bytes.toString("utf8");
      if (node.contentType === "code") {
        await prisma.codePayload.update({
          where: { contentId: node.id },
          data: { code: body, searchText: extractSearchTextFromCode(body, node.codePayload?.language ?? "") },
        });
      } else {
        await prisma.htmlPayload.update({ where: { contentId: node.id }, data: { html: body, searchText: extractSearchTextFromHtml(body) } });
      }
      const outcome = await answer(scope, node.id, [node.id]);
      return { ...outcome, refetch: false };
    }

    case "external": {
      const url = weblocUrl(request.bytes.toString("utf8"));
      if (!url || !validateExternalUrl(url).valid) return keepBoth("the bookmark's URL couldn't be read", EDITED_SUFFIX);
      await prisma.externalPayload.update({ where: { contentId: node.id }, data: { url } });
      const outcome = await answer(scope, node.id, [node.id]);
      return { ...outcome, refetch: false };
    }

    case "data":
      return keepBoth("a database is never rewritten from a CSV", EDITED_SUFFIX);

    default:
      return { error: { code: "BAD_REQUEST", message: "This kind can't be saved from Finder", status: 400 } };
  }
}
