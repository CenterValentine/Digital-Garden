/**
 * GET   /api/publishing/items/[id]  — fetch a single PublicItem with all payloads
 * PATCH /api/publishing/items/[id]  — update publicTitle, publicTags, slug, pathId
 */

import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { prisma } from "@/lib/database/client";
import { logger } from "@/lib/core/logger";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { withSpan } from "@/lib/core/logger/span";
import { spanPayload } from "@/lib/core/logger/span-payload";
import { invalidateTenantCache } from "@/lib/domain/tenancy/cache";
import { TenantAuthError } from "@/lib/domain/tenancy/api";
import {
  addressConflict,
  clearRedirectFrom,
  loadItemPath,
  leaveRedirect,
  resolveSectionTenantId,
} from "@/lib/domain/tenancy/publish-destination";

import {
  cleanDescription,
  cleanPublicTags,
  INTRODUCTION_MAX,
} from "@/lib/domain/content/description";
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRouteTrace(req, { route: "/api/publishing/items/[id]" }, async () => {
    const session = await requireAuth();
    const { id } = await params;

    return withSpan(
      { layer: "content", name: "publishing:read" },
      { summary: "publishing item read", attrs: { public_item_id: id } },
      async (span) => {
        const item = await prisma.publicItem.findFirst({
          where: { id, tenant: { ownerId: session.user.id }, deletedAt: null },
          include: {
            path: true,
            series: true,
            workingRevision: true,
            publishedRevision: true,
            blogPostPayload: true,
            projectPayload: true,
            profileSectionPayload: true,
            caseStudyPayload: true,
            bookmarkPayload: true,
            pagePayload: true,
            mediaItemPayload: true,
          },
        });

        if (!item) {
          logger.warn({
            layer: "content",
            event: "publishing_item_read:rejected",
            summary: "public item not found",
            attrs: { public_item_id: id },
          });
          return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        const result = {
          ...item,
          hasPendingChanges:
            item.workingRevision !== null &&
            item.publishedRevision !== null &&
            item.workingRevision.bodyHash !== item.publishedRevision.bodyHash,
        };

        span.attr("payload_type", item.payloadType).attr("state", item.state);
        await spanPayload(span, "item_response", result);

        return NextResponse.json(result);
      },
    );
  });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRouteTrace(req, { route: "/api/publishing/items/[id]" }, async () => {
    const session = await requireAuth();
    const { id } = await params;

    return withSpan(
      { layer: "content", name: "publishing:update" },
      { summary: "publishing item update", attrs: { public_item_id: id } },
      async (span) => {
        const item = await prisma.publicItem.findFirst({
          where: { id, tenant: { ownerId: session.user.id }, deletedAt: null },
          include: { path: { select: { tenantId: true } } },
        });
        if (!item) {
          logger.warn({
            layer: "content",
            event: "publishing_item_update:rejected",
            summary: "public item not found",
            attrs: { public_item_id: id },
          });
          return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        const body = (await req.json()) as {
          publicTitle?: string;
          publicTags?: string[];
          introduction?: string;
          slug?: string;
          pathId?: string;
          seriesId?: string | null;
          seriesOrder?: number | null;
        };
        const { publicTitle, publicTags, slug, pathId, seriesId, seriesOrder } = body;
        await spanPayload(span, "incoming_body", body);

        // Moves stay within the item's site. An item whose section is already
        // on another site is reachable nowhere, so a move repairs it: the item
        // takes the site of the section chosen.
        let tenantId: string | undefined;
        if (pathId !== undefined) {
          const misplaced = item.path.tenantId !== item.tenantId;
          try {
            tenantId = await resolveSectionTenantId(
              session.user.id,
              pathId,
              misplaced ? null : item.tenantId,
            );
          } catch (err) {
            if (err instanceof TenantAuthError) {
              logger.warn({
                layer: "content",
                event: "publishing_item_update:rejected",
                summary: err.message,
                attrs: { public_item_id: id, target_path_id: pathId, reason: err.code },
              });
              return NextResponse.json({ error: err.message }, { status: err.status });
            }
            throw err;
          }
        }

        // Validate slug uniqueness if changing slug or path
        if (slug !== undefined || pathId !== undefined) {
          const targetSlug = slug ?? item.slug;
          const targetPathId = pathId ?? item.pathId;
          const conflict = await addressConflict(targetPathId, targetSlug, id);
          if (conflict) {
            logger.warn({
              layer: "content",
              event: "publishing_item_update:rejected",
              summary: "slug conflict in path",
              attrs: {
                public_item_id: id,
                target_path_id: targetPathId,
                target_slug: targetSlug,
              },
            });
            return NextResponse.json(
              { error: conflict },
              { status: 409 },
            );
          }
        }

        // Once an article has been live, its old address keeps working.
        const oldAddress = await loadItemPath(item);
        const newAddress = await loadItemPath({
          pathId: pathId ?? item.pathId,
          slug: slug ?? item.slug,
        });
        const siteId = tenantId ?? item.tenantId;
        const moved = oldAddress !== newAddress;
        const leavesRedirect =
          moved && item.firstPublishedAt !== null && item.tenantId === item.path.tenantId;

        const { updated, redirected } = await prisma.$transaction(async (tx) => {
          if (moved && siteId && newAddress) await clearRedirectFrom(tx, siteId, newAddress);
          const updated = await tx.publicItem.update({
            where: { id },
            data: {
              ...(publicTitle !== undefined && { publicTitle }),
              ...(publicTags !== undefined && { publicTags: cleanPublicTags(publicTags) }),
              ...(slug !== undefined && { slug }),
              ...(pathId !== undefined && { pathId, tenantId }),
              ...(seriesId !== undefined && { seriesId }),
              ...(seriesOrder !== undefined && { seriesOrder }),
              // Reset validation when metadata changes
              validationStatus: "unchecked",
            },
          });
          if (body.introduction !== undefined && item.payloadType === "blog_post") {
            const excerpt = cleanDescription(body.introduction, INTRODUCTION_MAX);
            await tx.blogPostPayload.upsert({
              where: { publicItemId: id },
              create: { publicItemId: id, excerpt },
              update: { excerpt },
            });
          }
          const redirected =
            leavesRedirect && siteId && oldAddress
              ? await leaveRedirect(tx, {
                  ownerId: item.ownerId,
                  tenantId: siteId,
                  from: oldAddress,
                  itemId: id,
                })
              : false;
          return { updated, redirected };
        });

        await spanPayload(span, "updated_item", updated);

        // Metadata change may affect public rendering (slug → URL change,
        // title → header text, tags → badge list). Invalidate the tenant
        // and the item's URL.
        await invalidateTenantCache({ type: "item", itemId: id });
        if (moved && oldAddress) revalidatePath(oldAddress);

        // `redirected` is false when a live article's old address was lost;
        // null when there was nothing to redirect.
        return NextResponse.json({ ...updated, redirected: leavesRedirect ? redirected : null });
      },
    );
  });
}

/**
 * DELETE /api/publishing/items/[id]
 *
 * Soft-delete: sets deletedAt. Stronger than archive — archived items can
 * be re-published; deleted items disappear from the IDE entirely. The row
 * stays in the DB so referential integrity is preserved (revisions,
 * audit trail). A future "permanently purge" cron could hard-delete rows
 * with deletedAt older than N days.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRouteTrace(req, { route: "/api/publishing/items/[id]" }, async () => {
    const session = await requireAuth();
    const { id } = await params;

    return withSpan(
      { layer: "content", name: "publishing:delete" },
      { summary: "publishing item delete", attrs: { public_item_id: id } },
      async (span) => {
        const item = await prisma.publicItem.findFirst({
          where: { id, tenant: { ownerId: session.user.id }, deletedAt: null },
        });

        if (!item) {
          logger.warn({
            layer: "content",
            event: "publishing_delete:rejected",
            summary: "public item not found",
            attrs: { public_item_id: id },
          });
          return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        await prisma.publicItem.update({
          where: { id },
          data: { deletedAt: new Date(), state: "archived" },
        });

        span.attr("prev_state", item.state).attr("was_published",
          item.state === "published");

        // If it was public, the URL just stopped working. Invalidate.
        if (item.state === "published") {
          await invalidateTenantCache({ type: "item", itemId: id });
        }

        return NextResponse.json({ ok: true });
      },
    );
  });
}
