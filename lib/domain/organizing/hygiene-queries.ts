import "server-only";

/**
 * The database reads behind garden hygiene (`find_clutter` / `garden_find_clutter`).
 * Every function here SELECTS and returns — there is no write in this file, and
 * `pnpm organizing:check` fails if one appears. The rules (what counts, how it is
 * ranked and worded) are `hygiene-pure.ts`; this only fetches the rows they judge.
 *
 * Two seams are deliberate:
 *   - Workspace tabs are NOT read here. A tab belongs to a workspace, and the one
 *     function that may read workspaces for an AI (and drop the ones the user hid)
 *     is `loadAiStaleTabs` in `extensions/workplaces/server/ai-visibility.ts`.
 *   - Nothing here selects a note's body. Duplicate detection asks the database for
 *     an md5 of the private-stripped `searchText` column and gets a fingerprint back,
 *     so no text — and no private text — ever reaches the model.
 */

import { prisma } from "@/lib/database/client";
import { isUuid } from "@/lib/domain/content/uuid";
import {
  MIN_DUPLICATE_TEXT_CHARS,
  type DuplicateCandidate,
  type EmptyFolderRow,
  type OrphanRow,
} from "./hygiene-pure";

/** Ids a read may touch. Null = the whole garden (no filter); a set = an MCP token's reach and/or a `folder` lever. */
export type IdScope = ReadonlySet<string> | null;

export const inScope = (scope: IdScope, id: string): boolean => scope === null || scope.has(id);

export interface FolderScope {
  /** Intersection of the token's reach and the folder's subtree; null = no filter. */
  scope: IdScope;
  /** Set when the `folder` lever named nothing usable (one answer for missing and out of reach). */
  refusal?: string;
  title?: string;
}

/** The folder, its subtree, and — if there is one — the token's reach on top. */
export async function resolveFolderScope(userId: string, folder: string | null, reach: IdScope): Promise<FolderScope> {
  if (!folder) return { scope: reach };
  let id: string | null = null;
  let title: string | undefined;
  if (isUuid(folder)) {
    const row = await prisma.contentNode.findFirst({
      where: { id: folder.toLowerCase(), ownerId: userId, deletedAt: null, contentType: "folder" },
      select: { id: true, title: true },
    });
    id = row?.id ?? null;
    title = row?.title;
  } else {
    const rows = await prisma.contentNode.findMany({
      where: { ownerId: userId, deletedAt: null, contentType: "folder", title: { equals: folder, mode: "insensitive" } },
      select: { id: true, title: true },
      take: 2,
    });
    if (rows.length === 1) {
      id = rows[0].id;
      title = rows[0].title;
    }
  }
  // One answer for "no such folder", "two with that name" and "outside this token's reach".
  if (!id || !inScope(reach, id)) {
    return { scope: reach, refusal: `I couldn't use the folder "${folder.slice(0, 80)}" (pass a folder's id from garden_list_tree / search, or its exact name when only one has it).` };
  }
  const subtree = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH RECURSIVE sub AS (
      SELECT id FROM "ContentNode" WHERE id = ${id}::uuid AND "ownerId" = ${userId}::uuid AND "deletedAt" IS NULL
      UNION
      SELECT c.id FROM "ContentNode" c JOIN sub s ON c."parentId" = s.id WHERE c."deletedAt" IS NULL
    )
    SELECT id FROM sub
  `;
  const ids = new Set(subtree.map((r) => r.id).filter((x) => inScope(reach, x)));
  return { scope: ids, title };
}

/**
 * Notes with no home: at the top level, holding nothing, linked from nowhere,
 * tagged with nothing, pointed at by no shortcut, and not a row promoted to a
 * page. Only notes (the brief), only primary ones (not embeds or system nodes),
 * and only those created before `cutoff`, so this week's captures get time.
 */
export async function findOrphanNotes(userId: string, cutoff: Date, scope: IdScope): Promise<OrphanRow[]> {
  const rows = await prisma.contentNode.findMany({
    where: {
      ownerId: userId,
      deletedAt: null,
      contentType: "note",
      role: "primary",
      parentId: null,
      ownedByNoteId: null,
      createdAt: { lt: cutoff },
      promotedFromRow: null,
      children: { none: { deletedAt: null } },
      contentTags: { none: {} },
      targetLinks: { none: { source: { ownerId: userId, deletedAt: null } } },
      shortcutsToThis: { none: { content: { deletedAt: null } } },
    },
    select: { id: true, title: true, contentType: true, createdAt: true, updatedAt: true },
  });
  // The daily/weekly/… notes the garden makes for itself sit at the top level by default
  // (Settings → Periodic notes has no folder until the user picks one). They are generated
  // structure, not drift, so they are never "orphans". Asked of the database as a key test
  // (`metadata -> 'periodicNote'`), so no metadata is read into the app.
  const candidates = rows.filter((r) => inScope(scope, r.id));
  const periodic = candidates.length
    ? new Set(
        (
          await prisma.$queryRaw<Array<{ id: string }>>`
            SELECT "contentId" AS id FROM "NotePayload"
            WHERE "contentId" = ANY(${candidates.map((r) => r.id)}::uuid[]) AND metadata -> 'periodicNote' IS NOT NULL
          `
        ).map((r) => r.id)
      )
    : new Set<string>();
  return candidates
    .filter((r) => !periodic.has(r.id))
    .map((r) => ({ id: r.id, title: r.title, type: r.contentType, parent: null, createdAt: r.createdAt, updatedAt: r.updatedAt }));
}

/** Folders with nothing in them (any role, so a folder holding only hidden items is not called empty), made before `cutoff`, and not the target of a shortcut. */
export async function findEmptyFolders(userId: string, cutoff: Date, scope: IdScope): Promise<EmptyFolderRow[]> {
  const rows = await prisma.contentNode.findMany({
    where: {
      ownerId: userId,
      deletedAt: null,
      contentType: "folder",
      role: "primary",
      createdAt: { lt: cutoff },
      children: { none: { deletedAt: null } },
      shortcutsToThis: { none: { content: { deletedAt: null } } },
    },
    select: { id: true, title: true, contentType: true, createdAt: true, updatedAt: true, parent: { select: { title: true } } },
  });
  return rows
    .filter((r) => inScope(scope, r.id))
    .map((r) => ({ id: r.id, title: r.title, type: r.contentType, parent: r.parent?.title ?? null, createdAt: r.createdAt, updatedAt: r.updatedAt }));
}

interface CandidateRow {
  id: string;
  title: string;
  parentId: string | null;
  parentTitle: string | null;
  updatedAt: Date;
  textFingerprint: string | null;
}

/**
 * Every live primary note with a fingerprint of its visible text. The grouping is
 * `groupDuplicates`' (one definition of "the same title"); the database only
 * does what a model must not: look at the text. `searchText` is the column the
 * private-content rule already strips, so a commented-out passage is not in it.
 */
export async function findDuplicateCandidates(userId: string, scope: IdScope): Promise<DuplicateCandidate[]> {
  const rows = await prisma.$queryRaw<CandidateRow[]>`
    SELECT n.id, n.title, n."parentId", p.title AS "parentTitle", n."updatedAt",
           CASE WHEN length(btrim(np."searchText")) >= ${MIN_DUPLICATE_TEXT_CHARS} THEN md5(np."searchText") END AS "textFingerprint"
    FROM "ContentNode" n
    LEFT JOIN "NotePayload" np ON np."contentId" = n.id
    LEFT JOIN "ContentNode" p ON p.id = n."parentId"
    WHERE n."ownerId" = ${userId}::uuid
      AND n."deletedAt" IS NULL
      AND n."contentType" = 'note'
      AND n.role = 'primary'
      AND n."ownedByNoteId" IS NULL
  `;
  return rows
    .filter((r) => inScope(scope, r.id))
    .map((r) => ({
      id: r.id,
      title: r.title,
      type: "note",
      parent: r.parentTitle,
      parentId: r.parentId,
      updatedAt: r.updatedAt,
      textFingerprint: r.textFingerprint,
    }));
}
