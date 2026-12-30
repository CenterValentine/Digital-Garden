/**
 * GET  /api/publishing/themes?tenantId=  — a site's saved themes
 * POST /api/publishing/themes            — start a new one from a built-in or another theme
 */
import type { NextRequest } from "next/server";
import { z } from "zod";
import { startingThemeSchema } from "@/lib/domain/publishing/themes/contract";
import { readId, themeRoute, uuid } from "@/lib/domain/publishing/themes/server/api";
import { createTheme, listThemes, type ThemeSource } from "@/lib/domain/publishing/themes/server/store";

const body = z.object({
  tenantId: uuid,
  name: z.string(),
  from: z.union([z.object({ builtIn: startingThemeSchema }), z.object({ themeId: uuid })]),
});

export async function GET(req: NextRequest) {
  return themeRoute(req, "/api/publishing/themes", (userId) =>
    listThemes(userId, readId(req.nextUrl.searchParams.get("tenantId"))),
  );
}

export async function POST(req: NextRequest) {
  return themeRoute(req, "/api/publishing/themes", async (userId) => {
    const { tenantId, name, from } = body.parse(await req.json());
    // Without strictNullChecks zod types `from` as optional; the parse requires it.
    return createTheme(userId, { tenantId, name, from: from as ThemeSource });
  });
}
