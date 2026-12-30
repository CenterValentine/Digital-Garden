/**
 * GET  ?tenantId=            — the site's theme pictures
 * POST (form: tenantId, file) — add one
 */
import type { NextRequest } from "next/server";
import { LIMITS } from "@/lib/domain/publishing/themes/contract";
import { readId, themeRoute } from "@/lib/domain/publishing/themes/server/api";
import { addThemeImage, listThemeImages } from "@/lib/domain/publishing/themes/server/images";
import { ThemeError } from "@/lib/domain/publishing/themes/server/store";

const route = "/api/publishing/themes/images";

export async function GET(req: NextRequest) {
  return themeRoute(req, route, (userId) => listThemeImages(userId, readId(req.nextUrl.searchParams.get("tenantId"))));
}

export async function POST(req: NextRequest) {
  return themeRoute(req, route, async (userId) => {
    // Refused before the body is read, so a huge upload isn't held in memory.
    if (Number(req.headers.get("content-length") ?? 0) > LIMITS.imageBytes + 64 * 1024) {
      throw new ThemeError("Pictures are at most 4 MB.");
    }
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new ThemeError("Choose a picture to add.");
    return addThemeImage(userId, readId(form?.get("tenantId")), Buffer.from(await file.arrayBuffer()));
  });
}
