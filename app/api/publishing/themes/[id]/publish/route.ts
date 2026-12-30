/** POST /api/publishing/themes/[id]/publish — put the draft on the site. */
import type { NextRequest } from "next/server";
import { z } from "zod";
import { readId, themeRoute } from "@/lib/domain/publishing/themes/server/api";
import { publishTheme } from "@/lib/domain/publishing/themes/server/store";

const body = z.object({ revision: z.number().int() });

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return themeRoute(req, "/api/publishing/themes/[id]/publish", async (userId) =>
    publishTheme(userId, readId((await params).id), body.parse(await req.json())),
  );
}
