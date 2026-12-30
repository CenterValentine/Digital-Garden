/**
 * GET / PUT /api/content/content/[id]/description
 *
 * Databases and saved links already had a description of their own, so theirs
 * is the one read and written here: no item ends up with two.
 */

import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/database/client";
import { withRouteTrace } from "@/lib/core/logger/route-trace";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";
import { cleanDescription } from "@/lib/domain/content/description";
import { isUuid } from "@/lib/domain/content/uuid";

type Params = { params: Promise<{ id: string }> };

async function findOwned(id: string, ownerId: string) {
  if (!isUuid(id)) return null;
  return prisma.contentNode.findFirst({
    where: { id, ownerId, deletedAt: null },
    select: {
      id: true,
      description: true,
      dataPayload: { select: { description: true } },
      externalPayload: { select: { description: true } },
    },
  });
}

export async function GET(req: NextRequest, { params }: Params) {
  return withRouteTrace(req, { route: "/api/content/content/[id]/description" }, async () => {
    const session = await requireAuth();
    const node = await findOwned((await params).id, session.user.id);
    if (!node) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const own = node.dataPayload ?? node.externalPayload;
    return NextResponse.json({ description: (own ? own.description : node.description) ?? null });
  });
}

export async function PUT(req: NextRequest, { params }: Params) {
  return withRouteTrace(req, { route: "/api/content/content/[id]/description" }, async () => {
    const session = await requireAuth();
    const node = await findOwned((await params).id, session.user.id);
    if (!node) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = (await req.json().catch(() => ({}))) as { description?: unknown };
    const description = cleanDescription(body.description);

    if (node.dataPayload) {
      await prisma.dataPayload.update({ where: { contentId: node.id }, data: { description } });
    } else if (node.externalPayload) {
      await prisma.externalPayload.update({ where: { contentId: node.id }, data: { description } });
    } else {
      await prisma.contentNode.update({ where: { id: node.id }, data: { description } });
    }
    return NextResponse.json({ description });
  });
}
