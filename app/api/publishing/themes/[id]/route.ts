/**
 * GET    /api/publishing/themes/[id]  — the draft, its warnings and its versions
 * PATCH  /api/publishing/themes/[id]  — change the draft (refused if it moved on)
 * DELETE /api/publishing/themes/[id]  — refused while it is on the site
 */
import type { NextRequest } from "next/server";
import { z } from "zod";
import { readId, themeRoute } from "@/lib/domain/publishing/themes/server/api";
import { deleteTheme, readTheme, writeTheme } from "@/lib/domain/publishing/themes/server/store";

type Params = { params: Promise<{ id: string }> };

const body = z.object({
  revision: z.number().int(),
  patch: z.record(z.string(), z.unknown()).optional(),
  content: z.unknown().optional(),
  replace: z
    .array(z.object({ field: z.enum(["css", "bandHtml", "backgroundHtml"]), find: z.string(), with: z.string() }))
    .max(20)
    .optional(),
  name: z.string().optional(),
});

const route = "/api/publishing/themes/[id]";

export async function GET(req: NextRequest, { params }: Params) {
  return themeRoute(req, route, async (userId) => readTheme(userId, readId((await params).id)));
}

export async function PATCH(req: NextRequest, { params }: Params) {
  return themeRoute(req, route, async (userId) =>
    writeTheme(userId, readId((await params).id), body.parse(await req.json())),
  );
}

export async function DELETE(req: NextRequest, { params }: Params) {
  return themeRoute(req, route, async (userId) => deleteTheme(userId, readId((await params).id)));
}
