import "server-only";

/**
 * Finder creating something in the garden (FILE-PROVIDER-SYNC-API D10, 1b create).
 *
 * - a folder → a folder;
 * - a `.dgnote` → a note, its markdown converted the way every other "new note from
 *   markdown" is (create-note.ts);
 * - any other file → stored exactly as the MCP upload stores it (store-file.ts).
 *
 * Finder's own housekeeping (dotfiles, AppleDouble `._*`, `Icon\r`) is refused with
 * `excluded`, which the extension turns into "not synced" so it stays on this Mac only.
 */

import { prisma } from "@/lib/database/client";
import { canHoldContent } from "@/lib/domain/content/containers";
import { createNoteFromMarkdown } from "@/lib/domain/content/create-note";
import { titleProblem } from "@/lib/domain/content/rename-content";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { ORDER_TRANSACTION, claimSiblingSlot } from "@/lib/domain/content/sibling-slot";
import { storeNewFile } from "@/lib/domain/content/store-file";
import type { FeedScope } from "./feed";
import { answer, inScope, storedParent, type WriteOutcome } from "./writes";
import { DGIGNORE_NAME, isSyncFloorName } from "@/extensions/live-demos/lib/sync-rules";
import { demoSyncContext, demoSyncDecision, type DemoSyncDecision } from "@/extensions/live-demos/server/sync-gate";
import { createDemoTextNode } from "@/extensions/live-demos/server/ai-files";

/** The largest body a Vercel function accepts is 4.5 MB; larger files take the presigned path. */
export const INLINE_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

export interface CreateRequest {
  /** Finder id of the parent: `root`, a UUID, or `<uuid>:contents`. */
  parentId: string;
  /** The Finder name, with extension. */
  name: string;
  kind: "folder" | "file";
  /** File bytes (absent for a folder). */
  bytes?: Buffer;
  /** The Mac's own idea of the type (UTType.preferredMIMEType). */
  mimeType?: string;
}

/** Names Finder makes for itself that must never become garden content. */
export function isFinderHousekeeping(name: string): boolean {
  return name.startsWith(".") || name === "Icon\r" || name.startsWith("~$");
}

const fail = (code: "BAD_REQUEST" | "NOT_FOUND", message: string, status: 400 | 404): WriteOutcome => ({
  error: { code, message, status },
});

const EXCLUDED: WriteOutcome = { error: { code: "BAD_REQUEST", message: "excluded", status: 400 } };

export async function createFromFinder(scope: FeedScope, request: CreateRequest): Promise<WriteOutcome> {
  // The floor (LIVE-DEMOS-PLAN §14.4): dependency folders and caches never sync,
  // anywhere, whatever a .dgignore says. Dotfiles are Finder housekeeping —
  // except a demo's own .dgignore, decided once the parent is known.
  if (isSyncFloorName(request.name)) return EXCLUDED;
  const housekeeping = isFinderHousekeeping(request.name);
  if (housekeeping && request.name !== DGIGNORE_NAME) return EXCLUDED;
  const parentId = storedParent(scope, request.parentId);
  if (parentId === undefined) return fail("BAD_REQUEST", "Not a place content can be stored", 400);
  if (parentId !== null) {
    const parent = await prisma.contentNode.findFirst({
      where: { id: parentId, ownerId: scope.ownerId, deletedAt: null },
      select: { contentType: true },
    });
    if (!parent || !(await inScope(scope, parentId))) return fail("NOT_FOUND", "Destination not found", 404);
    if (!canHoldContent({ contentType: parent.contentType })) return fail("BAD_REQUEST", "That item can't hold content", 400);
  }

  const name = request.name.normalize("NFC").replace(/:/g, "/"); // ":" on disk is a typed "/"
  let createdId: string;

  // Inside a Live Demo: its .dgignore and limits apply, and text files become
  // editable code items (D17). A .dgignore anywhere else stays on the Mac.
  const demo = parentId ? await demoSyncContext(parentId) : null;
  if (housekeeping && !demo) return EXCLUDED;
  let decision: DemoSyncDecision = {};
  if (demo) {
    decision = await demoSyncDecision(demo, name, request.kind === "folder", request.bytes ?? Buffer.alloc(0));
    if (decision.excluded) return EXCLUDED;
  }

  if (request.kind === "folder") {
    const problem = titleProblem(name);
    if (problem) return fail("BAD_REQUEST", problem, 400);
    const slug = await generateUniqueSlug(name, scope.ownerId);
    const folder = await prisma.$transaction(async (tx) => {
      const displayOrder = await claimSiblingSlot(tx, { ownerId: scope.ownerId, parentId, placement: "bottom" });
      return tx.contentNode.create({
        data: {
          ownerId: scope.ownerId,
          title: name,
          slug,
          contentType: "folder",
          parentId,
          displayOrder,
          folderPayload: { create: { viewMode: "list", viewPrefs: {}, includeReferencedContent: false } },
        },
        select: { id: true },
      });
    }, ORDER_TRANSACTION);
    createdId = folder.id;
  } else {
    const bytes = request.bytes ?? Buffer.alloc(0);
    if (bytes.length > INLINE_UPLOAD_MAX_BYTES) return fail("BAD_REQUEST", "too-large-for-inline-upload", 400);
    if (/\.dgnote$/i.test(name)) {
      const title = name.slice(0, -".dgnote".length).trim() || "Untitled";
      const problem = titleProblem(title);
      if (problem) return fail("BAD_REQUEST", problem, 400);
      const note = await createNoteFromMarkdown({ ownerId: scope.ownerId, title, parentId, markdown: bytes.toString("utf8") });
      createdId = note.id;
    } else if (decision.textItem && parentId) {
      const problem = titleProblem(name);
      if (problem) return fail("BAD_REQUEST", problem, 400);
      const created = await createDemoTextNode({ ownerId: scope.ownerId, parentId, name, text: decision.textItem.text });
      createdId = created.id;
    } else {
      const problem = titleProblem(name);
      if (problem) return fail("BAD_REQUEST", problem, 400);
      const stored = await storeNewFile({
        userId: scope.ownerId,
        parentId,
        fileName: name,
        mimeType: request.mimeType || "application/octet-stream",
        buffer: bytes,
      });
      createdId = stored.id;
    }
  }

  return answer(scope, createdId, [createdId, parentId]);
}
