/**
 * POST /api/publishing/items/[id]/publish
 * Snapshots the working revision → published revision, sets state = published.
 */

import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { prisma } from "@/lib/database/client";
import { addressConflict } from "@/lib/domain/tenancy/publish-destination";
import { logger } from "@/lib/core/logger";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { withSpan } from "@/lib/core/logger/span";
import { invalidateTenantCache } from "@/lib/domain/tenancy/cache";
import { spanPayload } from "@/lib/core/logger/span-payload";
import crypto from "crypto";

function hashJson(value: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, 64);
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRouteTrace(
    req,
    { route: "/api/publishing/items/[id]/publish" },
    async () => {
      const session = await requireAuth();
      const { id } = await params;
      const body = await req.json().catch(() => ({}));
      const { note } = body as { note?: string };

      return withSpan(
        { layer: "content", name: "publishing:publish" },
        { summary: "publishing item publish", attrs: { public_item_id: id } },
        async (span) => {
          const item = await prisma.publicItem.findFirst({
            where: { id, tenant: { ownerId: session.user.id }, deletedAt: null },
            include: {
              workingRevision: true,
              path: { select: { tenantId: true } },
              contentNode: { include: { notePayload: true } },
            },
          });

          if (!item) {
            logger.warn({
              layer: "content",
              event: "publishing_publish:rejected",
              summary: "public item not found",
              attrs: { public_item_id: id },
            });
            return NextResponse.json({ error: "Not found" }, { status: 404 });
          }
          if (item.validationStatus === "blocked") {
            logger.warn({
              layer: "content",
              event: "publishing_publish:rejected",
              summary: "validation blocked publish",
              attrs: { public_item_id: id, validation_status: item.validationStatus },
            });
            return NextResponse.json(
              { error: "Validation errors must be resolved before publishing" },
              { status: 422 },
            );
          }
          if (item.state === "archived") {
            logger.warn({
              layer: "content",
              event: "publishing_publish:rejected",
              summary: "cannot publish archived item",
              attrs: { public_item_id: id, state: item.state },
            });
            return NextResponse.json(
              { error: "Cannot publish an archived item" },
              { status: 422 },
            );
          }

          if (item.path.tenantId !== item.tenantId) {
            logger.warn({
              layer: "content",
              event: "publishing_publish:rejected",
              summary: "section belongs to another site",
              attrs: { public_item_id: id, path_id: item.pathId },
            });
            return NextResponse.json(
              { error: "Its section belongs to a different site. Move it to a section first." },
              { status: 422 },
            );
          }

          // A section may have taken the address while this was a draft. An
          // update to a live article changes no address, so it always goes through.
          const conflict =
            item.state === "published" ? null : await addressConflict(item.pathId, item.slug, id);
          if (conflict) {
            logger.warn({
              layer: "content",
              event: "publishing_publish:rejected",
              summary: "address already used",
              attrs: { public_item_id: id, path_id: item.pathId, slug: item.slug },
            });
            return NextResponse.json({ error: conflict }, { status: 409 });
          }

          // Prefer working revision body; fall back to live ContentNode note payload; then empty doc.
          const bodyJson =
            item.workingRevision?.bodyJson ??
            item.contentNode.notePayload?.tiptapJson ??
            { type: "doc", content: [] };
          const metadataSnapshot = { publicTitle: item.publicTitle, publicTags: item.publicTags };
          const now = new Date();

          const revision = await prisma.publicItemRevision.create({
            data: {
              publicItemId: id,
              bodyJson,
              metadataSnapshot,
              bodyHash: hashJson(bodyJson),
              metadataHash: hashJson(metadataSnapshot),
              note: note ?? null,
              publishedAt: now,
              authorId: session.user.id,
            },
          });

          await prisma.publicItem.update({
            where: { id },
            data: {
              state: "published",
              publishedRevisionId: revision.id,
              lastPublishedAt: now,
              firstPublishedAt: item.firstPublishedAt ?? now,
              scheduledFor: null,
            },
          });

          span
            .attr("revision_id", revision.id)
            .attr("payload_type", item.payloadType)
            .attr("body_hash", revision.bodyHash);
          await spanPayload(span, "published_revision", {
            revisionId: revision.id,
            bodyJson,
            metadataSnapshot,
            bodyHash: revision.bodyHash,
            metadataHash: revision.metadataHash,
            note,
            publishedAt: now.toISOString(),
          });

          // Publish made the item visible (or refreshed an existing
          // publication). Invalidate the tenant's home + the item's URL.
          await invalidateTenantCache({ type: "item", itemId: id });

          return NextResponse.json({ ok: true, revisionId: revision.id });
        },
      );
    },
  );
}
