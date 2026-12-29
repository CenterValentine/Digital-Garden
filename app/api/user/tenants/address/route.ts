/**
 * GET /api/user/tenants/address?name=recipes — can a new site have this address?
 * Creating the site checks again; this is so the form can say it while typing.
 */

import { NextRequest, NextResponse } from "next/server";
import { withRouteTrace } from "@/lib/core/logger";
import { prisma } from "@/lib/database/client";
import { isReservedSlug, RESERVED_SLUG_MESSAGE } from "@/lib/domain/tenancy";
import { requireAuth } from "@/lib/infrastructure/auth/middleware";

export async function GET(req: NextRequest) {
  return withRouteTrace(req, { route: "/api/user/tenants/address" }, async () => {
    await requireAuth();
    const name = (req.nextUrl.searchParams.get("name") ?? "").trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) {
      return NextResponse.json({ error: "Use only a–z, 0–9 and hyphens." }, { status: 400 });
    }

    const others = Array.from({ length: 20 }, (_, i) => `${name.slice(0, 60).replace(/-+$/, "")}-${i + 2}`);
    const rows = await prisma.tenant.findMany({
      where: { slug: { in: [name, ...others] } },
      select: { slug: true },
    });
    const taken = new Set(rows.map((r) => r.slug));
    const reserved = isReservedSlug(name);
    if (!reserved && !taken.has(name)) return NextResponse.json({ available: true });
    return NextResponse.json({
      available: false,
      error: reserved ? RESERVED_SLUG_MESSAGE : "That address is already taken.",
      free: others.find((o) => !taken.has(o) && !isReservedSlug(o)) ?? null,
    });
  });
}
