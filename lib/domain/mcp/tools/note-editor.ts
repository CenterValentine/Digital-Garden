import "server-only";

/**
 * The chat note editor's three tools.
 *
 *   garden_open_editor  the model calls it. Finds or creates the note. Its result
 *                       names the note and nothing in it.
 *   garden_load_editor  the View calls it, for the text, to see if it changed, and
 *                       for notes to link to.
 *   garden_save_editor  the View calls it, for every autosave.
 *
 * What the model may read is `content` and `structuredContent`, so note text and the
 * ticket go only in `_meta`.
 */

import type { JSONContent } from "@tiptap/core";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { hasMeaningfulTipTapContent } from "@/lib/domain/collaboration/content-safety";
import { createNoteFromMarkdown } from "@/lib/domain/content/create-note";
import { renameContent, titleProblem } from "@/lib/domain/content/rename-content";
import { editorLook } from "@/lib/domain/note-editor/look";
import { editorTicket, findNotesToLink, loadEditorNote, noteInReach, saveEditorNote, ticketIsValid } from "@/lib/domain/note-editor/server";
import { hasCapability, type McpPrincipal } from "../auth";
import type { McpScope } from "../jurisdiction";
import { EDITOR_META_KEY } from "../cards/note-editor";
import { internalError, ok, refuse, type McpToolResult } from "../results";
import { ownedNode, resolveParentFolder } from "./files";

/** Results only the View reads: a status word for the log, the rest in `_meta`. */
function forView(status: string, facts: Record<string, unknown> = {}): McpToolResult {
  return { ...ok(`Editor: ${status}.`, { status }), _meta: { [EDITOR_META_KEY]: { status, ...facts } } };
}

const WHAT_NOW =
  "The user types there and it saves by itself. You can't see what they write: when they ask you to look, read it with garden_read. Don't write to this note with other tools while they work in it unless they ask.";

function opened(principal: McpPrincipal, note: { id: string; title: string }, created: boolean): McpToolResult {
  return {
    ...ok(`${created ? "Created" : "Opened"} "${note.title}" (${note.id}) in an editor in this chat. ${WHAT_NOW}`, { id: note.id, title: note.title, created }),
    _meta: { [EDITOR_META_KEY]: { id: note.id, title: note.title, ticket: editorTicket(principal.userId, note.id) } },
  };
}

/** The folders a person sees first, so the next call can name one. */
async function folderChoices(scope: McpScope): Promise<string> {
  const reach = scope.wholeGarden ? { parentId: null } : { id: { in: [...scope.rootIds] } };
  const folders = await prisma.contentNode.findMany({
    where: { ownerId: scope.userId, deletedAt: null, contentType: "folder", ...reach },
    orderBy: { displayOrder: "asc" },
    take: 30,
    select: { id: true, title: true },
  });
  return folders.map((f) => `- ${f.title} (${f.id})`).join("\n");
}

export async function openEditor(
  scope: McpScope,
  principal: McpPrincipal,
  input: { id?: string; title?: string; parentId?: string; another?: boolean },
): Promise<McpToolResult> {
  try {
    if (input.id) {
      const note = await ownedNode(scope, input.id, ["note"]);
      return note ? opened(principal, note, false) : refuse("That note is not reachable with this token, or is not a note.");
    }

    const title = input.title?.trim() || "Untitled";
    const problem = titleProblem(title);
    if (problem) return refuse(`${problem}.`);
    const parent = await resolveParentFolder(scope, input.parentId);
    if ("refusal" in parent) {
      const choices = input.parentId ? "" : await folderChoices(scope);
      return refuse(choices ? `Which folder should the note go in? Pass its id as parentId. If the user didn't say, choose the best fit and tell them, or ask.\n${choices}` : parent.refusal);
    }

    // A host may send one request twice, and a model may ask again. The lock makes the
    // second wait for the first, then find its note.
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`open-editor:${scope.userId}:${parent.id}:${title}`}, 0))`;
        if (!input.another) {
          const twins = await tx.contentNode.findMany({
            where: { ownerId: scope.userId, parentId: parent.id, title, contentType: "note", deletedAt: null },
            orderBy: { createdAt: "desc" },
            take: 5,
            select: { id: true, title: true, notePayload: { select: { tiptapJson: true } } },
          });
          const blank = twins.find((n) => !hasMeaningfulTipTapContent(n.notePayload?.tiptapJson as JSONContent | undefined));
          if (blank) return opened(principal, blank, false);
          if (twins.length > 0) {
            return refuse(
              `That folder already has a note called "${title}" with writing in it (${twins[0].id}). To open it, pass its id. To start a second one, pass another: true. If you can't tell which the user wants, ask.`,
              { existingId: twins[0].id },
            );
          }
        }
        const created = await createNoteFromMarkdown({ ownerId: scope.userId, title, parentId: parent.id, markdown: "" });
        return opened(principal, { id: created.id, title }, true);
      },
      { timeout: 15_000, maxWait: 10_000 },
    );
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:open_editor_caught", summary: "garden_open_editor failed", error });
    return internalError("garden_open_editor", error, Object.keys(input));
  }
}

const NOT_AN_EDITOR = "Only the garden's note editor can call this. To read a note use garden_read; to write one use garden_write_note.";

const reachOf = (principal: McpPrincipal) => ({ userId: principal.userId, rootIds: principal.token.rootIds });

/** Renaming is the Organize grant everywhere else, so it is here too. */
const mayRename = (principal: McpPrincipal) => hasCapability(principal, "garden:organize");

export async function loadEditor(
  principal: McpPrincipal,
  input: { id: string; ticket: string; from?: number; known?: string; find?: string },
): Promise<McpToolResult> {
  if (!ticketIsValid(input.ticket, principal.userId, input.id)) return refuse(NOT_AN_EDITOR);
  try {
    const note = await noteInReach(principal.userId, principal.token.rootIds, input.id);
    if (!note) return forView("gone");
    if (input.find !== undefined) {
      if (!hasCapability(principal, "garden:read")) return forView("not-allowed");
      return forView("found", { notes: await findNotesToLink(reachOf(principal), input.id, input.find, hasCapability(principal, "garden:read-chats")) });
    }
    const page = await loadEditorNote(reachOf(principal), input.id, input.from ?? 0);
    const facts = { title: note.title, canRename: mayRename(principal) };
    if (input.known === page.revision) return forView("current", facts);
    if (input.from) return forView("loaded", { ...facts, ...page });
    const person = await prisma.user.findUnique({ where: { id: principal.userId }, select: { settings: true } });
    return forView("loaded", { ...facts, ...page, look: editorLook(person?.settings) });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:load_editor_caught", summary: "garden_load_editor failed", error });
    return internalError("garden_load_editor", error, Object.keys(input));
  }
}

export async function saveEditor(
  principal: McpPrincipal,
  input: { id: string; ticket: string; base?: string; start?: number; remove?: number; insert?: string; links?: string; title?: string; baseTitle?: string },
): Promise<McpToolResult> {
  if (!ticketIsValid(input.ticket, principal.userId, input.id)) return refuse(NOT_AN_EDITOR);
  try {
    const note = await noteInReach(principal.userId, principal.token.rootIds, input.id);
    if (!note) return forView("gone");

    let title: Record<string, unknown> = {};
    // Already so: a rename whose answer was lost, sent again. Say it is done.
    if (input.title === note.title) title = { titleStatus: "saved", title: note.title };
    else if (input.title !== undefined) {
      if (!mayRename(principal)) title = { titleStatus: "not-allowed", title: note.title };
      else if (input.baseTitle !== note.title) title = { titleStatus: "conflict", title: note.title };
      else {
        const renamed = await renameContent({ userId: principal.userId, id: input.id, title: input.title });
        title = renamed.error ? { titleStatus: "invalid", title: note.title } : { titleStatus: "saved", title: input.title };
      }
    }

    if (input.base === undefined) return forView("unchanged", title);
    let insert: unknown;
    let picked: unknown;
    try {
      insert = JSON.parse(input.insert ?? "[]");
      picked = JSON.parse(input.links ?? "{}");
    } catch {
      insert = null;
    }
    if (!Array.isArray(insert) || !picked || typeof picked !== "object") return forView("invalid", title);
    const { reason, ...saved } = await saveEditorNote({
      reach: reachOf(principal),
      noteId: input.id,
      change: { base: input.base, start: input.start ?? 0, remove: input.remove ?? 0, insert: insert as JSONContent[] },
      picked: picked as Record<string, unknown>,
    });
    if (saved.status === "invalid") {
      logger.warn({ layer: "ai", event: "mcp:save_editor_invalid", summary: "a chat editor change was refused", attrs: { content_id: input.id, reason: reason ?? "" } });
    }
    return forView(saved.status, { ...title, ...saved });
  } catch (error) {
    logger.warn({ layer: "ai", event: "mcp:save_editor_caught", summary: "garden_save_editor failed", error });
    return internalError("garden_save_editor", error, Object.keys(input));
  }
}
