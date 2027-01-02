import "server-only";

/**
 * Loading and saving a note for the chat editor: the one path every autosave takes.
 *
 * A save goes where the note's truth is, the rule `write-note-content.ts` set:
 *   no CollaborationDocument row → NotePayload is the only copy. Checked and written
 *                                  under a row lock.
 *   a row exists                 → written through the live document on the
 *                                  collaboration server, or not at all. A payload
 *                                  write there would be undone by the live copy.
 *
 * Different from `writeNoteContent` on purpose: a person is typing, so there is no
 * "Claude is editing" mark, no shrink refusal, and not one history row per save
 * (that would push every other recovery copy out within minutes).
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import type { JSONContent } from "@tiptap/core";
import { prisma } from "@/lib/database/client";
import { Prisma } from "@/lib/database/generated/prisma";
import { logger } from "@/lib/core/logger";
import { hasMeaningfulTipTapContent } from "@/lib/domain/collaboration/content-safety";
import { invalidateCachedContent } from "@/lib/domain/content/content-cache";
import { syncImageReferences } from "@/lib/domain/content/image-refs";
import { listNoteHistory, recordNoteHistory } from "@/lib/domain/content/note-history";
import type { NoteHistoryEnvelope } from "@/lib/domain/content/note-history-envelope";
import { syncPersonMentions } from "@/lib/domain/content/person-mention-sync";
import { normalizeContentId } from "@/lib/domain/content/open-link";
import { extractSearchTextFromTipTap } from "@/lib/domain/content/search-text";
import { syncContentTags } from "@/lib/domain/content/tag-sync";
import { syncWindowReferences } from "@/lib/domain/content/window-refs";
import { internalApplyUrl } from "@/lib/domain/content/write-note-content";
import type { EditorApplyRequest, EditorApplyResult } from "./apply";
import type { BlockSplice } from "./merge";
import { SEALED_INLINE } from "./schema";
import { newNoteLink, planEditorSave, sealNote, settleEditorSave, type Originals } from "./seal";

/** Claude moves tool results past ~150,000 characters into a file the View never gets. */
export const PAGE_CHARS = 100_000;
/** One recovery copy per stretch of writing. */
const SNAPSHOT_EVERY_MS = 15 * 60 * 1000;
/** The collaboration service sleeps when idle; its first answer can take several seconds. */
const LIVE_SAVE_TIMEOUT_MS = 20_000;

function derive(purpose: string, ...parts: string[]): string {
  const secret = process.env.STORAGE_ENCRYPTION_KEY;
  if (!secret) throw new Error("STORAGE_ENCRYPTION_KEY environment variable is not set");
  return createHmac("sha256", secret).update(["dg-note-editor", purpose, ...parts].join("\n")).digest("base64url");
}

const noteKey = (noteId: string) => derive("seal", noteId);

/**
 * Proof that a call comes from an editor the garden opened for this person and note.
 * NOT a credential: the connection's token still decides everything. It exists because
 * "only the View may call this" is the host's promise, and the model never sees a
 * ticket, so a host that breaks the promise still can't have a model save here.
 * It doesn't expire: an old conversation must be able to load its note again.
 */
export function editorTicket(userId: string, noteId: string): string {
  return derive("ticket", userId, noteId);
}

export function ticketIsValid(ticket: string, userId: string, noteId: string): boolean {
  const given = Buffer.from(ticket);
  const expected = Buffer.from(editorTicket(userId, noteId));
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Is this the person's own live note, within the folders the connection may reach?
 * The same answer as `McpScope.nodeInScope` for a note, but it climbs from the note
 * instead of loading the whole garden: this runs on every autosave.
 */
export async function noteInReach(userId: string, rootIds: readonly string[], noteId: string): Promise<{ title: string } | null> {
  const note = await prisma.contentNode.findFirst({
    where: { id: noteId, ownerId: userId, contentType: "note", deletedAt: null },
    select: { title: true },
  });
  if (!note || rootIds.length === 0) return note;
  const rows = await prisma.$queryRaw<Array<{ hit: boolean }>>`
    WITH RECURSIVE up AS (
      SELECT id, "parentId", 0 AS hops FROM "ContentNode" WHERE id = ${noteId}::uuid
      UNION ALL
      SELECT p.id, p."parentId", up.hops + 1 FROM "ContentNode" p JOIN up ON p.id = up."parentId"
      WHERE p."ownerId" = ${userId}::uuid AND p."deletedAt" IS NULL AND up.hops < 64
    )
    SELECT EXISTS (SELECT 1 FROM up WHERE id = ANY(${[...rootIds]}::uuid[])) AS hit`;
  return rows[0]?.hit ? note : null;
}

export interface EditorPage {
  revision: string;
  blocks: JSONContent[];
  /** Where the next page starts, or null when this is the last. */
  next: number | null;
  /** For the note links on this page: reference → the item it opens. */
  links?: Record<string, string>;
}

/** Whose garden, and how much of it the connection may reach. */
export interface EditorReach {
  userId: string;
  rootIds: readonly string[];
}

function page(blocks: JSONContent[], revision: string, from: number): EditorPage {
  let size = 0;
  let end = from;
  while (end < blocks.length) {
    size += JSON.stringify(blocks[end]).length;
    if (size > PAGE_CHARS && end > from) break;
    end += 1;
  }
  return { revision, blocks: blocks.slice(from, end), next: end < blocks.length ? end : null };
}

/** The stored note as the View sees it. Reads only the database: opening wakes nothing. */
export async function loadEditorNote(reach: EditorReach, noteId: string, from = 0): Promise<EditorPage> {
  const row = await prisma.notePayload.findUnique({ where: { contentId: noteId }, select: { tiptapJson: true } });
  const sealed = sealNote((row?.tiptapJson as JSONContent | undefined) ?? { type: "doc" }, noteKey(noteId));
  return withLinks(reach, page(sealed.blocks, sealed.revision, from), sealed.originals);
}

/**
 * Where each note link leads, by the app's own rule (`wiki-link-resolve.ts`): its id
 * while that item is there, then an exact title. A connection limited to some folders
 * gets only ids the note itself holds: a title lookup would tell it about the rest.
 */
async function withLinks(reach: EditorReach, page: EditorPage, originals: Originals): Promise<EditorPage> {
  const wanted = new Map<string, { id: string | null; title: string }>();
  const walk = (nodes: readonly JSONContent[]) => {
    for (const node of nodes) {
      const ref = node.type === SEALED_INLINE && node.attrs?.kind === "wikiLink" ? String(node.attrs.ref) : null;
      const attrs = ref ? originals[ref]?.nodes?.[0]?.attrs : undefined;
      // Another kind of place (a scripture passage, a heading in this note) has no page to open.
      if (ref && attrs && !(attrs.targetId && !normalizeContentId(attrs.targetId)) && !attrs.headingSlug) {
        wanted.set(ref, { id: normalizeContentId(attrs.targetId), title: String(attrs.targetTitle ?? "").trim() });
      }
      if (node.content) walk(node.content);
    }
  };
  walk(page.blocks);
  if (wanted.size === 0) return page;

  const ids = [...wanted.values()].flatMap(({ id }) => id ?? []);
  const titles = reach.rootIds.length > 0 ? [] : [...wanted.values()].flatMap(({ title }) => title || []);
  const items = await prisma.contentNode.findMany({
    where: { ownerId: reach.userId, deletedAt: null, OR: [{ id: { in: ids } }, { title: { in: titles, mode: "insensitive" } }] },
    orderBy: { updatedAt: "desc" },
    select: { id: true, title: true },
  });
  const links: Record<string, string> = {};
  for (const [ref, { id, title }] of wanted) {
    const named = titles.length > 0 && title ? items.find((item) => item.title.toLowerCase() === title.toLowerCase()) : undefined;
    const found = items.find((item) => item.id === id) ?? named;
    if (found) links[ref] = found.id;
  }
  return { ...page, links };
}

/** As in the app's own `[[` menu; secrets are left out too. */
const NOT_LINKABLE = ["template", "shortcut", "env"];
const MENU_LENGTH = 8;

interface Linkable {
  id: string;
  title: string;
  type: string;
  folder: string | null;
}

/** Items a link may lead to: this person's, not deleted, and inside the folders the connection may reach. */
async function linkable({ userId, rootIds }: EditorReach, only: Prisma.Sql, order: Prisma.Sql, limit: number): Promise<Linkable[]> {
  const limited = rootIds.length > 0;
  return prisma.$queryRaw<Linkable[]>`
    WITH RECURSIVE reach AS (
      SELECT id FROM "ContentNode" WHERE id = ANY(${[...rootIds]}::uuid[]) AND "ownerId" = ${userId}::uuid AND "deletedAt" IS NULL
      UNION
      SELECT c.id FROM "ContentNode" c JOIN reach r ON c."parentId" = r.id WHERE c."ownerId" = ${userId}::uuid AND c."deletedAt" IS NULL
    )
    SELECT n.id, n.title, n."contentType"::text AS type, f.title AS folder
    FROM "ContentNode" n
    LEFT JOIN "ContentNode" f ON f.id = n."parentId" AND (NOT ${limited} OR f.id IN (SELECT id FROM reach))
    WHERE n."ownerId" = ${userId}::uuid AND n."deletedAt" IS NULL AND n."contentType"::text <> ALL(${NOT_LINKABLE}::text[])
      AND (NOT ${limited} OR n.id IN (SELECT id FROM reach)) AND ${only}
    ORDER BY ${order} LIMIT ${limit}`;
}

/** What the `[[` menu offers: titles with these words in them, the closest first; the latest when there are none. */
export async function findNotesToLink(reach: EditorReach, noteId: string, words: string, withChats: boolean): Promise<Array<Linkable & { ref: string }>> {
  const wanted = words.trim().toLowerCase();
  const found = await linkable(
    reach,
    Prisma.sql`n.id <> ${noteId}::uuid AND (${withChats} OR n."contentType"::text <> 'chat') AND strpos(lower(n.title), ${wanted}) > 0`,
    Prisma.sql`lower(n.title) = ${wanted} DESC, starts_with(lower(n.title), ${wanted}) DESC, n."updatedAt" DESC`,
    MENU_LENGTH,
  );
  const key = noteKey(noteId);
  return found.map((item) => ({ ...item, ref: newNoteLink(item, key).ref }));
}

/** Links picked from that menu. The View says which note each leads to; whether it may is checked again here. */
async function newLinks(reach: EditorReach, key: string, picked: Record<string, unknown>, wanted: readonly string[]): Promise<Originals> {
  const asked = wanted.flatMap((ref) => {
    const id = Object.hasOwn(picked, ref) ? normalizeContentId(picked[ref]) : null;
    return id ? [{ ref, id }] : [];
  });
  if (asked.length === 0) return {};
  const ids = [...new Set(asked.map(({ id }) => id))];
  const items = new Map((await linkable(reach, Prisma.sql`n.id = ANY(${ids}::uuid[])`, Prisma.sql`n.id`, ids.length)).map((item) => [item.id, item]));
  return Object.fromEntries(asked.flatMap(({ ref, id }) => (items.has(id) ? [[ref, newNoteLink(items.get(id) as Linkable, key).original]] : [])));
}

export type EditorChange = BlockSplice & { base: string };

export interface EditorSaveResult {
  status: EditorApplyResult["status"] | "unavailable";
  revision?: string;
  corrected?: JSONContent[];
  unknownRefs?: string[];
  /** On "stale": the note as it is now, when it fits in one reply. */
  now?: EditorPage;
  reason?: string;
}

export async function saveEditorNote(input: {
  reach: EditorReach;
  noteId: string;
  change: EditorChange;
  /** Links picked from the `[[` menu: reference → note. */
  picked?: Record<string, unknown>;
}): Promise<EditorSaveResult> {
  const { reach, noteId, change } = input;
  const { userId } = reach;
  const key = noteKey(noteId);
  let result = await saveWhereItLives(userId, noteId, { key, change });
  if (result.status === "unknown-ref" && result.unknownRefs?.length) {
    const fresh = await newLinks(reach, key, input.picked ?? {}, result.unknownRefs);
    const others = result.unknownRefs.filter((ref) => !fresh[ref]);
    const earlier = { ...fresh, ...(others.length > 0 ? await findInHistory(noteId, key, others) : {}) };
    if (Object.keys(earlier).length > 0) result = await saveWhereItLives(userId, noteId, { key, change, earlier });
  }

  if (result.status === "saved") {
    invalidateCachedContent(noteId);
    await keepRecoveryCopy(userId, noteId, result);
    if (result.sealedChanged && result.current) {
      // Tags, mentions, images and windows are sealed here, so only this can change them.
      await syncContentTags(noteId, result.current, userId);
      await syncPersonMentions(noteId, result.current, userId);
      await syncImageReferences(noteId, result.current, userId, { trashOrphans: false });
      await syncWindowReferences(prisma, noteId, result.current);
    }
  }
  const now = result.status === "stale" && result.current ? sealNote(result.current, key) : null;
  const whole = now ? page(now.blocks, now.revision, 0) : null;
  return {
    status: result.status,
    ...(result.revision ? { revision: result.revision } : {}),
    ...(result.corrected ? { corrected: result.corrected } : {}),
    ...(result.unknownRefs ? { unknownRefs: result.unknownRefs } : {}),
    ...(result.reason ? { reason: result.reason } : {}),
    ...(now && whole && whole.next === null ? { now: await withLinks(reach, whole, now.originals) } : {}),
  };
}

type RouteResult = Omit<EditorApplyResult, "status"> & { status: EditorSaveResult["status"] };

async function saveWhereItLives(userId: string, noteId: string, request: EditorApplyRequest): Promise<RouteResult> {
  return (await saveToPayload(noteId, request)) ?? (await saveThroughLiveCopy(userId, noteId, request));
}

/** Null when the note has a live copy, which must take the write instead. */
async function saveToPayload(noteId: string, { key, change, earlier }: EditorApplyRequest): Promise<RouteResult | null> {
  return prisma.$transaction(async (tx) => {
    // The lock makes the check and the write one step for two saves at once.
    const [row] = await tx.$queryRaw<Array<{ tiptapJson: JSONContent; metadata: Record<string, unknown> | null }>>`
      SELECT "tiptapJson", "metadata" FROM "NotePayload" WHERE "contentId" = ${noteId}::uuid FOR UPDATE`;
    if (await tx.collaborationDocument.findUnique({ where: { contentId: noteId }, select: { contentId: true } })) return null;
    const before = row?.tiptapJson ?? { type: "doc", content: [] };
    const { target, ...plan } = planEditorSave(before, change, key, earlier);
    if (plan.status !== "saved" || !target) return { ...plan, current: before };

    const searchText = extractSearchTextFromTipTap(target);
    const wordCount = searchText.split(/\s+/).filter(Boolean).length;
    const data = {
      tiptapJson: target as unknown as Prisma.InputJsonValue,
      searchText,
      // Merged: charter marks, ledger ids and capture settings live here too.
      metadata: {
        ...(row?.metadata ?? {}),
        wordCount,
        characterCount: searchText.length,
        readingTime: Math.ceil(wordCount / 200),
      } as unknown as Prisma.InputJsonValue,
    };
    await tx.notePayload.upsert({ where: { contentId: noteId }, update: data, create: { contentId: noteId, ...data } });
    return { ...plan, ...settleEditorSave(target, change, key), before, current: target };
  });
}

async function saveThroughLiveCopy(userId: string, noteId: string, request: EditorApplyRequest): Promise<RouteResult> {
  const url = internalApplyUrl();
  if (!url) return { status: "unavailable", reason: "live saving is not configured on this server" };
  try {
    const response = await fetch(url, {
      method: "POST",
      signal: AbortSignal.timeout(LIVE_SAVE_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", "x-dg-collab-write": process.env.COLLABORATION_WRITE_SECRET ?? "" },
      body: JSON.stringify({ mode: "editor", contentId: noteId, expectedOwnerId: userId, ...request }),
    });
    const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; editor?: EditorApplyResult } | null;
    if (response.ok && body?.ok && body.editor) return body.editor;
    throw new Error(`the collaboration server answered ${response.status}: ${body?.error ?? "no reason given"}`);
  } catch (error) {
    logger.warn({
      layer: "content",
      event: "note_editor:live_save_failed",
      summary: "a chat editor save did not reach the live document; nothing was written",
      attrs: { content_id: noteId },
      error,
    });
    return { status: "unavailable", reason: "the live copy of this note could not be reached" };
  }
}

/** Undoing a deletion sends back a reference only the recovery copies still have. */
async function findInHistory(noteId: string, key: string, wanted: readonly string[]): Promise<Originals> {
  const found: Originals = {};
  for (const entry of await listNoteHistory(noteId)) {
    const snapshot = (entry.snapshot as unknown as NoteHistoryEnvelope | null)?.tiptapJson;
    if (!snapshot) continue;
    const { originals } = sealNote(snapshot, key);
    for (const ref of wanted) if (!found[ref] && Object.hasOwn(originals, ref)) found[ref] = originals[ref];
    if (wanted.every((ref) => found[ref])) break;
  }
  return found;
}

async function keepRecoveryCopy(userId: string, noteId: string, result: RouteResult): Promise<void> {
  if (!result.before || !hasMeaningfulTipTapContent(result.before)) return;
  if (!result.worthSnapshot) {
    const recent = await prisma.contentHistory.findFirst({
      where: { contentId: noteId, changedAt: { gte: new Date(Date.now() - SNAPSHOT_EVERY_MS) }, snapshot: { path: ["source"], equals: "chat-editor" } },
      select: { id: true },
    });
    if (recent) return;
  }
  await recordNoteHistory({ contentId: noteId, changedBy: userId, snapshot: result.before, source: "chat-editor", mode: "replace" });
}
