/**
 * POST   — the draft's preview link (made once, renewed each time)
 * DELETE — turn the link off
 */
import type { NextRequest } from "next/server";
import { readId, themeRoute } from "@/lib/domain/publishing/themes/server/api";
import { previewLink, revokePreviewLinks } from "@/lib/domain/publishing/themes/server/store";

type Params = { params: Promise<{ id: string }> };
const route = "/api/publishing/themes/[id]/preview-link";

export async function POST(req: NextRequest, { params }: Params) {
  return themeRoute(req, route, async (userId) => {
    const link = await previewLink(userId, readId((await params).id));
    // A path, so it opens on whichever of the app's addresses you're using.
    return { path: `/preview/${link.token}`, expiresAt: link.expiresAt };
  });
}

export async function DELETE(req: NextRequest, { params }: Params) {
  return themeRoute(req, route, async (userId) => revokePreviewLinks(userId, readId((await params).id)));
}
