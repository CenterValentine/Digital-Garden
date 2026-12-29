/**
 * PATCH  /api/publishing/paths/[id]  — update title, address (slug and parent), description, icon
 * DELETE /api/publishing/paths/[id]  — delete (rejects if path has items or children)
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { withSpan } from "@/lib/core/logger/span";
import { spanPayload } from "@/lib/core/logger/span-payload";
import { revalidatePath } from "next/cache";
import { TenantAuthError } from "@/lib/domain/tenancy/api";
import { invalidateTenantCache } from "@/lib/domain/tenancy/cache";
import {
  clearRedirectFrom,
  createSectionsWithin,
  isInsideSection,
  leaveRedirect,
  loadSectionPath,
  readNewSections,
  resolveSectionTenantId,
  sectionAddressConflict,
} from "@/lib/domain/tenancy/publish-destination";
import { INVALID_SLUG_ERROR, isValidSlug } from "@/extensions/publishing/lib/slug";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  return withRouteTrace(req, { route: "/api/publishing/paths/[id]" }, async () => {
    const session = await requireAuth();
    const { id } = await params;

    return withSpan(
      { layer: "content", name: "publishing:path_update" },
      { summary: "publishing path update", attrs: { path_id: id } },
      async (span) => {
        // Authorize via tenant ownership: the user can update any path
        // on a tenant they own.
        const path = await prisma.publicPath.findFirst({
          where: { id, tenant: { ownerId: session.user.id } },
        });
        if (!path) {
          logger.warn({
            layer: "content",
            event: "publishing_path_update:rejected",
            summary: "path not found or not owned",
            attrs: { path_id: id },
          });
          return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        const body = (await req.json()) as {
          title?: string;
          slug?: string;
          /** Move it inside this section, or to the top of its site (null). */
          parentId?: string | null;
          /** Missing sections to create on the way, outermost first, inside the parent. */
          within?: { slug: string; title: string }[];
          description?: string | null;
          icon?: string | null;
        };
        await spanPayload(span, "incoming_body", body);

        const reject = (error: string, status: number) => {
          logger.warn({
            layer: "content",
            event: "publishing_path_update:rejected",
            summary: error,
            attrs: { path_id: id },
          });
          return NextResponse.json({ error }, { status });
        };
        const { tenantId } = path;
        const slug = body.slug ?? path.slug;
        const parentId = body.parentId === undefined ? path.parentId : body.parentId;
        const within = readNewSections(body.within);
        if (within === null) return reject(INVALID_SLUG_ERROR, 400);
        const newParent = parentId !== path.parentId;
        const moved = slug !== path.slug || newParent || within.length > 0;
        if (body.title !== undefined && !body.title.trim()) return reject("Add a name.", 400);
        if (moved && !isValidSlug(slug)) return reject(INVALID_SLUG_ERROR, 400);
        if (moved && !tenantId) return reject("This section isn't on a site.", 422);
        if (newParent && parentId) {
          try {
            await resolveSectionTenantId(session.user.id, parentId, tenantId);
          } catch (err) {
            if (err instanceof TenantAuthError) return reject(err.message, err.status);
            throw err;
          }
          if (await isInsideSection(parentId, id)) {
            return reject("A section can't go inside itself.", 400);
          }
        }
        if (moved && tenantId) {
          const next = { tenantId, parentId, slug: within[0]?.slug ?? slug };
          const conflict = await sectionAddressConflict(next, within.length > 0 ? undefined : id);
          if (conflict) return reject(conflict, 409);
        }

        // One redirect covers the section and everything under it, so links to
        // its articles and nested sections keep working.
        const oldAddress = moved ? await loadSectionPath(id) : null;
        const parentPath = parentId ? await loadSectionPath(parentId) : "";
        const { updated, redirected } = await prisma.$transaction(async (tx) => {
          let redirected: boolean | null = null;
          let newParentId = parentId;
          if (moved && tenantId) {
            const parent = await createSectionsWithin(tx, {
              ownerId: path.ownerId,
              tenantId,
              parentId,
              parentPath: parentPath ?? "",
              sections: within,
            });
            newParentId = parent.id;
            await clearRedirectFrom(tx, tenantId, `${parent.path}/${slug}`);
            if (oldAddress) {
              redirected = await leaveRedirect(tx, {
                ownerId: path.ownerId,
                tenantId,
                from: oldAddress,
                pathId: id,
              });
            }
          }
          const updated = await tx.publicPath.update({
            where: { id },
            data: {
              ...(body.title !== undefined && { title: body.title }),
              ...(moved && { slug, parentId: newParentId }),
              ...(body.description !== undefined && { description: body.description }),
              ...(body.icon !== undefined && { icon: body.icon }),
            },
          });
          return { updated, redirected };
        });

        await invalidateTenantCache({ type: "path", pathId: id });
        if (oldAddress) revalidatePath(oldAddress);

        // `redirected` is false when the old address couldn't be kept, null
        // when the address didn't change.
        return NextResponse.json({ ...updated, redirected });
      },
    );
  });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  return withRouteTrace(req, { route: "/api/publishing/paths/[id]" }, async () => {
    const session = await requireAuth();
    const { id } = await params;

    return withSpan(
      { layer: "content", name: "publishing:path_delete" },
      { summary: "publishing path delete", attrs: { path_id: id } },
      async (span) => {
        const path = await prisma.publicPath.findFirst({
          where: { id, tenant: { ownerId: session.user.id } },
          include: {
            _count: { select: { children: true, items: { where: { deletedAt: null } } } },
            // Deleted articles keep their row, and the row keeps the section.
            items: { where: { deletedAt: { not: null } }, select: { id: true } },
          },
        });

        if (!path) {
          logger.warn({
            layer: "content",
            event: "publishing_path_delete:rejected",
            summary: "path not found or not owned",
            attrs: { path_id: id },
          });
          return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        if (path._count.children > 0) {
          logger.warn({
            layer: "content",
            event: "publishing_path_delete:rejected",
            summary: "path has child paths",
            attrs: { path_id: id, child_count: path._count.children },
          });
          return NextResponse.json(
            {
              error: `This section has ${path._count.children} section${path._count.children === 1 ? "" : "s"} inside it. Delete ${path._count.children === 1 ? "it" : "them"} first.`,
            },
            { status: 409 },
          );
        }
        if (path._count.items > 0) {
          logger.warn({
            layer: "content",
            event: "publishing_path_delete:rejected",
            summary: "path contains published items",
            attrs: { path_id: id, item_count: path._count.items },
          });
          return NextResponse.json(
            {
              error: `This section has ${path._count.items} article${path._count.items === 1 ? "" : "s"}. Move or delete ${path._count.items === 1 ? "it" : "them"} first.`,
            },
            { status: 409 },
          );
        }
        if (path.items.length > 0) {
          logger.warn({
            layer: "content",
            event: "publishing_path_delete:rejected",
            summary: "section is held by deleted articles",
            attrs: { path_id: id, deleted_item_count: path.items.length },
          });
          return NextResponse.json(
            { error: "This section can't be deleted yet: articles you deleted from it still keep their history here." },
            { status: 409 },
          );
        }

        // Capture tenantId BEFORE the delete so the post-mutation
        // invalidation can find the right scope (the row is gone afterwards).
        const tenantIdForInvalidate = await prisma.publicPath
          .findUnique({ where: { id }, select: { tenantId: true } })
          .then((p) => p?.tenantId);

        await prisma.publicPath.delete({ where: { id } });
        span.attr("deleted_slug", path.slug);

        if (tenantIdForInvalidate) {
          await invalidateTenantCache({
            type: "tenant",
            tenantId: tenantIdForInvalidate,
          });
        }

        return new NextResponse(null, { status: 204 });
      },
    );
  });
}
