/**
 * What belongs to the site rather than to a theme.
 * GET  ?tenantId= — logo, and what the top links can point at
 * POST            — undo, restore a version, use a built-in theme, or save the logo and links
 */
import type { NextRequest } from "next/server";
import { z } from "zod";
import { brandSchema, startingThemeSchema } from "@/lib/domain/publishing/themes/contract";
import { readId, themeRoute, uuid } from "@/lib/domain/publishing/themes/server/api";
import { loadLinkTargets, restoreVersion, saveSiteBrand, undoPublish, applyBuiltIn } from "@/lib/domain/publishing/themes/server/store";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("undo"), tenantId: uuid }),
  z.object({ action: z.literal("restore"), versionId: uuid }),
  z.object({ action: z.literal("built-in"), tenantId: uuid, theme: startingThemeSchema }),
  z.object({ action: z.literal("brand"), tenantId: uuid, brand: brandSchema }),
]);

const route = "/api/publishing/themes/site";

export async function GET(req: NextRequest) {
  return themeRoute(req, route, (userId) => loadLinkTargets(userId, readId(req.nextUrl.searchParams.get("tenantId"))));
}

export async function POST(req: NextRequest) {
  return themeRoute(req, route, async (userId) => {
    const input = body.parse(await req.json());
    if (input.action === "undo") return undoPublish(userId, input.tenantId);
    if (input.action === "restore") return restoreVersion(userId, input.versionId);
    if (input.action === "built-in") return applyBuiltIn(userId, input.tenantId, input.theme);
    return saveSiteBrand(userId, input.tenantId, input.brand);
  });
}
