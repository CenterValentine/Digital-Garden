/**
 * The Papers table (RESEARCH-READER-PLAN.md §2.3): a query-mode database
 * over the Works saved in a folder and its subfolders — the user's own tree
 * projected as a table (Principle 1), never a copy. Authors, year, venue,
 * reading status and access come from each Work's WorkMeta row.
 */

import "server-only";
import type { Prisma } from "@/lib/database/generated/prisma";
import { prisma } from "@/lib/database/client";
import { buildDefaultView, type ContentQuery } from "@/lib/domain/data";
import { generateUniqueSlug } from "@/lib/domain/content/slug";
import { placeExistingRow } from "@/lib/domain/content/sibling-slot";
import { resolveFolderTarget } from "@/lib/domain/reader/server/library";

export async function createPapersTable(ownerId: string, parentId: string | null): Promise<{ contentId: string; title: string; folderId: string | null }> {
  const folderId = await resolveFolderTarget(ownerId, parentId);
  const folder = folderId ? await prisma.contentNode.findFirst({ where: { id: folderId, ownerId }, select: { title: true } }) : null;
  const title = folder ? `Papers — ${folder.title}`.slice(0, 255) : "Papers";
  const query: ContentQuery = { tags: [], contentTypes: ["file", "external"], works: true, ...(folderId ? { folderId, subtree: true } : {}) };
  const view = buildDefaultView();
  const node = await prisma.contentNode.create({
    data: {
      ownerId,
      title,
      slug: await generateUniqueSlug(title, ownerId),
      contentType: "data",
      parentId: folderId,
      displayOrder: 0,
      dataPayload: {
        create: {
          mode: "query",
          source: query as unknown as Prisma.InputJsonValue,
          searchText: title.toLowerCase(),
          views: {
            create: [
              {
                ownerId,
                name: "Papers",
                mode: view.mode,
                access: view.access,
                section: view.section,
                filters: view.filters as unknown as Prisma.InputJsonValue,
                sorts: view.sorts as unknown as Prisma.InputJsonValue,
                groupByColumnId: view.groupByColumnId,
                columnPrefs: view.columnPrefs as unknown as Prisma.InputJsonValue,
                config: view.config as unknown as Prisma.InputJsonValue,
                position: view.position,
              },
            ],
          },
        },
      },
    },
    select: { id: true },
  });
  await placeExistingRow({ ownerId, rowId: node.id, parentId: folderId, placement: "top" });
  return { contentId: node.id, title, folderId };
}
